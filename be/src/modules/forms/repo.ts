import { Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../plugins/db.js';
import type { Tx } from '../../lib/tx.js';
import type { CheckKind } from './schemas.js';

type LinkedForm = { id: string; name: string };
export interface SaveAudit {
  lastSavedBy: string;
  lastSavedByName: string;
  lastSavedAt: Date;
}

// C1의 목록 버전, 항목, 연결은 한 조회에서 같은 DB 상태를 읽습니다.
export function readCommonItems(db: PrismaClient) {
  return db.$queryRaw<
    {
      version: number;
      savedAt: Date;
      savedByName: string;
      id: string;
      name: string;
      kind: string;
      sortOrder: number;
      linkedForms: LinkedForm[];
    }[]
  >`
    SELECT l.version, l.last_saved_at AS "savedAt", l.last_saved_by_name AS "savedByName",
           i.id, i.name, i.kind, i.sort_order AS "sortOrder",
           COALESCE(links.forms, '[]'::jsonb) AS "linkedForms"
      FROM common_item_list l JOIN common_items i ON i.deleted_at IS NULL
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name) ORDER BY f.name, f.id) AS forms
          FROM forms f
         WHERE f.deleted_at IS NULL AND EXISTS (
           SELECT 1 FROM form_fields ff
            WHERE ff.common_item_id = i.id
              AND ff.revision_id IN (f.applied_revision_id, f.draft_revision_id)
         )
      ) links ON i.kind = 'text'
     WHERE l.id = 1
     ORDER BY i.sort_order, i.id`;
}

export function linkedForms(tx: Tx, itemId: string) {
  return tx.$queryRaw<LinkedForm[]>`
    SELECT f.id, f.name FROM forms f
     WHERE f.deleted_at IS NULL AND EXISTS (
       SELECT 1 FROM form_fields ff
        WHERE ff.common_item_id = ${itemId}::uuid
          AND ff.revision_id IN (f.applied_revision_id, f.draft_revision_id)
     )
     ORDER BY f.name, f.id`;
}

export async function lockCommonListForUpdate(tx: Tx) {
  const [list] = await tx.$queryRaw<
    { version: number; lastSavedAt: Date; lastSavedByName: string }[]
  >`
    SELECT version, last_saved_at AS "lastSavedAt", last_saved_by_name AS "lastSavedByName"
      FROM common_item_list WHERE id = 1 FOR UPDATE`;
  if (!list) throw new Error('공통 항목 목록이 없습니다.');
  return list;
}

export async function lockCommonItemForUpdate(tx: Tx, id: string) {
  const [item] = await tx.$queryRaw<{ kind: string }[]>`
    SELECT kind FROM common_items WHERE id = ${id}::uuid AND deleted_at IS NULL FOR UPDATE`;
  return item;
}

export function commonItemKeys(tx: Tx) {
  return tx.$queryRaw<{ id: string; kind: string; name: string; key: string; deleted: boolean }[]>`
    SELECT id, kind, name, lower(btrim(name)) AS key, deleted_at IS NOT NULL AS deleted
      FROM common_items`;
}

// 비교에는 색인이 사용하는 PostgreSQL의 대소문자 규칙을 적용합니다.
export async function commonNameKeys(tx: Tx, names: string[]) {
  const rows = await tx.$queryRaw<{ key: string }[]>`
    SELECT lower(btrim(name)) AS key
      FROM jsonb_array_elements_text(${JSON.stringify(names)}::jsonb) WITH ORDINALITY AS n(name, ord)
     ORDER BY ord`;
  return rows.map((row) => row.key);
}

export function updateCommonItem(
  tx: Tx,
  id: string,
  data: { name: string; sortOrder: number } & SaveAudit,
) {
  return tx.commonItem.update({ where: { id }, data });
}

export function moveCommonItemName(tx: Tx, id: string, name: string) {
  return tx.commonItem.update({ where: { id }, data: { name } });
}

export function insertCommonItem(
  tx: Tx,
  data: { id: string; name: string; sortOrder: number } & SaveAudit,
) {
  return tx.commonItem.create({ data: { ...data, kind: 'text', createdBy: data.lastSavedBy } });
}

export function bumpCommonList(tx: Tx, audit: SaveAudit) {
  return tx.commonItemList.update({
    where: { id: 1 },
    data: { ...audit, version: { increment: 1 } },
  });
}

export async function deleteCommonItem(tx: Tx, id: string, audit: SaveAudit) {
  await tx.commonItem.update({ where: { id }, data: { ...audit, deletedAt: audit.lastSavedAt } });
  await tx.caseLastCommonValueItem.deleteMany({ where: { commonItemId: id } });
}

export function readForms(db: PrismaClient) {
  return db.form.findMany({
    where: { deletedAt: null },
    select: {
      id: true,
      name: true,
      editionLabel: true,
      fileFormat: true,
      pageCount: true,
      group: { select: { code: true, label: true, sortOrder: true } },
      isSuspended: true,
      appliedRevisionId: true,
      draftRevisionId: true,
      lastSavedAt: true,
      lastSavedByName: true,
      draftRevision: { select: { lastSavedAt: true, lastSavedByName: true } },
    },
  });
}

/** 양식 행 `FOR NO KEY UPDATE`(API 04 3절 락 순서, C6~C8, C11, C12, C14). 삭제 표시한 양식은 없는 것으로 봅니다. */
export async function lockFormForNoKeyUpdate(tx: Tx, id: string) {
  const [form] = await tx.$queryRaw<
    {
      isSuspended: boolean;
      pageCount: number;
      appliedRevisionId: string | null;
      draftRevisionId: string | null;
    }[]
  >`
    SELECT is_suspended AS "isSuspended", page_count AS "pageCount",
           applied_revision_id::text AS "appliedRevisionId", draft_revision_id::text AS "draftRevisionId"
      FROM forms WHERE id = ${id}::uuid AND deleted_at IS NULL FOR NO KEY UPDATE`;
  return form;
}

export function updateFormState(
  tx: Tx,
  id: string,
  data: SaveAudit & { isSuspended?: boolean; deletedAt?: Date },
) {
  return tx.form.update({ where: { id }, data });
}

export function sameFormFile(db: Tx, fileSha256: Uint8Array<ArrayBuffer>) {
  return db.form.findFirst({
    where: { deletedAt: null, fileSha256 },
    select: { id: true, name: true },
  });
}

export function sameFormName(db: Tx, name: string) {
  return db.form.findFirst({ where: { deletedAt: null, name }, select: { id: true } });
}

export async function insertForm(
  tx: Tx,
  form: {
    id: string;
    groupCode: number | null;
    name: string;
    editionLabel: string;
    fileKey: string;
    fileFormat: string;
    fileSize: number;
    fileSha256: Uint8Array<ArrayBuffer>;
    pageCount: number;
  },
  audit: SaveAudit,
) {
  const created = { ...audit, createdBy: audit.lastSavedBy, createdAt: audit.lastSavedAt };
  await tx.form.create({ data: { ...form, ...created } });
  const revision = await tx.formRevision.create({
    data: { formId: form.id, revisionNo: 1, ...created },
    select: { id: true },
  });
  await tx.form.update({ where: { id: form.id }, data: { draftRevisionId: revision.id } });
}

export function storedFormKey(db: PrismaClient, id: string) {
  return db.form.findUnique({ where: { id }, select: { fileKey: true } });
}

// ── 공용 폼 설정 C9~C14 (API 04 6절, DB 설계 03 3~4절) ──

/** 아직 정하지 않은 칸(DB 설계 03 4절). 적용 조건 트리거(form_revisions_check_apply)와 같은 조건입니다. */
const UNDECIDED = Prisma.sql`(f.mode IS NULL
  OR (f.mode = 'value' AND f.source_key IS NULL)
  OR (f.mode = 'fixed' AND coalesce(f.fixed_text, '') = ''))`;

const CHECK_COLUMNS = {
  preview: 'checkPreviewAt',
  hwp: 'checkHwpAt',
  pdf: 'checkPdfAt',
  print: 'checkPrintAt',
} as const satisfies Record<CheckKind, string>;

const revisionSelect = {
  id: true,
  revisionNo: true,
  version: true,
  appliedAt: true,
  checkPreviewAt: true,
  checkHwpAt: true,
  checkPdfAt: true,
  checkPrintAt: true,
  lastSavedAt: true,
  lastSavedByName: true,
} as const;

export type RevisionRow = Prisma.FormRevisionGetPayload<{ select: typeof revisionSelect }>;

export const fieldSelect = {
  fieldRef: true,
  fieldLabel: true,
  pageNo: true,
  sortOrder: true,
  mode: true,
  sourceKey: true,
  commonItemId: true,
  fixedText: true,
  defaultChecked: true,
} as const;

export type FieldRow = Prisma.FormFieldGetPayload<{ select: typeof fieldSelect }>;

/** 삭제하지 않은 양식의 파일 위치(C9). 응답에는 넣지 않습니다(API 04 3절 N6). */
export function liveFormFile(db: PrismaClient, id: string) {
  return db.form.findFirst({
    where: { id, deletedAt: null },
    select: { fileKey: true, fileFormat: true },
  });
}

/** 삭제하지 않은 양식의 두 판 번호(C13). 저장하지 않는 요청이라 락은 잡지 않습니다. */
export function liveFormRevisions(db: PrismaClient, id: string) {
  return db.form.findFirst({
    where: { id, deletedAt: null },
    select: { appliedRevisionId: true, draftRevisionId: true },
  });
}

/** C10: 양식, 두 판, 칸, 공통 항목. 서비스가 RepeatableRead 트랜잭션 안에서 불러 한 시점으로 읽습니다. */
export async function readSettings(tx: Tx, id: string) {
  const form = await tx.form.findFirst({
    where: { id, deletedAt: null },
    select: {
      id: true,
      name: true,
      editionLabel: true,
      fileFormat: true,
      pageCount: true,
      isSuspended: true,
      appliedRevisionId: true,
      draftRevisionId: true,
      group: { select: { code: true, label: true } },
      appliedRevision: { select: revisionSelect },
      draftRevision: { select: revisionSelect },
    },
  });
  if (!form) return undefined;
  const current = form.draftRevisionId ?? form.appliedRevisionId;
  const fields = current ? await revisionFields(tx, current) : [];
  const undecided = form.draftRevisionId ? await undecidedCount(tx, form.draftRevisionId) : 0;
  const commonItems = await tx.commonItem.findMany({
    where: { kind: 'text', deletedAt: null },
    select: { id: true, name: true, sortOrder: true },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  });
  return { form, fields, undecided, commonItems };
}

function revisionFields(db: Tx, revisionId: string): Promise<FieldRow[]> {
  return db.formField.findMany({
    where: { revisionId },
    select: fieldSelect,
    orderBy: [{ pageNo: 'asc' }, { sortOrder: 'asc' }, { fieldRef: 'asc' }],
  });
}

export async function undecidedCount(db: Tx, revisionId: string): Promise<number> {
  const [row] = await db.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM form_fields f WHERE f.revision_id = ${revisionId}::uuid AND ${UNDECIDED}`;
  return row?.n ?? 0;
}

export function revision(db: Tx, id: string): Promise<RevisionRow | null> {
  return db.formRevision.findUnique({ where: { id }, select: revisionSelect });
}

/** 입력에 있는 공통 항목 행 `FOR KEY SHARE`(번호 순서, API 04 3절). 삭제(C3)와 연결이 끼어들지 못합니다. */
export function lockCommonItemsForKeyShare(tx: Tx, ids: string[]) {
  if (ids.length === 0) return Promise.resolve([]);
  return tx.$queryRaw<{ id: string; kind: string; deleted: boolean }[]>`
    SELECT id::text AS id, kind, deleted_at IS NOT NULL AS deleted
      FROM common_items WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR KEY SHARE`;
}

/** 새 고치는 중인 판을 만들고 양식이 가리키게 합니다(DB 설계 03 3절). 칸은 저장 입력으로 채웁니다. */
export async function createDraft(tx: Tx, formId: string, audit: SaveAudit): Promise<string> {
  const [last] = await tx.$queryRaw<{ n: number }[]>`
    SELECT coalesce(max(revision_no), 0)::int AS n FROM form_revisions WHERE form_id = ${formId}::uuid`;
  const created = await tx.formRevision.create({
    data: {
      formId,
      revisionNo: (last?.n ?? 0) + 1,
      ...audit,
      createdBy: audit.lastSavedBy,
      createdAt: audit.lastSavedAt,
    },
    select: { id: true },
  });
  await tx.form.update({ where: { id: formId }, data: { ...audit, draftRevisionId: created.id } });
  return created.id;
}

/** 판의 칸 목록을 입력 전체로 바꿉니다. 새 칸은 더하고 빠진 칸은 뺍니다(C11, 2026-11-09 사용자 결정). */
export async function replaceFields(tx: Tx, revisionId: string, fields: FieldRow[]): Promise<void> {
  await tx.formField.deleteMany({ where: { revisionId } });
  if (fields.length > 0) {
    await tx.formField.createMany({ data: fields.map((field) => ({ ...field, revisionId })) });
  }
}

/** 설정 저장: 대조 기록 네 개를 지우고 판 버전을 1 올립니다(C11). */
export function touchDraftAfterSave(tx: Tx, revisionId: string, audit: SaveAudit) {
  return tx.formRevision.update({
    where: { id: revisionId },
    data: {
      ...audit,
      version: { increment: 1 },
      checkPreviewAt: null,
      checkHwpAt: null,
      checkPdfAt: null,
      checkPrintAt: null,
    },
    select: revisionSelect,
  });
}

/** 대조 완료: 고른 대조의 완료 시각을 적고 판 버전을 1 올립니다(C12). */
export function recordChecks(
  tx: Tx,
  revisionId: string,
  kinds: readonly CheckKind[],
  audit: SaveAudit,
) {
  const checks = Object.fromEntries(kinds.map((kind) => [CHECK_COLUMNS[kind], audit.lastSavedAt]));
  return tx.formRevision.update({
    where: { id: revisionId },
    data: { ...audit, ...checks, version: { increment: 1 } },
    select: revisionSelect,
  });
}

/** 적용: 판에 적용 시각과 사람을 적고, 양식의 적용한 판을 바꾸고 고치는 중인 판을 비웁니다(C14). */
export async function applyDraft(tx: Tx, formId: string, revisionId: string, audit: SaveAudit) {
  const applied = await tx.formRevision.update({
    where: { id: revisionId },
    data: { ...audit, appliedAt: audit.lastSavedAt, appliedBy: audit.lastSavedBy },
    select: revisionSelect,
  });
  await tx.form.update({
    where: { id: formId },
    data: { ...audit, appliedRevisionId: revisionId, draftRevisionId: null },
  });
  return applied;
}
