import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rmdir, rm, stat, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { S3Client } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { configuredStorage } from '../src/lib/local-storage.js';
import { testEnv } from './helpers/fixtures.js';

type Request = { method: string; url: URL; body: Buffer; headers: IncomingMessage['headers'] };
const bucket = 'wccm-documents-test';
const region = 'ap-northeast-2';
const formKey = 'forms/example.hwpx';
const documentKey = 'documents/example.hwpx';
const partSize = 5 * 1024 * 1024;
const credentials = { accessKeyId: 'test-access-key', secretAccessKey: 'test-secret-key' };

function checksum(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('base64');
}

describe('S3 HTTP 연결과 문서 디스크 사본', () => {
  const requests: Request[] = [];
  const objects = new Map<string, Buffer>();
  const parts: Buffer[] = [];
  let rejectPart = false;
  let hangDownload = false;
  let firstPartReceived: Promise<void>;
  let reportFirstPart: () => void;
  let directory: string;
  let ports: ReturnType<typeof configuredStorage>;

  async function respond(request: IncomingMessage, response: ServerResponse) {
    const method = request.method ?? '';
    const url = new URL(request.url ?? '', 'http://localhost');
    const body = Buffer.concat((await request.toArray()) as Buffer[]);
    requests.push({ method, url, body, headers: request.headers });
    if (method === 'POST' && url.searchParams.has('uploads')) {
      response.setHeader('Content-Type', 'application/xml');
      return response.end(
        '<InitiateMultipartUploadResult><UploadId>test-upload</UploadId></InitiateMultipartUploadResult>',
      );
    }
    if (method === 'PUT' && url.searchParams.has('partNumber')) {
      if (rejectPart) {
        response.writeHead(403);
        return response.end(
          '<Error><Code>AccessDenied</Code><Message>private-key</Message></Error>',
        );
      }
      parts.push(body);
      reportFirstPart();
      response.setHeader('ETag', '"test-part"');
      response.setHeader('x-amz-checksum-sha256', checksum(body));
      return response.end();
    }
    if (method === 'POST' && url.searchParams.has('uploadId')) {
      objects.set(url.pathname, Buffer.concat(parts));
      response.setHeader('Content-Type', 'application/xml');
      return response.end(
        '<CompleteMultipartUploadResult><ETag>"test-object"</ETag></CompleteMultipartUploadResult>',
      );
    }
    if (method === 'PUT') {
      objects.set(url.pathname, body);
      return response.end();
    }
    if (method === 'DELETE') {
      if (!url.searchParams.has('uploadId')) objects.delete(url.pathname);
      response.writeHead(204);
      return response.end();
    }
    if (method === 'GET') {
      if (hangDownload) {
        response.write('first bytes');
        return;
      }
      const stored = objects.get(url.pathname);
      if (stored) return response.end(stored);
    }
    response.writeHead(404);
    return response.end('<Error><Code>NoSuchKey</Code><Message>private-key</Message></Error>');
  }

  const server = createServer((request, response) => {
    void respond(request, response).catch(() => response.destroy());
  });

  beforeEach(async () => {
    requests.length = 0;
    objects.clear();
    parts.length = 0;
    rejectPart = false;
    hangDownload = false;
    firstPartReceived = new Promise<void>((resolve) => {
      reportFirstPart = resolve;
    });
    directory = await mkdtemp(join(tmpdir(), 'wccm-s3-'));
    await mkdir(join(directory, 'copy-volume'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('시험 서버의 포트가 없습니다.');
    const env = loadEnv({
      ...testEnv(),
      DATABASE_URL: 'postgresql://localhost/wccm_s3_config_test',
      STORAGE_MODE: 's3',
      S3_BUCKET: bucket,
      AWS_REGION: region,
      DOCUMENT_COPY_DIR: join(directory, 'copy-volume'),
      AWS_ACCESS_KEY_ID: credentials.accessKeyId,
      AWS_SECRET_ACCESS_KEY: credentials.secretAccessKey,
    });
    ports = configuredStorage(env, (config) => {
      expect(config).toMatchObject({
        region,
        credentials,
        requestHandler: { connectionTimeout: 5_000 },
        maxAttempts: 1,
        ignoreConfiguredEndpointUrls: true,
      });
      return new S3Client({
        ...config,
        endpoint: 'http://127.0.0.1:' + address.port,
        forcePathStyle: true,
      });
    });
  });

  afterEach(async () => {
    ports?.closeStorage?.();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  });

  it('양식 파일에 체크섬을 보내고, 같은 키로 읽고 삭제합니다(C5, C9, C18)', async () => {
    const storage = ports.formStorage!;
    const bytes = Buffer.from('빈 양식');
    const path = join(directory, 'upload.hwpx');
    const signal = new AbortController().signal;
    await writeFile(path, bytes);

    await storage.put(
      { key: formKey, path, size: bytes.length, contentType: 'application/hwp+zip' },
      signal,
    );
    expect(requests[0]).toMatchObject({
      method: 'PUT',
      url: { pathname: '/' + bucket + '/' + formKey },
      headers: {
        'content-type': 'application/hwp+zip',
        'x-amz-sdk-checksum-algorithm': 'SHA256',
        'x-amz-checksum-sha256': checksum(bytes),
      },
      body: bytes,
    });
    expect(await storage.get(formKey, signal)).toEqual(bytes);
    await storage.remove(formKey, signal);
    await storage.remove(formKey, signal);
    await expect(storage.get(formKey, signal)).rejects.toThrow(/^S3 저장소 처리 실패$/);
  });

  it('짧은 문서는 체크섬과 함께 저장하고, 읽은 문서만 별도 경로에 복사합니다(C22, C24, C25)', async () => {
    const storage = ports.documentStorage!;
    const signal = new AbortController().signal;
    const bytes = Buffer.from('작성 문서');
    await storage.put({ key: documentKey, body: Readable.from([bytes]) }, signal);
    expect(requests[0]).toMatchObject({
      method: 'PUT',
      url: { pathname: '/' + bucket + '/' + documentKey },
      headers: {
        'x-amz-sdk-checksum-algorithm': 'SHA256',
        'x-amz-checksum-sha256': checksum(bytes),
      },
      body: bytes,
    });

    await ports.documentDiskCopy!.put(documentKey, await storage.get(documentKey, signal), signal);
    await storage.remove(documentKey, signal);
    expect(await readFile(join(directory, 'copy-volume', documentKey))).toEqual(bytes);
    await expect(storage.get(documentKey, signal)).rejects.toThrow(/^S3 저장소 처리 실패$/);
  });

  it('긴 문서는 끝까지 받기 전에 보내고 각 부분의 SHA-256을 전달합니다(C24, C25)', async () => {
    const first = Buffer.alloc(partSize, 0x31);
    const last = Buffer.from('last');
    const signal = new AbortController().signal;
    async function* document() {
      yield first.subarray(0, 2);
      yield first.subarray(2);
      yield last.subarray(0, 1);
      await firstPartReceived;
      yield last.subarray(1);
    }

    await ports.documentStorage!.put(
      {
        key: documentKey,
        body: Readable.from(document(), { objectMode: false, highWaterMark: 1 }),
      },
      signal,
    );
    const [start, firstPart, lastPart, complete] = requests;
    expect(start?.headers['x-amz-checksum-algorithm']).toBe('SHA256');
    expect(firstPart?.headers['x-amz-checksum-sha256']).toBe(checksum(first));
    expect(lastPart?.headers['x-amz-checksum-sha256']).toBe(checksum(last));
    expect(complete?.body.toString()).toContain(
      '<ChecksumSHA256>' + checksum(first) + '</ChecksumSHA256>',
    );
    expect(complete?.body.toString()).toContain(
      '<ChecksumSHA256>' + checksum(last) + '</ChecksumSHA256>',
    );
    expect(
      objects.get('/' + bucket + '/' + documentKey)?.equals(Buffer.concat([first, last])),
    ).toBe(true);
  });

  it('부분 업로드 실패 시 미완성 업로드를 취소하고 AWS 오류 원문을 숨깁니다(BR-TE-15)', async () => {
    rejectPart = true;
    const signal = new AbortController().signal;
    await expect(
      ports.documentStorage!.put(
        { key: documentKey, body: Readable.from([Buffer.alloc(partSize + 1)]) },
        signal,
      ),
    ).rejects.toThrow(/^S3 저장소 처리 실패$/);
    expect(requests.map(({ method }) => method)).toEqual(['POST', 'PUT', 'DELETE']);
    expect(requests[2]?.url.searchParams.get('uploadId')).toBe('test-upload');
    expect(objects.size).toBe(0);
  });

  it('실행 중 디스크 사본 경로가 없어져도 새 폴더를 만들지 않습니다', async () => {
    const copyDir = join(directory, 'copy-volume');
    await rmdir(copyDir);

    await expect(
      ports.documentDiskCopy!.put(
        documentKey,
        Readable.from([Buffer.from('작성 문서')]),
        new AbortController().signal,
      ),
    ).rejects.toThrow(/^로컬 저장소 처리 실패$/);
    await expect(stat(copyDir)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('문서의 부분을 보낸 뒤 중단해도 미완성 업로드를 정리합니다(BR-ER-09)', async () => {
    const controller = new AbortController();
    const body = new PassThrough();
    const uploading = ports.documentStorage!.put({ key: documentKey, body }, controller.signal);
    body.write(Buffer.alloc(partSize + 1));
    await firstPartReceived;
    controller.abort();

    await expect(uploading).rejects.toMatchObject({ name: 'AbortError' });
    expect(requests.map(({ method }) => method)).toEqual(['POST', 'PUT', 'DELETE']);
    expect(requests[2]?.url.searchParams.get('uploadId')).toBe('test-upload');
    expect(objects.size).toBe(0);
  });

  it('중단 신호는 기다리는 입력과 응답 스트림에도 적용됩니다(BR-ER-09)', async () => {
    const upload = new AbortController();
    let reportWaiting!: () => void;
    let resumeUpload!: () => void;
    const waiting = new Promise<void>((resolve) => {
      reportWaiting = resolve;
    });
    const stalled = new Promise<void>((resolve) => {
      resumeUpload = resolve;
    });
    async function* uploadInput() {
      yield Buffer.from('first bytes');
      reportWaiting();
      await stalled;
    }
    const uploading = ports.documentStorage!.put(
      { key: documentKey, body: Readable.from(uploadInput(), { objectMode: false }) },
      upload.signal,
    );
    await waiting;
    upload.abort('private upload reason');
    try {
      await expect(Promise.race([uploading, delay(1_000)])).rejects.toMatchObject({
        name: 'AbortError',
        message: 'S3 저장소 처리 중단',
      });
    } finally {
      resumeUpload();
    }
    expect(requests).toEqual([]);

    hangDownload = true;
    const download = new AbortController();
    const body = await ports.documentStorage!.get(documentKey, download.signal);
    const reader = body.iterator();
    expect(await reader.next()).toEqual({ value: Buffer.from('first bytes'), done: false });
    const reading = reader.next();
    download.abort('private download reason');
    await expect(reading).rejects.toMatchObject({
      name: 'AbortError',
      message: 'S3 저장소 처리 중단',
    });
  });
});
