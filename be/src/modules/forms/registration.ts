import { randomUUID } from 'node:crypto';
import { prismaConstraint } from '../../lib/db-errors.js';
import { AppError } from '../../lib/errors.js';
import { objectStorageTimeout, type ObjectStorage } from '../../lib/object-storage.js';
import { formatKst } from '../../lib/save-info.js';
import { requestHash, runSave, type SaveRequestInfo } from '../../lib/tx.js';
import type { PrismaClient } from '../../plugins/db.js';
import * as repo from './repo.js';
import { FormCreated, type FormMetaInput } from './schemas.js';
import { adminSaveAudit, normalizeName } from './service.js';

export type FormFileFormat = 'hwp' | 'hwpx';

export function normalizeFormMeta(raw: FormMetaInput): FormMetaInput {
  return {
    ...raw,
    id: raw.id.toLowerCase(),
    name: normalizeName(raw.name, 'name', 20),
    editionLabel: normalizeName(raw.editionLabel, 'editionLabel', 30),
  };
}

export function formFileSaveInfo(
  info: SaveRequestInfo,
  rawMeta: FormMetaInput,
  sha256: Uint8Array,
): SaveRequestInfo {
  return {
    ...info,
    bodySha256: requestHash('POST', '/api/v1/forms', {
      meta: rawMeta,
      fileSha256: Buffer.from(sha256).toString('hex'),
    }),
  };
}

export async function registerForm(
  db: PrismaClient,
  storage: ObjectStorage | undefined,
  info: SaveRequestInfo,
  meta: FormMetaInput,
  file: {
    path: string;
    size: number;
    sha256: Uint8Array<ArrayBuffer>;
    format: FormFileFormat;
    pageCount: number;
  },
) {
  if (!storage) throw new AppError('SERVER_BUSY');
  const fileKey = `forms/${randomUUID()}.${file.format}`;
  let keep = false;
  try {
    try {
      await storage.put(
        {
          key: fileKey,
          path: file.path,
          size: file.size,
          contentType: file.format === 'hwp' ? 'application/x-hwp' : 'application/hwp+zip',
        },
        objectStorageTimeout(),
      );
    } catch {
      throw new AppError('SERVER_BUSY');
    }

    try {
      const result = await runSave<typeof FormCreated>(db, info, async (tx) => {
        const audit = await adminSaveAudit(tx, info.accountId);
        const existingForm = await repo.sameFormFile(tx, file.sha256);
        if (existingForm) throw new AppError('DUPLICATE_VALUE', { field: 'file', existingForm });
        if (await repo.sameFormName(tx, meta.name))
          throw new AppError('DUPLICATE_VALUE', { field: 'name' });
        await repo.insertForm(
          tx,
          {
            ...meta,
            groupCode: meta.groupCode ?? null,
            fileKey,
            fileFormat: file.format,
            fileSize: file.size,
            fileSha256: file.sha256,
            pageCount: file.pageCount,
          },
          audit,
        );
        return {
          status: 201,
          schema: FormCreated,
          targetId: meta.id,
          body: {
            id: meta.id,
            version: 1,
            status: 'setup',
            fileFormat: file.format,
            pageCount: file.pageCount,
            savedAt: formatKst(audit.lastSavedAt),
            savedByName: audit.lastSavedByName,
          },
        };
      });
      keep = !result.replayed;
      return result;
    } catch (error) {
      const constraint = prismaConstraint(error);
      if (constraint?.code === 'P2002') {
        if (constraint.constraint === 'forms_live_name_key')
          throw new AppError('DUPLICATE_VALUE', { field: 'name' });
        if (constraint.constraint === 'forms_live_file_sha256_key') {
          const existingForm = await repo.sameFormFile(db, file.sha256);
          throw new AppError('DUPLICATE_VALUE', {
            field: 'file',
            ...(existingForm && { existingForm }),
          });
        }
      }
      if (!(error instanceof AppError)) {
        // 커밋 응답을 잃었을 수 있습니다. DB에서 사용 중인 파일은 지우지 않습니다.
        keep = await repo.storedFormKey(db, meta.id).then(
          (row) => row?.fileKey === fileKey,
          () => true,
        );
      }
      throw error;
    }
  } finally {
    if (!keep) {
      try {
        await storage.remove(fileKey, objectStorageTimeout());
      } catch {
        info.log.warn(
          { requestId: info.requestId },
          '등록에 쓰인 객체를 바로 삭제하지 못했습니다.',
        );
      }
    }
  }
}
