// 사건 영역의 DB 접근(BR-ST-03). 락이 필요한 SQL은 이 파일에만 둡니다.
// 목록은 한 페이지의 사건 번호로 딸린 행을 한 번씩 모아 읽습니다(API 03 2절, 스킬 점검 M4).
import type { PrismaClient } from '../../plugins/db.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { Tx } from '../../lib/tx.js';

/** 목록 한 페이지의 건수(API 03 2절 "목록 모양"). */
export const PAGE_SIZE = 20 as const;

const staffSelect = { id: true, loginName: true, status: true } as const;
const summaryStages = { select: { stageCode: true, isDone: true } } as const;

/** B1: 모든 계정. 이름 가나다순(한국어 ICU 정렬), 같으면 id입니다. */
export function listStaffDirectory(db: PrismaClient) {
  return db.$queryRaw<{ id: string; loginName: string; status: string }[]>`
    SELECT id, login_name AS "loginName", status FROM staff_accounts
    ORDER BY login_name COLLATE "ko-KR-x-icu", id`;
}

/** B2와 B10 입력 검사: 고정 분류 표(사람과 사건 데이터 8절). */
export function listDiagnosisCategories(db: PrismaClient) {
  return db.diagnosisCategory.findMany({
    select: { majorCode: true, code: true, label: true },
    orderBy: [{ majorCode: 'asc' }, { sortOrder: 'asc' }],
  });
}

export function findPatientName(db: PrismaClient | Tx, id: string) {
  return db.patient.findUnique({ where: { id }, select: { id: true, name: true } });
}

/** B9: 환자의 사건 전체. 등록이 늦은 순, 같으면 id 큰 순입니다. */
export async function listPatientCases(db: PrismaClient, patientId: string) {
  const rows = await db.case.findMany({
    where: { patientId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      name: true,
      status: true,
      createdAt: true,
      lastChangedAt: true,
      assignee: { select: staffSelect },
      progress: { select: { stages: summaryStages } },
      _count: { select: { documents: true } },
    },
  });
  // 재해일지 글은 민감값이라 내용을 읽지 않고, 비어 있지 않은 사건 번호만 모읍니다.
  const written = rows.length
    ? await db.disasterLog.findMany({
        where: { caseId: { in: rows.map((row) => row.id) }, body: { not: '' } },
        select: { caseId: true },
      })
    : [];
  return { rows, written: new Set(written.map((log) => log.caseId)) };
}

// ── B22 사건 검색(API 03 9절) ──

/** B22의 조건. 이름과 병명은 공백을 모두 뺀 값이고, 빈 글자이면 그 조건을 쓰지 않습니다. */
export interface CaseSearchFilter {
  patientName: string;
  diagnosisText: string;
  category: { major: string; sub: string | null } | null;
  /** 계정 번호. 없으면 모든 담당자 */
  assigneeId: string | null;
  status: 'in_progress' | 'completed' | null;
  sort: 'created_desc' | 'created_asc' | 'patient_name';
}

/** LIKE의 부분 일치 무늬. %, _, !는 글자 그대로 찾고 값은 SQL에 이어 붙이지 않습니다(환자 찾기 B3과 같음). */
function containsPattern(value: string): string {
  return `%${value.replace(/[!%_]/g, '!$&')}%`;
}

/**
 * 조건끼리는 모두 만족해야 하고, 병명 글자와 분류는 그 사건의 병명 행 가운데 하나라도 맞으면 됩니다.
 * 두 조건이 서로 다른 행에서 맞아도 포함합니다(FS-03-02). EXISTS로 보므로 한 사건은 한 번만 나옵니다.
 */
function searchWhere(filter: CaseSearchFilter): Prisma.Sql {
  const conditions: Prisma.Sql[] = [];
  if (filter.patientName)
    conditions.push(
      Prisma.sql`p.name_compact LIKE ${containsPattern(filter.patientName)} ESCAPE '!'`,
    );
  if (filter.diagnosisText)
    conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM case_diagnoses d WHERE d.case_id = c.id
      AND d.free_text_compact LIKE ${containsPattern(filter.diagnosisText)} ESCAPE '!')`);
  if (filter.category) {
    const sub =
      filter.category.sub === null
        ? Prisma.empty
        : Prisma.sql`AND d.sub_code = ${filter.category.sub}`;
    conditions.push(Prisma.sql`EXISTS (SELECT 1 FROM case_diagnoses d WHERE d.case_id = c.id
      AND d.major_code = ${filter.category.major} ${sub})`);
  }
  if (filter.assigneeId) conditions.push(Prisma.sql`c.assignee_id = ${filter.assigneeId}::uuid`);
  if (filter.status) conditions.push(Prisma.sql`c.status = ${filter.status}`);
  return conditions.length > 0
    ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}`
    : Prisma.empty;
}

/** 정렬. 모두 마지막에 id를 붙여 등록 시각이 같아도 페이지가 흔들리지 않게 합니다(API 03 2절, B22). */
const SEARCH_ORDER: Readonly<Record<CaseSearchFilter['sort'], Prisma.Sql>> = {
  created_desc: Prisma.sql`c.created_at DESC, c.id DESC`,
  created_asc: Prisma.sql`c.created_at ASC, c.id ASC`,
  // 환자 이름 열은 한국어 정렬(ICU ko-KR)입니다(DB 통합 검토 4절). 같으면 등록일 최신순입니다.
  patient_name: Prisma.sql`p.name ASC, c.created_at DESC, c.id DESC`,
};

/**
 * B22: 조건에 맞는 사건 수와 한 페이지의 사건. 병명 행은 그 페이지의 사건 번호로 한 번에 읽습니다(스킬 점검 M4).
 * 마지막 페이지를 넘으면 빈 목록과 실제 건수를 돌려줍니다(API 03 2절).
 */
export async function searchCaseRows(db: PrismaClient, filter: CaseSearchFilter, page: number) {
  const where = searchWhere(filter);
  const counts = await db.$queryRaw<{ total: bigint }[]>(Prisma.sql`
    SELECT count(*) AS total FROM cases c JOIN patients p ON p.id = c.patient_id ${where}`);
  const total = Number(counts[0]!.total);
  if (page > Math.ceil(total / PAGE_SIZE)) return { total, rows: [], diagnoses: [] };
  const rows = await db.$queryRaw<
    {
      id: string;
      name: string;
      status: string;
      createdAt: Date;
      patientId: string;
      patientName: string;
      assigneeId: string;
      assigneeName: string;
      assigneeStatus: string;
    }[]
  >(Prisma.sql`
    SELECT c.id, c.name, c.status, c.created_at AS "createdAt",
           p.id AS "patientId", p.name AS "patientName",
           a.id AS "assigneeId", a.login_name AS "assigneeName", a.status AS "assigneeStatus"
    FROM cases c
    JOIN patients p ON p.id = c.patient_id
    JOIN staff_accounts a ON a.id = c.assignee_id
    ${where}
    ORDER BY ${SEARCH_ORDER[filter.sort]}
    LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`);
  const diagnoses = rows.length
    ? await db.caseDiagnosis.findMany({
        where: { caseId: { in: rows.map((row) => row.id) } },
        orderBy: [{ caseId: 'asc' }, { position: 'asc' }],
        select: {
          caseId: true,
          majorCode: true,
          subCode: true,
          freeText: true,
          freeTextCompact: true,
        },
      })
    : [];
  return { total, rows, diagnoses };
}

/** B22 담당자 걸러 보기의 계정 번호가 있는지. 사용 중지 계정도 받습니다(FS-03-02). */
export async function staffExists(db: PrismaClient, id: string): Promise<boolean> {
  const row = await db.staffAccount.findUnique({ where: { id }, select: { id: true } });
  return row !== null;
}

// ── B23 내 담당 사건(API 03 9절) ──

export type MyCasesStatus = 'in_progress' | 'completed' | 'all';
export type MyCasesSort = 'created_desc' | 'last_changed_desc' | 'created_asc';

const MY_CASES_ORDER: Readonly<Record<MyCasesSort, Prisma.CaseOrderByWithRelationInput[]>> = {
  created_desc: [{ createdAt: 'desc' }, { id: 'desc' }],
  last_changed_desc: [{ lastChangedAt: 'desc' }, { id: 'desc' }],
  created_asc: [{ createdAt: 'asc' }, { id: 'asc' }],
};

/**
 * B23: 지금 나에게 배정된 사건만 봅니다. `all`이어도 다른 사람 담당은 넣지 않습니다(FS-03-04).
 * `assignedTotal`은 상태와 관계없는 내 사건 수입니다. 진행 구간은 한 페이지의 사건으로 모아 읽습니다(M4).
 */
export async function listMyCases(
  db: PrismaClient,
  accountId: string,
  opts: { status: MyCasesStatus; sort: MyCasesSort; page: number },
) {
  const where: Prisma.CaseWhereInput = {
    assigneeId: accountId,
    ...(opts.status === 'all' ? {} : { status: opts.status }),
  };
  const [total, assignedTotal] = await Promise.all([
    db.case.count({ where }),
    opts.status === 'all' ? null : db.case.count({ where: { assigneeId: accountId } }),
  ]);
  if (opts.page > Math.ceil(total / PAGE_SIZE))
    return { total, assignedTotal: assignedTotal ?? total, rows: [] };
  const rows = await db.case.findMany({
    where,
    orderBy: MY_CASES_ORDER[opts.sort],
    skip: (opts.page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
    select: {
      id: true,
      name: true,
      status: true,
      createdAt: true,
      lastChangedAt: true,
      patient: { select: { id: true, name: true } },
      progress: { select: { stages: summaryStages } },
    },
  });
  return { total, assignedTotal: assignedTotal ?? total, rows };
}

/** B11 */
export function findCaseHeader(db: PrismaClient, id: string) {
  return db.case.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      status: true,
      createdAt: true,
      lastChangedAt: true,
      patient: { select: { id: true, name: true } },
      assignee: { select: staffSelect },
      progress: { select: { stages: summaryStages } },
    },
  });
}

/** B12 */
export function findCaseBasic(db: PrismaClient, id: string) {
  return db.case.findUnique({
    where: { id },
    select: {
      id: true,
      patientId: true,
      name: true,
      basicVersion: true,
      lastSavedAt: true,
      lastSavedByName: true,
      diagnoses: {
        orderBy: { position: 'asc' },
        select: { majorCode: true, subCode: true, freeText: true },
      },
    },
  });
}

/** B14 */
export function findCaseProgress(db: PrismaClient, id: string) {
  return db.case.findUnique({
    where: { id },
    select: {
      id: true,
      patientId: true,
      status: true,
      progress: {
        select: {
          version: true,
          lastSavedAt: true,
          lastSavedByName: true,
          stages: {
            select: {
              stageCode: true,
              isDone: true,
              doneDate: true,
              note: true,
              stageAssignee: { select: staffSelect },
            },
          },
        },
      },
    },
  });
}

/** B16 */
export function findCaseDisasterLog(db: PrismaClient, id: string) {
  return db.case.findUnique({
    where: { id },
    select: { id: true, patientId: true, disasterLog: { select: { body: true, version: true } } },
  });
}

/** 잠근 계정 행. 역할은 트랜잭션 안에서 관리자인지 다시 볼 때 씁니다(인증·권한 설계 ⑤, BR-DI-02). */
type LockedAccount = { id: string; status: string; loginName: string; role: string };

/** 모든 업무 저장의 본인 계정 잠금(BR-DI-09, API 03 B10 처리 순서). */
export async function lockCaseSaver(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<LockedAccount[]>`
    SELECT id, status, login_name AS "loginName", role FROM staff_accounts
    WHERE id = ${id}::uuid FOR KEY SHARE`;
  return rows[0];
}

/**
 * B15, B18: 내 계정과 다른 계정(구간 담당자, 새 담당자)을 계정 번호 순서로 함께 잠급니다(API 03 7절의 3과 B18,
 * 인증·권한 설계 9절). ORDER BY 뒤에 FOR KEY SHARE를 두면 PostgreSQL이 정렬된 순서로 행을 잠급니다.
 */
export function lockAccountsInOrder(tx: Tx, ids: readonly string[]) {
  return tx.$queryRaw<LockedAccount[]>`
    SELECT id, status, login_name AS "loginName", role FROM staff_accounts
    WHERE id = ANY(${[...ids]}::uuid[]) ORDER BY id FOR KEY SHARE`;
}

/**
 * 영역 저장의 사건 행 락(API 03 7절의 4). 기본정보의 버전과 저장 기록도 함께 읽습니다.
 * 완료(B19)와 같은 락이라 진행정보 저장과 완료는 차례로 처리됩니다(FS-08-03).
 */
export async function lockCaseForSave(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<
    {
      id: string;
      patientId: string;
      status: string;
      basicVersion: number;
      lastSavedAt: Date;
      lastSavedByName: string;
    }[]
  >`
    SELECT id, patient_id AS "patientId", status, basic_version AS "basicVersion",
           last_saved_at AS "lastSavedAt", last_saved_by_name AS "lastSavedByName"
    FROM cases WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  return rows[0];
}

// ── 담당 변경, 완료, 재개, 삭제(API 03 8절) ──

type CaseStateRow = { id: string; patientId: string; status: string; assigneeId: string };

/**
 * B18~B20의 사건 행 락(API 03 8절). 영역 저장과 같은 FOR NO KEY UPDATE라 저장과 차례로 처리됩니다(FS-08-03).
 * 담당자와 상태를 함께 읽어 화면이 본 상태와 비교합니다.
 */
export async function lockCaseForStateChange(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<CaseStateRow[]>`
    SELECT id, patient_id AS "patientId", status, assignee_id AS "assigneeId"
    FROM cases WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  return rows[0];
}

/**
 * B21의 사건 행 락. 행을 지우므로 FOR UPDATE입니다. 사건 행을 가리키는 행을 넣는 저장(FOR KEY SHARE)도
 * 삭제가 끝날 때까지 기다렸다가 사건이 없음을 봅니다(API 03 B21).
 */
export async function lockCaseForDelete(tx: Tx, id: string) {
  const rows = await tx.$queryRaw<CaseStateRow[]>`
    SELECT id, patient_id AS "patientId", status, assignee_id AS "assigneeId"
    FROM cases WHERE id = ${id}::uuid FOR UPDATE`;
  return rows[0];
}

/** 직원 표시에 쓰는 계정 값. 사건 행을 잡은 뒤 읽기만 하고 잠그지 않습니다(락 순서를 지키기 위함). */
export function findStaff(tx: Tx, id: string) {
  return tx.staffAccount.findUnique({ where: { id }, select: staffSelect });
}

/** 권한 없음 기록의 대상(세션 플러그인의 accessTarget). 락 없이 한 번 읽습니다. */
export function findCasePatient(db: PrismaClient, id: string) {
  return db.case.findUnique({ where: { id }, select: { id: true, patientId: true } });
}

/** B18: 담당자와 담당 변경 기록 열만 고칩니다. 마지막 변경일과 저장 기록은 그대로입니다(API 03 8절). */
export function updateCaseAssignee(
  tx: Tx,
  caseId: string,
  data: { assigneeId: string; by: string; at: Date },
) {
  return tx.case.update({
    where: { id: caseId },
    data: { assigneeId: data.assigneeId, assigneeChangedBy: data.by, assigneeChangedAt: data.at },
    select: { id: true },
  });
}

/** B19, B20: 상태와 상태 변경 기록 열만 고칩니다. 진행정보는 건드리지 않습니다(FS-02-07, FS-08-03). */
export function updateCaseStatus(
  tx: Tx,
  caseId: string,
  data: { status: 'in_progress' | 'completed'; by: string; at: Date },
) {
  return tx.case.update({
    where: { id: caseId },
    data: { status: data.status, statusChangedBy: data.by, statusChangedAt: data.at },
    select: { id: true },
  });
}

/**
 * B21: 사건 행을 지웁니다. 딸린 행은 외래 키의 ON DELETE CASCADE로, 문서 파일과 문서 번호는 같은 트랜잭션의
 * DB 트리거가 놓은 파일 기록과 지운 번호 기록에 남깁니다(DB 통합 검토 2절, A2, A5).
 */
export function deleteCaseRow(tx: Tx, caseId: string) {
  return tx.case.delete({ where: { id: caseId }, select: { id: true } });
}

type SaverAudit = { lastSavedBy: string; lastSavedByName: string; lastSavedAt: Date };

/**
 * B13: 사건 이름과 기본정보 버전, 마지막 변경일을 고치고, 그 사건의 병명 행을 모두 지운 뒤 받은 순서대로 다시 넣습니다
 * (사람과 사건 데이터 8절). 지울 때 사건 조건을 반드시 붙입니다(스킬 점검 M9).
 */
export async function replaceCaseBasic(
  tx: Tx,
  caseId: string,
  data: {
    name: string;
    diagnoses: Omit<Prisma.CaseDiagnosisCreateManyInput, 'caseId' | 'position'>[];
    audit: SaverAudit;
  },
) {
  const row = await tx.case.update({
    where: { id: caseId },
    data: {
      name: data.name,
      basicVersion: { increment: 1 },
      lastChangedAt: data.audit.lastSavedAt,
      ...data.audit,
    },
    select: { id: true, basicVersion: true, lastSavedAt: true, lastSavedByName: true },
  });
  await tx.caseDiagnosis.deleteMany({ where: { caseId } });
  if (data.diagnoses.length > 0) {
    await tx.caseDiagnosis.createMany({
      data: data.diagnoses.map((d, position) => ({ ...d, caseId, position })),
    });
  }
  return row;
}

/** B15: 진행정보 묶음의 버전과 저장 기록, 저장된 구간 담당자. 사건 행 락을 잡은 뒤 읽습니다. */
export function findProgressForSave(tx: Tx, caseId: string) {
  return tx.caseProgress.findUnique({
    where: { caseId },
    select: {
      version: true,
      lastSavedAt: true,
      lastSavedByName: true,
      stages: { select: { stageCode: true, stageAssigneeId: true } },
    },
  });
}

/** B15: 구간 10행과 묶음의 버전, 사건의 마지막 변경일을 고칩니다. */
export async function updateCaseProgress(
  tx: Tx,
  caseId: string,
  stages: readonly {
    code: string;
    isDone: boolean;
    doneDate: string | null;
    assigneeId: string | null;
    note: string | null;
  }[],
  audit: SaverAudit,
) {
  for (const stage of stages) {
    await tx.caseStage.update({
      where: { caseId_stageCode: { caseId, stageCode: stage.code } },
      data: {
        isDone: stage.isDone,
        // 날짜 열은 시각이 없으므로 UTC 자정으로 넘깁니다(읽을 때와 같은 방식).
        doneDate: stage.doneDate ? new Date(`${stage.doneDate}T00:00:00Z`) : null,
        stageAssigneeId: stage.assigneeId,
        note: stage.note,
      },
    });
  }
  await touchCase(tx, caseId, audit.lastSavedAt);
  return tx.caseProgress.update({
    where: { caseId },
    data: { version: { increment: 1 }, ...audit },
    select: { version: true, lastSavedAt: true, lastSavedByName: true },
  });
}

/** B17: 재해일지의 버전과 저장 기록. 사건 행 락을 잡은 뒤 읽습니다. 글은 읽지 않습니다. */
export function findDisasterLogForSave(tx: Tx, caseId: string) {
  return tx.disasterLog.findUnique({
    where: { caseId },
    select: { version: true, lastSavedAt: true, lastSavedByName: true },
  });
}

/** B17: 재해일지와 사건의 마지막 변경일을 고칩니다. */
export async function updateDisasterLog(tx: Tx, caseId: string, body: string, audit: SaverAudit) {
  await touchCase(tx, caseId, audit.lastSavedAt);
  return tx.disasterLog.update({
    where: { caseId },
    data: { body, version: { increment: 1 }, ...audit },
    select: { version: true, lastSavedAt: true, lastSavedByName: true },
  });
}

/** 영역 저장은 사건의 마지막 변경일을 같은 트랜잭션에서 고칩니다(API 03 7절, 사람과 사건 데이터 7절). */
function touchCase(tx: Tx, caseId: string, at: Date) {
  return tx.case.update({
    where: { id: caseId },
    data: { lastChangedAt: at },
    select: { id: true },
  });
}

/**
 * B10: 사건, 병명 행, 진행정보 묶음, 미완료 구간 10행, 빈 재해일지를 한 번에 만듭니다(사람과 사건 데이터 9, 10절).
 * 병명 행의 position은 받은 순서입니다(FS-02-04).
 */
export function insertCaseWithAreas(
  tx: Tx,
  data: {
    id: string;
    patientId: string;
    name: string;
    diagnoses: Omit<Prisma.CaseDiagnosisCreateManyCaseInput, 'position'>[];
    stageCodes: readonly string[];
    by: { id: string; loginName: string };
    now: Date;
  },
) {
  const audit = {
    createdBy: data.by.id,
    createdAt: data.now,
    lastSavedBy: data.by.id,
    lastSavedByName: data.by.loginName,
    lastSavedAt: data.now,
  };
  return tx.case.create({
    data: {
      id: data.id,
      patientId: data.patientId,
      name: data.name,
      status: 'in_progress',
      assigneeId: data.by.id,
      lastChangedAt: data.now,
      ...audit,
      diagnoses: {
        createMany: { data: data.diagnoses.map((row, position) => ({ ...row, position })) },
      },
      progress: {
        create: {
          ...audit,
          stages: {
            createMany: {
              data: data.stageCodes.map((stageCode) => ({ stageCode, isDone: false })),
            },
          },
        },
      },
      disasterLog: { create: { body: '', ...audit } },
    },
    select: { id: true, basicVersion: true, lastSavedAt: true, lastSavedByName: true },
  });
}
