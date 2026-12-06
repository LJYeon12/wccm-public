// B4/B5: 실제 DB에서 등록, 중복, 요청 번호와 민감값 보호를 확인합니다.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';
import * as accessLog from '../src/lib/access-log.js';
import * as patientRepo from '../src/modules/patients/repo.js';

interface ResponseBody {
  id: string;
  error: { code: string; details: { field?: string; fields: { field: string; reason: string }[] } };
}
let app: AppInstance;
let prisma: PrismaClient;
let fx: Fixtures;
let cookie: string;
let accountId: string;
const ids: string[] = [];
const logs = captureLogs();
function input(rrn = '8001011234567') {
  const id = randomUUID();
  ids.push(id);
  return {
    id,
    name: ' 시험 환자 ',
    phoneCountry: '+82',
    phoneNumber: '010-1234-5678',
    address: ' 시험 주소 ',
    occupation: ' 시험 직업 ',
    rrn,
  };
}
function post(url: string, payload: object, key = randomUUID()) {
  return app.inject(appRequest('POST', url, { cookie, key, payload }));
}
async function countWaiters(): Promise<number> {
  await fx.q('SELECT pg_stat_clear_snapshot()');
  const result = await fx.q(
    'SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND pg_backend_pid() = ANY(pg_blocking_pids(pid))',
  );
  return (result.rows[0] as { n: number }).n;
}
function expectPrivate(response: Awaited<ReturnType<typeof post>>, secrets: string[]): void {
  // 서버가 만든 무작위 문의 번호는 짧은 잘못된 입력과 우연히 겹칠 수 있습니다.
  const content = JSON.stringify(response.json<unknown>(), (key: string, value: unknown) =>
    key === 'traceId' ? undefined : value,
  );
  for (const secret of secrets.filter(Boolean)) expect(content).not.toContain(secret);
  for (const key of ['rrn', 'rrnCiphertext', 'rrnHmac', 'address'])
    expect(response.body).not.toContain(`"${key}":`);
}
beforeAll(async () => {
  prisma = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  accountId = (await fx.account()).id;
  cookie = (await fx.session(accountId)).cookie;
  app = await buildApp({ env: testEnv('info'), prisma, logStream: logs.stream });
  await app.ready();
});
afterAll(async () => {
  await app?.close();
  await fx.q('DELETE FROM patients WHERE id = ANY($1::uuid[])', [ids]);
  await fx.cleanup();
  await prisma.$disconnect();
});
describe('B4/B5 patient registration', () => {
  it('registers without a case, masks the number and keeps sensitive values out of request records', async () => {
    const body = input();
    const key = randomUUID();
    const response = await post('/api/v1/patients', body, key);
    expect(response.statusCode).toBe(201);
    expect(response.headers.location).toBe(`/api/v1/patients/${body.id}`);
    expect(response.json<ResponseBody>()).toMatchObject({
      id: body.id,
      version: 1,
      phone: '+821012345678',
      rrnMasked: '800101-1******',
    });
    const record = await fx.saveRequest(key);
    expect(Object.keys(record?.['result'] as object).sort()).toEqual([
      'id',
      'savedAt',
      'savedByName',
      'version',
    ]);
    expect(Object.keys(response.json<object>()).sort()).toEqual([
      'id',
      'phone',
      'phoneCountry',
      'rrnMasked',
      'savedAt',
      'savedByName',
      'version',
    ]);
    expectPrivate(response, [body.rrn, body.address.trim()]);
    expect(JSON.stringify(record?.['result'])).not.toContain('+821012345678');
    expect(JSON.stringify(record)).not.toContain(body.rrn);
    for (const secret of [body.rrn, body.phoneNumber, body.address, '+821012345678'])
      expect(logs.text()).not.toContain(secret);
    const saved = await prisma.patient.findUniqueOrThrow({ where: { id: body.id } });
    expect(saved.name).toBe('시험 환자');
    expect(Buffer.from(saved.rrnCiphertext).includes(Buffer.from(body.rrn))).toBe(false);
    const replay = await post('/api/v1/patients', body, key);
    expect(replay.statusCode).toBe(201);
    expect(replay.json<ResponseBody>()).toEqual(response.json<ResponseBody>());
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expectPrivate(replay, [body.rrn, body.address.trim()]);
    const reused = await post('/api/v1/patients', { ...body, name: '다른 이름' }, key);
    expect(reused.json<ResponseBody>().error.code).toBe('REQUEST_ID_REUSED');
    const check = await post('/api/v1/patients/rrn-check', { rrn: '800101-1234567' });
    expect(check.json<ResponseBody>()).toEqual({
      duplicate: true,
      existingPatient: { id: body.id, name: '시험 환자' },
    });
    expect(await fx.accessLogs(accountId)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ request_code: 'B4', action: 'view', patient_ids: [body.id] }),
      ]),
    );
  });
  it('allows only one concurrent registration for one number and returns the existing patient', async () => {
    const bodies = [input('8101011234567'), input('8101011234567')];
    const keys = [randomUUID(), randomUUID()];
    await fx.q('BEGIN');
    let responses: Awaited<ReturnType<typeof post>>[];
    try {
      // SELECT는 허용하고 INSERT 두 건을 기다리게 하여 둘 다 사전 중복 검사를 지나게 합니다.
      await fx.q('LOCK TABLE patients IN SHARE MODE');
      const pending = Promise.all(
        bodies.map((b, index) => post('/api/v1/patients', b, keys[index])),
      );
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBe(2);
      await fx.q('COMMIT');
      responses = await pending;
    } finally {
      await fx.q('ROLLBACK');
    }
    expect(responses.map((r) => r.statusCode).sort()).toEqual([201, 409]);
    const success = responses.find((r) => r.statusCode === 201)!;
    const failure = responses.find((r) => r.statusCode === 409)!;
    expectPrivate(failure, [bodies[0]!.rrn, bodies[0]!.address.trim(), '+821012345678']);
    expect(
      await fx.saveRequest(keys[responses.findIndex((r) => r.statusCode === 409)]!),
    ).toBeUndefined();
    expect(failure.json<ResponseBody>().error.details).toMatchObject({
      field: 'rrn',
      existingPatient: { id: success.json<ResponseBody>().id },
    });
  });
  it.each(['', '123', '9902301234567', '9912313234567', '0001019234567'])(
    'rejects invalid birth input %s without echoing it',
    async (rrn) => {
      const res = await post('/api/v1/patients/rrn-check', { rrn });
      expect(res.statusCode).toBe(400);
      expect(res.json<ResponseBody>().error.code).toBe('VALIDATION_FAILED');
      expect(res.json<ResponseBody>().error.details.fields[0]!.field).toBe('rrn');
      expectPrivate(res, [rrn]);
    },
  );
  it('rejects unknown fields and missing session before saving', async () => {
    const body = input('8201011234567');
    expect((await post('/api/v1/patients', { ...body, extra: true })).statusCode).toBe(400);
    expect(
      (
        await app.inject(
          appRequest('POST', '/api/v1/patients', { payload: body, key: randomUUID() }),
        )
      ).statusCode,
    ).toBe(401);
  });
  it.each(['\n', '\r', '\f', '\u0000'])(
    'rejects control characters in RRN before normalization',
    async (control) => {
      const rrn = `800101${control}1234567`;
      for (const [url, body] of [
        ['/api/v1/patients/rrn-check', { rrn }],
        ['/api/v1/patients', input(rrn)],
      ] as const) {
        const result = await post(url, body);
        expect(result.statusCode).toBe(400);
        expect(result.json<ResponseBody>().error.details.fields).toContainEqual({
          field: 'rrn',
          reason: 'invalid_char',
        });
      }
    },
  );
  it('rejects a closed request key and a duplicate patient id', async () => {
    const body = input('8301011234567');
    expect((await post('/api/v1/patients', body)).statusCode).toBe(201);
    const duplicate = await post('/api/v1/patients', { ...body, rrn: '8401011234567' });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json<ResponseBody>().error.details.field).toBe('id');
    const key = randomUUID();
    await fx.q(
      'INSERT INTO save_requests (request_id, account_id, closed_at) VALUES ($1,$2,now())',
      [key, accountId],
    );
    const closed = await post('/api/v1/patients', input('8501011234567'), key);
    expect(closed.statusCode).toBe(409);
    expect(closed.json<ResponseBody>().error.code).toBe('REQUEST_CLOSED');
  });
  it('rejects suspended accounts and accounts before the password-change gate', async () => {
    for (const options of [{ status: 'suspended' as const }, { mustChangePassword: true }]) {
      const account = await fx.account(options);
      const session = await fx.session(account.id);
      const result = await app.inject(
        appRequest('POST', '/api/v1/patients', {
          cookie: session.cookie,
          key: randomUUID(),
          payload: input('8601011234567'),
        }),
      );
      expect(result.statusCode).toBe(options.status ? 401 : 403);
    }
  });
  it('checks account suspension again after waiting for its row lock', async () => {
    const account = await fx.account();
    const session = await fx.session(account.id);
    const body = input('8701011234567');
    const key = randomUUID();
    await fx.q('BEGIN');
    try {
      await fx.q('SELECT id FROM staff_accounts WHERE id=$1 FOR UPDATE', [account.id]);
      const pending = app.inject(
        appRequest('POST', '/api/v1/patients', { cookie: session.cookie, key, payload: body }),
      );
      const resultPromise = pending.then((result) => result);
      await expect.poll(() => countWaiters(), { timeout: 2500 }).toBeGreaterThan(0);
      await fx.q("UPDATE staff_accounts SET status='suspended' WHERE id=$1", [account.id]);
      await fx.q('COMMIT');
      const result = await resultPromise;
      expect(result.statusCode).toBe(401);
      expect(result.json<ResponseBody>().error.code).toBe('SESSION_ENDED');
      expect(await fx.saveRequest(key)).toBeUndefined();
      expect(await prisma.patient.findUnique({ where: { id: body.id } })).toBeNull();
    } finally {
      await fx.q('ROLLBACK');
    }
  });
  it('records one B5 create access log for the new patient in the same save', async () => {
    const account = await fx.account();
    const session = await fx.session(account.id);
    const body = input('8901011234567');
    const result = await app.inject(
      appRequest('POST', '/api/v1/patients', {
        cookie: session.cookie,
        key: randomUUID(),
        payload: body,
      }),
    );
    expect(result.statusCode).toBe(201);
    const logsForAccount = await fx.accessLogs(account.id);
    expect(logsForAccount).toEqual([
      expect.objectContaining({
        account_id: account.id,
        account_name: account.loginName,
        action: 'create',
        request_code: 'B5',
        result: 'ok',
        patient_ids: [body.id],
      }),
    ]);
    for (const secret of [body.rrn, body.address.trim(), '+821012345678'])
      expect(JSON.stringify(logsForAccount)).not.toContain(secret);
  });
  it('rolls back the patient and the request record when the B5 access log fails', async () => {
    const account = await fx.account();
    const session = await fx.session(account.id);
    const body = input('9001011234567');
    const key = randomUUID();
    const send = () =>
      app.inject(
        appRequest('POST', '/api/v1/patients', { cookie: session.cookie, key, payload: body }),
      );
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('log unavailable'));
    logs.clear();
    let result: Awaited<ReturnType<typeof post>>;
    try {
      result = await send();
    } finally {
      failure.mockRestore();
    }
    expect(result.statusCode).toBe(500);
    expect(result.json<ResponseBody>().error.code).toBe('SERVER_ERROR');
    const secrets = [body.rrn, body.phoneNumber, body.address.trim(), '+821012345678'];
    expectPrivate(result, secrets);
    for (const secret of secrets) expect(logs.text()).not.toContain(secret);
    expect(await prisma.patient.findUnique({ where: { id: body.id } })).toBeNull();
    expect(await fx.saveRequest(key)).toBeUndefined();
    expect(await fx.accessLogs(account.id)).toEqual([]);
    // 취소된 등록은 요청 번호도 남기지 않으므로 같은 요청을 그대로 다시 보내면 등록됩니다(API 6절, 검토 권장).
    const retry = await send();
    expect(retry.statusCode).toBe(201);
    expect(retry.json<{ id: string }>().id).toBe(body.id);
  });
  it('rejects a second registration of the same number inside the transaction before inserting', async () => {
    const first = input('9101011234567');
    const second = input('910101-1234567');
    const key = randomUUID();
    logs.clear();
    // 사전 중복 검사가 거절하면 INSERT까지 가지 않습니다. 고유 제약 경로와 구분합니다.
    // 첫 등록에서 한 번 불리는 것으로 감시가 실제 호출을 잡는지도 확인합니다.
    const insert = vi.spyOn(patientRepo, 'insertPatient');
    let result: Awaited<ReturnType<typeof post>>;
    try {
      expect((await post('/api/v1/patients', first)).statusCode).toBe(201);
      expect(insert).toHaveBeenCalledTimes(1);
      result = await post('/api/v1/patients', { ...second, name: '다른 환자' }, key);
      expect(insert).toHaveBeenCalledTimes(1);
    } finally {
      insert.mockRestore();
    }
    expect(result.statusCode).toBe(409);
    expect(result.json<ResponseBody>().error).toMatchObject({
      code: 'DUPLICATE_VALUE',
      details: { field: 'rrn', existingPatient: { id: first.id, name: '시험 환자' } },
    });
    const secrets = [
      first.rrn,
      second.rrn,
      first.phoneNumber,
      first.address.trim(),
      '+821012345678',
    ];
    expectPrivate(result, secrets);
    for (const secret of secrets) expect(logs.text()).not.toContain(secret);
    expect(await prisma.patient.findUnique({ where: { id: second.id } })).toBeNull();
    expect(await fx.saveRequest(key)).toBeUndefined();
  });
  it('does not reveal a patient when the B4 access log cannot be stored', async () => {
    const body = input('8801011234567');
    expect((await post('/api/v1/patients', body)).statusCode).toBe(201);
    // 접속기록 저장소의 실패만 주입합니다. 환자 조회와 트랜잭션은 실제 DB를 씁니다.
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('log unavailable'));
    try {
      const result = await post('/api/v1/patients/rrn-check', { rrn: body.rrn });
      expect(result.statusCode).toBe(503);
      expect(result.json<ResponseBody>().error.code).toBe('SERVER_BUSY');
      expect(result.body).not.toContain('시험 환자');
    } finally {
      failure.mockRestore();
    }
  });
});
