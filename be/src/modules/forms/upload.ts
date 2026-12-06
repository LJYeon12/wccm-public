import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyRequest } from 'fastify';
import type { TSchema, Static } from 'typebox';
import { BODY_LIMITS } from '../../config/limits.js';
import { AppError } from '../../lib/errors.js';
import {
  badUploadPart,
  nextUploadPart,
  openMultipart,
  uploadTooLarge,
} from '../../lib/multipart.js';
import type { ObjectStorage } from '../../lib/object-storage.js';
import { lookupSaveRequest, replaySavedResult, saveRequestOf } from '../../lib/tx.js';
import type { PrismaClient } from '../../plugins/db.js';
import { formFileSaveInfo, normalizeFormMeta, registerForm } from './registration.js';
import { FormMeta } from './schemas.js';

export interface UploadedFile {
  path: string;
  size: number;
  sha256: Uint8Array<ArrayBuffer>;
}

/**
 * 파일을 올리는 요청(API 04 3절)의 공통 받기. `meta`를 먼저 읽어 검사하고(beforeFile까지), 그다음 파일을 요청
 * 처리용 임시 파일에 받으며 크기와 SHA-256을 셉니다. handle이 끝나면 성공이든 실패든 임시 파일을 지웁니다(BR-SE-10).
 */
export async function receiveUpload<S extends TSchema, T>(
  req: FastifyRequest,
  options: {
    maxBytes: number;
    metaSchema: S;
    /** 파일을 받기 전에 할 검사. 큰 파일을 받기 전에 거절하기 위해서입니다. */
    beforeFile?: (meta: Static<S>) => Promise<void> | void;
  },
  handle: (meta: Static<S>, file: UploadedFile) => Promise<T>,
): Promise<T> {
  const { maxBytes } = options;
  const { meta, parts } = await openMultipart(req, options.metaSchema, maxBytes);
  await options.beforeFile?.(meta);
  const file = await nextUploadPart(parts, maxBytes);
  if (file?.type !== 'file' || file.fieldname !== 'file') {
    if (file?.type === 'file') file.file.resume();
    throw badUploadPart('file');
  }

  const directory = await mkdtemp(join(tmpdir(), 'wccm-upload-'));
  const path = join(directory, 'upload');
  try {
    const hash = createHash('sha256');
    let size = 0;
    const countBytes = new Transform({
      transform: (bytes: Buffer, _encoding, done) => {
        size += bytes.length;
        hash.update(bytes);
        done(null, bytes);
      },
    });
    try {
      await pipeline(file.file, countBytes, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    } catch (error) {
      if (file.file.truncated) throw uploadTooLarge(maxBytes);
      if (
        error instanceof Error &&
        (error.message === 'Unexpected end of multipart data' ||
          error.message === 'Part terminated early due to unexpected end of multipart data')
      ) {
        throw badUploadPart('file');
      }
      throw error;
    }
    if (file.file.truncated || size > maxBytes) throw uploadTooLarge(maxBytes);
    const extra = await nextUploadPart(parts, maxBytes);
    if (extra) {
      if (extra.type === 'file') extra.file.resume();
      throw badUploadPart('file');
    }
    return await handle(meta, { path, size, sha256: Uint8Array.from(hash.digest()) });
  } finally {
    try {
      await rm(directory, { recursive: true, force: true });
    } catch {
      req.log.warn('요청 처리용 임시 파일을 지우지 못했습니다.');
    }
  }
}

/** C5 양식 등록. 요청 번호를 파일보다 먼저 확인합니다(API 04 3절 R8). */
export async function receiveFormUpload(
  req: FastifyRequest,
  db: PrismaClient,
  storage?: ObjectStorage,
) {
  const info = saveRequestOf(req, 'form_create');
  const existing = await lookupSaveRequest(db, info);
  if (!existing && !storage) throw new AppError('SERVER_BUSY');
  return receiveUpload(
    req,
    {
      maxBytes: BODY_LIMITS.formFileBytes,
      metaSchema: FormMeta,
      // 이름과 판본의 글자 검사를 파일보다 먼저 합니다. 같은 함수라 handle에서 다시 불러도 결과가 같습니다.
      beforeFile: (raw) => void normalizeFormMeta(raw),
    },
    async (rawMeta, file) => {
      const formInfo = formFileSaveInfo(info, rawMeta, file.sha256);
      if (existing) return replaySavedResult(existing, formInfo);
      const { inspectFormFile } = await import('./inspect-file.js');
      const inspected = await inspectFormFile(file.path);
      const meta = normalizeFormMeta(rawMeta);
      return registerForm(db, storage, formInfo, meta, { ...file, ...inspected });
    },
  );
}
