import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import type { Tx } from '../../lib/tx.js';
import { fieldSelect } from '../forms/repo.js';

// C15와 C16은 새 작성에 쓸 수 있는 양식을 같은 조건으로 고릅니다(API 04 7절).
const selectableForm = {
  deletedAt: null,
  isSuspended: false,
  appliedRevisionId: { not: null },
} as const;

export function listSelectableForms(db: PrismaClient) {
  return db.form.findMany({
    where: selectableForm,
    select: {
      id: true,
      name: true,
      editionLabel: true,
      pageCount: true,
      group: { select: { code: true, label: true, sortOrder: true } },
    },
  });
}

export async function lockCommonItemListForShare(tx: Tx): Promise<void> {
  const [list] = await tx.$queryRaw<{ id: number }[]>`
    SELECT id FROM common_item_list WHERE id = 1 FOR SHARE`;
  if (!list) throw new Error('공통 항목 목록이 없습니다.');
}

export function findJobCase(db: Tx, id: string) {
  return db.case.findUnique({ where: { id }, select: { id: true, patientId: true } });
}

export function availableRevisions(tx: Tx, ids: string[]) {
  return tx.form.findMany({
    where: { ...selectableForm, id: { in: ids } },
    select: { id: true, appliedRevisionId: true },
  });
}

export function currentJobItems(tx: Tx) {
  return tx.commonItem.findMany({
    where: { deletedAt: null, kind: 'text' },
    select: { id: true, name: true, sortOrder: true },
  });
}

export function insertJob(
  tx: Tx,
  job: { id: string; caseId: string; sessionId: string; startedBy: string; startedAt: Date },
  forms: { formId: string; revisionId: string }[],
  items: { commonItemId: string; name: string; sortOrder: number }[],
) {
  return tx.documentJob.create({
    data: {
      ...job,
      forms: { createMany: { data: forms } },
      items: { createMany: { data: items } },
    },
    select: { id: true, startedAt: true },
  });
}

/** C17은 작업 소유자와 로그인 세션을 함께 확인합니다(API 04 7절). */
export function findJobValues(tx: Tx, id: string, startedBy: string, sessionId: string) {
  return tx.documentJob.findFirst({
    where: { id, startedBy, sessionId },
    select: {
      caseId: true,
      starter: { select: { baseName: true } },
      forms: {
        orderBy: { formId: 'asc' },
        select: {
          formId: true,
          revisionId: true,
          form: { select: { name: true, editionLabel: true, fileFormat: true, pageCount: true } },
          revision: {
            select: {
              fields: {
                orderBy: [{ pageNo: 'asc' }, { sortOrder: 'asc' }, { fieldRef: 'asc' }],
                select: fieldSelect,
              },
            },
          },
        },
      },
      items: {
        orderBy: [{ sortOrder: 'asc' }, { commonItemId: 'asc' }],
        select: { commonItemId: true, name: true, sortOrder: true },
      },
    },
  });
}

export function findJobCaseValues(tx: Tx, id: string, accountId: string) {
  return tx.case.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      patient: {
        select: {
          id: true,
          name: true,
          phone: true,
          phoneCountry: true,
          address: true,
          occupation: true,
          rrnCiphertext: true,
          cases: {
            where: { assigneeId: accountId },
            take: 1,
            select: { id: true },
          },
        },
      },
      diagnoses: {
        orderBy: { position: 'asc' },
        select: { majorCode: true, subCode: true, freeText: true },
      },
    },
  });
}

export function findDateItem(tx: Tx) {
  return tx.commonItem.findFirst({ where: { kind: 'date' }, select: { id: true } });
}

/** C18은 중지·삭제 표시를 읽지 않습니다. 작업에 든 양식만 한 조회에서 가립니다. */
export async function findJobFile(
  db: PrismaClient,
  jobId: string,
  startedBy: string,
  sessionId: string,
  formId: string,
) {
  const [row] = await db.$queryRaw<
    { name: string | null; fileKey: string | null; fileFormat: string | null }[]
  >`
    SELECT f.name, f.file_key AS "fileKey", f.file_format AS "fileFormat"
      FROM document_jobs j
      LEFT JOIN document_job_forms jf ON jf.job_id = j.id AND jf.form_id = ${formId}::uuid
      LEFT JOIN forms f ON f.id = jf.form_id
     WHERE j.id = ${jobId}::uuid AND j.started_by = ${startedBy}::uuid AND j.session_id = ${sessionId}::uuid`;
  return row;
}

/** C19은 저장자, 시각과 항목을 한 조회에서 읽어 같은 저장 세트를 돌려줍니다. */
export async function findLastCommonValues(db: PrismaClient, caseId: string) {
  const [row] = await db.$queryRaw<
    {
      id: string;
      patientId: string;
      savedByName: string | null;
      savedAt: Date | null;
      items: { commonItemId: string; value: string }[];
    }[]
  >`
    SELECT c.id, c.patient_id AS "patientId", v.saved_by_name AS "savedByName", v.saved_at AS "savedAt",
           COALESCE(items.values, '[]'::jsonb) AS items
      FROM cases c
      LEFT JOIN case_last_common_values v ON v.case_id = c.id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('commonItemId', i.common_item_id, 'value', i.value)
                         ORDER BY ci.sort_order, ci.id) AS values
          FROM case_last_common_value_items i
          JOIN common_items ci ON ci.id = i.common_item_id AND ci.kind = 'text' AND ci.deleted_at IS NULL
         WHERE i.case_id = v.case_id
      ) items ON true
     WHERE c.id = ${caseId}::uuid`;
  return row;
}

// C20~C26 작성 문서
const listSelect = {
  id: true,
  name: true,
  form: { select: { id: true, name: true, editionLabel: true } },
  createdAt: true,
} satisfies Prisma.DocumentSelect;

const documentSelect = {
  ...listSelect,
  caseId: true,
  case: { select: { patientId: true } },
  formRevisionId: true,
  fileFormat: true,
  fileSize: true,
  version: true,
  lastSavedAt: true,
  lastSavedByName: true,
} satisfies Prisma.DocumentSelect;

const valueOrder = [
  { sortOrder: 'asc' },
  { commonItemId: 'asc' },
] satisfies Prisma.DocumentCommonValueOrderByWithRelationInput[];

export function listCaseDocuments(tx: Tx, id: string) {
  return tx.case.findUnique({
    where: { id },
    select: {
      patientId: true,
      documents: { orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: listSelect },
    },
  });
}

export function findDocument(tx: Tx, id: string) {
  return tx.document.findUnique({ where: { id }, select: documentSelect });
}

/** C22·C27은 뽑을 버전과 객체 번호를 같은 조회에서 얻습니다. */
export function findDocumentFiles(db: Tx, ids: string[]) {
  return db.document.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      caseId: true,
      case: { select: { name: true, patientId: true } },
      name: true,
      fileFormat: true,
      fileKey: true,
      fileSize: true,
      version: true,
      lastSavedAt: true,
      lastSavedByName: true,
    },
  });
}

export function findEditValues(tx: Tx, id: string) {
  return tx.document.findUnique({
    where: { id },
    select: {
      ...documentSelect,
      authorValue: true,
      writeDate: true,
      formRevision: {
        select: {
          fields: {
            orderBy: [{ pageNo: 'asc' }, { sortOrder: 'asc' }, { fieldRef: 'asc' }],
            select: fieldSelect,
          },
        },
      },
      commonValues: {
        orderBy: valueOrder,
        select: {
          commonItemId: true,
          itemName: true,
          sortOrder: true,
          value: true,
          commonItem: { select: { deletedAt: true } },
        },
      },
    },
  });
}

export function findDocumentCase(tx: Tx, id: string) {
  return tx.document.findUnique({ where: { id }, select: { caseId: true } });
}

export async function lockCaseForNoKeyUpdate(tx: Tx, caseId: string) {
  const [row] = await tx.$queryRaw<{ id: string; patientId: string }[]>`
    SELECT id, patient_id AS "patientId"
      FROM cases WHERE id = ${caseId}::uuid FOR NO KEY UPDATE`;
  return row;
}

// C3이 같은 행을 먼저 잠그므로 C24·C25는 이 락을 사건 락보다 앞에서 잡습니다.
export function lockCommonItemsForKeyShare(tx: Tx, ids: string[]) {
  if (ids.length === 0) return [];
  return tx.$queryRaw<{ id: string; deletedAt: Date | null }[]>`
    SELECT id, deleted_at AS "deletedAt" FROM common_items
      WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR KEY SHARE`;
}

export async function lockSaveJobForKeyShare(
  tx: Tx,
  job: { id: string; caseId: string; accountId: string; sessionId: string },
) {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM document_jobs
      WHERE id = ${job.id}::uuid AND case_id = ${job.caseId}::uuid
        AND started_by = ${job.accountId}::uuid AND session_id = ${job.sessionId}::uuid
      FOR KEY SHARE`;
  if (!row) return null;
  return tx.documentJob.findUnique({
    where: { id: row.id },
    select: {
      id: true,
      forms: { select: { formId: true, revisionId: true } },
      items: { select: { commonItemId: true, name: true, sortOrder: true } },
    },
  });
}

export function wasDocumentDeleted(tx: Tx, id: string) {
  return tx.deletedId.findUnique({ where: { id }, select: { id: true } });
}

export function insertDocument(tx: Tx, data: Prisma.DocumentUncheckedCreateInput) {
  return tx.document.create({ data });
}

export function findDocumentForSave(tx: Tx, id: string) {
  return tx.document.findUnique({
    where: { id },
    select: {
      id: true,
      version: true,
      lastSavedAt: true,
      lastSavedByName: true,
      createdJobId: true,
      name: true,
      authorValue: true,
      writeDate: true,
      fileSha256: true,
      commonValues: {
        select: { commonItemId: true, itemName: true, sortOrder: true, value: true },
      },
    },
  });
}

export function updateDocument(
  tx: Tx,
  id: string,
  version: number,
  data: Prisma.DocumentUncheckedUpdateManyInput,
) {
  return tx.document.updateMany({ where: { id, version }, data });
}

export async function replaceDocumentValues(
  tx: Tx,
  documentId: string,
  values: Omit<Prisma.DocumentCommonValueCreateManyInput, 'documentId'>[],
) {
  await tx.documentCommonValue.deleteMany({ where: { documentId } });
  if (values.length) {
    await tx.documentCommonValue.createMany({
      data: values.map((value) => ({ documentId, ...value })),
    });
  }
}

export async function replaceLastValues(
  tx: Tx,
  data: Prisma.CaseLastCommonValueUncheckedCreateInput,
  values: Omit<Prisma.CaseLastCommonValueItemCreateManyInput, 'caseId'>[],
) {
  const { caseId } = data;
  await tx.caseLastCommonValue.upsert({ where: { caseId }, create: data, update: data });
  await tx.caseLastCommonValueItem.deleteMany({ where: { caseId } });
  if (values.length) {
    await tx.caseLastCommonValueItem.createMany({
      data: values.map((value) => ({ caseId, ...value })),
    });
  }
}

export function touchCase(tx: Tx, id: string, lastChangedAt: Date) {
  return tx.case.update({ where: { id }, data: { lastChangedAt }, select: { id: true } });
}

export function deleteDocument(tx: Tx, id: string) {
  // DB 트리거가 지운 번호와 놓은 파일을 같은 트랜잭션에 남깁니다.
  return tx.document.delete({ where: { id }, select: { id: true } });
}

export async function documentUsesFile(db: PrismaClient, fileKey: string) {
  // 커밋 뒤 다른 저장이나 삭제가 먼저 끝났다면 놓은 파일 기록에서 찾습니다.
  if (await db.document.findFirst({ where: { fileKey }, select: { id: true } })) return true;
  return (
    (await db.releasedFile.findUnique({ where: { fileKey }, select: { fileKey: true } })) !== null
  );
}
