// 양식·문서 API 7절 C15~C19. 작업에 남기는 값은 시작할 때의 정의와 판 번호입니다.
import { birthDateFromRrn } from '@wccm/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Prisma } from '../../generated/prisma/client.js';
import { writeAccessLog, type AccessAction, type ClientInfo } from '../../lib/access-log.js';
import { AppError } from '../../lib/errors.js';
import { objectStorageTimeout, type ObjectStorage } from '../../lib/object-storage.js';
import type { PatientCrypto } from '../../lib/patient-crypto.js';
import { formatKst } from '../../lib/save-info.js';
import { runSave, runTx, type SaveRequestInfo } from '../../lib/tx.js';
import type { PrismaClient } from '../../plugins/db.js';
import type { SessionAccount } from '../../plugins/session.js';
import { lockActiveAccountForKeyShare } from '../accounts/staff-service.js';
import { diagnosisOut } from '../cases/service.js';
import { fieldOut, fileFormatOf } from '../forms/settings.js';
import * as repo from './repo.js';
import { JobStarted, type StartJobInput } from './schemas.js';

export function documentDb(app: { prisma: PrismaClient }): PrismaClient {
  return app.prisma;
}

const korean = new Intl.Collator('ko-KR');

export interface JobReader {
  account: SessionAccount;
  client: ClientInfo;
  log: FastifyBaseLogger;
}

function targetDeleted() {
  return new AppError('TARGET_DELETED', { target: 'case' });
}

function invalid(field: string, reason: string) {
  return new AppError('VALIDATION_FAILED', { fields: [{ field, reason }] });
}

export async function selectableForms(db: PrismaClient) {
  const rows = await repo.listSelectableForms(db);
  rows.sort(
    (a, b) =>
      (a.group?.sortOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.group?.sortOrder ?? Number.MAX_SAFE_INTEGER) ||
      korean.compare(a.name, b.name) ||
      a.id.localeCompare(b.id),
  );
  return {
    items: rows.map(({ id, name, editionLabel, pageCount, group }) => ({
      id,
      name,
      editionLabel,
      pageCount,
      group: group && { code: group.code, label: group.label },
    })),
  };
}

export function startJob(
  db: PrismaClient,
  info: SaveRequestInfo,
  sessionId: string,
  client: ClientInfo,
  caseId: string,
  input: StartJobInput,
) {
  // 다른 대소문자로 보낸 UUID도 같은 양식입니다. 입력 검사는 트랜잭션 전에 합니다.
  const ids = input.formIds.map((id) => id.toLowerCase());
  if (new Set(ids).size !== ids.length) throw invalid('formIds', 'invalid_value');

  return runSave(db, info, async (tx) => {
    const actor = await lockActiveAccountForKeyShare(tx, info.accountId);
    await repo.lockCommonItemListForShare(tx);
    const target = await repo.findJobCase(tx, caseId);
    if (!target) throw targetDeleted();

    const available = await repo.availableRevisions(tx, ids);
    const revisions = new Map(available.map((form) => [form.id, form.appliedRevisionId]));
    const unavailable = input.formIds.filter((id) => !revisions.get(id.toLowerCase()));
    if (unavailable.length) throw new AppError('FORM_UNAVAILABLE', { formIds: unavailable });

    const items = await repo.currentJobItems(tx);
    const job = await repo.insertJob(
      tx,
      {
        id: input.id,
        caseId: target.id,
        sessionId,
        startedBy: actor.id,
        startedAt: new Date(),
      },
      available.map(({ id, appliedRevisionId }) => {
        if (!appliedRevisionId) throw new Error('고른 양식의 적용한 판이 없습니다.');
        return { formId: id, revisionId: appliedRevisionId };
      }),
      items.map(({ id, name, sortOrder }) => ({ commonItemId: id, name, sortOrder })),
    );
    await writeAccessLog(tx, client, {
      accountId: actor.id,
      accountName: actor.loginName,
      action: 'create',
      requestCode: 'C16',
      result: 'ok',
      patientIds: [target.patientId],
      caseId: target.id,
    });
    return {
      status: 201,
      schema: JobStarted,
      body: { id: job.id, startedAt: formatKst(job.startedAt) },
      targetId: job.id,
    };
  });
}

export async function recordRead(
  db: PrismaClient,
  reader: JobReader,
  requestCode: 'C17' | 'C19' | 'C20' | 'C21' | 'C22' | 'C23' | 'C27',
  caseId: string,
  patientId: string,
  documentId?: string,
  action: AccessAction = 'view',
): Promise<void> {
  try {
    await runTx(
      db,
      (tx) =>
        writeAccessLog(tx, reader.client, {
          accountId: reader.account.id,
          accountName: reader.account.loginName,
          action,
          requestCode,
          result: 'ok',
          patientIds: [patientId],
          caseId,
          documentId: documentId ?? null,
        }),
      { log: reader.log },
    );
  } catch {
    throw new AppError('SERVER_BUSY');
  }
}

export async function readJob(
  db: PrismaClient,
  crypto: PatientCrypto,
  reader: JobReader,
  jobId: string,
) {
  const now = new Date();
  // Prisma는 관계를 여러 쿼리로 읽습니다. 작업의 양식·항목과 사건 값은 한 시점에서 읽습니다.
  const { job, target, date } = await runTx(
    db,
    async (tx) => {
      const { id, sessionId } = reader.account;
      const job = await repo.findJobValues(tx, jobId, id, sessionId);
      if (!job) throw new AppError('JOB_ENDED');
      const target = await repo.findJobCaseValues(tx, job.caseId, id);
      if (!target) throw targetDeleted();
      const date = await repo.findDateItem(tx);
      if (!date) throw new Error('기본 날짜 항목이 없습니다.');
      return { job, target, date };
    },
    { log: reader.log, isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  const response = {
    forms: job.forms.map(({ formId, revisionId, form, revision }) => ({
      formId,
      revisionId,
      name: form.name,
      editionLabel: form.editionLabel,
      fileFormat: fileFormatOf(form.fileFormat),
      pageCount: form.pageCount,
      fields: revision.fields.map(fieldOut),
    })),
    commonItems: job.items.map(({ commonItemId, name, sortOrder }) => ({
      id: commonItemId,
      name,
      sortOrder,
    })),
    dateItemId: date.id,
    ...documentFillValues(target, crypto, reader.account, now),
    writer: { authorDefault: job.starter.baseName, writeDateDefault: formatKst(now).slice(0, 10) },
  };
  await recordRead(db, reader, 'C17', target.id, target.patient.id);
  return response;
}

export async function readJobFile(
  db: PrismaClient,
  storage: ObjectStorage | undefined,
  actor: SessionAccount,
  jobId: string,
  formId: string,
) {
  const form = await repo.findJobFile(db, jobId, actor.id, actor.sessionId, formId);
  if (!form) throw new AppError('JOB_ENDED');
  if (form.fileKey === null || form.fileFormat === null || form.name === null) {
    throw invalid('formId', 'invalid_value');
  }
  const format = fileFormatOf(form.fileFormat);
  try {
    if (!storage) throw new Error('공용 양식 객체 저장소가 연결되지 않았습니다.');
    const bytes = await storage.get(form.fileKey, objectStorageTimeout());
    return {
      bytes,
      contentType: format === 'hwp' ? 'application/x-hwp' : 'application/hwp+zip',
      filename: form.name + '.' + format,
    };
  } catch {
    // 저장소 오류의 원문에 객체 키가 들어갈 수 있습니다(API 04 3절 N6).
    throw new AppError('SERVER_ERROR');
  }
}

export async function readLastCommonValues(db: PrismaClient, reader: JobReader, caseId: string) {
  const row = await repo.findLastCommonValues(db, caseId);
  if (!row) throw targetDeleted();
  await recordRead(db, reader, 'C19', row.id, row.patientId);
  if (row.savedAt === null || row.savedByName === null) return { items: null };
  return { savedByName: row.savedByName, savedAt: formatKst(row.savedAt), items: row.items };
}

export function documentFillValues(
  target: NonNullable<Awaited<ReturnType<typeof repo.findJobCaseValues>>>,
  crypto: PatientCrypto,
  account: SessionAccount,
  now = new Date(),
) {
  const patient = target.patient;
  const rrn = crypto.decrypt(patient.rrnCiphertext);
  return {
    patient: {
      name: patient.name,
      phone: patient.phone,
      phoneCountry: patient.phoneCountry,
      address: patient.address,
      occupation: patient.occupation,
      rrn,
      birthDate: birthDateFromRrn(rrn, now),
      canAccessRrn: account.role === 'admin' || patient.cases.length > 0,
    },
    case: { name: target.name, diagnoses: target.diagnoses.map(diagnosisOut) },
  };
}
