// B10: 사건 등록. 실제 DB에서 함께 만드는 행, 입력 검사, 요청 번호, 민감값 보호를 확인합니다.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import * as accessLog from '../src/lib/access-log.js';
import { CaseSeeds, STAGE_ORDER } from './helpers/cases.js';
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
/** 병명 글은 민감값입니다(API 공통 규칙 9절). 기록과 오류 응답에 나오지 않아야 합니다. */
const SECRET_TEXT = '왼쪽무릎반월상연골파열';

function body(extra: Record<string, unknown> = {}) {
  return { id: randomUUID(), patientId, name: ' 산재 사건 ', ...extra };
}
function post(payload: object, key = randomUUID(), sessionCookie = cookie) {
  return app.inject(appRequest('POST', '/api/v1/cases', { cookie: sessionCookie, key, payload }));
}
async function countWaiters(): Promise<number> {
  await fx.q('SELECT pg_stat_clear_snapshot()');
  const result = await fx.q(
    'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND pg_backend_pid() = ANY(pg_blocking_pids(pid))',
  );
  return (result.rows[0] as { n: number }).n;
}
function fieldsOf(res: Awaited<ReturnType<typeof post>>) {
  return (res.json<ErrorBody>().error.details as { fields: { field: string; reason: string }[] })
    .fields;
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

describe('B10 case registration', () => {
  it('creates the case with its diagnoses, progress, 10 open stages and an empty disaster log', async () => {
    const payload = body({
      diagnoses: [
        { major: 'injury', sub: 'leg_knee', text: ` ${SECRET_TEXT} ` },
        { major: 'disease', sub: null, text: '' },
        { major: 'other', sub: null, text: '줄바꿈\r\n있는 글' },
      ],
    });
    const key = randomUUID();
    const res = await post(payload, key);
    expect(res.statusCode).toBe(201);
    expect(res.headers.location).toBe(`/api/v1/cases/${payload.id}`);
    const saved = res.json<Record<string, unknown>>();
    expect(Object.keys(saved).sort()).toEqual(['id', 'savedAt', 'savedByName', 'version']);
    expect(saved).toMatchObject({ id: payload.id, version: 1, savedByName: me.loginName });
    expect(saved['savedAt']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);

    const row = await db.case.findUniqueOrThrow({ where: { id: payload.id } });
    expect(row).toMatchObject({
      patientId,
      name: '산재 사건',
      status: 'in_progress',
      assigneeId: me.id,
      createdBy: me.id,
      lastSavedBy: me.id,
      lastSavedByName: me.loginName,
      basicVersion: 1,
      statusChangedAt: null,
      assigneeChangedAt: null,
    });
    expect(row.lastChangedAt.getTime()).toBe(row.createdAt.getTime());
    const diagnoses = await db.caseDiagnosis.findMany({
      where: { caseId: payload.id },
      orderBy: { position: 'asc' },
      select: { majorCode: true, subCode: true, freeText: true },
    });
    expect(diagnoses).toEqual([
      { majorCode: 'injury', subCode: 'leg_knee', freeText: SECRET_TEXT },
      { majorCode: 'disease', subCode: null, freeText: '' },
      { majorCode: 'other', subCode: null, freeText: '줄바꿈\n있는 글' },
    ]);
    expect(
      await db.caseProgress.findUniqueOrThrow({ where: { caseId: payload.id } }),
    ).toMatchObject({ version: 1, createdBy: me.id, lastSavedByName: me.loginName });
    const stages = await db.caseStage.findMany({ where: { caseId: payload.id } });
    expect(stages.map((s) => s.stageCode).sort()).toEqual([...STAGE_ORDER].sort());
    for (const stage of stages)
      expect(stage).toMatchObject({
        isDone: false,
        doneDate: null,
        stageAssigneeId: null,
        note: null,
      });
    expect(await db.disasterLog.findUniqueOrThrow({ where: { caseId: payload.id } })).toMatchObject(
      { body: '', version: 1, createdBy: me.id },
    );

    expect(await fx.accessLogs(me.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'create',
          request_code: 'B10',
          result: 'ok',
          patient_ids: [patientId],
        }),
      ]),
    );
    const caseLog = await fx.q(
      "SELECT case_id FROM access_logs WHERE account_id=$1 AND request_code='B10' AND case_id=$2",
      [me.id, payload.id],
    );
    expect(caseLog.rowCount).toBe(1);

    const record = await fx.saveRequest(key);
    expect(Object.keys(record?.['result'] as object).sort()).toEqual([
      'id',
      'savedAt',
      'savedByName',
      'version',
    ]);
    expect(JSON.stringify(record)).not.toContain(SECRET_TEXT);
    expect(logs.text()).not.toContain(SECRET_TEXT);

    const replay = await post(payload, key);
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.headers.location).toBe(`/api/v1/cases/${payload.id}`);
    expect(replay.json()).toEqual(saved);
    const reused = await post({ ...payload, name: '다른 이름' }, key);
    expect(reused.statusCode).toBe(409);
    expect(reused.json<ErrorBody>().error.code).toBe('REQUEST_ID_REUSED');
  });

  it('accepts an empty name, no diagnoses and incomplete rows without dropping them (FS-02-05)', async () => {
    const bare = body({ name: '   ' });
    expect((await post(bare)).statusCode).toBe(201);
    expect(await db.case.findUniqueOrThrow({ where: { id: bare.id } })).toMatchObject({ name: '' });
    expect(await db.caseDiagnosis.count({ where: { caseId: bare.id } })).toBe(0);

    const partial = body({
      name: '',
      diagnoses: [
        { major: null, sub: null, text: '' },
        { major: 'injury', sub: null, text: '' },
        { major: null, sub: null, text: '글만 있음' },
        { major: 'other', sub: null, text: '' },
      ],
    });
    expect((await post(partial)).statusCode).toBe(201);
    expect(
      await db.caseDiagnosis.findMany({
        where: { caseId: partial.id },
        orderBy: { position: 'asc' },
        select: { majorCode: true, subCode: true, freeText: true },
      }),
    ).toEqual([
      { majorCode: null, subCode: null, freeText: '' },
      { majorCode: 'injury', subCode: null, freeText: '' },
      { majorCode: null, subCode: null, freeText: '글만 있음' },
      { majorCode: 'other', subCode: null, freeText: '' },
    ]);
  });

  it('counts length after trimming and with CRLF as one character', async () => {
    const fifty = '가'.repeat(48);
    const ok = body({
      name: ` ${'나'.repeat(100)} `,
      diagnoses: [{ major: null, sub: null, text: ` ${fifty}\r\n가 ` }],
    });
    expect((await post(ok)).statusCode).toBe(201);
    const over = await post(
      body({
        name: '나'.repeat(101),
        diagnoses: [{ major: null, sub: null, text: '가'.repeat(51) }],
      }),
    );
    expect(over.statusCode).toBe(400);
    expect(fieldsOf(over)).toEqual(expect.arrayContaining([{ field: 'name', reason: 'too_long' }]));
  });

  it('answers too_long without echoing the long value in the response or the server log', async () => {
    // 병명 글 11자 다섯 번(55자)과 사건 이름 101자. 오류에는 칸 이름과 이유 코드만 나갑니다(API 9절).
    const longName = `${SECRET_TEXT}${'나'.repeat(90)}`;
    logs.clear();
    const res = await post(
      body({
        name: longName,
        diagnoses: [{ major: null, sub: null, text: SECRET_TEXT.repeat(5) }],
      }),
    );
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([
      { field: 'name', reason: 'too_long' },
      { field: 'diagnoses[0].text', reason: 'too_long' },
    ]);
    expect(res.body).not.toContain(SECRET_TEXT);
    expect(res.body).not.toContain('나'.repeat(90));
    expect(logs.text()).not.toContain(SECRET_TEXT);
  });

  it.each([
    [{ major: null, sub: 'neck', text: '' }, 'diagnoses[0].sub', 'category_mismatch'],
    [{ major: 'other', sub: 'neck', text: '' }, 'diagnoses[0].sub', 'category_mismatch'],
    [{ major: 'disease', sub: 'neck', text: '' }, 'diagnoses[0].sub', 'category_invalid'],
    [{ major: 'injury', sub: 'no_such_code', text: '' }, 'diagnoses[0].sub', 'category_invalid'],
    [{ major: null, sub: null, text: `${SECRET_TEXT}\u0000` }, 'diagnoses[0].text', 'invalid_char'],
    [{ major: null, sub: null, text: `${SECRET_TEXT}\r끝` }, 'diagnoses[0].text', 'invalid_char'],
  ])('rejects diagnosis row %j at %s with %s and saves nothing', async (row, field, reason) => {
    const payload = body({ diagnoses: [row] });
    const key = randomUUID();
    logs.clear();
    const res = await post(payload, key);
    expect(res.statusCode).toBe(400);
    expect(res.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED');
    expect(fieldsOf(res)).toEqual([{ field, reason }]);
    expect(res.body).not.toContain(SECRET_TEXT);
    expect(res.body).not.toContain('no_such_code');
    expect(logs.text()).not.toContain(SECRET_TEXT);
    expect(await db.case.findUnique({ where: { id: payload.id } })).toBeNull();
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('points at the right row number when a later row is wrong', async () => {
    const res = await post(
      body({
        diagnoses: [
          { major: 'injury', sub: 'neck', text: '' },
          { major: 'injury', sub: 'mental', text: '' },
        ],
      }),
    );
    expect(fieldsOf(res)).toEqual([{ field: 'diagnoses[1].sub', reason: 'category_invalid' }]);
  });

  it.each([
    ['newline in the name', { name: '이름\n둘째 줄' }, 'name', 'invalid_char'],
    ['NUL in the name', { name: '이름\u0000' }, 'name', 'invalid_char'],
  ])('rejects %s', async (_label, extra, field, reason) => {
    const res = await post(body(extra));
    expect(res.statusCode).toBe(400);
    expect(fieldsOf(res)).toEqual([{ field, reason }]);
  });

  it('rejects unknown fields, unknown major codes and missing request numbers by schema', async () => {
    expect((await post({ ...body(), extra: 1 })).statusCode).toBe(400);
    expect(
      (await post(body({ diagnoses: [{ major: 'cancer', sub: null, text: '' }] }))).statusCode,
    ).toBe(400);
    expect(
      (await post(body({ diagnoses: [{ major: null, sub: null, text: '', extra: 1 }] })))
        .statusCode,
    ).toBe(400);
    const noKey = await app.inject(
      appRequest('POST', '/api/v1/cases', { cookie, payload: body() }),
    );
    expect(noKey.statusCode).toBe(400);
  });

  it('answers TARGET_DELETED for a patient that does not exist and saves nothing', async () => {
    const payload = body({ patientId: randomUUID() });
    const key = randomUUID();
    const res = await post(payload, key);
    expect(res.statusCode).toBe(404);
    expect(res.json<ErrorBody>().error).toMatchObject({
      code: 'TARGET_DELETED',
      details: { target: 'patient' },
    });
    expect(await db.case.findUnique({ where: { id: payload.id } })).toBeNull();
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('answers DUPLICATE_VALUE on id when the case number is already used', async () => {
    const payload = body();
    expect((await post(payload)).statusCode).toBe(201);
    const again = await post({ ...payload, name: '다른 사건' });
    expect(again.statusCode).toBe(409);
    expect(again.json<ErrorBody>().error).toMatchObject({
      code: 'DUPLICATE_VALUE',
      details: { field: 'id' },
    });
    expect(await db.case.findUniqueOrThrow({ where: { id: payload.id } })).toMatchObject({
      name: '산재 사건',
    });
  });

  it('answers REQUEST_CLOSED for a closed request number', async () => {
    const key = randomUUID();
    await fx.q(
      'INSERT INTO save_requests (request_id, account_id, closed_at) VALUES ($1,$2,now())',
      [key, me.id],
    );
    const res = await post(body(), key);
    expect(res.statusCode).toBe(409);
    expect(res.json<ErrorBody>().error.code).toBe('REQUEST_CLOSED');
  });

  it('rejects requests without a session, from suspended accounts and before the setup gate', async () => {
    const anonymous = await app.inject(
      appRequest('POST', '/api/v1/cases', { key: randomUUID(), payload: body() }),
    );
    expect(anonymous.statusCode).toBe(401);
    for (const options of [{ status: 'suspended' as const }, { mustChangePassword: true }]) {
      const account = await fx.account(options);
      const session = await fx.session(account.id);
      const payload = body();
      const res = await post(payload, randomUUID(), session.cookie);
      expect(res.statusCode).toBe(options.status ? 401 : 403);
      expect(await db.case.findUnique({ where: { id: payload.id } })).toBeNull();
    }
  });

  it('checks account suspension again after waiting for its row lock', async () => {
    const account = await fx.account();
    const session = await fx.session(account.id);
    const payload = body();
    const key = randomUUID();
    await fx.q('BEGIN');
    try {
      await fx.q('SELECT id FROM staff_accounts WHERE id=$1 FOR UPDATE', [account.id]);
      const pending = post(payload, key, session.cookie).then((result) => result);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
      await fx.q("UPDATE staff_accounts SET status='suspended' WHERE id=$1", [account.id]);
      await fx.q('COMMIT');
      const res = await pending;
      expect(res.statusCode).toBe(401);
      expect(res.json<ErrorBody>().error.code).toBe('SESSION_ENDED');
      expect(await fx.saveRequest(key)).toBeUndefined();
      expect(await db.case.findUnique({ where: { id: payload.id } })).toBeNull();
    } finally {
      await fx.q('ROLLBACK');
    }
  });

  it('rolls back every row and the request record when the access log fails', async () => {
    const payload = body({ diagnoses: [{ major: null, sub: null, text: SECRET_TEXT }] });
    const key = randomUUID();
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('log unavailable'));
    logs.clear();
    let res: Awaited<ReturnType<typeof post>>;
    try {
      res = await post(payload, key);
    } finally {
      failure.mockRestore();
    }
    expect(res.statusCode).toBe(500);
    expect(res.json<ErrorBody>().error.code).toBe('SERVER_ERROR');
    expect(res.body).not.toContain(SECRET_TEXT);
    // 500은 오류 내용을 서버 로그에 남기는 경로입니다. 그래도 병명 글은 없어야 합니다.
    expect(logs.text().length).toBeGreaterThan(0);
    expect(logs.text()).not.toContain(SECRET_TEXT);
    expect(await db.case.findUnique({ where: { id: payload.id } })).toBeNull();
    expect(await db.caseDiagnosis.count({ where: { caseId: payload.id } })).toBe(0);
    expect(await db.caseProgress.findUnique({ where: { caseId: payload.id } })).toBeNull();
    expect(await db.caseStage.count({ where: { caseId: payload.id } })).toBe(0);
    expect(await db.disasterLog.findUnique({ where: { caseId: payload.id } })).toBeNull();
    expect(await fx.saveRequest(key)).toBeUndefined();
  });
});
