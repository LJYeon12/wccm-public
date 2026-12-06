import type { PrismaClient } from '../../plugins/db.js';
import type { PatientCrypto } from '../../lib/patient-crypto.js';
import { AppError } from '../../lib/errors.js';
import { prismaConstraint } from '../../lib/db-errors.js';
import { formatKst, saveConfirmation } from '../../lib/save-info.js';
import { runSave, runTx, type SaveRequestInfo } from '../../lib/tx.js';
import type { FastifyBaseLogger } from 'fastify';
import type { AppInstance } from '../../app.js';
import { writeAccessLog, type ClientInfo, type AccessLogEntry } from '../../lib/access-log.js';
import {
  findPatientByHmac,
  insertPatient,
  lockPatientCreator,
  findPatientDetail,
  findPatientRrn,
  searchPatientRows,
  lockPatientForNoKeyUpdate,
  lockAssignedCaseForShare,
  updatePatientRow,
} from './repo.js';
import {
  maskRrn,
  normalizePatient,
  normalizePatientUpdate,
  normalizeRrn,
  normalizeSearch,
} from './input.js';
import type { CreatePatientInput, UpdatePatientInput } from './schemas.js';

export interface PatientDeps {
  prisma: PrismaClient;
  crypto: PatientCrypto;
}
export function patientDeps(app: AppInstance): PatientDeps {
  return { prisma: app.prisma, crypto: app.patientCrypto };
}

type Reader = { id: string; loginName: string; role: string };
async function recordRead(
  deps: PatientDeps,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
  entry: Pick<AccessLogEntry, 'action' | 'requestCode' | 'result' | 'patientIds'>,
) {
  try {
    await runTx(
      deps.prisma,
      (tx) => writeAccessLog(tx, client, { ...entry, accountId: me.id, accountName: me.loginName }),
      { log },
    );
  } catch {
    throw new AppError('SERVER_BUSY');
  }
}
export async function searchPatients(
  deps: PatientDeps,
  raw: { query: string; page: number },
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const query = normalizeSearch(raw.query);
  const { rows, total, aggregates } = await searchPatientRows(deps.prisma, query, raw.page);
  const items = rows.map((row) => {
    const groups = aggregates.filter((group) => group.patientId === row.id);
    const dates = groups.flatMap((group) =>
      group._max.createdAt ? [group._max.createdAt.getTime()] : [],
    );
    return {
      id: row.id,
      name: row.name,
      phone: row.phone,
      rrnMasked: maskRrn(row.rrnHead7),
      inProgressCaseCount: groups.find((group) => group.status === 'in_progress')?._count._all ?? 0,
      latestCaseDate: dates.length ? formatKst(new Date(Math.max(...dates))).slice(0, 10) : null,
    };
  });
  await recordRead(deps, me, client, log, {
    action: 'search',
    requestCode: 'B3',
    result: 'ok',
    patientIds: rows.map((row) => row.id),
  });
  return { items, total, page: raw.page, pageSize: 20 as const, matchKind: query.kind };
}
export async function readPatient(
  deps: PatientDeps,
  id: string,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const row = await findPatientDetail(deps.prisma, id, me.id);
  if (!row) throw new AppError('TARGET_DELETED', { target: 'patient' });
  await recordRead(deps, me, client, log, {
    action: 'view',
    requestCode: 'B6',
    result: 'ok',
    patientIds: [row.id],
  });
  return {
    ...saveConfirmation(row),
    name: row.name,
    phone: row.phone,
    phoneCountry: row.phoneCountry,
    address: row.address,
    occupation: row.occupation,
    rrnMasked: maskRrn(row.rrnHead7),
    canAccessRrn: me.role === 'admin' || row.cases.length > 0,
  };
}
export async function revealPatientRrn(
  deps: PatientDeps,
  id: string,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const row = await findPatientDetail(deps.prisma, id, me.id);
  if (!row) throw new AppError('TARGET_DELETED', { target: 'patient' });
  const allowed = me.role === 'admin' || row.cases.length > 0;
  if (!allowed) {
    await recordRead(deps, me, client, log, {
      action: 'reveal_rrn',
      requestCode: 'B7',
      result: 'RRN_ACCESS_DENIED',
      patientIds: [row.id],
    });
    throw new AppError('RRN_ACCESS_DENIED');
  }
  const encrypted = await findPatientRrn(deps.prisma, row.id);
  if (!encrypted) throw new AppError('TARGET_DELETED', { target: 'patient' });
  const rrn = deps.crypto.decrypt(encrypted.rrnCiphertext);
  await recordRead(deps, me, client, log, {
    action: 'reveal_rrn',
    requestCode: 'B7',
    result: 'ok',
    patientIds: [row.id],
  });
  return { rrn };
}
export async function checkRrn(
  deps: PatientDeps,
  raw: string,
  me: { id: string; loginName: string },
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const rrn = normalizeRrn(raw);
  const existing = await findPatientByHmac(deps.prisma, deps.crypto.compare(rrn));
  try {
    await runTx(
      deps.prisma,
      (tx) =>
        writeAccessLog(tx, client, {
          accountId: me.id,
          accountName: me.loginName,
          action: 'view',
          requestCode: 'B4',
          result: 'ok',
          patientIds: existing ? [existing.id] : [],
        }),
      { log },
    );
  } catch {
    throw new AppError('SERVER_BUSY');
  }
  return existing
    ? { duplicate: true as const, existingPatient: existing }
    : { duplicate: false as const };
}
function duplicate(existingPatient: { id: string; name: string }): never {
  throw new AppError('DUPLICATE_VALUE', { field: 'rrn', existingPatient });
}
export async function updatePatient(
  deps: PatientDeps,
  id: string,
  raw: UpdatePatientInput,
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  const { rrn, ...input } = normalizePatientUpdate(raw);
  const rrnChange =
    rrn === undefined
      ? undefined
      : {
          rrnHmac: deps.crypto.compare(rrn),
          rrnCiphertext: deps.crypto.encrypt(rrn),
          rrnHead7: rrn.slice(0, 7),
        };
  try {
    const outcome = await runSave(deps.prisma, info, async (tx) => {
      const me = await lockPatientCreator(tx, info.accountId);
      if (!me || me.status !== 'active')
        throw new AppError('SESSION_ENDED', { reason: 'account_suspended' });
      const current = await lockPatientForNoKeyUpdate(tx, id);
      if (!current) throw new AppError('TARGET_DELETED', { target: 'patient' });
      if (
        rrnChange &&
        me.role !== 'admin' &&
        !(await lockAssignedCaseForShare(tx, current.id, me.id))
      )
        throw new AppError('RRN_ACCESS_DENIED');
      if (current.version !== raw.version)
        throw new AppError('VERSION_CONFLICT', {
          latestVersion: current.version,
          savedByName: current.lastSavedByName,
          savedAt: formatKst(current.lastSavedAt),
        });
      if (rrnChange) {
        const existing = await findPatientByHmac(tx, rrnChange.rrnHmac);
        if (existing && existing.id !== current.id) duplicate(existing);
      }
      // 환자 락을 잡은 뒤 버전을 확인했으므로 삭제·다른 저장이 이 갱신 사이에 끼어들 수 없습니다.
      const row = await updatePatientRow(tx, current.id, {
        ...input,
        ...rrnChange,
        version: { increment: 1 },
        lastSavedBy: me.id,
        lastSavedByName: me.loginName,
        lastSavedAt: new Date(),
      });
      await writeAccessLog(tx, client, {
        accountId: me.id,
        accountName: me.loginName,
        action: 'update',
        requestCode: 'B8',
        result: 'ok',
        patientIds: [row.id],
      });
      return { status: 200, body: saveConfirmation(row), targetId: row.id };
    });
    // 연락처는 동일 요청 본문에서 재구성합니다. 요청 결과에는 저장 확인 정보만 남깁니다.
    return {
      ...outcome,
      body: { ...(outcome.body as object), phone: input.phone, phoneCountry: input.phoneCountry },
    };
  } catch (err) {
    if (rrnChange && prismaConstraint(err)?.constraint === 'patients_rrn_hmac_key') {
      const existing = await findPatientByHmac(deps.prisma, rrnChange.rrnHmac);
      if (existing) duplicate(existing);
    }
    throw err;
  }
}
export async function createPatient(
  deps: PatientDeps,
  raw: CreatePatientInput,
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  const { rrn, ...input } = normalizePatient(raw);
  const rrnHmac = deps.crypto.compare(rrn);
  const rrnCiphertext = deps.crypto.encrypt(rrn);
  try {
    const outcome = await runSave(deps.prisma, info, async (tx) => {
      const me = await lockPatientCreator(tx, info.accountId);
      if (!me || me.status !== 'active')
        throw new AppError('SESSION_ENDED', { reason: 'account_suspended' });
      const existing = await findPatientByHmac(tx, rrnHmac);
      if (existing) duplicate(existing);
      const now = new Date();
      const row = await insertPatient(tx, {
        ...input,
        rrnHmac,
        rrnCiphertext,
        rrnHead7: rrn.slice(0, 7),
        createdBy: me.id,
        createdAt: now,
        lastSavedBy: me.id,
        lastSavedByName: me.loginName,
        lastSavedAt: now,
      });
      await writeAccessLog(tx, client, {
        accountId: me.id,
        accountName: me.loginName,
        action: 'create',
        requestCode: 'B5',
        result: 'ok',
        patientIds: [row.id],
      });
      return { status: 201, body: saveConfirmation(row), targetId: row.id };
    });
    // 연락처는 응답에만 붙입니다. 저장 요청 기록에 민감값을 넣지 않습니다(API 9절).
    return {
      ...outcome,
      body: {
        ...(outcome.body as object),
        phone: input.phone,
        phoneCountry: input.phoneCountry,
        rrnMasked: maskRrn(rrn),
      },
    };
  } catch (err) {
    if (prismaConstraint(err)?.constraint === 'patients_rrn_hmac_key') {
      const existing = await findPatientByHmac(deps.prisma, rrnHmac);
      if (existing) duplicate(existing);
    }
    throw err;
  }
}
