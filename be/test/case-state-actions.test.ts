// B18 담당 변경, B19 사건 완료, B20 사건 재개, B21 사건 삭제(환자·사건 API 8절). 실제 DB에서 화면이 본 상태 비교,
// 담당자 확인과 그 접속기록, 사건 행 락의 종류와 순서, 저장과 겹칠 때의 처리 순서, 삭제의 연쇄를 확인합니다.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import * as accessLog from '../src/lib/access-log.js';
import { CaseSeeds, countLockWaiters, STAGE_ORDER } from './helpers/cases.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';

let app: AppInstance;
let db: PrismaClient;
let fx: Fixtures;
let seeds: CaseSeeds;
type Account = { id: string; loginName: string };
let me: Account;
let cookie: string;
let sessionId: string;
let colleague: Account;
let colleagueCookie: string;
let admin: Account;
let adminCookie: string;
let patientId: string;
const logs = captureLogs();
/** 병명 글은 민감값입니다(API 공통 규칙 9절). 응답, 요청 기록, 로그에 나오지 않아야 합니다. */
const SECRET_TEXT = '오른쪽어깨회전근개파열';

type Response = Awaited<ReturnType<AppInstance['inject']>>;
type Status = 'in_progress' | 'completed';

const caseUrl = (id: string) => `/api/v1/cases/${id}`;
const handoverUrl = (id: string) => `/api/v1/cases/${id}/handover`;
const completeUrl = (id: string) => `/api/v1/cases/${id}/complete`;
const reopenUrl = (id: string) => `/api/v1/cases/${id}/reopen`;
const progressUrl = (id: string) => `/api/v1/cases/${id}/progress`;

function post(url: string, payload: unknown, key: string = randomUUID(), sessionCookie = cookie) {
  return app.inject(appRequest('POST', url, { cookie: sessionCookie, key, payload }));
}
function del(id: string, key: string = randomUUID(), sessionCookie = cookie) {
  return app.inject(appRequest('DELETE', caseUrl(id), { cookie: sessionCookie, key }));
}
function expected(assigneeId: string, status: Status = 'in_progress') {
  return { expected: { assigneeId, status } };
}
function handover(id: string, to: string, seen: string, key?: string, c?: string) {
  return post(handoverUrl(id), { newAssigneeId: to, ...expected(seen) }, key, c);
}
function complete(id: string, seen: string, key?: string, c?: string) {
  return post(completeUrl(id), expected(seen, 'in_progress'), key, c);
}
function reopen(id: string, seen: string, key?: string, c?: string) {
  return post(reopenUrl(id), expected(seen, 'completed'), key, c);
}
function staffRef(account: Account, suspended = false) {
  return { id: account.id, name: account.loginName, suspended };
}
function errorOf(res: Response) {
  return res.json<ErrorBody>().error;
}
function expectError(res: Response, status: number, code: string) {
  expect(res.statusCode).toBe(status);
  expect(errorOf(res).code).toBe(code);
}
const countWaiters = () => countLockWaiters(fx);

/** B10으로 내가 담당인 사건을 만들고, 마지막 변경일을 사흘 전으로 돌려 둡니다(네 요청이 고치지 않는지 보기 위함). */
async function newCase(): Promise<string> {
  const id = randomUUID();
  const res = await app.inject(
    appRequest('POST', '/api/v1/cases', {
      cookie,
      key: randomUUID(),
      payload: {
        id,
        patientId,
        name: '상태 시험 사건',
        diagnoses: [{ major: 'injury', sub: 'shoulder', text: SECRET_TEXT }],
      },
    }),
  );
  expect(res.statusCode).toBe(201);
  await fx.q(`UPDATE cases SET last_changed_at = now() - interval '3 days' WHERE id=$1`, [id]);
  return id;
}
/** 시험 준비로 담당자나 상태를 직접 바꿉니다. 시험하려는 요청이 아니므로 SQL로 둡니다. */
async function arrange(id: string, set: { assigneeId?: string; status?: Status }) {
  if (set.assigneeId)
    await fx.q('UPDATE cases SET assignee_id=$2 WHERE id=$1', [id, set.assigneeId]);
  if (set.status) await fx.q('UPDATE cases SET status=$2 WHERE id=$1', [id, set.status]);
}
async function caseRow(id: string) {
  return db.case.findUnique({ where: { id } });
}
async function areaVersions(id: string) {
  const [c, p, l] = await Promise.all([
    db.case.findUniqueOrThrow({ where: { id } }),
    db.caseProgress.findUniqueOrThrow({ where: { caseId: id } }),
    db.disasterLog.findUniqueOrThrow({ where: { caseId: id } }),
  ]);
  return { basic: c.basicVersion, progress: p.version, log: l.version };
}
async function caseLog(caseId: string, code: string, accountId = me.id) {
  const res = await fx.q(
    'SELECT action, result, patient_ids FROM access_logs WHERE account_id=$1 AND request_code=$2 AND case_id=$3 ORDER BY id',
    [accountId, code, caseId],
  );
  return res.rows as { action: string; result: string; patient_ids: string[] }[];
}
function stages(done: (typeof STAGE_ORDER)[number][] = []) {
  return STAGE_ORDER.map((code) => ({
    code,
    isDone: done.includes(code),
    doneDate: null,
    assigneeId: null,
    note: null,
  }));
}
/** 사건 행을 잡은 채 요청들을 차례로 줄 세운 뒤 풉니다. 줄 선 순서대로 처리됩니다. */
async function queued(id: string, calls: (() => Promise<Response>)[]): Promise<Response[]> {
  await fx.q('BEGIN');
  try {
    await fx.q('SELECT id FROM cases WHERE id=$1 FOR NO KEY UPDATE', [id]);
    const pending: Promise<Response>[] = [];
    for (const call of calls) {
      pending.push(call());
      const n = pending.length;
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThanOrEqual(n);
    }
    await fx.q('COMMIT');
    return await Promise.all(pending);
  } finally {
    await fx.q('ROLLBACK');
  }
}

beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  me = await fx.account();
  const session = await fx.session(me.id);
  cookie = session.cookie;
  sessionId = session.id;
  colleague = await fx.account();
  colleagueCookie = (await fx.session(colleague.id)).cookie;
  admin = await fx.account({ role: 'admin' });
  adminCookie = (await fx.session(admin.id)).cookie;
  app = await buildApp({ env: testEnv('info'), prisma: db, logStream: logs.stream });
  await app.ready();
  seeds = new CaseSeeds(db, () => app);
  patientId = await seeds.patient(me.id);
});
afterAll(async () => {
  await app?.close();
  await seeds?.cleanup();
  await fx.cleanup();
  await db.$disconnect();
});

describe('B18 handover', () => {
  it('lets the current assignee hand over and changes only the assignee and its change record', async () => {
    const id = await newCase();
    const before = await caseRow(id);
    const key = randomUUID();
    logs.clear();
    const res = await handover(id, colleague.id, me.id, key);
    expect(res.statusCode).toBe(200);
    const body = res.json<Record<string, unknown>>();
    expect(body).toEqual({ status: 'in_progress', assignee: staffRef(colleague) });

    const row = await caseRow(id);
    expect(row).toMatchObject({
      assigneeId: colleague.id,
      assigneeChangedBy: me.id,
      status: 'in_progress',
      statusChangedAt: null,
      // 마지막 변경일과 기본정보 저장 기록은 그대로입니다(API 03 8절, 사람과 사건 데이터 7절).
      lastChangedAt: before?.lastChangedAt,
      lastSavedAt: before?.lastSavedAt,
      lastSavedByName: before?.lastSavedByName,
    });
    expect(Date.now() - row!.assigneeChangedAt!.getTime()).toBeLessThan(60_000);
    // 문서, 재해일지, 진행정보, 구간 담당자는 그대로입니다(FS-08-02).
    expect(await areaVersions(id)).toEqual({ basic: 1, progress: 1, log: 1 });
    expect(await caseLog(id, 'B18')).toEqual([
      { action: 'update', result: 'ok', patient_ids: [patientId] },
    ]);
    const record = await fx.saveRequest(key);
    expect(record?.['result']).toEqual(body);
    expect(JSON.stringify(record)).not.toContain(SECRET_TEXT);
    expect(logs.text()).not.toContain(SECRET_TEXT);

    // 새 담당자는 곧바로 관리할 수 있고, 이전 담당자는 할 수 없습니다(FS-08-02).
    expect((await complete(id, colleague.id, undefined, colleagueCookie)).statusCode).toBe(200);
    const previous = await reopen(id, colleague.id);
    expectError(previous, 403, 'NOT_CASE_OWNER');
  });

  it('lets an admin hand over a completed case whose assignee is suspended (FS-08-02, T11)', async () => {
    const id = await newCase();
    const gone = await fx.account({ status: 'suspended' });
    await arrange(id, { assigneeId: gone.id, status: 'completed' });
    // 화면은 진행 중으로 봤지만 담당 변경은 담당자만 비교합니다(2026-11-07 사용자 결정 T11).
    const res = await handover(id, me.id, gone.id, undefined, adminCookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'completed', assignee: staffRef(me) });
    expect(await caseRow(id)).toMatchObject({
      assigneeId: me.id,
      assigneeChangedBy: admin.id,
      status: 'completed',
    });
    expect(await caseLog(id, 'B18', admin.id)).toEqual([
      { action: 'update', result: 'ok', patient_ids: [patientId] },
    ]);
  });

  it('answers CASE_STATE_CHANGED with the current state before checking the owner', async () => {
    const id = await newCase();
    await arrange(id, { assigneeId: colleague.id });
    const key = randomUUID();
    // 내가 담당자라고 본 화면입니다. 다른 사람이 먼저 바꿨으므로 권한 없음보다 이 안내가 맞습니다.
    const res = await handover(id, admin.id, me.id, key);
    expectError(res, 409, 'CASE_STATE_CHANGED');
    expect(errorOf(res).details).toEqual({
      current: { status: 'in_progress', assignee: staffRef(colleague) },
    });
    expect(await caseRow(id)).toMatchObject({ assigneeId: colleague.id, assigneeChangedAt: null });
    expect(await fx.saveRequest(key)).toBeUndefined();
    // 충돌은 접속기록에 남기지 않습니다(공통 규칙 15절).
    expect(await caseLog(id, 'B18')).toEqual([]);
  });

  it('refuses a staff member who is not the current assignee and records the refusal', async () => {
    const id = await newCase();
    // 구간 담당자라는 이유로도 할 수 없습니다(FS-08-02).
    expect(
      (
        await app.inject(
          appRequest('PUT', progressUrl(id), {
            cookie,
            key: randomUUID(),
            payload: {
              version: 1,
              stages: stages().map((s) =>
                s.code === 'planned_documents' ? { ...s, assigneeId: colleague.id } : s,
              ),
            },
          }),
        )
      ).statusCode,
    ).toBe(200);
    const key = randomUUID();
    const res = await handover(id, colleague.id, me.id, key, colleagueCookie);
    expectError(res, 403, 'NOT_CASE_OWNER');
    expect(errorOf(res).details).toEqual({ currentOwnerName: me.loginName });
    expect(await caseRow(id)).toMatchObject({ assigneeId: me.id });
    expect(await fx.saveRequest(key)).toBeUndefined();
    expect(await caseLog(id, 'B18', colleague.id)).toEqual([
      { action: 'update', result: 'NOT_CASE_OWNER', patient_ids: [patientId] },
    ]);
  });

  it('refuses a suspended new assignee and the current assignee (ASSIGNEE_UNAVAILABLE, same_as_current)', async () => {
    const id = await newCase();
    const gone = await fx.account({ status: 'suspended' });
    const suspended = await handover(id, gone.id, me.id);
    expectError(suspended, 409, 'ASSIGNEE_UNAVAILABLE');
    expect(errorOf(suspended).details).toEqual({});

    const same = await handover(id, me.id, me.id);
    expectError(same, 400, 'VALIDATION_FAILED');
    expect(errorOf(same).details).toEqual({
      fields: [{ field: 'newAssigneeId', reason: 'same_as_current' }],
    });
    expect(await caseRow(id)).toMatchObject({ assigneeId: me.id, assigneeChangedAt: null });
  });

  it('answers VALIDATION_FAILED invalid_value for an account number that does not exist', async () => {
    const id = await newCase();
    const key = randomUUID();
    const res = await handover(id, randomUUID(), me.id, key);
    expectError(res, 400, 'VALIDATION_FAILED');
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'newAssigneeId', reason: 'invalid_value' }],
    });
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('rejects a missing expected state, bad numbers and unknown fields by schema', async () => {
    const id = await newCase();
    for (const payload of [
      { newAssigneeId: colleague.id },
      { newAssigneeId: 'not-a-uuid', ...expected(me.id) },
      { newAssigneeId: colleague.id, expected: { assigneeId: me.id } },
      { newAssigneeId: colleague.id, expected: { assigneeId: me.id, status: 'deleted' } },
      { newAssigneeId: colleague.id, ...expected(me.id), status: 'completed' },
      {
        newAssigneeId: colleague.id,
        expected: { assigneeId: me.id, status: 'in_progress', extra: 1 },
      },
    ]) {
      expectError(await post(handoverUrl(id), payload), 400, 'VALIDATION_FAILED');
    }
    expect(await caseRow(id)).toMatchObject({ assigneeId: me.id });
  });

  it('answers TARGET_DELETED for a case that does not exist', async () => {
    const res = await handover(randomUUID(), colleague.id, me.id);
    expectError(res, 404, 'TARGET_DELETED');
    expect(errorOf(res).details).toEqual({ target: 'case' });
  });

  it('locks the new assignee account before the case row and checks it after the wait', async () => {
    const id = await newCase();
    const helper = await fx.account();
    const key = randomUUID();
    await fx.q('BEGIN');
    try {
      // 계정 중지와 같은 락(FOR UPDATE)을 새 담당자 계정 행에 잡아 둡니다.
      await fx.q('SELECT id FROM staff_accounts WHERE id=$1 FOR UPDATE', [helper.id]);
      const pending = handover(id, helper.id, me.id, key).then((r) => r);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
      // 인계는 계정 행에서 기다리는 중이므로 사건 행은 아직 잡지 않았습니다(인증·권한 설계 9절 별도 검토 B3).
      await fx.q('SELECT id FROM cases WHERE id=$1 FOR NO KEY UPDATE NOWAIT', [id]);
      await fx.q(`UPDATE staff_accounts SET status='suspended' WHERE id=$1`, [helper.id]);
      await fx.q('COMMIT');
      expectError(await pending, 409, 'ASSIGNEE_UNAVAILABLE');
    } finally {
      await fx.q('ROLLBACK');
    }
    expect(await fx.saveRequest(key)).toBeUndefined();
    expect(await caseRow(id)).toMatchObject({ assigneeId: me.id });
  });

  it('takes the case row FOR NO KEY UPDATE (8.3.1.3 carry-over)', async () => {
    const id = await newCase();
    // FOR KEY SHARE와는 부딪치지 않으므로 기다리지 않습니다. FOR UPDATE였다면 여기서 기다립니다.
    await fx.q('BEGIN');
    try {
      await fx.q('SELECT id FROM cases WHERE id=$1 FOR KEY SHARE', [id]);
      expect((await handover(id, colleague.id, me.id)).statusCode).toBe(200);
    } finally {
      await fx.q('ROLLBACK');
    }
    // FOR SHARE와는 부딪치므로 기다렸다가 풀린 뒤 처리합니다.
    await fx.q('BEGIN');
    try {
      await fx.q('SELECT id FROM cases WHERE id=$1 FOR SHARE', [id]);
      const pending = handover(id, me.id, colleague.id, undefined, colleagueCookie).then((r) => r);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
      await fx.q('COMMIT');
      expect((await pending).statusCode).toBe(200);
    } finally {
      await fx.q('ROLLBACK');
    }
    expect(await caseRow(id)).toMatchObject({ assigneeId: me.id });
  });
});

describe('B19 complete and B20 reopen', () => {
  it('completes with open stages, keeps the progress and changes only the status record', async () => {
    const id = await newCase();
    const before = await caseRow(id);
    const key = randomUUID();
    const res = await complete(id, me.id, key);
    expect(res.statusCode).toBe(200);
    const body = res.json<Record<string, unknown>>();
    expect(body).toEqual({ status: 'completed', assignee: staffRef(me) });
    const row = await caseRow(id);
    expect(row).toMatchObject({
      status: 'completed',
      statusChangedBy: me.id,
      assigneeId: me.id,
      assigneeChangedAt: null,
      lastChangedAt: before?.lastChangedAt,
      lastSavedAt: before?.lastSavedAt,
    });
    expect(Date.now() - row!.statusChangedAt!.getTime()).toBeLessThan(60_000);
    expect(await areaVersions(id)).toEqual({ basic: 1, progress: 1, log: 1 });
    expect(await caseLog(id, 'B19')).toEqual([
      { action: 'update', result: 'ok', patient_ids: [patientId] },
    ]);
    expect((await fx.saveRequest(key))?.['result']).toEqual(body);

    // 완료한 뒤에는 진행정보를 저장할 수 없습니다(FS-08-03).
    const save = await app.inject(
      appRequest('PUT', progressUrl(id), {
        cookie,
        key: randomUUID(),
        payload: { version: 1, stages: stages() },
      }),
    );
    expectError(save, 409, 'CASE_COMPLETED');
  });

  it('reopens and keeps the saved progress (FS-08-03)', async () => {
    const id = await newCase();
    const save = await app.inject(
      appRequest('PUT', progressUrl(id), {
        cookie,
        key: randomUUID(),
        payload: { version: 1, stages: stages(['planned_documents']) },
      }),
    );
    expect(save.statusCode).toBe(200);
    await arrange(id, { status: 'completed' });
    const key = randomUUID();
    const res = await reopen(id, me.id, key);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'in_progress', assignee: staffRef(me) });
    expect(await caseRow(id)).toMatchObject({ status: 'in_progress', statusChangedBy: me.id });
    expect(await areaVersions(id)).toEqual({ basic: 1, progress: 2, log: 1 });
    const stage = await db.caseStage.findUniqueOrThrow({
      where: { caseId_stageCode: { caseId: id, stageCode: 'planned_documents' } },
    });
    expect(stage.isDone).toBe(true);
    expect(await caseLog(id, 'B20')).toEqual([
      { action: 'update', result: 'ok', patient_ids: [patientId] },
    ]);
  });

  it('lets an admin who is not the assignee complete and reopen', async () => {
    const id = await newCase();
    await arrange(id, { assigneeId: colleague.id });
    const done = await complete(id, colleague.id, undefined, adminCookie);
    expect(done.statusCode).toBe(200);
    expect(done.json()).toEqual({ status: 'completed', assignee: staffRef(colleague) });
    const back = await reopen(id, colleague.id, undefined, adminCookie);
    expect(back.statusCode).toBe(200);
    expect(await caseRow(id)).toMatchObject({ status: 'in_progress', statusChangedBy: admin.id });
  });

  it('answers CASE_STATE_CHANGED when the status or the assignee differs from what the screen saw', async () => {
    const id = await newCase();
    await arrange(id, { status: 'completed' });
    const already = await complete(id, me.id);
    expectError(already, 409, 'CASE_STATE_CHANGED');
    expect(errorOf(already).details).toEqual({
      current: { status: 'completed', assignee: staffRef(me) },
    });

    const other = await newCase();
    const reopenOpen = await reopen(other, me.id);
    expectError(reopenOpen, 409, 'CASE_STATE_CHANGED');
    expect(errorOf(reopenOpen).details).toEqual({
      current: { status: 'in_progress', assignee: staffRef(me) },
    });

    await arrange(other, { assigneeId: colleague.id });
    // 담당자가 바뀌어 내가 담당자가 아니어도, 비교가 먼저이므로 CASE_STATE_CHANGED입니다(공통 규칙 8절 T12).
    const moved = await complete(other, me.id);
    expectError(moved, 409, 'CASE_STATE_CHANGED');
    expect(errorOf(moved).details).toEqual({
      current: { status: 'in_progress', assignee: staffRef(colleague) },
    });
    expect(await caseRow(other)).toMatchObject({ status: 'in_progress', statusChangedAt: null });
    expect(await caseLog(other, 'B19')).toEqual([]);
  });

  it('refuses a staff member who is not the assignee and records the refusal', async () => {
    const id = await newCase();
    const res = await complete(id, me.id, undefined, colleagueCookie);
    expectError(res, 403, 'NOT_CASE_OWNER');
    expect(errorOf(res).details).toEqual({ currentOwnerName: me.loginName });
    await arrange(id, { status: 'completed' });
    expectError(await reopen(id, me.id, undefined, colleagueCookie), 403, 'NOT_CASE_OWNER');
    expect(await caseRow(id)).toMatchObject({ status: 'completed', statusChangedAt: null });
    expect(await caseLog(id, 'B19', colleague.id)).toEqual([
      { action: 'update', result: 'NOT_CASE_OWNER', patient_ids: [patientId] },
    ]);
    expect(await caseLog(id, 'B20', colleague.id)).toEqual([
      { action: 'update', result: 'NOT_CASE_OWNER', patient_ids: [patientId] },
    ]);
  });

  it('rejects an expected status that the request cannot start from, and unknown fields', async () => {
    const id = await newCase();
    expectError(
      await post(completeUrl(id), expected(me.id, 'completed')),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await post(reopenUrl(id), expected(me.id, 'in_progress')),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await post(completeUrl(id), {}), 400, 'VALIDATION_FAILED');
    expectError(
      await post(completeUrl(id), { ...expected(me.id), status: 'completed' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(await caseRow(id)).toMatchObject({ status: 'in_progress' });
  });

  it('answers TARGET_DELETED for a case that does not exist', async () => {
    for (const res of [await complete(randomUUID(), me.id), await reopen(randomUUID(), me.id)]) {
      expectError(res, 404, 'TARGET_DELETED');
      expect(errorOf(res).details).toEqual({ target: 'case' });
    }
  });

  it('rolls back the status and the request record when the access log fails', async () => {
    const id = await newCase();
    const key = randomUUID();
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('log unavailable'));
    let res: Response;
    try {
      res = await complete(id, me.id, key);
    } finally {
      failure.mockRestore();
    }
    expectError(res, 500, 'SERVER_ERROR');
    expect(await caseRow(id)).toMatchObject({ status: 'in_progress', statusChangedAt: null });
    expect(await fx.saveRequest(key)).toBeUndefined();
  });
});

describe('B21 case delete', () => {
  it('deletes the case with everything attached and keeps the patient and other cases', async () => {
    const id = await newCase();
    const other = await newCase();
    const attached = await seeds.attachments(id, me.id, sessionId);
    const kept = await seeds.attachments(other, me.id, sessionId);
    const key = randomUUID();
    logs.clear();
    const res = await del(id, key);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');

    expect(await caseRow(id)).toBeNull();
    const counts = await fx.q(
      `SELECT
         (SELECT count(*) FROM case_diagnoses WHERE case_id=$1)::int AS diagnoses,
         (SELECT count(*) FROM case_progress WHERE case_id=$1)::int AS progress,
         (SELECT count(*) FROM case_stages WHERE case_id=$1)::int AS stages,
         (SELECT count(*) FROM disaster_logs WHERE case_id=$1)::int AS logs,
         (SELECT count(*) FROM document_jobs WHERE case_id=$1)::int AS jobs,
         (SELECT count(*) FROM document_job_forms WHERE job_id=$2)::int AS job_forms,
         (SELECT count(*) FROM document_job_items WHERE job_id=$2)::int AS job_items,
         (SELECT count(*) FROM documents WHERE case_id=$1)::int AS documents,
         (SELECT count(*) FROM document_common_values WHERE document_id=$3)::int AS doc_values,
         (SELECT count(*) FROM case_last_common_values WHERE case_id=$1)::int AS last_values,
         (SELECT count(*) FROM case_last_common_value_items WHERE case_id=$1)::int AS last_items`,
      [id, attached.jobId, attached.documentId],
    );
    expect(counts.rows[0]).toEqual({
      diagnoses: 0,
      progress: 0,
      stages: 0,
      logs: 0,
      jobs: 0,
      job_forms: 0,
      job_items: 0,
      documents: 0,
      doc_values: 0,
      last_values: 0,
      last_items: 0,
    });
    // 문서 파일은 놓은 파일 기록에, 문서 번호는 지운 번호 기록에 남습니다(API 03 B21, DB 통합 검토 2절).
    expect(await db.releasedFile.count({ where: { fileKey: attached.fileKey } })).toBe(1);
    expect(await db.deletedId.count({ where: { id: attached.documentId } })).toBe(1);

    // 환자, 다른 사건과 그 자료, 공통 항목은 그대로입니다.
    expect(await db.patient.count({ where: { id: patientId } })).toBe(1);
    expect(await caseRow(other)).not.toBeNull();
    expect(await db.document.count({ where: { id: kept.documentId } })).toBe(1);
    expect(await db.documentJob.count({ where: { id: kept.jobId } })).toBe(1);
    expect(await db.releasedFile.count({ where: { fileKey: kept.fileKey } })).toBe(0);
    expect(await db.commonItem.count({ where: { id: attached.commonItemId } })).toBe(1);

    expect(await caseLog(id, 'B21')).toEqual([
      { action: 'delete', result: 'ok', patient_ids: [patientId] },
    ]);
    const record = await fx.saveRequest(key);
    expect(record).toMatchObject({ result_status: 204, result: null });
    expect(logs.text()).not.toContain(SECRET_TEXT);

    // 같은 번호는 처음 결과(204), 다른 번호는 TARGET_DELETED입니다(API 03 B21 "이미 지워진 경우").
    const replay = await del(id, key);
    expect(replay.statusCode).toBe(204);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const again = await del(id);
    expectError(again, 404, 'TARGET_DELETED');
    expect(errorOf(again).details).toEqual({ target: 'case' });
  });

  it('lets an admin delete a case assigned to someone else', async () => {
    const id = await newCase();
    await arrange(id, { assigneeId: colleague.id, status: 'completed' });
    expect((await del(id, undefined, adminCookie)).statusCode).toBe(204);
    expect(await caseRow(id)).toBeNull();
    expect(await caseLog(id, 'B21', admin.id)).toEqual([
      { action: 'delete', result: 'ok', patient_ids: [patientId] },
    ]);
  });

  it('refuses the previous assignee and records the refusal (FS-08-04)', async () => {
    const id = await newCase();
    await arrange(id, { assigneeId: colleague.id });
    const key = randomUUID();
    const res = await del(id, key);
    expectError(res, 403, 'NOT_CASE_OWNER');
    expect(errorOf(res).details).toEqual({ currentOwnerName: colleague.loginName });
    expect(await caseRow(id)).not.toBeNull();
    expect(await fx.saveRequest(key)).toBeUndefined();
    expect(await caseLog(id, 'B21')).toEqual([
      { action: 'delete', result: 'NOT_CASE_OWNER', patient_ids: [patientId] },
    ]);
  });

  it('rejects a body, a missing request number and a case that does not exist', async () => {
    const id = await newCase();
    const withBody = await app.inject(
      appRequest('DELETE', caseUrl(id), { cookie, key: randomUUID(), payload: { force: true } }),
    );
    expectError(withBody, 400, 'VALIDATION_FAILED');
    expectError(
      await app.inject(appRequest('DELETE', caseUrl(id), { cookie })),
      400,
      'VALIDATION_FAILED',
    );
    expect(await caseRow(id)).not.toBeNull();
    const gone = await del(randomUUID());
    expectError(gone, 404, 'TARGET_DELETED');
    expect(errorOf(gone).details).toEqual({ target: 'case' });
  });

  it('takes the case row FOR UPDATE, so a pending area save ends with TARGET_DELETED', async () => {
    const id = await newCase();
    // FOR KEY SHARE와도 부딪치므로 기다립니다(FOR NO KEY UPDATE라면 기다리지 않음).
    await fx.q('BEGIN');
    let deleted: Response;
    try {
      await fx.q('SELECT id FROM cases WHERE id=$1 FOR KEY SHARE', [id]);
      const pending = del(id).then((r) => r);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
      await fx.q('COMMIT');
      deleted = await pending;
    } finally {
      await fx.q('ROLLBACK');
    }
    expect(deleted.statusCode).toBe(204);

    const next = await newCase();
    const [del2, save] = await queued(next, [
      () => del(next),
      () =>
        app.inject(
          appRequest('PUT', `/api/v1/cases/${next}/basic`, {
            cookie,
            key: randomUUID(),
            payload: { version: 1, name: '늦은 저장', diagnoses: [] },
          }),
        ),
    ]);
    expect(del2!.statusCode).toBe(204);
    expectError(save!, 404, 'TARGET_DELETED');
  });

  it('rolls back the delete and the request record when the access log fails', async () => {
    const id = await newCase();
    const key = randomUUID();
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('log unavailable'));
    let res: Response;
    try {
      res = await del(id, key);
    } finally {
      failure.mockRestore();
    }
    expectError(res, 500, 'SERVER_ERROR');
    expect(await caseRow(id)).not.toBeNull();
    expect(await fx.saveRequest(key)).toBeUndefined();
  });
});

describe('state actions together', () => {
  it('lets only one of two actions that saw the same state through (BR-TE-08)', async () => {
    const a = await newCase();
    const handovers = await queued(a, [
      () => handover(a, colleague.id, me.id),
      () => handover(a, admin.id, me.id),
    ]);
    expect(handovers.map((r) => r.statusCode)).toEqual([200, 409]);
    expect(errorOf(handovers[1]!).details).toEqual({
      current: { status: 'in_progress', assignee: staffRef(colleague) },
    });

    const b = await newCase();
    const completes = await queued(b, [() => complete(b, me.id), () => complete(b, me.id)]);
    expect(completes.map((r) => r.statusCode)).toEqual([200, 409]);
    expect(errorOf(completes[1]!).code).toBe('CASE_STATE_CHANGED');

    const c = await newCase();
    await arrange(c, { status: 'completed' });
    const reopens = await queued(c, [() => reopen(c, me.id), () => reopen(c, me.id)]);
    expect(reopens.map((r) => r.statusCode)).toEqual([200, 409]);

    const d = await newCase();
    const deletes = await queued(d, [() => del(d), () => del(d)]);
    expect(deletes.map((r) => r.statusCode)).toEqual([204, 404]);
  });

  it('keeps the saved progress when the save comes before completion (BR-TE-09, FS-08-03)', async () => {
    const id = await newCase();
    const [save, done] = await queued(id, [
      () =>
        app.inject(
          appRequest('PUT', progressUrl(id), {
            cookie,
            key: randomUUID(),
            payload: { version: 1, stages: stages(['planned_opinion']) },
          }),
        ),
      () => complete(id, me.id),
    ]);
    expect(save!.statusCode).toBe(200);
    expect(done!.statusCode).toBe(200);
    expect(await caseRow(id)).toMatchObject({ status: 'completed' });
    expect(await areaVersions(id)).toEqual({ basic: 1, progress: 2, log: 1 });
  });

  it('refuses the save with CASE_COMPLETED when completion comes first (BR-TE-09, FS-08-03)', async () => {
    const id = await newCase();
    const key = randomUUID();
    const [done, save] = await queued(id, [
      () => complete(id, me.id),
      () =>
        app.inject(
          appRequest('PUT', progressUrl(id), {
            cookie,
            key,
            payload: { version: 1, stages: stages(['planned_opinion']) },
          }),
        ),
    ]);
    expect(done!.statusCode).toBe(200);
    expectError(save!, 409, 'CASE_COMPLETED');
    expect(await areaVersions(id)).toEqual({ basic: 1, progress: 1, log: 1 });
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('lets a handover and an area save of the same case both through, one after the other (BR-TE-09)', async () => {
    const id = await newCase();
    const [moved, save] = await queued(id, [
      () => handover(id, colleague.id, me.id),
      () =>
        app.inject(
          appRequest('PUT', progressUrl(id), {
            cookie,
            key: randomUUID(),
            payload: { version: 1, stages: stages(['planned_documents']) },
          }),
        ),
    ]);
    expect(moved!.statusCode).toBe(200);
    // 일반 저장은 담당자와 관계없이 됩니다(FS-08-01).
    expect(save!.statusCode).toBe(200);
    expect(await caseRow(id)).toMatchObject({ assigneeId: colleague.id });
    expect(await areaVersions(id)).toEqual({ basic: 1, progress: 2, log: 1 });
  });

  it('refuses completion by the old assignee when a handover comes first (BR-TE-09)', async () => {
    const id = await newCase();
    const [moved, done] = await queued(id, [
      () => handover(id, colleague.id, me.id),
      () => complete(id, me.id),
    ]);
    expect(moved!.statusCode).toBe(200);
    expectError(done!, 409, 'CASE_STATE_CHANGED');
    expect(await caseRow(id)).toMatchObject({ assigneeId: colleague.id, status: 'in_progress' });
  });

  it('rejects an actor suspended while waiting for the account lock (BR-TE-10)', async () => {
    const actor = await fx.account();
    const calls: ((id: string, c: string) => Promise<Response>)[] = [
      (id, c) => handover(id, me.id, actor.id, undefined, c),
      (id, c) => complete(id, actor.id, undefined, c),
      (id, c) => del(id, undefined, c),
    ];
    for (const call of calls) {
      const session = await fx.session(actor.id);
      const id = await newCase();
      await arrange(id, { assigneeId: actor.id });
      await fx.q('BEGIN');
      let res: Response;
      try {
        await fx.q('SELECT id FROM staff_accounts WHERE id=$1 FOR UPDATE', [actor.id]);
        const pending = call(id, session.cookie).then((r) => r);
        await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
        await fx.q(`UPDATE staff_accounts SET status='suspended' WHERE id=$1`, [actor.id]);
        await fx.q('COMMIT');
        res = await pending;
      } finally {
        await fx.q('ROLLBACK');
      }
      expectError(res, 401, 'SESSION_ENDED');
      expect(await caseRow(id)).toMatchObject({ assigneeId: actor.id, status: 'in_progress' });
      await fx.q(`UPDATE staff_accounts SET status='active' WHERE id=$1`, [actor.id]);
    }
  });

  // 같은 번호 다시 보내기, 내용이 다른 같은 번호, 닫은 번호(BR-TE-05).
  it.each([
    ['B18', (id: string, key: string) => handover(id, colleague.id, me.id, key), 200],
    ['B19', (id: string, key: string) => complete(id, me.id, key), 200],
    ['B21', (id: string, key: string) => del(id, key), 204],
  ] as const)(
    '%s replays the first result for the same request number and refuses a reused or closed one',
    async (_code, call, status) => {
      const id = await newCase();
      const key = randomUUID();
      const first = await call(id, key);
      expect(first.statusCode).toBe(status);
      const replay = await call(id, key);
      expect(replay.statusCode).toBe(status);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.body).toBe(first.body);

      const other = await newCase();
      const reused = await call(other, key);
      expectError(reused, 409, 'REQUEST_ID_REUSED');
      expect(await caseRow(other)).toMatchObject({ assigneeId: me.id, status: 'in_progress' });

      const closedKey = randomUUID();
      await fx.q(
        'INSERT INTO save_requests (request_id, account_id, closed_at) VALUES ($1,$2,now())',
        [closedKey, me.id],
      );
      expectError(await call(other, closedKey), 409, 'REQUEST_CLOSED');
      expect(await caseRow(other)).toMatchObject({ assigneeId: me.id, status: 'in_progress' });
    },
  );

  it('rejects requests without a session, from suspended accounts and before the setup gate', async () => {
    const id = await newCase();
    const calls: [string, string, unknown][] = [
      ['POST', handoverUrl(id), { newAssigneeId: colleague.id, ...expected(me.id) }],
      ['POST', completeUrl(id), expected(me.id)],
      ['POST', reopenUrl(id), expected(me.id, 'completed')],
      ['DELETE', caseUrl(id), undefined],
    ];
    const gates = [
      [{ status: 'suspended' as const }, 401, 'SESSION_ENDED', { reason: 'account_suspended' }],
      [{ mustChangePassword: true }, 403, 'SETUP_REQUIRED', { step: 'change_password' }],
    ] as const;
    for (const [method, url, payload] of calls) {
      const m = method as 'POST' | 'DELETE';
      const anonymous = await app.inject(appRequest(m, url, { key: randomUUID(), payload }));
      expectError(anonymous, 401, 'SESSION_ENDED');
      expect(errorOf(anonymous).details).toEqual({});
      for (const [options, status, code, details] of gates) {
        const account = await fx.account(options);
        const session = await fx.session(account.id);
        const key = randomUUID();
        const res = await app.inject(appRequest(m, url, { cookie: session.cookie, key, payload }));
        expectError(res, status, code);
        expect(errorOf(res).details).toEqual(details);
        expect(await fx.saveRequest(key)).toBeUndefined();
      }
    }
    expect(await caseRow(id)).toMatchObject({ assigneeId: me.id, status: 'in_progress' });
  });
});
