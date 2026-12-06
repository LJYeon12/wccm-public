// 사건 등록과 읽기(환자·사건 API 3, 5, 6절). 업무 규칙과 트랜잭션은 이 파일에 둡니다(BR-ST-02).
import type { FastifyBaseLogger } from 'fastify';
import type { AppInstance } from '../../app.js';
import type { PrismaClient } from '../../plugins/db.js';
import {
  writeAccessLog,
  type AccessAction,
  type AccessLogEntry,
  type ClientInfo,
} from '../../lib/access-log.js';
import { AppError } from '../../lib/errors.js';
import { formatKst, saveConfirmation } from '../../lib/save-info.js';
import { runSave, runTx, type SaveRequestInfo, type Tx } from '../../lib/tx.js';
import {
  normalizeBasic,
  normalizeCase,
  normalizeCaseSearch,
  normalizeDisasterLog,
  normalizeProgress,
} from './input.js';
import {
  PAGE_SIZE,
  deleteCaseRow,
  findCaseBasic,
  findCaseDisasterLog,
  findCaseHeader,
  findCasePatient,
  findCaseProgress,
  findDisasterLogForSave,
  findPatientName,
  findProgressForSave,
  findStaff,
  insertCaseWithAreas,
  listDiagnosisCategories,
  listMyCases,
  listPatientCases,
  listStaffDirectory,
  lockAccountsInOrder,
  lockCaseForDelete,
  lockCaseForSave,
  lockCaseForStateChange,
  lockCaseSaver,
  replaceCaseBasic,
  searchCaseRows,
  staffExists,
  updateCaseAssignee,
  updateCaseProgress,
  updateCaseStatus,
  updateDisasterLog,
} from './repo.js';
import {
  CaseStateResult,
  type CaseStateInput,
  type CreateCaseInput,
  type DiagnosisRowInput,
  type HandoverInput,
  type MyCasesInput,
  type SaveBasicInput,
  type SearchCasesInput,
  type SaveDisasterLogInput,
  type SaveProgressInput,
} from './schemas.js';
import { NOTE_STAGES, STAGE_CODES, progressSummary } from './stages.js';

export interface CaseDeps {
  prisma: PrismaClient;
}
export function caseDeps(app: AppInstance): CaseDeps {
  return { prisma: app.prisma };
}

type Reader = { id: string; loginName: string; role: string };
type Staff = { id: string; loginName: string; status: string };

/** 큰 분류 이름(사람과 사건 데이터 8절). 표에는 하위 분류만 있으므로 순서와 이름을 여기 둡니다. */
const MAJORS = [
  { code: 'injury', label: '사고로 인한 부상' },
  { code: 'disease', label: '질환' },
  { code: 'other', label: '기타' },
] as const;

function staffRef(staff: Staff) {
  return { id: staff.id, name: staff.loginName, suspended: staff.status === 'suspended' };
}
/** 한국 시간 기준 날짜(API 03 2절 "날짜"). */
function kstDate(d: Date): string {
  return formatKst(d).slice(0, 10);
}
/** DB의 날짜 열(시각 없음)은 UTC 자정으로 옵니다. */
function dateOnly(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}
/** 사건 상태. DB 검사 제약(cases_status_check)이 두 값만 받습니다. */
function caseStatus(status: string): 'in_progress' | 'completed' {
  if (status === 'in_progress' || status === 'completed') return status;
  throw new Error('사건 상태 값이 DB 제약과 다릅니다.');
}
/** 큰 분류. DB 검사 제약(case_diagnoses_major_code_check)이 세 값과 비어 있음만 받습니다. */
function majorCode(code: string | null): DiagnosisRowInput['major'] {
  if (code === null || code === 'injury' || code === 'disease' || code === 'other') return code;
  throw new Error('큰 분류 값이 DB 제약과 다릅니다.');
}
export function diagnosisOut(d: {
  majorCode: string | null;
  subCode: string | null;
  freeText: string;
}): DiagnosisRowInput {
  return { major: majorCode(d.majorCode), sub: d.subCode, text: d.freeText };
}
function canManage(me: Reader, assigneeId: string): boolean {
  return me.role === 'admin' || assigneeId === me.id;
}

/**
 * 읽기 접속기록(API 공통 규칙 15절). 권한 확인 뒤 응답 전에 짧은 트랜잭션으로 넣고,
 * 넣지 못하면 응답하지 않고 SERVER_BUSY로 답합니다.
 */
async function recordRead(
  deps: CaseDeps,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
  entry: Pick<AccessLogEntry, 'action' | 'requestCode' | 'patientIds' | 'caseId'>,
) {
  try {
    await runTx(
      deps.prisma,
      (tx) =>
        writeAccessLog(tx, client, {
          ...entry,
          result: 'ok',
          accountId: me.id,
          accountName: me.loginName,
        }),
      { log },
    );
  } catch {
    throw new AppError('SERVER_BUSY');
  }
}

/** B1. 고르기 목록이라 접속기록을 남기지 않습니다(공통 규칙 15절). */
export async function staffDirectory(deps: CaseDeps) {
  const rows = await listStaffDirectory(deps.prisma);
  return { items: rows.map(staffRef) };
}

/** B2 */
export async function diagnosisCategories(deps: CaseDeps) {
  const rows = await listDiagnosisCategories(deps.prisma);
  return {
    majors: MAJORS.map((major) => ({
      ...major,
      subs: rows
        .filter((row) => row.majorCode === major.code)
        .map((row) => ({ code: row.code, label: row.label })),
    })),
  };
}

/** B9 */
export async function patientCases(
  deps: CaseDeps,
  patientId: string,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const patient = await findPatientName(deps.prisma, patientId);
  if (!patient) throw new AppError('TARGET_DELETED', { target: 'patient' });
  const { rows, written } = await listPatientCases(deps.prisma, patient.id);
  await recordRead(deps, me, client, log, {
    action: 'view',
    requestCode: 'B9',
    patientIds: [patient.id],
  });
  return {
    items: rows.map((row) => ({
      id: row.id,
      name: row.name,
      createdDate: kstDate(row.createdAt),
      lastChangedDate: kstDate(row.lastChangedAt),
      status: caseStatus(row.status),
      assignee: staffRef(row.assignee),
      progress: progressSummary(row.progress?.stages ?? []),
      canManage: canManage(me, row.assignee.id),
      documentCount: row._count.documents,
      hasDisasterLog: written.has(row.id),
    })),
  };
}

/** 응답에 담긴 사건들의 환자 번호. 처음 나온 순서로 한 번씩 둡니다(공통 규칙 15절 "응답에 담긴 환자 모두"). */
function patientsOf(rows: readonly { patientId: string }[]): string[] {
  return [...new Set(rows.map((row) => row.patientId))];
}

/**
 * B22. 입력 검사 → 담당자 번호가 있는 계정인지 → 검색 → 접속기록(search) → 응답.
 * `diagnoses`는 그 사건의 병명 행 전체이고, 병명 글자나 분류 조건에 맞은 행을 먼저, 그다음 나머지를 추가한 순서로
 * 보냅니다(FS-03-02, 2026-10-19 사용자 결정). 검색 조건은 보관하지 않습니다(FS-03-03은 화면이 기억).
 */
export async function searchCases(
  deps: CaseDeps,
  raw: SearchCasesInput,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const categories = await listDiagnosisCategories(deps.prisma);
  const input = normalizeCaseSearch(
    raw,
    new Set(categories.map((row) => `${row.majorCode}/${row.code}`)),
  );
  const assigneeId =
    input.assignee === 'all' ? null : input.assignee === 'me' ? me.id : input.assignee;
  // 중지 계정 번호도 받습니다. 없는 번호는 화면 코드의 잘못일 때만 납니다(API 03 B22).
  if (assigneeId && assigneeId !== me.id && !(await staffExists(deps.prisma, assigneeId)))
    throw new AppError('VALIDATION_FAILED', {
      fields: [{ field: 'assignee', reason: 'invalid_value' }],
    });
  const { total, rows, diagnoses } = await searchCaseRows(
    deps.prisma,
    {
      patientName: input.patientName,
      diagnosisText: input.diagnosisText,
      category: input.category,
      assigneeId,
      status: input.status === 'all' ? null : input.status,
      sort: input.sort,
    },
    input.page,
  );
  const category = input.category;
  const matches = (row: {
    majorCode: string | null;
    subCode: string | null;
    freeTextCompact: string | null;
  }) =>
    // SQL의 LIKE … ESCAPE와 같은 판정입니다. 공백을 뺀 열에 공백을 뺀 입력이 글자 그대로 들어 있는지 봅니다.
    (input.diagnosisText !== '' && (row.freeTextCompact ?? '').includes(input.diagnosisText)) ||
    (category !== null &&
      row.majorCode === category.major &&
      (category.sub === null || row.subCode === category.sub));
  const items = rows.map((row) => {
    const own = diagnoses
      .filter((d) => d.caseId === row.id)
      .map((d) => ({
        major: majorCode(d.majorCode),
        sub: d.subCode,
        text: d.freeText,
        matched: matches(d),
      }));
    return {
      id: row.id,
      name: row.name,
      createdDate: kstDate(row.createdAt),
      status: caseStatus(row.status),
      patient: { id: row.patientId, name: row.patientName },
      assignee: staffRef({
        id: row.assigneeId,
        loginName: row.assigneeName,
        status: row.assigneeStatus,
      }),
      diagnoses: [...own.filter((d) => d.matched), ...own.filter((d) => !d.matched)],
    };
  });
  await recordRead(deps, me, client, log, {
    action: 'search',
    requestCode: 'B22',
    patientIds: patientsOf(rows),
  });
  return { items, page: input.page, pageSize: PAGE_SIZE, total };
}

/**
 * B23. 지금 나에게 배정된 사건만 보입니다(FS-03-04). 주소 조건이 빠지면 진행 중, 등록일 최신순, 첫 페이지입니다.
 * 다음 할 일은 `progress.nextStage`로 화면이 보입니다. 걸러 보기와 위치를 기억하는 일은 화면이 맡습니다.
 */
export async function myCases(
  deps: CaseDeps,
  query: MyCasesInput,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const page = query.page ?? 1;
  const { total, assignedTotal, rows } = await listMyCases(deps.prisma, me.id, {
    status: query.status ?? 'in_progress',
    sort: query.sort ?? 'created_desc',
    page,
  });
  await recordRead(deps, me, client, log, {
    action: 'view',
    requestCode: 'B23',
    patientIds: patientsOf(rows.map((row) => ({ patientId: row.patient.id }))),
  });
  return {
    items: rows.map((row) => {
      const stages = row.progress?.stages ?? [];
      const done = new Set(stages.filter((s) => s.isDone).map((s) => s.stageCode));
      return {
        id: row.id,
        name: row.name,
        createdDate: kstDate(row.createdAt),
        lastChangedDate: kstDate(row.lastChangedAt),
        status: caseStatus(row.status),
        patient: { id: row.patient.id, name: row.patient.name },
        stagesDone: STAGE_CODES.map((code) => done.has(code)),
        progress: progressSummary(stages),
      };
    }),
    page,
    pageSize: PAGE_SIZE,
    total,
    assignedTotal,
  };
}

/** B11. 화면의 자동 확인(X-Wccm-Auto-Check: 1)은 auto_view로 남깁니다(공통 규칙 2절, 15절). */
export async function caseHeader(
  deps: CaseDeps,
  id: string,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
  autoCheck: boolean,
) {
  const row = await findCaseHeader(deps.prisma, id);
  if (!row) throw new AppError('TARGET_DELETED', { target: 'case' });
  const action: AccessAction = autoCheck ? 'auto_view' : 'view';
  await recordRead(deps, me, client, log, {
    action,
    requestCode: 'B11',
    patientIds: [row.patient.id],
    caseId: row.id,
  });
  return {
    id: row.id,
    name: row.name,
    patient: { id: row.patient.id, name: row.patient.name },
    status: caseStatus(row.status),
    assignee: staffRef(row.assignee),
    createdDate: kstDate(row.createdAt),
    lastChangedDate: kstDate(row.lastChangedAt),
    progress: progressSummary(row.progress?.stages ?? []),
    canManage: canManage(me, row.assignee.id),
  };
}

/** B12 */
export async function caseBasic(
  deps: CaseDeps,
  id: string,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const row = await findCaseBasic(deps.prisma, id);
  if (!row) throw new AppError('TARGET_DELETED', { target: 'case' });
  await recordRead(deps, me, client, log, {
    action: 'view',
    requestCode: 'B12',
    patientIds: [row.patientId],
    caseId: row.id,
  });
  return {
    name: row.name,
    diagnoses: row.diagnoses.map(diagnosisOut),
    version: row.basicVersion,
    savedAt: formatKst(row.lastSavedAt),
    savedByName: row.lastSavedByName,
  };
}

/** B14 */
export async function caseProgress(
  deps: CaseDeps,
  id: string,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const row = await findCaseProgress(deps.prisma, id);
  // 진행정보 묶음은 사건과 함께 만들고 함께 지우므로, 없으면 사건이 지워지는 중입니다(API 03 7절).
  if (!row?.progress) throw new AppError('TARGET_DELETED', { target: 'case' });
  await recordRead(deps, me, client, log, {
    action: 'view',
    requestCode: 'B14',
    patientIds: [row.patientId],
    caseId: row.id,
  });
  const byCode = new Map(row.progress.stages.map((stage) => [stage.stageCode, stage]));
  return {
    stages: STAGE_CODES.map((code) => {
      const stage = byCode.get(code);
      return {
        code,
        isDone: stage?.isDone ?? false,
        doneDate: dateOnly(stage?.doneDate ?? null),
        assignee: stage?.stageAssignee ? staffRef(stage.stageAssignee) : null,
        note: NOTE_STAGES.has(code) ? (stage?.note ?? null) : null,
      };
    }),
    version: row.progress.version,
    savedAt: formatKst(row.progress.lastSavedAt),
    savedByName: row.progress.lastSavedByName,
    caseStatus: caseStatus(row.status),
  };
}

/** B16 */
export async function caseDisasterLog(
  deps: CaseDeps,
  id: string,
  me: Reader,
  client: ClientInfo,
  log: FastifyBaseLogger,
) {
  const row = await findCaseDisasterLog(deps.prisma, id);
  if (!row?.disasterLog) throw new AppError('TARGET_DELETED', { target: 'case' });
  await recordRead(deps, me, client, log, {
    action: 'view',
    requestCode: 'B16',
    patientIds: [row.patientId],
    caseId: row.id,
  });
  return { body: row.disasterLog.body, version: row.disasterLog.version };
}

// ── 영역별 저장(API 03 7절) ──
// 공통 순서: 입력 검사 → 트랜잭션, 저장 요청 기록 → 내 계정 행 FOR KEY SHARE(B15는 구간 담당자 계정도 함께)
// → 사건 행 FOR NO KEY UPDATE, 없으면 TARGET_DELETED → (B15만) 사건 상태와 구간 담당자 → 영역 버전 비교와 고침.
// 영역 행은 사건과 함께 만들고 함께만 지우며, 영역 저장은 모두 사건 행 락을 먼저 잡습니다. 그래서 락을 잡은 뒤
// 읽은 버전은 고칠 때까지 바뀌지 않고, 다르면 언제나 VERSION_CONFLICT입니다(공통 규칙 8절 "고친 행이 0개일 때").

type SavedArea = { version: number; lastSavedAt: Date; lastSavedByName: string };

function versionConflict(current: SavedArea): AppError {
  return new AppError('VERSION_CONFLICT', {
    latestVersion: current.version,
    savedByName: current.lastSavedByName,
    savedAt: formatKst(current.lastSavedAt),
  });
}

function activeSaver(me: { status: string } | undefined): asserts me is { status: 'active' } {
  if (!me || me.status !== 'active')
    throw new AppError('SESSION_ENDED', { reason: 'account_suspended' });
}

/** 사건 행 락. 없으면 사건이 지워진 것입니다(공통 규칙 8절의 6). */
async function lockCase(tx: Tx, caseId: string) {
  const row = await lockCaseForSave(tx, caseId);
  if (!row) throw new AppError('TARGET_DELETED', { target: 'case' });
  return row;
}

/** 저장과 같은 트랜잭션의 맨 끝에 남기는 접속기록(공통 규칙 15절). */
function recordUpdate(
  tx: Tx,
  client: ClientInfo,
  me: { id: string; loginName: string },
  requestCode: 'B13' | 'B15' | 'B17',
  row: { id: string; patientId: string },
) {
  return writeAccessLog(tx, client, {
    accountId: me.id,
    accountName: me.loginName,
    action: 'update',
    requestCode,
    result: 'ok',
    patientIds: [row.patientId],
    caseId: row.id,
  });
}

function auditOf(me: { id: string; loginName: string }) {
  return { lastSavedBy: me.id, lastSavedByName: me.loginName, lastSavedAt: new Date() };
}

/** B13. 완료 사건도 저장합니다(FS-02-03). 담당자와 상태는 바꾸지 않습니다. */
export async function saveBasic(
  deps: CaseDeps,
  caseId: string,
  raw: SaveBasicInput,
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  const categories = await listDiagnosisCategories(deps.prisma);
  const input = normalizeBasic(
    raw,
    new Set(categories.map((row) => `${row.majorCode}/${row.code}`)),
  );
  return runSave(deps.prisma, info, async (tx) => {
    const me = await lockCaseSaver(tx, info.accountId);
    activeSaver(me);
    const row = await lockCase(tx, caseId);
    if (row.basicVersion !== raw.version)
      throw versionConflict({ ...row, version: row.basicVersion });
    const saved = await replaceCaseBasic(tx, row.id, { ...input, audit: auditOf(me) });
    await recordUpdate(tx, client, me, 'B13', row);
    return {
      status: 200,
      body: saveConfirmation({ ...saved, version: saved.basicVersion }),
      targetId: row.id,
    };
  });
}

/**
 * B15. 진행 중 사건만 저장합니다(FS-08-03). 구간 담당자는 저장된 값과 다를 때만 사용 중인지 봅니다.
 * 그대로 둔 담당자는 중지됐어도 받습니다(FS-02-06).
 */
export async function saveProgress(
  deps: CaseDeps,
  caseId: string,
  raw: SaveProgressInput,
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  const input = normalizeProgress(raw);
  return runSave(deps.prisma, info, async (tx) => {
    // 어느 담당자가 바뀌었는지는 사건 행을 잡은 뒤에야 알 수 있으므로, 입력의 담당자를 모두 먼저 잠급니다(API 03 B15).
    const assigneeIds = new Set(input.stages.flatMap((s) => (s.assigneeId ? [s.assigneeId] : [])));
    const accounts = await lockAccountsInOrder(tx, [...new Set([info.accountId, ...assigneeIds])]);
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const me = byId.get(info.accountId);
    activeSaver(me);
    // 없는 계정 번호는 화면 코드의 잘못일 때만 납니다(API 03 B15).
    const unknown = input.stages.flatMap((s, index) =>
      s.assigneeId && !byId.has(s.assigneeId)
        ? [{ field: `stages[${index}].assigneeId`, reason: 'invalid_value' }]
        : [],
    );
    if (unknown.length > 0) throw new AppError('VALIDATION_FAILED', { fields: unknown });

    const row = await lockCase(tx, caseId);
    if (row.status !== 'in_progress') throw new AppError('CASE_COMPLETED');
    const progress = await findProgressForSave(tx, row.id);
    if (!progress) throw new AppError('TARGET_DELETED', { target: 'case' });
    const stored = new Map(progress.stages.map((s) => [s.stageCode, s.stageAssigneeId]));
    const changed = new Map(input.stages.map((s) => [s.code, s.assigneeId]));
    const unavailable = STAGE_CODES.filter((code) => {
      const id = changed.get(code);
      return id && id !== stored.get(code) && byId.get(id)?.status !== 'active';
    });
    if (unavailable.length > 0)
      throw new AppError('ASSIGNEE_UNAVAILABLE', { stageCodes: unavailable });
    if (progress.version !== raw.version) throw versionConflict(progress);

    const saved = await updateCaseProgress(tx, row.id, input.stages, auditOf(me));
    await recordUpdate(tx, client, me, 'B15', row);
    return { status: 200, body: saveConfirmation({ ...saved, id: row.id }), targetId: row.id };
  });
}

/** B17. 사건 상태를 확인하지 않습니다. 완료 사건도 저장합니다(FS-02-08). */
export async function saveDisasterLog(
  deps: CaseDeps,
  caseId: string,
  raw: SaveDisasterLogInput,
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  const input = normalizeDisasterLog(raw);
  return runSave(deps.prisma, info, async (tx) => {
    const me = await lockCaseSaver(tx, info.accountId);
    activeSaver(me);
    const row = await lockCase(tx, caseId);
    const current = await findDisasterLogForSave(tx, row.id);
    if (!current) throw new AppError('TARGET_DELETED', { target: 'case' });
    if (current.version !== raw.version) throw versionConflict(current);
    const saved = await updateDisasterLog(tx, row.id, input.body, auditOf(me));
    await recordUpdate(tx, client, me, 'B17', row);
    return { status: 200, body: saveConfirmation({ ...saved, id: row.id }), targetId: row.id };
  });
}

// ── 담당 변경, 완료, 재개, 삭제(API 03 8절) ──
// 관리자 또는 현재 담당자만 합니다. 이전 담당자, 구간 담당자라는 이유로는 할 수 없습니다(FS-08-02).
// 담당자 확인은 사건 행을 잠근 뒤 트랜잭션 안에서 하고(인증·권한 설계 ⑤), B18~B20은 그 전에 화면이 본 상태를
// 비교합니다(공통 규칙 8절 T12). 네 요청은 마지막 변경일과 진행정보를 바꾸지 않습니다.
// 권한 없음(NOT_CASE_OWNER)의 접속기록은 세션 플러그인의 onError 훅이 경로의 requestCode로 남깁니다.

type LockedActor = { id: string; loginName: string; role: string; status: string };
type CaseState = { id: string; patientId: string; status: string; assigneeId: string };

/** 사건의 지금 상태(CASE_STATE_CHANGED의 current, 성공 응답). 담당자 계정은 지우지 않으므로 언제나 있습니다. */
async function currentState(tx: Tx, row: CaseState) {
  const assignee = await findStaff(tx, row.assigneeId);
  if (!assignee) throw new Error('사건 담당자 계정이 없습니다.');
  return { status: caseStatus(row.status), assignee: staffRef(assignee) };
}

/** 관리자이거나 지금 담당자인지(FS-08-02~04). 역할은 잠근 내 계정 행의 값입니다. */
async function ensureManager(tx: Tx, me: LockedActor, row: CaseState) {
  if (canManage(me, row.assigneeId)) return;
  const owner = await findStaff(tx, row.assigneeId);
  throw new AppError('NOT_CASE_OWNER', { currentOwnerName: owner?.loginName ?? '' });
}

async function lockStateCase(tx: Tx, caseId: string) {
  const row = await lockCaseForStateChange(tx, caseId);
  if (!row) throw new AppError('TARGET_DELETED', { target: 'case' });
  return row;
}

/** 담당자와 상태를 바꾸는 요청의 접속기록(공통 규칙 15절). 같은 트랜잭션의 맨 끝에서 넣습니다. */
function recordCaseAction(
  tx: Tx,
  client: ClientInfo,
  me: { id: string; loginName: string },
  requestCode: 'B18' | 'B19' | 'B20' | 'B21',
  row: CaseState,
) {
  return writeAccessLog(tx, client, {
    accountId: me.id,
    accountName: me.loginName,
    action: requestCode === 'B21' ? 'delete' : 'update',
    requestCode,
    result: 'ok',
    patientIds: [row.patientId],
    caseId: row.id,
  });
}

/** 권한 없음 기록의 대상: 그 사건과 환자(세션 플러그인 accessTarget). 사건이 없으면 대상 없이 남깁니다. */
export async function caseAccessTarget(deps: CaseDeps, caseId: string) {
  const row = await findCasePatient(deps.prisma, caseId);
  return row ? { caseId: row.id, patientIds: [row.patientId] } : {};
}

/**
 * B18. 내 계정과 새 담당자 계정 FOR KEY SHARE(계정 번호 순서) → 사건 행 FOR NO KEY UPDATE → 대상 확인 →
 * 화면이 본 담당자 비교(상태는 비교하지 않음, T11) → 담당자 확인 → 새 담당자가 사용 중인지 → 지금 담당자와 다른지.
 * 인수자 승인은 받지 않고, 완료 사건도 바꿀 수 있습니다(FS-08-02).
 */
export async function handoverCase(
  deps: CaseDeps,
  caseId: string,
  input: HandoverInput,
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  return runSave(deps.prisma, info, async (tx) => {
    // 새 담당자 계정은 사건 행보다 먼저 잠급니다(인증·권한 설계 9절 별도 검토 B3).
    const accounts = await lockAccountsInOrder(tx, [
      ...new Set([info.accountId, input.newAssigneeId]),
    ]);
    const me = accounts.find((a) => a.id === info.accountId);
    activeSaver(me);
    const next = accounts.find((a) => a.id === input.newAssigneeId);
    // 없는 계정 번호는 화면 코드의 잘못일 때만 납니다. B15와 같이 답합니다(2026-11-19 지휘 결정).
    if (!next)
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'newAssigneeId', reason: 'invalid_value' }],
      });

    const row = await lockStateCase(tx, caseId);
    if (row.assigneeId !== input.expected.assigneeId)
      throw new AppError('CASE_STATE_CHANGED', { current: await currentState(tx, row) });
    await ensureManager(tx, me, row);
    if (next.status !== 'active') throw new AppError('ASSIGNEE_UNAVAILABLE');
    if (next.id === row.assigneeId)
      throw new AppError('VALIDATION_FAILED', {
        fields: [{ field: 'newAssigneeId', reason: 'same_as_current' }],
      });

    await updateCaseAssignee(tx, row.id, { assigneeId: next.id, by: me.id, at: new Date() });
    await recordCaseAction(tx, client, me, 'B18', row);
    return {
      status: 200,
      body: { status: caseStatus(row.status), assignee: staffRef(next) },
      schema: CaseStateResult,
      targetId: row.id,
    };
  });
}

/**
 * B19 완료와 B20 재개. 내 계정 FOR KEY SHARE → 사건 행 FOR NO KEY UPDATE → 대상 확인 → 화면이 본 담당자와 상태
 * 비교 → 담당자 확인 → 상태와 상태 변경 기록을 고칩니다. 미완료 구간이 있어도 완료하고, 재개는 진행정보를
 * 그대로 둡니다(FS-08-03). 진행정보 저장(B15)과 같은 사건 행 락이라 실제 처리 순서를 따릅니다.
 */
export async function changeCaseStatus(
  deps: CaseDeps,
  caseId: string,
  input: CaseStateInput,
  to: 'completed' | 'in_progress',
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  return runSave(deps.prisma, info, async (tx) => {
    const me = await lockCaseSaver(tx, info.accountId);
    activeSaver(me);
    const row = await lockStateCase(tx, caseId);
    if (row.assigneeId !== input.expected.assigneeId || row.status !== input.expected.status)
      throw new AppError('CASE_STATE_CHANGED', { current: await currentState(tx, row) });
    await ensureManager(tx, me, row);

    await updateCaseStatus(tx, row.id, { status: to, by: me.id, at: new Date() });
    await recordCaseAction(tx, client, me, to === 'completed' ? 'B19' : 'B20', row);
    const { assignee } = await currentState(tx, row);
    return {
      status: 200,
      body: { status: to, assignee },
      schema: CaseStateResult,
      targetId: row.id,
    };
  });
}

/**
 * B21. 내 계정 FOR KEY SHARE → 사건 행 FOR UPDATE → 대상 확인 → 담당자 확인 → 사건을 지웁니다.
 * 화면이 본 상태는 받지 않습니다. 담당자가 바뀌었으면 담당자 확인에서 막힙니다(API 03 B21).
 * 커밋되면 사건과 딸린 자료가 더 이상 보이지 않는 것이 성공입니다(FS-08-04). 파일은 커밋 뒤 정리 작업이 지웁니다.
 */
export async function deleteCase(
  deps: CaseDeps,
  caseId: string,
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  return runSave(deps.prisma, info, async (tx) => {
    const me = await lockCaseSaver(tx, info.accountId);
    activeSaver(me);
    const row = await lockCaseForDelete(tx, caseId);
    if (!row) throw new AppError('TARGET_DELETED', { target: 'case' });
    await ensureManager(tx, me, row);
    await deleteCaseRow(tx, row.id);
    await recordCaseAction(tx, client, me, 'B21', row);
    return { status: 204, targetId: row.id };
  });
}

/**
 * B10. 입력 검사 → 트랜잭션 → 저장 요청 기록 → 내 계정 행 FOR KEY SHARE → 환자 확인 → 사건과 세 영역 만들기.
 * 환자는 지우는 화면이 없으므로 행 락 없이 확인합니다. 사건을 넣을 때 외래 키가 환자 행을 지킵니다.
 */
export async function createCase(
  deps: CaseDeps,
  raw: CreateCaseInput,
  info: SaveRequestInfo,
  client: ClientInfo,
) {
  const categories = await listDiagnosisCategories(deps.prisma);
  const input = normalizeCase(
    raw,
    new Set(categories.map((row) => `${row.majorCode}/${row.code}`)),
  );
  // 화면이 만든 사건 번호가 이미 있으면 공통 오류 처리기가 cases_pkey를 DUPLICATE_VALUE(id)로 바꿉니다.
  return runSave(deps.prisma, info, async (tx) => {
    const me = await lockCaseSaver(tx, info.accountId);
    if (!me || me.status !== 'active')
      throw new AppError('SESSION_ENDED', { reason: 'account_suspended' });
    const patient = await findPatientName(tx, input.patientId);
    if (!patient) throw new AppError('TARGET_DELETED', { target: 'patient' });
    const row = await insertCaseWithAreas(tx, {
      ...input,
      stageCodes: STAGE_CODES,
      by: me,
      now: new Date(),
    });
    await writeAccessLog(tx, client, {
      accountId: me.id,
      accountName: me.loginName,
      action: 'create',
      requestCode: 'B10',
      result: 'ok',
      patientIds: [patient.id],
      caseId: row.id,
    });
    return {
      status: 201,
      body: saveConfirmation({ ...row, version: row.basicVersion }),
      targetId: row.id,
    };
  });
}
