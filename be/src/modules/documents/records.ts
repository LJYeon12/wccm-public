import { hasControlChars } from '@wccm/shared';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { writeAccessLog, type ClientInfo } from '../../lib/access-log.js';
import { AppError } from '../../lib/errors.js';
import type { PatientCrypto } from '../../lib/patient-crypto.js';
import { formatKst, saveConfirmation } from '../../lib/save-info.js';
import { runSave, runTx, type SaveRequestInfo, type Tx } from '../../lib/tx.js';
import { lockActiveAccountForKeyShare } from '../accounts/staff-service.js';
import { fieldOut, fileFormatOf } from '../forms/settings.js';
import { normalizeName } from '../forms/service.js';
import * as repo from './repo.js';
import {
  DocumentCreated,
  DocumentSaved,
  type CreateDocumentInput,
  type UpdateDocumentInput,
} from './schemas.js';
import { documentFillValues, recordRead, type JobReader } from './service.js';

type SaveInput = CreateDocumentInput | UpdateDocumentInput;
type LockedCase = NonNullable<Awaited<ReturnType<typeof repo.lockCaseForNoKeyUpdate>>>;
type SaveJob = NonNullable<Awaited<ReturnType<typeof repo.lockSaveJobForKeyShare>>>;
type SavedDocument = NonNullable<Awaited<ReturnType<typeof repo.findDocumentForSave>>>;
type CommonDefinition = SaveJob['items'][number];

export interface DocumentFile {
  fileKey: string;
  fileFormat: 'hwp' | 'hwpx';
  fileSize: number;
  fileSha256: Uint8Array<ArrayBuffer>;
}

function missing(target: 'case' | 'document'): never {
  throw new AppError('TARGET_DELETED', { target });
}

function invalid(field: string, reason: string): never {
  throw new AppError('VALIDATION_FAILED', { fields: [{ field, reason }] });
}

type CaseDocument = NonNullable<
  Awaited<ReturnType<typeof repo.listCaseDocuments>>
>['documents'][number];

function listed(row: CaseDocument) {
  return {
    id: row.id,
    name: row.name,
    form: row.form,
    createdDate: formatKst(row.createdAt).slice(0, 10),
  };
}

function documentOut(row: NonNullable<Awaited<ReturnType<typeof repo.findDocument>>>) {
  return {
    ...saveConfirmation(row),
    ...listed(row),
    caseId: row.caseId,
    revisionId: row.formRevisionId,
    fileFormat: fileFormatOf(row.fileFormat),
    fileSize: row.fileSize,
  };
}

export async function listDocuments(db: PrismaClient, reader: JobReader, caseId: string) {
  const row = await runTx(db, (tx) => repo.listCaseDocuments(tx, caseId), {
    log: reader.log,
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
  if (!row) missing('case');
  await recordRead(db, reader, 'C20', caseId, row.patientId);
  return { items: row.documents.map(listed) };
}

export async function readDocument(db: PrismaClient, reader: JobReader, documentId: string) {
  const row = await runTx(db, (tx) => repo.findDocument(tx, documentId), {
    log: reader.log,
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
  if (!row) missing('document');
  await recordRead(db, reader, 'C21', row.caseId, row.case.patientId, row.id);
  return documentOut(row);
}

export async function readDocumentEditValues(
  db: PrismaClient,
  crypto: PatientCrypto,
  reader: JobReader,
  documentId: string,
) {
  const { row, target } = await runTx(
    db,
    async (tx) => {
      const row = await repo.findEditValues(tx, documentId);
      if (!row) missing('document');
      const target = await repo.findJobCaseValues(tx, row.caseId, reader.account.id);
      if (!target) missing('document');
      return { row, target };
    },
    {
      log: reader.log,
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    },
  );
  const values = {
    document: documentOut(row),
    fields: row.formRevision.fields.map(fieldOut),
    commonValues: row.commonValues.map(
      ({ commonItemId, itemName, sortOrder, value, commonItem }) => ({
        commonItemId,
        name: itemName,
        sortOrder,
        value,
        deleted: commonItem.deletedAt !== null,
      }),
    ),
    writer: {
      authorValue: row.authorValue ?? '',
      writeDate: row.writeDate.toISOString().slice(0, 10),
    },
    ...documentFillValues(target, crypto, reader.account),
  };
  await recordRead(db, reader, 'C23', row.caseId, row.case.patientId, row.id);
  return values;
}

export function normalizeDocumentInput<T extends SaveInput>(raw: T): T {
  if (raw.name.includes('\t')) invalid('name', 'invalid_char');
  const name = normalizeName(raw.name, 'name', 30);
  if (hasControlChars(raw.authorValue)) invalid('authorValue', 'invalid_char');
  const authorValue = raw.authorValue.trim();
  if ([...authorValue].length > 50) invalid('authorValue', 'too_long');

  const writeDate = raw.writeDate.trim();
  if (!writeDate) invalid('writeDate', 'required');
  const date = new Date(writeDate + 'T00:00:00Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(writeDate) ||
    writeDate.startsWith('0000') ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== writeDate
  ) {
    invalid('writeDate', 'date');
  }

  const seen = new Set<string>();
  const commonValues = raw.commonValues.map(({ commonItemId, value }) => {
    const id = commonItemId.toLowerCase();
    if (seen.has(id)) invalid('commonValues', 'item_duplicate');
    seen.add(id);
    if (hasControlChars(value)) invalid('commonValues', 'item_invalid');
    const text = value.trim();
    if ([...text].length > 100) invalid('commonValues', 'too_long');
    return { commonItemId: id, value: text };
  });
  return {
    ...raw,
    name,
    authorValue,
    writeDate,
    commonValues,
    ...(raw.jobId && { jobId: raw.jobId.toLowerCase() }),
  };
}

function snapshotValues(input: SaveInput, definitions: CommonDefinition[]) {
  const required = new Map(definitions.map((item) => [item.commonItemId, item]));
  const values = input.commonValues.map(({ commonItemId, value }) => {
    const item = required.get(commonItemId);
    if (!item) invalid('commonValues', 'item_invalid');
    required.delete(commonItemId);
    return { commonItemId, itemName: item.name, sortOrder: item.sortOrder, value };
  });
  if (required.size) invalid('commonValues', 'item_missing');
  return values;
}

async function lockedDocumentCase(tx: Tx, documentId: string) {
  const link = await repo.findDocumentCase(tx, documentId);
  if (!link) missing('document');
  const target = await repo.lockCaseForNoKeyUpdate(tx, link.caseId);
  if (!target) missing('case');
  return target;
}

function conflict(row: SavedDocument): never {
  throw new AppError('VERSION_CONFLICT', {
    latestVersion: row.version,
    savedByName: row.lastSavedByName,
    savedAt: formatKst(row.lastSavedAt),
  });
}

type SaveActor = { id: string; loginName: string };

function recordWrite(
  tx: Tx,
  client: ClientInfo,
  actor: SaveActor,
  target: LockedCase,
  documentId: string,
  requestCode: 'C24' | 'C25' | 'C26',
) {
  const actions = { C24: 'create', C25: 'update', C26: 'delete' } as const;
  return writeAccessLog(tx, client, {
    accountId: actor.id,
    accountName: actor.loginName,
    action: actions[requestCode],
    requestCode,
    result: 'ok',
    patientIds: [target.patientId],
    caseId: target.id,
    documentId,
  });
}

function replaceJobValues(
  tx: Tx,
  job: SaveJob,
  caseId: string,
  actor: SaveActor,
  now: Date,
  values: ReturnType<typeof snapshotValues>,
  liveIds: Set<string>,
) {
  const jobIds = new Set(job.items.map((item) => item.commonItemId));
  const items = values
    .filter(({ commonItemId }) => liveIds.has(commonItemId) && jobIds.has(commonItemId))
    .map(({ commonItemId, value }) => ({ commonItemId, value }));
  return repo.replaceLastValues(
    tx,
    {
      caseId,
      jobId: job.id,
      savedBy: actor.id,
      savedByName: actor.loginName,
      savedAt: now,
    },
    items,
  );
}

type SaveContext = { client: ClientInfo; sessionId: string; info: SaveRequestInfo };

export function createDocument(
  db: PrismaClient,
  ctx: SaveContext,
  caseId: string,
  input: CreateDocumentInput,
  file: DocumentFile,
) {
  return runSave<typeof DocumentCreated>(db, ctx.info, async (tx) => {
    const actor = await lockActiveAccountForKeyShare(tx, ctx.info.accountId);
    const liveIds = await lockCommonValues(tx, input);
    const target = await repo.lockCaseForNoKeyUpdate(tx, caseId);
    if (!target) missing('case');
    const id = input.id.toLowerCase();
    if (await repo.wasDocumentDeleted(tx, id)) missing('document');
    const formId = input.formId.toLowerCase();
    const job = await repo.lockSaveJobForKeyShare(tx, {
      id: input.jobId,
      caseId: target.id,
      accountId: actor.id,
      sessionId: ctx.sessionId,
    });
    const form = job?.forms.find((saved) => saved.formId === formId);
    if (!job || !form) throw new AppError('JOB_ENDED');

    const values = snapshotValues(input, job.items);
    const now = new Date();
    const row = await repo.insertDocument(tx, {
      id,
      caseId: target.id,
      formId,
      formRevisionId: form.revisionId,
      createdJobId: job.id,
      name: input.name,
      authorValue: input.authorValue || null,
      writeDate: new Date(input.writeDate),
      ...file,
      commonValues: { createMany: { data: values } },
      createdBy: actor.id,
      createdAt: now,
      lastSavedBy: actor.id,
      lastSavedByName: actor.loginName,
      lastSavedAt: now,
    });
    await repo.touchCase(tx, target.id, now);
    await replaceJobValues(tx, job, target.id, actor, now, values, liveIds);
    await recordWrite(tx, ctx.client, actor, target, id, 'C24');
    return {
      status: 201,
      schema: DocumentCreated,
      targetId: id,
      body: { ...saveConfirmation(row), createdDate: formatKst(row.createdAt).slice(0, 10) },
    };
  });
}

async function lockCommonValues(tx: Tx, input: SaveInput) {
  const rows = await repo.lockCommonItemsForKeyShare(
    tx,
    input.commonValues.map((item) => item.commonItemId),
  );
  return new Set(rows.filter(({ deletedAt }) => deletedAt === null).map(({ id }) => id));
}

export async function updateDocument(
  db: PrismaClient,
  ctx: SaveContext,
  documentId: string,
  input: UpdateDocumentInput,
  file?: DocumentFile,
) {
  let usesUpload = false;
  const outcome = await runSave<typeof DocumentSaved>(db, ctx.info, async (tx) => {
    const actor = await lockActiveAccountForKeyShare(tx, ctx.info.accountId);
    const liveIds = await lockCommonValues(tx, input);
    const target = await lockedDocumentCase(tx, documentId);
    const row = await repo.findDocumentForSave(tx, documentId);
    if (!row) missing('document');
    if (input.version !== row.version) conflict(row);

    const job =
      input.jobId && input.jobId === row.createdJobId
        ? await repo.lockSaveJobForKeyShare(tx, {
            id: input.jobId,
            caseId: target.id,
            accountId: actor.id,
            sessionId: ctx.sessionId,
          })
        : null;
    const definitions = new Map((job?.items ?? []).map((item) => [item.commonItemId, item]));
    for (const { commonItemId, itemName, sortOrder } of row.commonValues) {
      definitions.set(commonItemId, { commonItemId, name: itemName, sortOrder });
    }
    const values = snapshotValues(input, [...definitions.values()]);
    const previousValues = new Map(row.commonValues.map((item) => [item.commonItemId, item.value]));
    const newFile = file && !Buffer.from(file.fileSha256).equals(row.fileSha256) ? file : undefined;
    usesUpload = newFile !== undefined;
    if (
      !newFile &&
      input.name === row.name &&
      input.authorValue === (row.authorValue ?? '') &&
      input.writeDate === row.writeDate.toISOString().slice(0, 10) &&
      values.length === previousValues.size &&
      values.every((item) => previousValues.get(item.commonItemId) === item.value)
    ) {
      await recordWrite(tx, ctx.client, actor, target, row.id, 'C25');
      return {
        status: 200,
        schema: DocumentSaved,
        targetId: row.id,
        body: { ...saveConfirmation(row), unchanged: true },
      };
    }

    const now = new Date();
    const audit = { lastSavedBy: actor.id, lastSavedByName: actor.loginName, lastSavedAt: now };
    const updated = await repo.updateDocument(tx, row.id, row.version, {
      name: input.name,
      authorValue: input.authorValue || null,
      writeDate: new Date(input.writeDate),
      ...newFile,
      ...audit,
      version: { increment: 1 },
    });
    if (updated.count === 0) conflict(row);
    await repo.replaceDocumentValues(tx, row.id, values);
    await repo.touchCase(tx, target.id, now);
    if (job) await replaceJobValues(tx, job, target.id, actor, now, values, liveIds);
    await recordWrite(tx, ctx.client, actor, target, row.id, 'C25');
    return {
      status: 200,
      schema: DocumentSaved,
      targetId: row.id,
      body: saveConfirmation({ id: row.id, version: row.version + 1, ...audit }),
    };
  });
  return { outcome, usesUpload: !outcome.replayed && usesUpload };
}

export function removeDocument(
  db: PrismaClient,
  info: SaveRequestInfo,
  client: ClientInfo,
  documentId: string,
) {
  return runSave(db, info, async (tx) => {
    const actor = await lockActiveAccountForKeyShare(tx, info.accountId);
    const target = await lockedDocumentCase(tx, documentId);
    const row = await repo.findDocumentCase(tx, documentId);
    if (!row) missing('document');
    const deleted = await repo.deleteDocument(tx, documentId);
    await recordWrite(tx, client, actor, target, deleted.id, 'C26');
    return { status: 204, targetId: deleted.id };
  });
}
