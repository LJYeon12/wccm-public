import type { PrismaClient } from '../../plugins/db.js';
import type { Tx } from '../../lib/tx.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { normalizeSearch } from './input.js';

export function findPatientDetail(db: PrismaClient, id: string, accountId: string) {
  return db.patient.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      phone: true,
      phoneCountry: true,
      address: true,
      occupation: true,
      rrnHead7: true,
      version: true,
      lastSavedAt: true,
      lastSavedByName: true,
      cases: { where: { assigneeId: accountId }, select: { id: true }, take: 1 },
    },
  });
}
export function findPatientRrn(db: PrismaClient, id: string) {
  return db.patient.findUnique({ where: { id }, select: { rrnCiphertext: true } });
}
export async function searchPatientRows(
  db: PrismaClient,
  query: ReturnType<typeof normalizeSearch>,
  page: number,
) {
  // B3: LIKE의 와일드카드는 글자 그대로 찾습니다. 값은 SQL에 이어 붙이지 않습니다.
  const pattern = `%${query.value.replace(/[!%_]/g, '!$&')}%`;
  const where =
    query.kind === 'name'
      ? Prisma.sql`name_compact LIKE ${pattern} ESCAPE '!'`
      : query.kind === 'phone_last4'
        ? Prisma.sql`phone_last4 = ${query.value}`
        : Prisma.sql`birth6 = ${query.value}`;
  const counts = await db.$queryRaw<{ total: bigint }[]>(
    Prisma.sql`SELECT count(*) AS total FROM patients WHERE ${where}`,
  );
  const total = Number(counts[0]!.total);
  if (page > Math.ceil(total / 20)) return { rows: [], total, aggregates: [] };
  const rows = await db.$queryRaw<
    { id: string; name: string; phone: string; rrnHead7: string }[]
  >(Prisma.sql`
    SELECT id, name, phone, rrn_head7 AS "rrnHead7" FROM patients WHERE ${where}
    ORDER BY name, id LIMIT 20 OFFSET ${(page - 1) * 20}`);
  const aggregates = rows.length
    ? await db.case.groupBy({
        by: ['patientId', 'status'],
        where: { patientId: { in: rows.map((row) => row.id) } },
        _count: { _all: true },
        _max: { createdAt: true },
      })
    : [];
  return { rows, total, aggregates };
}

export function findPatientByHmac(db: PrismaClient | Tx, rrnHmac: Uint8Array<ArrayBuffer>) {
  return db.patient.findUnique({ where: { rrnHmac }, select: { id: true, name: true } });
}
export function insertPatient(tx: Tx, data: Prisma.PatientUncheckedCreateInput) {
  return tx.patient.create({ data });
}
// 모든 업무 저장의 본인 계정 잠금(BR-DI-09). 다른 영역의 저장소를 부르지 않습니다.
export async function lockPatientCreator(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<
    { id: string; status: string; role: string; loginName: string }[]
  >`
    SELECT id, status, role, login_name AS "loginName" FROM staff_accounts WHERE id = ${id}::uuid FOR KEY SHARE`;
  return rows[0];
}

export async function lockPatientForNoKeyUpdate(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<
    { id: string; version: number; lastSavedAt: Date; lastSavedByName: string }[]
  >`
    SELECT id, version, last_saved_at AS "lastSavedAt", last_saved_by_name AS "lastSavedByName"
    FROM patients WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  return rows[0];
}
export async function lockAssignedCaseForShare(tx: Tx, patientId: string, accountId: string) {
  // B8: 완료 여부와 관계없이 현재 담당인 사건 하나면 됩니다. 인계·삭제와 경합하면 락 뒤 조건을 다시 확인합니다.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM cases WHERE patient_id = ${patientId}::uuid AND assignee_id = ${accountId}::uuid
    ORDER BY id LIMIT 1 FOR SHARE`;
  return rows.length > 0;
}
export function updatePatientRow(tx: Tx, id: string, data: Prisma.PatientUncheckedUpdateInput) {
  return tx.patient.update({
    where: { id },
    data,
    select: { id: true, version: true, lastSavedAt: true, lastSavedByName: true },
  });
}
