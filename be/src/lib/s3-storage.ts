import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  UploadPartCommand,
  type CompletedPart,
  type S3Client,
} from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PassThrough, Readable } from 'node:stream';
import type { DocumentStorage, ObjectStorage } from './object-storage.js';

// S3의 마지막 부분을 제외한 최소 크기입니다.
const PART_BYTES = 5 * 1024 * 1024;
const CLEANUP_TIMEOUT_MS = 5_000;

function storageError(signal: AbortSignal): Error {
  if (!signal.aborted) return new Error('S3 저장소 처리 실패');
  const error = new Error('S3 저장소 처리 중단');
  error.name = 'AbortError';
  return error;
}

async function withStorageError<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  try {
    signal.throwIfAborted();
    return await work();
  } catch {
    // AWS 오류에 들어 있는 버킷과 객체 키, 중단 사유는 전달하지 않습니다.
    throw storageError(signal);
  }
}

function storageStream(body: Readable, signal: AbortSignal): Readable {
  // 입력이 멈춘 상태에서도 소비 쪽은 즉시 중단합니다.
  const output = new PassThrough();
  const fail = () => output.destroy(storageError(signal));
  body.on('error', fail);
  body.once('close', () => {
    if (!body.readableEnded) fail();
  });
  output.on('error', () => undefined);
  signal.addEventListener('abort', fail, { once: true });
  output.once('close', () => {
    signal.removeEventListener('abort', fail);
    body.destroy();
  });
  if (signal.aborted) fail();
  else body.pipe(output);
  return output;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('base64');
}

async function* documentParts(body: Readable) {
  let chunks: Buffer[] = [];
  let size = 0;
  for await (const value of body as AsyncIterable<Buffer | Uint8Array | string>) {
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
    let offset = 0;
    while (offset < chunk.length) {
      if (size === PART_BYTES) {
        yield { bytes: Buffer.concat(chunks, size), last: false };
        chunks = [];
        size = 0;
      }
      const end = Math.min(chunk.length, offset + PART_BYTES - size);
      chunks.push(chunk.subarray(offset, end));
      size += end - offset;
      offset = end;
    }
  }
  yield { bytes: Buffer.concat(chunks, size), last: true };
}

export function s3Storage(
  client: S3Client,
  bucket: string,
): { formStorage: ObjectStorage; documentStorage: DocumentStorage } {
  function location(key: string) {
    return { Bucket: bucket, Key: key };
  }

  async function put(key: string, bytes: Buffer, signal: AbortSignal, contentType?: string) {
    await client.send(
      new PutObjectCommand({
        ...location(key),
        Body: bytes,
        ContentType: contentType,
        ChecksumAlgorithm: 'SHA256',
        ChecksumSHA256: sha256(bytes),
      }),
      { abortSignal: signal },
    );
  }

  async function putDocument(key: string, body: Readable, signal: AbortSignal) {
    const object = location(key);
    let uploadId: string | undefined;
    const parts: CompletedPart[] = [];
    try {
      for await (const { bytes, last } of documentParts(storageStream(body, signal))) {
        if (!uploadId && last) {
          await put(key, bytes, signal);
          return;
        }
        if (!uploadId) {
          const started = await client.send(
            new CreateMultipartUploadCommand({
              ...object,
              ChecksumAlgorithm: 'SHA256',
              ChecksumType: 'COMPOSITE',
            }),
            { abortSignal: signal },
          );
          if (!started.UploadId) throw new Error();
          uploadId = started.UploadId;
        }
        const number = parts.length + 1;
        const checksum = sha256(bytes);
        const part = await client.send(
          new UploadPartCommand({
            ...object,
            UploadId: uploadId,
            PartNumber: number,
            Body: bytes,
            ChecksumAlgorithm: 'SHA256',
            ChecksumSHA256: checksum,
          }),
          { abortSignal: signal },
        );
        if (!part.ETag) throw new Error();
        parts.push({ PartNumber: number, ETag: part.ETag, ChecksumSHA256: checksum });
      }
      await client.send(
        new CompleteMultipartUploadCommand({
          ...object,
          UploadId: uploadId,
          MultipartUpload: { Parts: parts },
          ChecksumType: 'COMPOSITE',
        }),
        { abortSignal: signal },
      );
    } catch (error) {
      if (uploadId) {
        // 원래 요청이 취소된 뒤에도 별도 시간 한도로 미완성 부분을 정리합니다.
        await client
          .send(new AbortMultipartUploadCommand({ ...object, UploadId: uploadId }), {
            abortSignal: AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
          })
          .catch(() => undefined);
      }
      throw error;
    }
  }

  function get(key: string, signal: AbortSignal) {
    return withStorageError(signal, async () => {
      const { Body: body } = await client.send(new GetObjectCommand(location(key)), {
        abortSignal: signal,
      });
      if (!(body instanceof Readable)) throw new Error();
      return storageStream(body, signal);
    });
  }

  function remove(key: string, signal: AbortSignal) {
    return withStorageError(signal, async () => {
      // 버전 번호를 보내지 않습니다. 잠긴 이전 버전은 S3의 보존 설정이 보호합니다.
      await client.send(new DeleteObjectCommand(location(key)), { abortSignal: signal });
    });
  }

  return {
    formStorage: {
      put: ({ key, path, size, contentType }, signal) =>
        withStorageError(signal, async () => {
          const bytes = await readFile(path, { signal });
          if (bytes.length !== size) throw new Error();
          await put(key, bytes, signal, contentType);
        }),
      get: (key, signal) =>
        withStorageError(signal, async () => {
          const stream = await get(key, signal);
          return Buffer.concat((await stream.toArray()) as Buffer[]);
        }),
      remove,
    },
    documentStorage: {
      put: ({ key, body }, signal) =>
        withStorageError(signal, () => putDocument(key, body, signal)),
      get,
      remove,
    },
  };
}
