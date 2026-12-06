import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { FastifyRequest } from 'fastify';
import type { TObject } from 'typebox';
import { fromBufferPromise } from 'yauzl';
import { BODY_LIMITS } from '../../config/limits.js';
import { clientOf } from '../../lib/access-log.js';
import { AppError } from '../../lib/errors.js';
import {
  badUploadPart,
  nextUploadPart,
  openMultipart,
  uploadTooLarge,
} from '../../lib/multipart.js';
import {
  objectStorageTimeout,
  type DocumentDiskCopy,
  type DocumentStorage,
} from '../../lib/object-storage.js';
import {
  lookupSaveRequest,
  replaySavedResult,
  requestHash,
  saveRequestOf,
  saveRequestPath,
} from '../../lib/tx.js';
import type { PrismaClient } from '../../plugins/db.js';
import { documentUsesFile } from './repo.js';
import {
  createDocument,
  normalizeDocumentInput,
  updateDocument,
  type DocumentFile,
} from './records.js';
import { CreateMeta, UpdateMeta } from './schemas.js';

const maxBytes = BODY_LIMITS.documentFileBytes;
const hwpSignature = Buffer.from('d0cf11e0', 'hex');
const zipSignature = Buffer.from('504b0304', 'hex');
const pdfSignature = Buffer.from('%PDF');
const hwpxMime = Buffer.from('application/hwp+zip');

function unsupported(reason: 'pdf' | 'format') {
  return new AppError('FILE_UNSUPPORTED', { reason });
}

/** 작성 결과는 압축을 펼쳐 읽지 않습니다. 종류를 가르는 mimetype 항목만 읽습니다. */
async function documentFormat(bytes: Buffer): Promise<DocumentFile['fileFormat']> {
  const signature = bytes.subarray(0, 4);
  if (signature.equals(hwpSignature)) return 'hwp';
  if (signature.equals(pdfSignature)) throw unsupported('pdf');
  if (!signature.equals(zipSignature)) throw unsupported('format');
  try {
    const archive = await fromBufferPromise(bytes, { autoClose: false, validateEntrySizes: true });
    try {
      for await (const entry of archive.eachEntry()) {
        if (entry.fileName !== 'mimetype') continue;
        if (entry.isEncrypted() || entry.uncompressedSize !== hwpxMime.length) break;
        const stream = await archive.openReadStreamPromise(entry);
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of stream as AsyncIterable<Buffer>) {
          length += chunk.length;
          if (length > hwpxMime.length) break;
          chunks.push(chunk);
        }
        if (Buffer.concat(chunks).equals(hwpxMime)) return 'hwpx';
        break;
      }
    } finally {
      archive.close();
    }
  } catch {
    // 압축 오류 원문은 파일 이름을 포함할 수 있습니다.
    throw unsupported('format');
  }
  throw unsupported('format');
}

type FilePart = Extract<Awaited<ReturnType<typeof nextUploadPart>>, { type: 'file' }>;

async function readDocumentUpload(
  part: FilePart,
  upload?: { storage: DocumentStorage; key: string },
) {
  const hash = createHash('sha256');
  const chunks: Buffer[] = [];
  let size = 0;
  let complete = false;
  let readError: AppError | undefined;

  async function* read() {
    try {
      for await (const chunk of part.file as AsyncIterable<Buffer>) {
        size += chunk.length;
        if (size > maxBytes) throw uploadTooLarge(maxBytes);
        hash.update(chunk);
        if (upload) chunks.push(chunk);
        yield chunk;
      }
      if (part.file.truncated) throw uploadTooLarge(maxBytes);
      complete = true;
    } catch (error) {
      readError = error instanceof AppError ? error : badUploadPart('file');
      throw readError;
    }
  }

  if (upload) {
    const body = Readable.from(read(), { objectMode: false });
    try {
      await upload.storage.put({ key: upload.key, body }, objectStorageTimeout());
      if (!complete) throw new Error('객체 저장소가 파일을 다 받지 않았습니다.');
    } catch {
      throw readError ?? new AppError('SERVER_BUSY');
    } finally {
      body.destroy();
      if (!complete) part.file.resume();
    }
  } else {
    // 처음 결과가 있으면 같은 파일인지 비교할 해시만 계산합니다.
    await Readable.from(read(), { objectMode: false }).forEach(() => undefined);
  }
  return { size, sha256: Uint8Array.from(hash.digest()), chunks };
}

async function writeDiskCopy(
  upload: { storage: DocumentStorage; key: string },
  diskCopy: DocumentDiskCopy | undefined,
  req: FastifyRequest,
) {
  if (!diskCopy) {
    req.log.warn('작성 문서의 디스크 사본 저장소가 연결되지 않았습니다.');
    return;
  }
  try {
    const signal = objectStorageTimeout();
    const body = await upload.storage.get(upload.key, signal);
    try {
      await diskCopy.put(upload.key, body, signal);
    } finally {
      body.destroy();
    }
  } catch {
    // 커밋은 이미 성공했습니다. 저장소 오류 원문이나 객체 키는 남기지 않습니다.
    req.log.warn('작성 문서의 디스크 사본을 만들지 못했습니다.');
  }
}

function documentMetaError(schema: TObject, value: unknown): AppError {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return badUploadPart('meta');
  const unknown = Object.keys(value).find((key) => !Object.hasOwn(schema.properties, key));
  const missing = schema.required?.find((key: string) => !Object.hasOwn(value, key));
  if (unknown || missing) {
    return new AppError('VALIDATION_FAILED', {
      fields: [{ field: unknown ?? missing!, reason: unknown ? 'unknown_field' : 'required' }],
    });
  }
  return badUploadPart('meta');
}

type SaveTarget = { caseId: string } | { documentId: string };

export async function receiveDocumentSave(
  req: FastifyRequest,
  db: PrismaClient,
  target: SaveTarget,
  storage: DocumentStorage | undefined,
  diskCopy: DocumentDiskCopy | undefined,
) {
  const creating = 'caseId' in target;
  const initialInfo = saveRequestOf(req, creating ? 'document_create' : 'document_update');
  const existing = await lookupSaveRequest(db, initialInfo);
  const { meta, parts } = creating
    ? await openMultipart(req, CreateMeta, maxBytes, (value) =>
        documentMetaError(CreateMeta, value),
      )
    : await openMultipart(req, UpdateMeta, maxBytes, (value) =>
        documentMetaError(UpdateMeta, value),
      );
  const input = normalizeDocumentInput(meta);
  const part = await nextUploadPart(parts, maxBytes);
  if (part ? part.type !== 'file' || part.fieldname !== 'file' : creating) {
    if (part?.type === 'file') part.file.resume();
    throw badUploadPart('file');
  }

  let upload: { storage: DocumentStorage; key: string } | undefined;
  let keep = false;
  try {
    let file: DocumentFile | undefined;
    let fileHash = '';
    if (part?.type === 'file') {
      if (!existing) {
        if (!storage) {
          part.file.resume();
          throw new AppError('SERVER_BUSY');
        }
        upload = { storage, key: 'documents/' + randomUUID() };
      }
      const bytes = await readDocumentUpload(part, upload);
      fileHash = Buffer.from(bytes.sha256).toString('hex');
      const extra = await nextUploadPart(parts, maxBytes);
      if (extra?.type === 'file') extra.file.resume();
      if (extra) throw badUploadPart('file');
      if (upload) {
        file = {
          fileKey: upload.key,
          fileFormat: await documentFormat(Buffer.concat(bytes.chunks, bytes.size)),
          fileSize: bytes.size,
          fileSha256: bytes.sha256,
        };
      }
    }

    const info = {
      ...initialInfo,
      bodySha256: requestHash(req.method, saveRequestPath(req), {
        meta,
        fileSha256: fileHash,
      }),
    };
    if (existing) return replaySavedResult(existing, info);

    const context = { sessionId: req.account!.sessionId, client: clientOf(req), info };
    let outcome;
    try {
      if (creating && 'id' in input && file) {
        outcome = await createDocument(db, context, target.caseId, input, file);
        keep = !outcome.replayed;
      } else if ('documentId' in target && 'version' in input) {
        const updated = await updateDocument(db, context, target.documentId, input, file);
        outcome = updated.outcome;
        keep = updated.usesUpload;
      } else {
        throw badUploadPart('file');
      }
    } catch (error) {
      if (upload && !(error instanceof AppError)) {
        // 커밋 여부가 모호하면 사용 중이거나 이미 놓인 새 파일을 지우지 않습니다.
        keep = await documentUsesFile(db, upload.key).catch(() => true);
      }
      throw error;
    }
    if (keep && upload) await writeDiskCopy(upload, diskCopy, req);
    return outcome;
  } finally {
    if (!keep && upload) {
      try {
        await upload.storage.remove(upload.key, objectStorageTimeout());
      } catch {
        req.log.warn('작성 문서의 미사용 객체를 바로 지우지 못했습니다.');
      }
    }
  }
}
