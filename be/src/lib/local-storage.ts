import { randomUUID } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { lstat, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { S3Client, type S3ClientConfig } from '@aws-sdk/client-s3';
import type { Env } from '../config/env.js';
import type { DocumentDiskCopy, DocumentStorage, ObjectStorage } from './object-storage.js';
import { s3Storage } from './s3-storage.js';

const component = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const windowsDevice = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function storageError(signal: AbortSignal): Error {
  // 파일 경로, 키와 중단 사유는 저장소 밖으로 보내지 않습니다.
  if (!signal.aborted) return new Error('로컬 저장소 처리 실패');
  const error = new Error('로컬 저장소 처리 중단');
  error.name = 'AbortError';
  return error;
}

async function withStorageError<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  try {
    signal.throwIfAborted();
    return await work();
  } catch {
    throw storageError(signal);
  }
}

class LocalFiles {
  constructor(
    private readonly root: string,
    private readonly folder?: 'objects' | 'disk-copy',
  ) {}

  /** 파일 이름은 서버가 만든 키만 받습니다. 각 폴더에서 심볼릭 링크와 junction을 거절합니다. */
  private async filePath(key: string, create: boolean): Promise<string> {
    const segments = key.split('/');
    if (
      segments.some(
        (part) => !component.test(part) || part.endsWith('.') || windowsDevice.test(part),
      )
    ) {
      throw new Error();
    }
    // 운영 사본의 루트는 볼륨 설치 때 준비합니다.
    if (create && this.folder) await mkdir(this.root, { recursive: true, mode: 0o700 });
    if (!(await lstat(this.root)).isDirectory()) throw new Error();

    let parent = this.root;
    const folders = segments.slice(0, -1);
    if (this.folder) folders.unshift(this.folder);
    for (const name of folders) {
      parent = join(parent, name);
      if (create) await mkdir(parent, { recursive: true, mode: 0o700 });
      if (!(await lstat(parent)).isDirectory()) throw new Error();
    }
    const path = join(parent, segments[segments.length - 1]!);
    const entry = await lstat(path).catch((error: unknown) => {
      if (!create || !missing(error)) throw error;
    });
    if (entry && !entry.isFile()) throw new Error();
    return path;
  }

  put(key: string, body: () => Readable, signal: AbortSignal): Promise<void> {
    return withStorageError(signal, async () => {
      const path = await this.filePath(key, true);
      signal.throwIfAborted();
      const staged = join(dirname(path), '.wccm-' + randomUUID());
      const handle = await open(staged, 'wx', 0o600);
      let published = false;
      try {
        await pipeline(body(), handle.createWriteStream(), { signal });
        signal.throwIfAborted();
        // 같은 폴더에서 파일을 다 닫은 뒤 한 번에 바꿉니다. 읽는 쪽에는 완성된 파일만 보입니다.
        await rename(staged, path);
        published = true;
      } finally {
        if (!published) {
          try {
            await handle.close();
          } finally {
            await rm(staged, { force: true });
          }
        }
      }
    });
  }

  bytes(key: string, signal: AbortSignal): Promise<Buffer> {
    return withStorageError(signal, async () => {
      const path = await this.filePath(key, false);
      const bytes = await readFile(path, { signal, flag: readFlags });
      signal.throwIfAborted();
      return bytes;
    });
  }

  stream(key: string, signal: AbortSignal): Promise<Readable> {
    return withStorageError(signal, async () => {
      const path = await this.filePath(key, false);
      signal.throwIfAborted();
      async function* chunks() {
        try {
          const handle = await open(path, readFlags);
          try {
            yield* handle.createReadStream({ signal });
          } finally {
            await handle.close();
          }
        } catch {
          throw storageError(signal);
        }
      }
      const output = Readable.from(chunks(), { objectMode: false, highWaterMark: 1 });
      const abort = () => {
        // 읽는 쪽이 붙기 전에 중단될 수도 있습니다. 스트림으로 읽으면 중단 오류를 받습니다.
        output.once('error', () => undefined);
        output.destroy(storageError(signal));
      };
      signal.addEventListener('abort', abort, { once: true });
      output.once('close', () => signal.removeEventListener('abort', abort));
      return output;
    });
  }

  remove(key: string, signal: AbortSignal): Promise<void> {
    return withStorageError(signal, async () => {
      try {
        const path = await this.filePath(key, false);
        signal.throwIfAborted();
        await rm(path, { force: true });
      } catch (error) {
        signal.throwIfAborted();
        if (!missing(error)) throw error;
      }
    });
  }
}

interface StoragePorts {
  formStorage: ObjectStorage;
  documentStorage: DocumentStorage;
  documentDiskCopy: DocumentDiskCopy;
}

export function localStorage(directory: string): StoragePorts {
  const root = resolve(directory);
  const objects = new LocalFiles(root, 'objects');
  const copies = new LocalFiles(root, 'disk-copy');
  return {
    formStorage: {
      put: ({ key, path }, signal) => objects.put(key, () => createReadStream(path), signal),
      get: (key, signal) => objects.bytes(key, signal),
      remove: (key, signal) => objects.remove(key, signal),
    },
    documentStorage: {
      put: ({ key, body }, signal) => objects.put(key, () => body, signal),
      get: (key, signal) => objects.stream(key, signal),
      remove: (key, signal) => objects.remove(key, signal),
    },
    documentDiskCopy: {
      put: (key, body, signal) => copies.put(key, () => body, signal),
    },
  };
}

/** 설정에서 저장소 종류를 고릅니다. 테스트도 서버와 같은 연결을 사용합니다. */
export function configuredStorage(
  env: Env,
  createClient = (config: S3ClientConfig) => new S3Client(config),
): Partial<StoragePorts> & { closeStorage?: () => void } {
  if (env.STORAGE_MODE === 'local') return localStorage(env.LOCAL_STORAGE_DIR);
  if (env.STORAGE_MODE !== 's3') return {};

  const s3 = createClient({
    region: env.AWS_REGION,
    credentials: {
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    },
    ignoreConfiguredEndpointUrls: true,
    // 요청 흐름이 정한 30초 한도 안에서 5초까지만 연결을 기다립니다(BR-ER-09).
    requestHandler: { connectionTimeout: 5_000 },
    maxAttempts: 1,
  });
  const copies = new LocalFiles(resolve(env.DOCUMENT_COPY_DIR));
  return {
    ...s3Storage(s3, env.S3_BUCKET),
    documentDiskCopy: { put: (key, body, signal) => copies.put(key, () => body, signal) },
    closeStorage: () => s3.destroy(),
  };
}
