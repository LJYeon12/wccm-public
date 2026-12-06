// B13, B15, B17: 사건 세 영역 저장(환자·사건 API 7절). 실제 DB에서 버전 비교, 사건 행 락, 영역 독립,
// 입력 검사, 완료 사건 규칙, 구간 담당자 확인, 민감값 보호를 확인합니다.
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
let me: { id: string; loginName: string };
let cookie: string;
let patientId: string;
const logs = captureLogs();
/** 병명 글, 기타 내용, 재해일지는 민감값입니다(API 공통 규칙 9절). 기록과 오류 응답에 나오지 않아야 합니다. */
const SECRET_TEXT = '왼쪽무릎반월상연골파열';
const SECRET_NOTE = '근로복지공단재심사청구';
const SECRET_LOG = '작업중추락하여허리를다침';

type StageCode = (typeof STAGE_ORDER)[number];
interface StageInput {
  code: string;
  isDone: boolean;
  doneDate: string | null;
  assigneeId: string | null;
  note: string | null;
}
type Response = Awaited<ReturnType<AppInstance['inject']>>;

const basicUrl = (id: string) => `/api/v1/cases/${id}/basic`;
const progressUrl = (id: string) => `/api/v1/cases/${id}/progress`;
const logUrl = (id: string) => `/api/v1/cases/${id}/disaster-log`;

function put(url: string, payload: unknown, key = randomUUID(), sessionCookie = cookie) {
  return app.inject(appRequest('PUT', url, { cookie: sessionCookie, key, payload }));
}
function stages(overrides: Partial<Record<StageCode, Partial<StageInput>>> = {}): StageInput[] {
  return STAGE_ORDER.map((code) => ({
    code,
    isDone: false,
    doneDate: null,
    assigneeId: null,
    note: null,
    ...overrides[code],
  }));
}
function errorOf(res: Response) {
  return res.json<ErrorBody>().error;
}
function fieldsOf(res: Response) {
  return (errorOf(res).details as { fields: { field: string; reason: string }[] }).fields;
}
function expectError(res: Response, status: number, code: string) {
  expect(res.statusCode).toBe(status);
  expect(errorOf(res).code).toBe(code);
}
function expectSaved(res: Response, caseId: string, version: number) {
  expect(res.statusCode).toBe(200);
  const saved = res.json<Record<string, unknown>>();
  expect(Object.keys(saved).sort()).toEqual(['id', 'savedAt', 'savedByName', 'version']);
  expect(saved).toMatchObject({ id: caseId, version, savedByName: me.loginName });
  expect(saved['savedAt']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
  return saved;
}
/** 이 시험 연결이 잡은 락 때문에 기다리는 연결 수 */
const countWaiters = () => countLockWaiters(fx);

/** B10으로 사건을 만들고, 마지막 변경일을 사흘 전으로 돌려 둡니다(저장이 고치는지 보기 위함). */
async function newCase(): Promise<string> {
  const id = randomUUID();
  const res = await app.inject(
    appRequest('POST', '/api/v1/cases', {
      cookie,
      key: randomUUID(),
      payload: {
        id,
        patientId,
        name: '처음 이름',
        diagnoses: [{ major: 'injury', sub: 'neck', text: '처음 병명' }],
      },
    }),
  );
  expect(res.statusCode).toBe(201);
  await fx.q(`UPDATE cases SET last_changed_at = now() - interval '3 days' WHERE id=$1`, [id]);
  return id;
}
async function caseRow(id: string) {
  return db.case.findUniqueOrThrow({ where: { id } });
}
async function lastChangedIsRecent(id: string) {
  const row = await caseRow(id);
  expect(Date.now() - row.lastChangedAt.getTime()).toBeLessThan(60_000);
}
async function versions(id: string) {
  const [c, p, l] = await Promise.all([
    caseRow(id),
    db.caseProgress.findUniqueOrThrow({ where: { caseId: id } }),
    db.disasterLog.findUniqueOrThrow({ where: { caseId: id } }),
  ]);
  return { basic: c.basicVersion, progress: p.version, log: l.version };
}
async function caseLog(caseId: string, code: string) {
  const res = await fx.q(
    'SELECT action, result, patient_ids FROM access_logs WHERE account_id=$1 AND request_code=$2 AND case_id=$3',
    [me.id, code, caseId],
  );
  return res.rows as { action: string; result: string; patient_ids: string[] }[];
}

beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  me = await fx.account();
  cookie = (await fx.session(me.id)).cookie;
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

describe('B13 basic info save', () => {
  it('replaces the name and diagnosis rows in the received order and touches nothing else', async () => {
    const id = await newCase();
    const before = await caseRow(id);
    const key = randomUUID();
    logs.clear();
    const payload = {
      version: 1,
      name: ' 고친 이름 ',
      diagnoses: [
        { major: 'disease', sub: 'musculoskeletal', text: ` ${SECRET_TEXT} ` },
        { major: null, sub: null, text: '' },
        { major: 'injury', sub: null, text: '' },
        { major: null, sub: null, text: '글만\r\n있음' },
        { major: 'other', sub: null, text: '' },
      ],
    };
    const res = await put(basicUrl(id), payload, key);
    const saved = expectSaved(res, id, 2);

    const row = await caseRow(id);
    expect(row).toMatchObject({
      name: '고친 이름',
      basicVersion: 2,
      status: before.status,
      assigneeId: before.assigneeId,
      lastSavedBy: me.id,
      lastSavedByName: me.loginName,
    });
    await lastChangedIsRecent(id);
    expect(
      await db.caseDiagnosis.findMany({
        where: { caseId: id },
        orderBy: { position: 'asc' },
        select: { position: true, majorCode: true, subCode: true, freeText: true },
      }),
    ).toEqual([
      { position: 0, majorCode: 'disease', subCode: 'musculoskeletal', freeText: SECRET_TEXT },
      { position: 1, majorCode: null, subCode: null, freeText: '' },
      { position: 2, majorCode: 'injury', subCode: null, freeText: '' },
      { position: 3, majorCode: null, subCode: null, freeText: '글만\n있음' },
      { position: 4, majorCode: 'other', subCode: null, freeText: '' },
    ]);
    // 진행정보와 재해일지는 함께 저장되지 않습니다(FS-02-03 검수 기준).
    expect(await versions(id)).toEqual({ basic: 2, progress: 1, log: 1 });

    expect(await caseLog(id, 'B13')).toEqual([
      { action: 'update', result: 'ok', patient_ids: [patientId] },
    ]);
    const record = await fx.saveRequest(key);
    expect(Object.keys(record?.['result'] as object).sort()).toEqual([
      'id',
      'savedAt',
      'savedByName',
      'version',
    ]);
    expect(JSON.stringify(record)).not.toContain(SECRET_TEXT);
    expect(logs.text()).not.toContain(SECRET_TEXT);

    const replay = await put(basicUrl(id), payload, key);
    expect(replay.statusCode).toBe(200);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(saved);
    expect((await caseRow(id)).basicVersion).toBe(2);
    expectError(
      await put(basicUrl(id), { ...payload, name: '다른 이름' }, key),
      409,
      'REQUEST_ID_REUSED',
    );
  });

  it('deletes every row when the list is empty and leaves other cases alone', async () => {
    const id = await newCase();
    const other = await newCase();
    expectSaved(await put(basicUrl(id), { version: 1, name: '', diagnoses: [] }), id, 2);
    expect(await caseRow(id)).toMatchObject({ name: '' });
    expect(await db.caseDiagnosis.count({ where: { caseId: id } })).toBe(0);
    expect(await db.caseDiagnosis.count({ where: { caseId: other } })).toBe(1);
  });

  it('saves a completed case (FS-02-03)', async () => {
    const id = await newCase();
    await fx.q(`UPDATE cases SET status='completed' WHERE id=$1`, [id]);
    expectSaved(
      await put(basicUrl(id), { version: 1, name: '완료 뒤 수정', diagnoses: [] }),
      id,
      2,
    );
    expect(await caseRow(id)).toMatchObject({ status: 'completed', name: '완료 뒤 수정' });
  });

  it('rejects bad input with the row number, without echoing values, and saves nothing', async () => {
    const id = await newCase();
    const key = randomUUID();
    logs.clear();
    const res = await put(
      basicUrl(id),
      {
        version: 1,
        name: `${SECRET_TEXT}${'나'.repeat(90)}`,
        diagnoses: [
          { major: 'injury', sub: 'neck', text: SECRET_TEXT },
          { major: 'other', sub: 'neck', text: '' },
          { major: 'disease', sub: 'neck', text: '' },
          { major: null, sub: null, text: SECRET_TEXT.repeat(5) },
          { major: null, sub: null, text: `${SECRET_TEXT}\u0000` },
        ],
      },
      key,
    );
    expectError(res, 400, 'VALIDATION_FAILED');
    expect(fieldsOf(res)).toEqual([
      { field: 'name', reason: 'too_long' },
      { field: 'diagnoses[1].sub', reason: 'category_mismatch' },
      { field: 'diagnoses[2].sub', reason: 'category_invalid' },
      { field: 'diagnoses[3].text', reason: 'too_long' },
      { field: 'diagnoses[4].text', reason: 'invalid_char' },
    ]);
    expect(res.body).not.toContain(SECRET_TEXT);
    expect(logs.text()).not.toContain(SECRET_TEXT);
    expect(await caseRow(id)).toMatchObject({ name: '처음 이름', basicVersion: 1 });
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('rejects a missing version, missing fields and unknown fields by schema', async () => {
    const id = await newCase();
    expectError(await put(basicUrl(id), { name: '', diagnoses: [] }), 400, 'VALIDATION_FAILED');
    expectError(await put(basicUrl(id), { version: 1, name: '' }), 400, 'VALIDATION_FAILED');
    expectError(
      await put(basicUrl(id), { version: 1, name: '', diagnoses: [], status: 'completed' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await app.inject(
        appRequest('PUT', basicUrl(id), {
          cookie,
          payload: { version: 1, name: '', diagnoses: [] },
        }),
      ),
      400,
      'VALIDATION_FAILED',
    );
    expect((await caseRow(id)).basicVersion).toBe(1);
  });

  it('answers VERSION_CONFLICT with only the version, saver and time', async () => {
    const id = await newCase();
    expectSaved(await put(basicUrl(id), { version: 1, name: '앞선값', diagnoses: [] }), id, 2);
    const key = randomUUID();
    const res = await put(
      basicUrl(id),
      { version: 1, name: '늦은 저장', diagnoses: [{ major: null, sub: null, text: SECRET_TEXT }] },
      key,
    );
    expectError(res, 409, 'VERSION_CONFLICT');
    const details = errorOf(res).details;
    expect(Object.keys(details).sort()).toEqual(['latestVersion', 'savedAt', 'savedByName']);
    expect(details).toMatchObject({ latestVersion: 2, savedByName: me.loginName });
    expect(details['savedAt']).toMatch(/\+09:00$/);
    expect(res.body).not.toContain('앞선값');
    expect(res.body).not.toContain(SECRET_TEXT);
    expect(await caseRow(id)).toMatchObject({ name: '앞선값', basicVersion: 2 });
    expect(await db.caseDiagnosis.count({ where: { caseId: id } })).toBe(0);
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('answers TARGET_DELETED for a case that does not exist, before the version', async () => {
    const res = await put(basicUrl(randomUUID()), { version: 99, name: '', diagnoses: [] });
    expectError(res, 404, 'TARGET_DELETED');
    expect(errorOf(res).details).toEqual({ target: 'case' });
  });

  it('rolls back the case, its rows and the request record when the access log fails', async () => {
    const id = await newCase();
    const key = randomUUID();
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('log unavailable'));
    let res: Response;
    logs.clear();
    try {
      res = await put(
        basicUrl(id),
        {
          version: 1,
          name: '저장 안 됨',
          diagnoses: [{ major: null, sub: null, text: SECRET_TEXT }],
        },
        key,
      );
    } finally {
      failure.mockRestore();
    }
    expectError(res, 500, 'SERVER_ERROR');
    expect(res.body).not.toContain(SECRET_TEXT);
    // 500은 오류 내용을 서버 로그에 남기는 경로입니다. 그래도 병명 글은 없어야 합니다(BR-TE-07, lane g 검토 R2).
    expect(logs.text()).toContain('처리하지 못한 오류');
    expect(logs.text()).not.toContain(SECRET_TEXT);
    expect(await caseRow(id)).toMatchObject({ name: '처음 이름', basicVersion: 1 });
    expect(await db.caseDiagnosis.count({ where: { caseId: id } })).toBe(1);
    expect(await fx.saveRequest(key)).toBeUndefined();
  });
});

describe('B15 progress save', () => {
  it('saves the 10 stages, keeps the assignee and note when unchecking, and touches nothing else', async () => {
    const id = await newCase();
    const helper = await fx.account();
    const first = stages({
      planned_documents: { isDone: true, doneDate: '2026-11-01', assigneeId: me.id },
      planned_other: {
        isDone: true,
        doneDate: '2026-11-02',
        assigneeId: helper.id,
        note: ` ${SECRET_NOTE} `,
      },
      // 체크했는데 날짜가 빈 구간과 미래 날짜는 받습니다(FS-02-06).
      claimed_committee: { isDone: true, doneDate: null, assigneeId: helper.id },
      approved_other: { isDone: true, doneDate: '2099-12-31', note: '여러 줄\r\n기타' },
    });
    const key = randomUUID();
    logs.clear();
    expectSaved(await put(progressUrl(id), { version: 1, stages: first }, key), id, 2);
    await lastChangedIsRecent(id);
    expect(await versions(id)).toEqual({ basic: 1, progress: 2, log: 1 });
    expect(await db.caseProgress.findUniqueOrThrow({ where: { caseId: id } })).toMatchObject({
      lastSavedBy: me.id,
      lastSavedByName: me.loginName,
    });

    // 완료 체크를 풀면 화면은 날짜만 비워 보냅니다. 담당자와 기타 내용, 다른 구간은 그대로입니다(FS-02-07).
    const second = stages({
      planned_documents: { isDone: true, doneDate: '2026-11-01', assigneeId: me.id },
      planned_other: { isDone: false, doneDate: null, assigneeId: helper.id, note: SECRET_NOTE },
      claimed_committee: { isDone: true, doneDate: null, assigneeId: helper.id },
      approved_other: { isDone: true, doneDate: '2099-12-31', note: '여러 줄\n기타' },
    });
    expectSaved(await put(progressUrl(id), { version: 2, stages: second }, randomUUID()), id, 3);

    const read = await app.inject(appRequest('GET', progressUrl(id), { cookie }));
    expect(read.statusCode).toBe(200);
    const view = read.json<{
      stages: ({ code: string } & Record<string, unknown>)[];
      version: number;
    }>();
    expect(view.version).toBe(3);
    const byCode: Record<string, unknown> = Object.fromEntries(view.stages.map((s) => [s.code, s]));
    expect(byCode['planned_documents']).toMatchObject({
      isDone: true,
      doneDate: '2026-11-01',
      assignee: { id: me.id },
      note: null,
    });
    expect(byCode['planned_other']).toMatchObject({
      isDone: false,
      doneDate: null,
      assignee: { id: helper.id },
      note: SECRET_NOTE,
    });
    expect(byCode['claimed_committee']).toMatchObject({ isDone: true, doneDate: null });
    expect(byCode['approved_other']).toMatchObject({
      isDone: true,
      doneDate: '2099-12-31',
      assignee: null,
      note: '여러 줄\n기타',
    });
    expect(byCode['planned_opinion']).toMatchObject({ isDone: false, assignee: null, note: null });

    expect(await caseLog(id, 'B15')).toHaveLength(2);
    expect((await caseLog(id, 'B15'))[0]).toEqual({
      action: 'update',
      result: 'ok',
      patient_ids: [patientId],
    });
    expect(JSON.stringify(await fx.saveRequest(key))).not.toContain(SECRET_NOTE);
    expect(logs.text()).not.toContain(SECRET_NOTE);
  });

  it('accepts the stages in any order and gives back the first result for the same request', async () => {
    const id = await newCase();
    const key = randomUUID();
    const payload = { version: 1, stages: stages({ approved_leave: { isDone: true } }).reverse() };
    const saved = expectSaved(await put(progressUrl(id), payload, key), id, 2);
    const replay = await put(progressUrl(id), payload, key);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(saved);
    expect((await versions(id)).progress).toBe(2);
  });

  it('rejects a completed case with CASE_COMPLETED, also for an admin (FS-08-03)', async () => {
    const id = await newCase();
    await fx.q(`UPDATE cases SET status='completed' WHERE id=$1`, [id]);
    const admin = await fx.account({ role: 'admin' });
    const adminCookie = (await fx.session(admin.id)).cookie;
    for (const c of [cookie, adminCookie]) {
      const key = randomUUID();
      const res = await put(progressUrl(id), { version: 1, stages: stages() }, key, c);
      expectError(res, 409, 'CASE_COMPLETED');
      expect(errorOf(res).details).toEqual({});
      expect(await fx.saveRequest(key)).toBeUndefined();
    }
    expect((await versions(id)).progress).toBe(1);
  });

  it('rejects a newly chosen suspended stage assignee but keeps one that was already there (FS-02-06)', async () => {
    const id = await newCase();
    const kept = await fx.account();
    const fresh = await fx.account({ status: 'suspended' });
    expectSaved(
      await put(progressUrl(id), {
        version: 1,
        stages: stages({ planned_documents: { isDone: true, assigneeId: kept.id } }),
      }),
      id,
      2,
    );
    await fx.q(`UPDATE staff_accounts SET status='suspended' WHERE id=$1`, [kept.id]);

    const res = await put(progressUrl(id), {
      version: 2,
      stages: stages({
        planned_documents: { isDone: true, assigneeId: kept.id },
        approved_leave: { assigneeId: fresh.id },
        planned_opinion: { assigneeId: fresh.id },
      }),
    });
    expectError(res, 409, 'ASSIGNEE_UNAVAILABLE');
    expect(errorOf(res).details).toEqual({ stageCodes: ['planned_opinion', 'approved_leave'] });
    expect((await versions(id)).progress).toBe(2);

    expectSaved(
      await put(progressUrl(id), {
        version: 2,
        stages: stages({ planned_documents: { isDone: false, assigneeId: kept.id } }),
      }),
      id,
      3,
    );
  });

  it.each([
    [
      'a duplicated stage',
      (s: StageInput[]) => {
        s[9]!.code = 'planned_documents';
      },
      'stages[9].code',
      'duplicate_stage',
    ],
    [
      'a date on an open stage',
      (s: StageInput[]) => {
        s[1]!.doneDate = '2026-11-01';
      },
      'stages[1].doneDate',
      'not_done',
    ],
    [
      'a date that does not exist',
      (s: StageInput[]) => {
        s[0]!.isDone = true;
        s[0]!.doneDate = '2026-02-30';
      },
      'stages[0].doneDate',
      'date',
    ],
    [
      'a date in another shape',
      (s: StageInput[]) => {
        s[0]!.isDone = true;
        s[0]!.doneDate = '2026-1-5';
      },
      'stages[0].doneDate',
      'date',
    ],
    [
      'a note on a stage without notes',
      (s: StageInput[]) => {
        s[0]!.note = '';
      },
      'stages[0].note',
      'not_allowed',
    ],
    [
      'a 51-character planned note',
      (s: StageInput[]) => {
        s[2]!.note = '가'.repeat(51);
      },
      'stages[2].note',
      'too_long',
    ],
    [
      'a 51-character claimed note',
      (s: StageInput[]) => {
        s[5]!.note = '가'.repeat(51);
      },
      'stages[5].note',
      'too_long',
    ],
    [
      'a 201-character approved note',
      (s: StageInput[]) => {
        s[9]!.note = '가'.repeat(201);
      },
      'stages[9].note',
      'too_long',
    ],
    [
      'a control character in a note',
      (s: StageInput[]) => {
        s[9]!.note = `${SECRET_NOTE}\u0007`;
      },
      'stages[9].note',
      'invalid_char',
    ],
    [
      'an account that does not exist',
      (s: StageInput[]) => {
        s[4]!.assigneeId = randomUUID();
      },
      'stages[4].assigneeId',
      'invalid_value',
    ],
  ])('rejects %s and saves nothing', async (_label, change, field, reason) => {
    const id = await newCase();
    const list = stages();
    change(list);
    const key = randomUUID();
    logs.clear();
    const res = await put(progressUrl(id), { version: 1, stages: list }, key);
    expectError(res, 400, 'VALIDATION_FAILED');
    expect(fieldsOf(res)).toEqual([{ field, reason }]);
    expect(res.body).not.toContain(SECRET_NOTE);
    expect(logs.text()).not.toContain(SECRET_NOTE);
    expect((await versions(id)).progress).toBe(1);
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('accepts the note limits 50, 50 and 200, and a leap day', async () => {
    const id = await newCase();
    const list = stages({
      planned_other: { note: '가'.repeat(50) },
      claimed_other: { note: ` ${'나'.repeat(50)} ` },
      approved_other: { note: `${'다'.repeat(198)}\r\n다` },
      approved_disability: { isDone: true, doneDate: '2028-02-29' },
    });
    expectSaved(await put(progressUrl(id), { version: 1, stages: list }), id, 2);
  });

  it('rejects fewer or more than 10 stages, unknown codes and unknown fields by schema', async () => {
    const id = await newCase();
    for (const list of [
      stages().slice(0, 9),
      [...stages(), stages()[0]],
      stages().map((s, i) => (i === 0 ? { ...s, code: 'planned_unknown' } : s)),
      stages().map((s, i) => (i === 0 ? { ...s, extra: 1 } : s)),
    ]) {
      expectError(
        await put(progressUrl(id), { version: 1, stages: list }),
        400,
        'VALIDATION_FAILED',
      );
    }
    expect((await versions(id)).progress).toBe(1);
  });

  it('answers VERSION_CONFLICT and TARGET_DELETED', async () => {
    const id = await newCase();
    expectSaved(await put(progressUrl(id), { version: 1, stages: stages() }), id, 2);
    const late = await put(progressUrl(id), {
      version: 1,
      stages: stages({ planned_other: { note: SECRET_NOTE } }),
    });
    expectError(late, 409, 'VERSION_CONFLICT');
    expect(errorOf(late).details).toMatchObject({ latestVersion: 2, savedByName: me.loginName });
    expect(late.body).not.toContain(SECRET_NOTE);
    const gone = await put(progressUrl(randomUUID()), { version: 1, stages: stages() });
    expectError(gone, 404, 'TARGET_DELETED');
    expect(errorOf(gone).details).toEqual({ target: 'case' });
  });

  it('locks the stage assignee accounts before the case row and checks them after the wait', async () => {
    const id = await newCase();
    const helper = await fx.account();
    const key = randomUUID();
    await fx.q('BEGIN');
    try {
      // 계정 중지와 같은 락(FOR UPDATE)을 구간 담당자 계정 행에 잡아 둡니다.
      await fx.q('SELECT id FROM staff_accounts WHERE id=$1 FOR UPDATE', [helper.id]);
      const pending = put(
        progressUrl(id),
        { version: 1, stages: stages({ claimed_other: { assigneeId: helper.id } }) },
        key,
      ).then((r) => r);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
      // 저장은 계정 행에서 기다리는 중이므로 사건 행은 아직 잡지 않았습니다(인증·권한 설계 9절 락 순서).
      await fx.q('SELECT id FROM cases WHERE id=$1 FOR NO KEY UPDATE NOWAIT', [id]);
      await fx.q(`UPDATE staff_accounts SET status='suspended' WHERE id=$1`, [helper.id]);
      await fx.q('COMMIT');
      const res = await pending;
      expectError(res, 409, 'ASSIGNEE_UNAVAILABLE');
      expect(errorOf(res).details).toEqual({ stageCodes: ['claimed_other'] });
    } finally {
      await fx.q('ROLLBACK');
    }
    expect(await fx.saveRequest(key)).toBeUndefined();
    expect((await versions(id)).progress).toBe(1);
  });

  it('follows the real order when completion takes the case row first (FS-08-03)', async () => {
    const id = await newCase();
    const key = randomUUID();
    await fx.q('BEGIN');
    try {
      await fx.q('SELECT id FROM cases WHERE id=$1 FOR NO KEY UPDATE', [id]);
      const pending = put(progressUrl(id), { version: 1, stages: stages() }, key).then((r) => r);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
      await fx.q(`UPDATE cases SET status='completed' WHERE id=$1`, [id]);
      await fx.q('COMMIT');
      expectError(await pending, 409, 'CASE_COMPLETED');
    } finally {
      await fx.q('ROLLBACK');
    }
    expect((await versions(id)).progress).toBe(1);
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('rejects a saver suspended while waiting for the account lock', async () => {
    const account = await fx.account();
    const session = await fx.session(account.id);
    const id = await newCase();
    const key = randomUUID();
    await fx.q('BEGIN');
    try {
      await fx.q('SELECT id FROM staff_accounts WHERE id=$1 FOR UPDATE', [account.id]);
      const pending = put(
        progressUrl(id),
        { version: 1, stages: stages() },
        key,
        session.cookie,
      ).then((r) => r);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
      await fx.q(`UPDATE staff_accounts SET status='suspended' WHERE id=$1`, [account.id]);
      await fx.q('COMMIT');
      const res = await pending;
      expectError(res, 401, 'SESSION_ENDED');
    } finally {
      await fx.q('ROLLBACK');
    }
    expect(await fx.saveRequest(key)).toBeUndefined();
    expect((await versions(id)).progress).toBe(1);
  });
});

describe('B17 disaster log save', () => {
  it('saves the body with line breaks, touches nothing else and keeps the text out of records', async () => {
    const id = await newCase();
    const key = randomUUID();
    logs.clear();
    const body = ` ${SECRET_LOG}\r\n둘째 줄\t탭 `;
    expectSaved(await put(logUrl(id), { version: 1, body }, key), id, 2);
    expect(await db.disasterLog.findUniqueOrThrow({ where: { caseId: id } })).toMatchObject({
      body: `${SECRET_LOG}\n둘째 줄\t탭`,
      version: 2,
      lastSavedBy: me.id,
      lastSavedByName: me.loginName,
    });
    await lastChangedIsRecent(id);
    expect(await versions(id)).toEqual({ basic: 1, progress: 1, log: 2 });
    expect(await caseLog(id, 'B17')).toEqual([
      { action: 'update', result: 'ok', patient_ids: [patientId] },
    ]);
    expect(JSON.stringify(await fx.saveRequest(key))).not.toContain(SECRET_LOG);
    expect(logs.text()).not.toContain(SECRET_LOG);
  });

  it('counts 1,000 characters after trimming with CRLF as one, and rejects 1,001', async () => {
    const id = await newCase();
    expectSaved(
      await put(logUrl(id), { version: 1, body: `  ${'가'.repeat(998)}\r\n가  ` }),
      id,
      2,
    );
    const key = randomUUID();
    logs.clear();
    const over = await put(
      logUrl(id),
      { version: 2, body: `${SECRET_LOG}${'가'.repeat(990)}` },
      key,
    );
    expectError(over, 400, 'VALIDATION_FAILED');
    expect(fieldsOf(over)).toEqual([{ field: 'body', reason: 'too_long' }]);
    expect(over.body).not.toContain(SECRET_LOG);
    expect(logs.text()).not.toContain(SECRET_LOG);
    expect(await fx.saveRequest(key)).toBeUndefined();
    const nul = await put(logUrl(id), { version: 2, body: `${SECRET_LOG}\u0000` });
    expect(fieldsOf(nul)).toEqual([{ field: 'body', reason: 'invalid_char' }]);
    expect((await versions(id)).log).toBe(2);
  });

  it('saves a completed case (FS-02-08)', async () => {
    const id = await newCase();
    await fx.q(`UPDATE cases SET status='completed' WHERE id=$1`, [id]);
    expectSaved(await put(logUrl(id), { version: 1, body: '완료 뒤 작성' }), id, 2);
  });

  it('answers VERSION_CONFLICT and TARGET_DELETED', async () => {
    const id = await newCase();
    expectSaved(await put(logUrl(id), { version: 1, body: '앞선값' }), id, 2);
    const late = await put(logUrl(id), { version: 1, body: SECRET_LOG });
    expectError(late, 409, 'VERSION_CONFLICT');
    expect(errorOf(late).details).toMatchObject({ latestVersion: 2, savedByName: me.loginName });
    expect(late.body).not.toContain(SECRET_LOG);
    expect(late.body).not.toContain('앞선값');
    expectError(await put(logUrl(randomUUID()), { version: 1, body: '' }), 404, 'TARGET_DELETED');
    expectError(await put(logUrl(id), { version: 2 }), 400, 'VALIDATION_FAILED');
  });
});

describe('area saves together', () => {
  it('lets only one of two saves with the same version through (BR-TE-08)', async () => {
    for (const [url, a, b] of [
      [basicUrl, { name: '가', diagnoses: [] }, { name: '나', diagnoses: [] }],
      [progressUrl, { stages: stages() }, { stages: stages({ approved_leave: { isDone: true } }) }],
      [logUrl, { body: '가' }, { body: '나' }],
    ] as const) {
      const id = await newCase();
      await fx.q('BEGIN');
      let results: Response[];
      try {
        // 두 저장이 모두 사건 행 락에서 기다리게 한 뒤 풉니다. 시간을 재우는 방식은 쓰지 않습니다.
        await fx.q('SELECT id FROM cases WHERE id=$1 FOR NO KEY UPDATE', [id]);
        const pending = Promise.all([
          put(url(id), { version: 1, ...a }),
          put(url(id), { version: 1, ...b }),
        ]);
        await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThanOrEqual(2);
        await fx.q('COMMIT');
        results = await pending;
      } finally {
        await fx.q('ROLLBACK');
      }
      expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      expect(errorOf(results.find((r) => r.statusCode === 409)!).code).toBe('VERSION_CONFLICT');
    }
  });

  it('saves different areas of the same case at the same time without a conflict (FS-02-09)', async () => {
    const id = await newCase();
    await fx.q('BEGIN');
    let results: Response[];
    try {
      await fx.q('SELECT id FROM cases WHERE id=$1 FOR NO KEY UPDATE', [id]);
      const pending = Promise.all([
        put(basicUrl(id), { version: 1, name: '함께', diagnoses: [] }),
        put(progressUrl(id), { version: 1, stages: stages({ planned_opinion: { isDone: true } }) }),
        put(logUrl(id), { version: 1, body: '함께' }),
      ]);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThanOrEqual(3);
      await fx.q('COMMIT');
      results = await pending;
    } finally {
      await fx.q('ROLLBACK');
    }
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(await versions(id)).toEqual({ basic: 2, progress: 2, log: 2 });
  });

  // 같은 번호 다시 보내기, 내용이 다른 같은 번호, 닫은 번호(BR-TE-05, lane g 검토 R2).
  it.each([
    [
      'B13',
      basicUrl,
      { name: '같은 요청', diagnoses: [{ major: null, sub: null, text: SECRET_TEXT }] },
      { name: '다른 요청', diagnoses: [] },
      'basic',
    ],
    [
      'B15',
      progressUrl,
      { stages: stages({ planned_other: { note: SECRET_NOTE } }) },
      { stages: stages({ planned_other: { note: '다른 요청' } }) },
      'progress',
    ],
    ['B17', logUrl, { body: SECRET_LOG }, { body: '다른 요청' }, 'log'],
  ] as const)(
    '%s replays the first result for the same request number and refuses a reused or closed one',
    async (_code, url, first, other, area) => {
      const id = await newCase();
      const key = randomUUID();
      const saved = expectSaved(await put(url(id), { version: 1, ...first }, key), id, 2);

      const replay = await put(url(id), { version: 1, ...first }, key);
      expect(replay.statusCode).toBe(200);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(replay.json()).toEqual(saved);
      expect((await versions(id))[area]).toBe(2);

      const reused = await put(url(id), { version: 2, ...other }, key);
      expectError(reused, 409, 'REQUEST_ID_REUSED');
      expect(reused.headers['idempotent-replayed']).toBeUndefined();
      expect((await versions(id))[area]).toBe(2);

      // 결과 확인이 "처리되지 않음"으로 닫은 번호입니다(API 공통 규칙 4절).
      const closedKey = randomUUID();
      await fx.q(
        'INSERT INTO save_requests (request_id, account_id, closed_at) VALUES ($1,$2,now())',
        [closedKey, me.id],
      );
      const closed = await put(url(id), { version: 2, ...other }, closedKey);
      expectError(closed, 409, 'REQUEST_CLOSED');
      expect((await versions(id))[area]).toBe(2);
      expect(await fx.saveRequest(closedKey)).toMatchObject({ result_status: null });
      // 같은 내용을 새 번호로 보내면 저장되므로, 위 두 거절은 요청 번호 때문입니다.
      expectSaved(await put(url(id), { version: 2, ...other }), id, 3);
      for (const res of [replay, reused, closed]) {
        expect(res.body).not.toContain(SECRET_TEXT);
        expect(res.body).not.toContain(SECRET_NOTE);
        expect(res.body).not.toContain(SECRET_LOG);
      }
    },
  );

  it('rejects requests without a session, from suspended accounts and before the setup gate', async () => {
    const id = await newCase();
    const calls = [
      [basicUrl(id), { version: 1, name: '', diagnoses: [] }],
      [progressUrl(id), { version: 1, stages: stages() }],
      [logUrl(id), { version: 1, body: '' }],
    ] as const;
    // 실패 응답은 상태 코드와 error 안의 code, details를 함께 봅니다(BR-TE-21, lane g 검토 R1).
    const gates = [
      [{ status: 'suspended' as const }, 401, 'SESSION_ENDED', { reason: 'account_suspended' }],
      [{ mustChangePassword: true }, 403, 'SETUP_REQUIRED', { step: 'change_password' }],
    ] as const;
    for (const [url, payload] of calls) {
      const anonymous = await app.inject(appRequest('PUT', url, { key: randomUUID(), payload }));
      expectError(anonymous, 401, 'SESSION_ENDED');
      expect(errorOf(anonymous).details).toEqual({});
      for (const [options, status, code, details] of gates) {
        const account = await fx.account(options);
        const session = await fx.session(account.id);
        const key = randomUUID();
        const res = await put(url, payload, key, session.cookie);
        expectError(res, status, code);
        expect(errorOf(res).details).toEqual(details);
        expect(await fx.saveRequest(key)).toBeUndefined();
      }
    }
    expect(await versions(id)).toEqual({ basic: 1, progress: 1, log: 1 });
  });
});
