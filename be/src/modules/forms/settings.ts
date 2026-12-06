// 공용 폼 설정(S-53) C9~C12, C14. 근거: API 04 6절, DB 설계 03 3~4절, FS-04-02.
// C13(가상값 PDF)은 check-pdf.ts에 있습니다.
import { isFieldRef } from '@wccm/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../lib/errors.js';
import { objectStorageTimeout, type ObjectStorage } from '../../lib/object-storage.js';
import { formatKst } from '../../lib/save-info.js';
import { runSave, runTx, type SaveRequestInfo, type Tx } from '../../lib/tx.js';
import type { PrismaClient } from '../../plugins/db.js';
import { multiline } from '../cases/input.js';
import { adminSaveAudit, normalizeName } from './service.js';
import * as repo from './repo.js';
import {
  REQUIRED_CHECK_KINDS,
  ChecksRecorded,
  SettingsApplied,
  SettingsSaved,
  type BasisInput,
  type CheckKind,
  type FormFieldInput,
  type FormStatusValue,
  type RecordChecksInput,
  type SaveSettingsInput,
} from './schemas.js';

/** 값의 출처(DB 설계 03 4절의 표). 앱 코드의 고정 값과 같습니다. */
const SOURCE_KEYS = new Set([
  'p.name',
  'p.phone',
  'p.addr',
  'p.job',
  'p.rrn',
  'p.birth',
  'c.name',
  'c.dx',
  'common',
  'w.by',
  'w.y',
  'w.m',
  'w.d',
]);
const FIXED_TEXT_MAX = 500;

function invalid(field: string, reason: string): never {
  throw new AppError('VALIDATION_FAILED', { fields: [{ field, reason }] });
}

function statusOf(form: {
  isSuspended: boolean;
  appliedRevisionId: string | null;
}): FormStatusValue {
  if (form.isSuspended) return 'suspended';
  return form.appliedRevisionId ? 'active' : 'setup';
}

export function fileFormatOf(value: string): 'hwp' | 'hwpx' {
  if (value === 'hwp' || value === 'hwpx') return value;
  throw new Error('저장된 양식 파일 종류가 올바르지 않습니다.');
}

function checksOf(row: repo.RevisionRow) {
  const at = (value: Date | null) => (value ? formatKst(value) : null);
  return {
    preview: at(row.checkPreviewAt),
    hwp: at(row.checkHwpAt),
    pdf: at(row.checkPdfAt),
    print: at(row.checkPrintAt),
  };
}

export function fieldOut(row: repo.FieldRow): FormFieldInput {
  return {
    fieldRef: row.fieldRef,
    label: row.fieldLabel,
    pageNo: row.pageNo,
    sortOrder: row.sortOrder,
    mode: row.mode as FormFieldInput['mode'],
    sourceKey: row.sourceKey,
    commonItemId: row.commonItemId,
    fixedText: row.fixedText,
    defaultChecked: row.defaultChecked,
  };
}

// ── C9 ──

export async function formFile(db: PrismaClient, storage: ObjectStorage | undefined, id: string) {
  const form = await repo.liveFormFile(db, id);
  if (!form) throw new AppError('TARGET_DELETED', { target: 'form' });
  // 저장소가 없거나 읽기에 실패하면 일반 서버 오류입니다(2026-11-19 지휘 결정 Q6).
  if (!storage) throw new Error('공용 양식 객체 저장소가 연결되지 않았습니다.');
  const bytes = await storage.get(form.fileKey, objectStorageTimeout());
  const format = fileFormatOf(form.fileFormat);
  return { bytes, contentType: format === 'hwp' ? 'application/x-hwp' : 'application/hwp+zip' };
}

// ── C10 ──

export async function formSettings(db: PrismaClient, id: string, log: FastifyBaseLogger) {
  // 판 번호, 버전, 칸이 서로 맞게 한 시점으로 읽습니다(basis가 fields와 어긋나지 않게). BR-DI-16(Read Committed)의
  // 읽기 일관성 예외입니다(2026-11-19 지휘 결정 R6). 읽기만 하므로 직렬화 실패가 나지 않고 락도 잡지 않습니다.
  const read = await runTx(db, (tx) => repo.readSettings(tx, id), {
    log,
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
  if (!read) throw new AppError('TARGET_DELETED', { target: 'form' });
  const { form, fields, undecided, commonItems } = read;
  const applied = form.appliedRevision;
  const draft = form.draftRevision;
  return {
    form: {
      id: form.id,
      name: form.name,
      editionLabel: form.editionLabel,
      group: form.group,
      fileFormat: fileFormatOf(form.fileFormat),
      pageCount: form.pageCount,
      status: statusOf(form),
    },
    applied: applied?.appliedAt
      ? {
          revisionNo: applied.revisionNo,
          appliedAt: formatKst(applied.appliedAt),
          // 적용(C14)이 판의 저장 기록에 적용한 사람을 남기고, 적용한 판은 그 뒤 바뀌지 않습니다.
          appliedByName: applied.lastSavedByName,
        }
      : null,
    draft: draft
      ? {
          revisionId: draft.id,
          revisionNo: draft.revisionNo,
          version: draft.version,
          savedAt: formatKst(draft.lastSavedAt),
          savedByName: draft.lastSavedByName,
          checks: checksOf(draft),
          undecidedCount: undecided,
        }
      : null,
    basis: {
      appliedRevisionId: form.appliedRevisionId,
      draftRevisionId: form.draftRevisionId,
      draftVersion: draft?.version ?? null,
    },
    fields: fields.map(fieldOut),
    commonItems,
  };
}

// ── basis 비교(API 04 6절) ──

const sameId = (a: string | null, b: string | null) =>
  (a?.toLowerCase() ?? null) === (b?.toLowerCase() ?? null);

/**
 * 양식 행을 잠근 뒤(또는 C13은 읽은 뒤) 화면의 기준과 지금 값을 비교합니다. 셋 중 하나라도 다르면 VERSION_CONFLICT이고,
 * 고치는 중인 판의 버전과 저장자, 저장 시각을 넣습니다. 고치는 중인 판이 없으면 적용한 판의 값을 넣습니다.
 */
export async function compareBasis(
  db: Tx,
  form: { appliedRevisionId: string | null; draftRevisionId: string | null },
  basis: BasisInput,
): Promise<repo.RevisionRow | null> {
  const draft = form.draftRevisionId ? await repo.revision(db, form.draftRevisionId) : null;
  const same =
    sameId(basis.appliedRevisionId, form.appliedRevisionId) &&
    sameId(basis.draftRevisionId, form.draftRevisionId) &&
    basis.draftVersion === (draft?.version ?? null);
  if (same) return draft;
  const latest =
    draft ?? (form.appliedRevisionId ? await repo.revision(db, form.appliedRevisionId) : null);
  throw new AppError(
    'VERSION_CONFLICT',
    latest
      ? {
          latestVersion: latest.version,
          savedByName: latest.lastSavedByName,
          savedAt: formatKst(latest.lastSavedAt),
        }
      : {},
  );
}

/** 대조, 가상값 PDF, 적용은 고치는 중인 판에만 합니다. 화면이 먼저 저장하게 합니다(API 04 C12). */
export function requireDraft(draft: repo.RevisionRow | null): repo.RevisionRow {
  if (!draft) invalid('basis.draftRevisionId', 'required');
  return draft;
}

async function lockedForm(tx: Tx, id: string) {
  const form = await repo.lockFormForNoKeyUpdate(tx, id);
  if (!form) throw new AppError('TARGET_DELETED', { target: 'form' });
  return form;
}

// ── C11 ──

function modeMatches(field: FormFieldInput): boolean {
  const { mode, sourceKey, commonItemId, fixedText, defaultChecked } = field;
  switch (mode) {
    case null:
      return true;
    case 'value':
      return (
        fixedText === null &&
        defaultChecked === null &&
        (sourceKey === 'common') === (commonItemId !== null)
      );
    case 'fixed':
      return sourceKey === null && commonItemId === null && defaultChecked === null;
    case 'check':
      return sourceKey === null && commonItemId === null && fixedText === null;
    case 'manual':
      return (
        sourceKey === null && commonItemId === null && fixedText === null && defaultChecked === null
      );
  }
}

/** 칸 설정 입력 검사(API 04 C11). DB 없이 할 수 있는 것만 합니다. */
export function normalizeFields(fields: FormFieldInput[]): repo.FieldRow[] {
  const refs = new Set<string>();
  return fields.map((field, index) => {
    const at = (name: string) => `fields[${index}].${name}`;
    if (!isFieldRef(field.fieldRef)) invalid(at('fieldRef'), 'field_ref_invalid');
    if (refs.has(field.fieldRef)) invalid(at('fieldRef'), 'duplicate_field');
    refs.add(field.fieldRef);
    const label = normalizeName(field.label, at('label'), 50);
    if (field.sourceKey !== null && !SOURCE_KEYS.has(field.sourceKey)) {
      invalid(at('sourceKey'), 'source_invalid');
    }
    // 고정 내용만 줄바꿈을 받습니다(API 04 3절). 병명 자유 입력과 같은 규칙: \r\n을 \n으로 바꾸고 줄바꿈과 탭만
    // 받으며, 앞뒤 공백을 지운 뒤 셉니다(API 03 2절 글자 수).
    let fixedText = field.fixedText;
    if (fixedText !== null) {
      const errors: Parameters<typeof multiline>[3] = [];
      fixedText = multiline(fixedText, at('fixedText'), FIXED_TEXT_MAX, errors);
      const [first] = errors;
      if (first) invalid(first.field, first.reason);
    }
    if (!modeMatches(field)) invalid(at('mode'), 'mode_mismatch');
    return {
      fieldRef: field.fieldRef,
      fieldLabel: label,
      pageNo: field.pageNo,
      sortOrder: field.sortOrder,
      mode: field.mode,
      sourceKey: field.sourceKey,
      commonItemId: field.commonItemId?.toLowerCase() ?? null,
      fixedText,
      defaultChecked: field.defaultChecked,
    };
  });
}

export function saveSettings(
  db: PrismaClient,
  info: SaveRequestInfo,
  formId: string,
  input: SaveSettingsInput,
) {
  const fields = normalizeFields(input.fields);
  const itemIds = [
    ...new Set(fields.flatMap((f) => (f.commonItemId ? [f.commonItemId] : []))),
  ].sort();

  return runSave<typeof SettingsSaved>(db, info, async (tx) => {
    const audit = await adminSaveAudit(tx, info.accountId);
    // 락 순서: 계정 → 공통 항목 행(번호 순서) → 양식 행(API 04 3절)
    const items = new Map(
      (await repo.lockCommonItemsForKeyShare(tx, itemIds)).map((item) => [item.id, item]),
    );
    const form = await lockedForm(tx, formId);
    const draft = await compareBasis(tx, form, input.basis);
    for (const [index, field] of fields.entries()) {
      if (field.pageNo < 1 || field.pageNo > form.pageCount) {
        invalid(`fields[${index}].pageNo`, 'page_invalid');
      }
      if (field.commonItemId) {
        const item = items.get(field.commonItemId);
        if (!item || item.deleted) invalid(`fields[${index}].commonItemId`, 'item_deleted');
        // 기본 날짜는 C2와 같은 이유 코드입니다. 작성 날짜는 출처 w.y, w.m, w.d로 넣습니다(지휘 결정 R3-6).
        if (item.kind === 'date') invalid(`fields[${index}].commonItemId`, 'date_item');
      }
    }
    // 고치는 중인 판이 없으면 적용한 판 대신 새 판을 만듭니다. 칸은 입력 전체로 바꾸므로 따로 복사하지 않습니다.
    const revisionId = draft?.id ?? (await repo.createDraft(tx, formId, audit));
    await repo.replaceFields(tx, revisionId, fields);
    const saved = await repo.touchDraftAfterSave(tx, revisionId, audit);
    return {
      status: 200,
      schema: SettingsSaved,
      targetId: formId,
      body: {
        id: revisionId,
        version: saved.version,
        savedAt: formatKst(saved.lastSavedAt),
        savedByName: saved.lastSavedByName,
        revisionNo: saved.revisionNo,
        undecidedCount: await repo.undecidedCount(tx, revisionId),
      },
    };
  });
}

// ── C12 ──

export function recordSettingsChecks(
  db: PrismaClient,
  info: SaveRequestInfo,
  formId: string,
  input: RecordChecksInput,
) {
  return runSave<typeof ChecksRecorded>(db, info, async (tx) => {
    const audit = await adminSaveAudit(tx, info.accountId);
    const form = await lockedForm(tx, formId);
    const draft = requireDraft(await compareBasis(tx, form, input.basis));
    const undecidedCount = await repo.undecidedCount(tx, draft.id);
    if (undecidedCount > 0) throw new AppError('FORM_NOT_READY', { undecidedCount });
    const saved = await repo.recordChecks(tx, draft.id, input.kinds, audit);
    return {
      status: 200,
      schema: ChecksRecorded,
      targetId: formId,
      body: {
        id: draft.id,
        version: saved.version,
        savedAt: formatKst(saved.lastSavedAt),
        savedByName: saved.lastSavedByName,
        checks: checksOf(saved),
      },
    };
  });
}

// ── C14 ──

export function applySettings(
  db: PrismaClient,
  info: SaveRequestInfo,
  formId: string,
  basis: BasisInput,
) {
  return runSave<typeof SettingsApplied>(db, info, async (tx) => {
    const audit = await adminSaveAudit(tx, info.accountId);
    const form = await lockedForm(tx, formId);
    const draft = requireDraft(await compareBasis(tx, form, basis));
    const checks = checksOf(draft);
    const missingChecks = REQUIRED_CHECK_KINDS.filter((kind: CheckKind) => checks[kind] === null);
    const undecidedCount = await repo.undecidedCount(tx, draft.id);
    if (missingChecks.length > 0 || undecidedCount > 0) {
      throw new AppError('FORM_NOT_READY', { missingChecks, undecidedCount });
    }
    // 적용 조건 트리거(form_revisions_apply_ready)가 같은 조건을 한 번 더 막습니다.
    const applied = await repo.applyDraft(tx, formId, draft.id, audit);
    return {
      status: 200,
      schema: SettingsApplied,
      targetId: formId,
      body: {
        revisionNo: applied.revisionNo,
        appliedAt: formatKst(audit.lastSavedAt),
        appliedByName: audit.lastSavedByName,
        status: statusOf({ isSuspended: form.isSuspended, appliedRevisionId: draft.id }),
      },
    };
  });
}
