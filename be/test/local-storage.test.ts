import { once } from 'node:events';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { localStorage } from '../src/lib/local-storage.js';

let dir: string;
const active = () => new AbortController().signal;
const key = 'documents/fake-document';
const payload = Buffer.from('시험 자료');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wccm-local-test-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

it('양식은 바이트로, 문서는 스트림으로 읽고 사본을 분리합니다', async () => {
  const store = localStorage(join(dir, 'data'));
  const key = 'forms/fake-form.hwp';
  const source = join(dir, 'source.hwp');
  await writeFile(source, payload);
  await store.formStorage.put(
    { key, path: source, size: payload.length, contentType: 'application/octet-stream' },
    active(),
  );
  expect(await store.formStorage.get(key, active())).toEqual(payload);
  await store.documentStorage.put({ key, body: Readable.from([payload]) }, active());
  await store.documentDiskCopy.put(key, Readable.from([Buffer.from('사본')]), active());
  const body = await store.documentStorage.get(key, active());
  expect(await body.toArray()).toEqual([payload]);
  await store.documentStorage.remove(key, active());
  await store.formStorage.remove(key, active());
  await store.formStorage.remove(key, active());
  await expect(store.formStorage.get(key, active())).rejects.toThrow('로컬 저장소 처리 실패');
  expect(await readFile(join(dir, 'data', 'disk-copy', ...key.split('/')), 'utf8')).toBe('사본');
});

it.each([
  '../outside',
  '/outside',
  'a/../outside',
  'a\\outside',
  'a/CON.txt',
  'a/part:stream',
  'a/part.',
  'a//part',
])('저장소 키의 경로 이탈과 Windows 별칭을 거절합니다 (%s)', async (unsafeKey) => {
  const store = localStorage(join(dir, 'data'));
  const rejected = { message: '로컬 저장소 처리 실패' };
  await expect(store.formStorage.get(unsafeKey, active())).rejects.toMatchObject(rejected);
  await expect(store.documentStorage.remove(unsafeKey, active())).rejects.toMatchObject(rejected);
  await expect(
    store.documentDiskCopy.put(unsafeKey, Readable.from([payload]), active()),
  ).rejects.toMatchObject(rejected);
  expect(await readdir(dir)).toEqual([]);
});

it('저장 폴더 안의 링크를 따라 바깥 파일을 읽거나 바꾸지 않습니다', async () => {
  const root = join(dir, 'data');
  const outside = join(dir, 'outside');
  const store = localStorage(root);
  await mkdir(join(root, 'objects'), { recursive: true });
  await mkdir(outside);
  await writeFile(join(outside, 'file'), payload);
  await symlink(outside, join(root, 'objects', 'link'), 'junction');
  for (const operation of [
    () => store.documentStorage.get('link/file', active()),
    () => store.documentStorage.remove('link/file', active()),
    () =>
      store.documentStorage.put({ key: 'link/file', body: Readable.from(['다른 값']) }, active()),
  ]) {
    await expect(operation()).rejects.toThrow(/^로컬 저장소 처리 실패$/);
  }
  expect(await readFile(join(outside, 'file'))).toEqual(payload);
});

it('중단한 쓰기는 기존 파일을 유지하고 임시 파일을 치웁니다', async () => {
  const store = localStorage(dir);
  const path = join(dir, 'objects', ...key.split('/'));
  await store.documentStorage.put({ key, body: Readable.from([payload]) }, active());
  const controller = new AbortController();
  const input = new PassThrough();
  const written = store.documentStorage.put({ key, body: input }, controller.signal);
  const rejected = expect(written).rejects.toMatchObject({
    name: 'AbortError',
    message: '로컬 저장소 처리 중단',
  });
  input.write(Buffer.from('일부만 도착'));
  await vi.waitFor(async () => expect(await readdir(dirname(path))).toHaveLength(2));
  expect(await readFile(path)).toEqual(payload);
  controller.abort(new Error('비밀 경로와 입력값'));
  await rejected;
  expect(await readdir(dirname(path))).toEqual(['fake-document']);
  expect(await readFile(path)).toEqual(payload);
  await expect(store.documentStorage.get(key, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
    message: '로컬 저장소 처리 중단',
  });
});

it('스트림 실패의 내부 경로를 가리고 불완전한 파일을 내보내지 않습니다', async () => {
  const store = localStorage(dir);
  const input = new PassThrough();
  const waiting = once(input, 'resume');
  const write = store.documentStorage.put({ key, body: input }, active());
  const rejected = expect(write).rejects.toThrow(/^로컬 저장소 처리 실패$/);
  await waiting;
  input.write(payload);
  input.destroy(new Error(join(dir, 'secret')));
  await rejected;
  expect(await readdir(join(dir, 'objects', 'documents'))).toEqual([]);
});

it('읽는 중에 중단하면 스트림이 다음 바이트를 보내지 않습니다', async () => {
  const store = localStorage(dir);
  await store.documentStorage.put(
    { key, body: Readable.from([Buffer.alloc(512 * 1024)]) },
    active(),
  );
  const controller = new AbortController();
  const stream = await store.documentStorage.get(key, controller.signal);
  const iterator = stream[Symbol.asyncIterator]();
  expect((await iterator.next()).done).toBe(false);
  controller.abort(new Error('입력값 미노출'));
  await expect(iterator.next()).rejects.toMatchObject({
    name: 'AbortError',
    message: '로컬 저장소 처리 중단',
  });
  stream.destroy();
});

it('아직 읽는 쪽이 없는 스트림도 중단하며 뒤에 읽으면 오류를 돌려줍니다', async () => {
  const store = localStorage(dir);
  await store.documentStorage.put({ key, body: Readable.from([payload]) }, active());
  const controller = new AbortController();
  const stream = await store.documentStorage.get(key, controller.signal);
  const closed = new Promise<void>((resolve) => stream.once('close', resolve));
  controller.abort(new Error('입력값 미노출'));
  await closed;
  await expect(stream.toArray()).rejects.toMatchObject({
    name: 'AbortError',
    message: '로컬 저장소 처리 중단',
  });
});
