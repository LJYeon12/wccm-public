import { hasControlChars } from '@wccm/shared';
import { AppError } from '../../lib/errors.js';
import { formatKst } from '../../lib/save-info.js';
import { runSave, type SaveRequestInfo, type Tx } from '../../lib/tx.js';
import type { PrismaClient } from '../../plugins/db.js';
import { lockActiveAdminForKeyShare } from '../accounts/staff-service.js';
import * as repo from './repo.js';
import {
  CommonItemDeleted,
  CommonItemsSaved,
  FormState,
  type FormStatusValue,
  type SaveCommonItemsInput,
} from './schemas.js';

const korean = new Intl.Collator('ko');

export function formDb(app: { prisma: PrismaClient }): PrismaClient {
  return app.prisma;
}

function invalid(field: string, reason: string): never {
  throw new AppError('VALIDATION_FAILED', { fields: [{ field, reason }] });
}

export function normalizeName(raw: string, field: string, max: number): string {
  if (hasControlChars(raw)) invalid(field, 'invalid_char');
  const name = raw.trim();
  if (!name) invalid(field, 'required');
  if (Array.from(name).length > max) invalid(field, 'too_long');
  return name;
}

export async function adminSaveAudit(tx: Tx, accountId: string): Promise<repo.SaveAudit> {
  const account = await lockActiveAdminForKeyShare(tx, accountId);
  return { lastSavedBy: account.id, lastSavedByName: account.loginName, lastSavedAt: new Date() };
}

export async function commonItemList(db: PrismaClient) {
  const rows = await repo.readCommonItems(db);
  const date = rows.find((row) => row.kind === 'date');
  if (!date) throw new Error('공통 항목 목록이나 기본 날짜 항목이 없습니다.');
  return {
    version: date.version,
    savedAt: formatKst(date.savedAt),
    savedByName: date.savedByName,
    dateItem: { id: date.id, name: date.name },
    items: rows
      .filter((row) => row.kind === 'text')
      .map(({ id, name, sortOrder, linkedForms }) => ({
        id,
        name,
        sortOrder,
        linkedForms,
      })),
  };
}

export function saveCommonItems(
  db: PrismaClient,
  info: SaveRequestInfo,
  input: SaveCommonItemsInput,
) {
  const ids = new Set<string>();
  const items = input.items.map((item, index) => {
    const id = item.id.toLowerCase();
    if (ids.has(id)) invalid(`items[${index}].id`, 'invalid_value');
    ids.add(id);
    return { id, name: normalizeName(item.name, `items[${index}].name`, 10), sortOrder: index + 1 };
  });

  return runSave(db, info, async (tx) => {
    const audit = await adminSaveAudit(tx, info.accountId);
    const list = await repo.lockCommonListForUpdate(tx);
    if (list.version !== input.version) {
      throw new AppError('VERSION_CONFLICT', {
        latestVersion: list.version,
        savedAt: formatKst(list.lastSavedAt),
        savedByName: list.lastSavedByName,
      });
    }
    const current = await repo.commonItemKeys(tx);
    const byId = new Map(current.map((item) => [item.id, item]));
    for (const [index, item] of items.entries()) {
      const previous = byId.get(item.id);
      if (previous?.kind === 'date') invalid(`items[${index}].id`, 'date_item');
      if (previous?.deleted) invalid(`items[${index}].id`, 'invalid_value');
    }
    if (current.some((item) => item.kind === 'text' && !item.deleted && !ids.has(item.id))) {
      invalid('items', 'missing_item');
    }

    const used = new Set(current.filter((item) => item.kind === 'date').map((item) => item.key));
    const keys = await repo.commonNameKeys(
      tx,
      items.map((item) => item.name),
    );
    for (const [index, key] of keys.entries()) {
      if (used.has(key)) throw new AppError('DUPLICATE_VALUE', { field: `items[${index}].name` });
      used.add(key);
    }
    for (const item of current) if (!item.deleted) used.add(item.key);

    // 이름 두 개를 맞바꿀 때 부분 고유 색인에 중간 단계가 걸리지 않게 합니다(C2).
    let nextTemporary = 0;
    for (const [index, item] of items.entries()) {
      const previous = byId.get(item.id);
      if (!previous || previous.key === keys[index]) continue;
      let temporary;
      do temporary = `~${(nextTemporary++).toString(36)}`;
      while (used.has(temporary));
      used.add(temporary);
      await repo.moveCommonItemName(tx, item.id, temporary);
    }
    for (const item of items) {
      if (byId.has(item.id)) {
        await repo.updateCommonItem(tx, item.id, {
          name: item.name,
          sortOrder: item.sortOrder,
          ...audit,
        });
      } else {
        await repo.insertCommonItem(tx, { ...item, ...audit });
      }
    }
    const updated = await repo.bumpCommonList(tx, audit);
    return {
      status: 200,
      schema: CommonItemsSaved,
      body: {
        version: updated.version,
        savedAt: formatKst(updated.lastSavedAt),
        savedByName: updated.lastSavedByName,
      },
    };
  });
}

export function removeCommonItem(db: PrismaClient, info: SaveRequestInfo, id: string) {
  return runSave(db, info, async (tx) => {
    const audit = await adminSaveAudit(tx, info.accountId);
    const list = await repo.lockCommonListForUpdate(tx);
    const item = await repo.lockCommonItemForUpdate(tx, id);
    if (!item) throw new AppError('TARGET_DELETED', { target: 'common_item' });
    if (item.kind === 'date') invalid('itemId', 'date_item');
    const forms = await repo.linkedForms(tx, id);
    if (forms.length > 0) throw new AppError('COMMON_ITEM_LINKED', { forms });
    await repo.deleteCommonItem(tx, id, audit);
    const updated = await repo.bumpCommonList(tx, audit);
    return {
      status: 200,
      schema: CommonItemDeleted,
      targetId: id,
      body: { previousListVersion: list.version, listVersion: updated.version },
    };
  });
}

function statusOf(form: {
  isSuspended: boolean;
  appliedRevisionId: string | null;
}): FormStatusValue {
  if (form.isSuspended) return 'suspended';
  return form.appliedRevisionId ? 'active' : 'setup';
}

export async function formList(db: PrismaClient) {
  const rows = await repo.readForms(db);
  rows.sort(
    (a, b) =>
      (a.group?.sortOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.group?.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
      korean.compare(a.name, b.name) ||
      a.id.localeCompare(b.id),
  );
  return {
    items: rows.map((row) => {
      const status = statusOf(row);
      // 설정 저장(C11, C12)은 양식 행이 아니라 고치는 중인 판에 기록합니다. 목록에는 둘 중 늦은 저장을 보입니다
      // (2026-11-19 지휘 결정 R7, 양식 행에 쓰기를 더하지 않음).
      const draft = row.draftRevision;
      const latest = draft && draft.lastSavedAt > row.lastSavedAt ? draft : row;
      return {
        id: row.id,
        name: row.name,
        editionLabel: row.editionLabel,
        fileFormat: storedFileFormat(row.fileFormat),
        pageCount: row.pageCount,
        group: row.group && { code: row.group.code, label: row.group.label },
        status,
        hasPendingDraft: status === 'active' && row.draftRevisionId !== null,
        savedAt: formatKst(latest.lastSavedAt),
        savedByName: latest.lastSavedByName,
      };
    }),
  };
}

function storedFileFormat(value: string): 'hwp' | 'hwpx' {
  if (value === 'hwp' || value === 'hwpx') return value;
  throw new Error('저장된 양식 파일 종류가 올바르지 않습니다.');
}

export function changeFormState(
  db: PrismaClient,
  info: SaveRequestInfo,
  id: string,
  expected?: FormStatusValue,
) {
  return runSave(db, info, async (tx) => {
    const audit = await adminSaveAudit(tx, info.accountId);
    const form = await repo.lockFormForNoKeyUpdate(tx, id);
    if (!form) throw new AppError('TARGET_DELETED', { target: 'form' });
    if (!expected) {
      await repo.updateFormState(tx, id, { ...audit, deletedAt: audit.lastSavedAt });
      return { status: 204, targetId: id };
    }
    const current = statusOf(form);
    if (current !== expected)
      throw new AppError('FORM_STATE_CHANGED', { current: { status: current } });
    const updated = await repo.updateFormState(tx, id, {
      ...audit,
      isSuspended: expected !== 'suspended',
    });
    return { status: 200, schema: FormState, targetId: id, body: { status: statusOf(updated) } };
  });
}
