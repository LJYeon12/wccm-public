// 결과 확인 요청 POST /api/v1/requests/{requestId}/check(ROOT8.1.2, BR-TE-13).
// 근거: API 공통 규칙 4절과 10절 끝, BR-DI-04, 2026-11-11 사용자 결정 D3(응답 모양).
// 원래 요청이 처리 중이면 중복 금지 색인이 확인 요청을 기다리게 하는 동작을 실제 PostgreSQL로 봅니다.
import { randomUUID } from 'node:crypto';
import { Type } from 'typebox';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';
import { IdempotencyHeaders, runSave, saveRequestOf, sendSave } from '../src/lib/tx.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';

let prisma: PrismaClient;
let app: AppInstance;
let fx: Fixtures;

const SaveBody = Type.Object(
  {
    note: Type.String(),
    sleepMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 3900 })),
    fail: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

beforeAll(async () => {
  prisma = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  app = await buildApp({ env: testEnv(), prisma });
  // 시험용 저장 경로입니다. 요청 번호를 deleted_ids 행 번호로 넣어 실제로 쓴 횟수를 셉니다.
  app.post(
    '/api/v1/__test/save',
    { schema: { headers: IdempotencyHeaders, body: SaveBody } },
    async (req, reply) => {
      const body = req.body;
      const info = saveRequestOf(req, 'test_save');
      const outcome = await runSave(prisma, info, async (tx) => {
        await tx.$executeRaw`INSERT INTO deleted_ids (id, deleted_at) VALUES (${info.requestId}::uuid, now())`;
        if (body.sleepMs) await tx.$executeRaw`SELECT pg_sleep(${body.sleepMs / 1000})`;
        if (body.fail) throw new AppError('CASE_COMPLETED');
        return {
          status: 201,
          targetId: info.requestId,
          body: {
            id: info.requestId,
            version: 1,
            savedAt: '2026-11-11T10:00:00+09:00',
            savedByName: '홍길동(1)',
          },
        };
      });
      return sendSave(reply, outcome);
    },
  );
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await fx.cleanup();
  await prisma.$disconnect();
});

function errorOf(res: { json: <T>() => T }): ErrorBody['error'] {
  return res.json<ErrorBody>().error;
}

async function login(opts: Parameters<Fixtures['account']>[0] = {}): Promise<string> {
  const { id } = await fx.account(opts);
  return (await fx.session(id)).cookie;
}

function save(cookie: string, key: string, payload: Record<string, unknown>) {
  return app.inject(appRequest('POST', '/api/v1/__test/save', { cookie, key, payload }));
}

function check(cookie: string | undefined, requestId: string) {
  return app.inject(
    appRequest('POST', `/api/v1/requests/${requestId}/check`, cookie ? { cookie } : {}),
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('끝난 요청의 결과 확인', () => {
  it('저장된 요청이면 done과 처음 상태 코드, 처음 결과를 200으로 돌려준다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const saved = await save(cookie, key, { note: 'a' });
    const res = await check(cookie, key);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'done',
      resultStatus: 201,
      result: saved.json<unknown>(),
    });
  });

  it('도착하지 않은 요청이면 닫음 행을 넣고 not_done으로 답한다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const res = await check(cookie, key);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'not_done' });
    const row = await fx.saveRequest(key);
    expect(row).toMatchObject({ kind: null, body_sha256: null, result: null, result_status: null });
    expect(row?.['closed_at']).not.toBeNull();
  });

  it('닫은 번호로 원래 요청이 나중에 오면 REQUEST_CLOSED(409)이고 저장하지 않는다', async () => {
    const cookie = await login();
    const key = randomUUID();
    await check(cookie, key);
    const late = await save(cookie, key, { note: 'a' });
    expect(late.statusCode).toBe(409);
    expect(errorOf(late).code).toBe('REQUEST_CLOSED');
    expect(await fx.writes(key)).toBe(0);
  });

  it('닫은 번호를 다시 확인해도 not_done이다', async () => {
    const cookie = await login();
    const key = randomUUID();
    await check(cookie, key);
    const again = await check(cookie, key);
    expect(again.json()).toEqual({ status: 'not_done' });
  });

  it('다른 계정의 번호이면 REQUEST_ID_REUSED(409)이고 결과를 주지 않는다', async () => {
    const key = randomUUID();
    await save(await login(), key, { note: 'a' });
    const res = await check(await login(), key);
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toMatchObject({ code: 'REQUEST_ID_REUSED', details: {} });
    expect(res.body).not.toContain('savedByName');
  });

  it('다른 계정이 닫은 번호도 REQUEST_ID_REUSED이다', async () => {
    const key = randomUUID();
    await check(await login(), key);
    const res = await check(await login(), key);
    expect(errorOf(res).code).toBe('REQUEST_ID_REUSED');
  });
});

describe('처리 중인 원래 요청과 겹침(BR-TE-13)', () => {
  it('원래 요청이 성공하면 끝날 때까지 기다렸다가 done으로 답한다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const original = save(cookie, key, { note: 'a', sleepMs: 1200 });
    await sleep(300);
    const started = Date.now();
    const res = await check(cookie, key);
    const waited = Date.now() - started;
    const saved = await original;
    expect(saved.statusCode).toBe(201);
    expect(waited).toBeGreaterThan(500);
    expect(res.json()).toEqual({
      status: 'done',
      resultStatus: 201,
      result: saved.json<unknown>(),
    });
  });

  it('원래 요청이 실패해 취소되면 not_done으로 답하고, 같은 번호는 닫힌다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const original = save(cookie, key, { note: 'a', sleepMs: 1200, fail: true });
    await sleep(300);
    const res = await check(cookie, key);
    expect((await original).statusCode).toBe(409);
    expect(res.json()).toEqual({ status: 'not_done' });
    const resend = await save(cookie, key, { note: 'a' });
    expect(errorOf(resend).code).toBe('REQUEST_CLOSED');
    expect(await fx.writes(key)).toBe(0);
  });

  it('원래 요청을 락 대기 한도(3초)보다 오래 기다리면 SERVER_BUSY(503)로 답한다(API 10절 끝)', async () => {
    const cookie = await login();
    const key = randomUUID();
    const original = save(cookie, key, { note: 'a', sleepMs: 3900 });
    await sleep(200);
    const res = await check(cookie, key);
    expect(res.statusCode).toBe(503);
    expect(errorOf(res).code).toBe('SERVER_BUSY');
    expect(res.headers['retry-after']).toBe('2');
    // 확인이 포기해도 원래 요청은 그대로 끝납니다. 다시 확인하면 done입니다.
    expect((await original).statusCode).toBe(201);
    expect((await check(cookie, key)).json()).toMatchObject({ status: 'done' });
  }, 15_000);
});

describe('누가 부를 수 있나(API 4절, 인증·권한 3절)', () => {
  it('업무 진입 전 단계(비밀번호 변경, 이메일 인증)에서도 부를 수 있다', async () => {
    const a = await check(await login({ mustChangePassword: true }), randomUUID());
    const b = await check(await login({ role: 'admin', emailVerified: false }), randomUUID());
    expect(a.statusCode).toBe(200);
    expect(b.statusCode).toBe(200);
  });

  it('세션이 끝났으면 SESSION_ENDED(401)이다', async () => {
    const res = await check(undefined, randomUUID());
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('SESSION_ENDED');
  });

  it('요청 번호가 UUID가 아니면 VALIDATION_FAILED이다', async () => {
    const res = await check(await login(), 'not-a-uuid');
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'requestId', reason: 'format' }] },
    });
  });

  it('요청 번호(Idempotency-Key)를 붙이지 않아도 된다(API 3절)', async () => {
    const res = await check(await login(), randomUUID());
    expect(res.statusCode).toBe(200);
  });
});
