// lib/tx: 요청 번호(BR-TE-05)와 교착 재시도(BR-TE-14)를 실제 PostgreSQL로 시험합니다(ROOT8.1.2).
// 근거: API 공통 규칙 3절과 10절, DB 공통 규칙 4절, BR-DI-03, BR-DI-14, BR-DI-15,
// 2026-11-11 사용자 결정 D4(Retry-After 2초, 요청 해시 방식).
import { randomUUID } from 'node:crypto';
import { Type } from 'typebox';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';
import type { SaveConfirmationBody } from '../src/lib/save-info.js';
import {
  IdempotencyHeaders,
  requestHash,
  runSave,
  saveRequestOf,
  sendSave,
} from '../src/lib/tx.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';
import { findSecretsInText, findSensitive } from './helpers/sensitive.js';

let prisma: PrismaClient;
let app: AppInstance;
let fx: Fixtures;
const logs = captureLogs();
const attempts = new Map<string, number>();
let lockA = '';
let lockB = '';

const SaveBody = Type.Object(
  {
    note: Type.String(),
    password: Type.Optional(Type.String()),
    extra: Type.Optional(Type.Object({ a: Type.Number(), b: Type.Number() })),
    sleepMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 3500 })),
    fail: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

const EXTRA_MARKER = 'extra-marker-must-not-be-kept';

const RAISABLE = new Set(['40P01', '40001', '55P03', '23514', '57014']);

function count(key: string): void {
  attempts.set(key, (attempts.get(key) ?? 0) + 1);
}

beforeAll(async () => {
  prisma = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  lockA = (await fx.account()).id;
  lockB = (await fx.account()).id;
  app = await buildApp({ env: testEnv('info'), prisma, logStream: logs.stream });

  // 시험용 저장 경로입니다. 요청 번호를 deleted_ids 행 번호로 넣어 실제로 쓴 횟수를 셉니다.
  for (const path of ['/api/v1/__test/save', '/api/v1/__test/save-other']) {
    app.post(
      path,
      { schema: { headers: IdempotencyHeaders, body: SaveBody } },
      async (req, reply) => {
        const body = req.body;
        const info = saveRequestOf(req, 'test_save', ['password']);
        const outcome = await runSave(prisma, info, async (tx) => {
          await tx.$executeRaw`INSERT INTO deleted_ids (id, deleted_at) VALUES (${info.requestId}::uuid, now())`;
          if (body.sleepMs) await tx.$executeRaw`SELECT pg_sleep(${body.sleepMs / 1000})`;
          if (body.fail) {
            throw new AppError('VERSION_CONFLICT', {
              latestVersion: 2,
              savedByName: '홍길동(1)',
              savedAt: '2026-11-11T10:00:00+09:00',
            });
          }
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
        return sendSave(reply, outcome, (id) => `/api/v1/__test/items/${id}`);
      },
    );
  }

  // 작업 함수가 저장 확인 정보 밖의 값을 돌려주는 저장입니다(API 9절, 통합 검토 B-R2).
  app.post(
    '/api/v1/__test/save-extra',
    { schema: { headers: IdempotencyHeaders } },
    async (req, reply) => {
      const info = saveRequestOf(req, 'test_extra');
      const outcome = await runSave(prisma, info, () =>
        Promise.resolve({
          status: 200,
          body: {
            id: info.requestId,
            version: 1,
            savedAt: '2026-11-11T10:00:00+09:00',
            savedByName: '홍길동(1)',
            memo: EXTRA_MARKER,
          } as SaveConfirmationBody,
        }),
      );
      return sendSave(reply, outcome);
    },
  );

  // 본문 없이 끝나는 저장(204)입니다(통합 검토 B-R5).
  app.post(
    '/api/v1/__test/save-empty',
    { schema: { headers: IdempotencyHeaders } },
    async (req, reply) => {
      const outcome = await runSave(prisma, saveRequestOf(req, 'test_empty'), () =>
        Promise.resolve({ status: 204 }),
      );
      return sendSave(reply, outcome);
    },
  );

  // 상태 코드와 본문이 짝이 맞지 않는 저장입니다. 코드의 잘못이므로 저장을 취소해야 합니다(재검토 R5).
  app.post(
    '/api/v1/__test/save-mismatch/:kind',
    { schema: { headers: IdempotencyHeaders } },
    async (req, reply) => {
      const { kind } = req.params as { kind: 'empty-200' | 'body-204' };
      const info = saveRequestOf(req, 'test_mismatch');
      const outcome = await runSave(prisma, info, async (tx) => {
        await tx.$executeRaw`INSERT INTO deleted_ids (id, deleted_at) VALUES (${info.requestId}::uuid, now())`;
        return kind === 'empty-200'
          ? { status: 200 }
          : {
              status: 204,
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

  // 트랜잭션 전체 한도(5초)를 넘는 저장입니다. 명령 하나는 4초 안이라 명령 한도에는 걸리지 않습니다.
  app.post(
    '/api/v1/__test/slow',
    { schema: { headers: IdempotencyHeaders } },
    async (req, reply) => {
      const key = `slow-${String(req.headers['idempotency-key'])}`;
      const outcome = await runSave(prisma, saveRequestOf(req, 'test_slow'), async (tx) => {
        count(key);
        await tx.$executeRaw`SELECT pg_sleep(3)`;
        await tx.$executeRaw`SELECT pg_sleep(3)`;
        return { status: 204 };
      });
      return sendSave(reply, outcome);
    },
  );

  // 두 계정 행을 서로 반대 순서로 잠가 교착을 만듭니다(BR-TE-14).
  app.post(
    '/api/v1/__test/lock/:order',
    { schema: { headers: IdempotencyHeaders } },
    async (req, reply) => {
      const { order } = req.params as { order: 'ab' | 'ba' };
      const [first, second] = order === 'ab' ? [lockA, lockB] : [lockB, lockA];
      const outcome = await runSave(prisma, saveRequestOf(req, 'test_lock'), async (tx) => {
        count(`lock-${order}`);
        await tx.$queryRaw`SELECT 1 FROM staff_accounts WHERE id = ${first}::uuid FOR UPDATE`;
        await tx.$executeRaw`SELECT pg_sleep(0.5)`;
        await tx.$queryRaw`SELECT 1 FROM staff_accounts WHERE id = ${second}::uuid FOR UPDATE`;
        return { status: 204 };
      });
      return sendSave(reply, outcome);
    },
  );

  // 정해진 SQLSTATE로 실패하는 저장입니다. 재시도 대상인지 가리는지 봅니다.
  app.post(
    '/api/v1/__test/raise/:code',
    { schema: { headers: IdempotencyHeaders } },
    async (req, reply) => {
      const { code } = req.params as { code: string };
      if (!RAISABLE.has(code)) throw new Error('시험에 없는 코드');
      const key = `raise-${String(req.headers['idempotency-key'])}`;
      const outcome = await runSave(prisma, saveRequestOf(req, 'test_raise'), async (tx) => {
        count(key);
        await tx.$executeRawUnsafe(
          `DO $$ BEGIN RAISE EXCEPTION 'test' USING ERRCODE = '${code}'; END $$`,
        );
        return { status: 204 };
      });
      return sendSave(reply, outcome);
    },
  );
  // 직접 SQL이 아니라 Prisma 모델 API에서 난 락 대기 초과도 다시 하는지 봅니다(검토 R3).
  app.post(
    '/api/v1/__test/model-lock',
    { schema: { headers: IdempotencyHeaders } },
    async (req, reply) => {
      const key = `model-${String(req.headers['idempotency-key'])}`;
      const outcome = await runSave(prisma, saveRequestOf(req, 'test_model_lock'), async (tx) => {
        count(key);
        await tx.staffAccount.update({ where: { id: lockA }, data: { lastSavedByName: '시험' } });
        return { status: 204 };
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

async function login(): Promise<string> {
  const { id } = await fx.account();
  return (await fx.session(id)).cookie;
}

function save(
  cookie: string,
  key: string,
  payload: Record<string, unknown>,
  path = '/api/v1/__test/save',
) {
  return app.inject(appRequest('POST', path, { cookie, key, payload }));
}

describe('요청 번호(BR-TE-05, API 3절)', () => {
  it('처음 받은 요청은 저장하고 결과를 요청 기록에 남긴다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const res = await save(cookie, key, { note: 'a' });
    expect(res.statusCode).toBe(201);
    expect(res.headers['idempotent-replayed']).toBeUndefined();
    expect(await fx.writes(key)).toBe(1);
    const row = await fx.saveRequest(key);
    expect(row).toMatchObject({
      kind: 'test_save',
      result_status: 201,
      target_id: key,
      closed_at: null,
    });
    expect(row?.['result']).toEqual(res.json());
    expect(String(row?.['body_sha256'])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('같은 계정, 같은 요청을 다시 받으면 저장하지 않고 처음 결과를 같은 상태 코드로 돌려준다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const first = await save(cookie, key, { note: 'a' });
    const again = await save(cookie, key, { note: 'a' });
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(await fx.writes(key)).toBe(1);
  });

  it('201을 다시 보낼 때도 처음과 같은 Location을 붙인다(API 2절, 2026-11-12 사용자 결정 U-c)', async () => {
    const cookie = await login();
    const key = randomUUID();
    const first = await save(cookie, key, { note: 'a' });
    const again = await save(cookie, key, { note: 'a' });
    expect(first.headers['location']).toBe(`/api/v1/__test/items/${key}`);
    expect(again.headers['location']).toBe(first.headers['location']);
  });

  it('본문의 키 순서가 달라도 같은 요청으로 본다', async () => {
    const cookie = await login();
    const key = randomUUID();
    await save(cookie, key, { note: 'a', extra: { a: 1, b: 2 } });
    const opts = appRequest('POST', '/api/v1/__test/save', { cookie, key });
    const again = await app.inject({
      ...opts,
      headers: { ...opts.headers, 'content-type': 'application/json' },
      payload: '{"extra":{"b":2,"a":1},"note":"a"}',
    });
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('같은 경로를 인코딩만 다르게 보내도 같은 요청으로 본다(검토 R4)', async () => {
    const cookie = await login();
    const key = randomUUID();
    await save(cookie, key, { note: 'a' });
    const again = await save(cookie, key, { note: 'a' }, '/api/v1/__test/s%61ve');
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
  });

  it('같은 번호에 내용이 다르면 REQUEST_ID_REUSED(409)이고 처음 결과를 주지 않는다', async () => {
    const cookie = await login();
    const key = randomUUID();
    await save(cookie, key, { note: 'a' });
    const res = await save(cookie, key, { note: 'b' });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toMatchObject({ code: 'REQUEST_ID_REUSED', details: {} });
    expect(await fx.writes(key)).toBe(1);
  });

  it('같은 번호에 주소가 다르면 REQUEST_ID_REUSED이다', async () => {
    const cookie = await login();
    const key = randomUUID();
    await save(cookie, key, { note: 'a' });
    const res = await save(cookie, key, { note: 'a' }, '/api/v1/__test/save-other');
    expect(errorOf(res).code).toBe('REQUEST_ID_REUSED');
  });

  it('다른 계정이 같은 번호를 쓰면 REQUEST_ID_REUSED이다', async () => {
    const key = randomUUID();
    await save(await login(), key, { note: 'a' });
    const res = await save(await login(), key, { note: 'a' });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('REQUEST_ID_REUSED');
    expect(res.body).not.toContain('savedByName');
  });

  it('비밀값 필드만 다르면 같은 요청으로 보고 처음 결과를 돌려준다(T13)', async () => {
    const cookie = await login();
    const key = randomUUID();
    await save(cookie, key, { note: 'a', password: '1234' });
    const res = await save(cookie, key, { note: 'a', password: '9999' });
    expect(res.statusCode).toBe(201);
    expect(res.headers['idempotent-replayed']).toBe('true');
  });

  it('민감값 필드는 키가 있는 값으로 바꿔 해시하므로 평문 대입으로 되찾을 수 없고, 값이 다르면 다른 요청이다(API 3절, lane d 검토 R3)', () => {
    const keyed = { rrn: (v: unknown) => `k:${String(v)}` };
    const body = { note: 'a', rrn: '8001011234567' };
    const hashed = requestHash('POST', '/p', body, [], keyed);
    // 키 있는 값으로 바꾼 본문과 같은 해시입니다. 평문을 넣은 해시와는 다릅니다.
    expect(hashed).toBe(requestHash('POST', '/p', { note: 'a', rrn: 'k:8001011234567' }));
    expect(hashed).not.toBe(requestHash('POST', '/p', body));
    // 비밀값처럼 빼지 않으므로 번호만 바꾼 요청은 다른 요청입니다(B8 번호만 수정).
    expect(hashed).not.toBe(
      requestHash('POST', '/p', { note: 'a', rrn: '8001011234568' }, [], keyed),
    );
    // 필드가 없으면 그대로입니다(B8에서 번호를 보내지 않은 수정).
    expect(requestHash('POST', '/p', { note: 'a' }, [], keyed)).toBe(
      requestHash('POST', '/p', { note: 'a' }),
    );
  });

  it('비밀값은 요청 기록에 남지 않는다(API 9절)', async () => {
    const cookie = await login();
    const key = randomUUID();
    await save(cookie, key, { note: 'a', password: 'pw-marker-not-stored' });
    const row = await fx.saveRequest(key);
    expect(JSON.stringify(row)).not.toContain('pw-marker-not-stored');
  });

  it('실패한 저장은 기록이 남지 않아 같은 번호로 다시 보내면 처음부터 다시 처리한다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const failed = await save(cookie, key, { note: 'a', fail: true });
    expect(failed.statusCode).toBe(409);
    expect(await fx.saveRequest(key)).toBeUndefined();
    expect(await fx.writes(key)).toBe(0);
    // 내용을 고쳤으면 화면은 새 번호를 쓰지만, 서버는 기록이 없으므로 처음 요청처럼 다룹니다.
    const retry = await save(cookie, key, { note: 'a' });
    expect(retry.statusCode).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBeUndefined();
  });

  it('같은 번호가 거의 동시에 두 번 오면 한 번만 저장하고 뒤 요청은 처음 결과를 받는다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const [a, b] = await Promise.all([
      save(cookie, key, { note: 'a', sleepMs: 300 }),
      save(cookie, key, { note: 'a', sleepMs: 300 }),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    const replayed = [a, b].filter((r) => r.headers['idempotent-replayed'] === 'true');
    expect(replayed).toHaveLength(1);
    expect(await fx.writes(key)).toBe(1);
  });

  it('요청 번호가 없으면 VALIDATION_FAILED(idempotency-key, required)이다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/save', { cookie: await login(), payload: { note: 'a' } }),
    );
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'idempotency-key', reason: 'required' }] },
    });
  });

  it('요청 번호가 UUID가 아니면 VALIDATION_FAILED(idempotency-key, format)이다', async () => {
    const res = await save(await login(), 'not-a-uuid', { note: 'a' });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      details: { fields: [{ field: 'idempotency-key', reason: 'format' }] },
    });
  });
});

describe('교착과 재시도(BR-TE-14, API 10절)', () => {
  it('교착으로 취소된 트랜잭션은 다시 해서 두 저장 모두 성공한다', async () => {
    const cookie = await login();
    attempts.clear();
    const [ab, ba] = await Promise.all([
      app.inject(appRequest('POST', '/api/v1/__test/lock/ab', { cookie, key: randomUUID() })),
      app.inject(appRequest('POST', '/api/v1/__test/lock/ba', { cookie, key: randomUUID() })),
    ]);
    expect([ab.statusCode, ba.statusCode]).toEqual([204, 204]);
    const total = (attempts.get('lock-ab') ?? 0) + (attempts.get('lock-ba') ?? 0);
    expect(total).toBe(3);
    // 교착과 재시도는 문의 번호와 함께 서버 기록에 남깁니다(BR-OP-08).
    expect(logs.text()).toContain('"errorCode":"40P01"');
  }, 15_000);

  for (const code of ['40P01', '40001', '55P03']) {
    it(`${code}가 계속되면 모두 3번 하고 SERVER_BUSY(503, Retry-After 2)로 답하며 저장하지 않는다`, async () => {
      const key = randomUUID();
      const res = await app.inject(
        appRequest('POST', `/api/v1/__test/raise/${code}`, { cookie: await login(), key }),
      );
      expect(res.statusCode).toBe(503);
      expect(errorOf(res)).toMatchObject({ code: 'SERVER_BUSY', details: {} });
      expect(res.headers['retry-after']).toBe('2');
      expect(attempts.get(`raise-${key}`)).toBe(3);
      expect(await fx.saveRequest(key)).toBeUndefined();
    });
  }

  it('모델 API의 락 대기 초과(55P03)도 다시 하고, 계속되면 SERVER_BUSY로 답한다(검토 R3)', async () => {
    const key = randomUUID();
    const cookie = await login();
    await fx.q('BEGIN');
    await fx.q('SELECT 1 FROM staff_accounts WHERE id = $1 FOR UPDATE', [lockA]);
    try {
      const res = await app.inject(
        appRequest('POST', '/api/v1/__test/model-lock', { cookie, key }),
      );
      expect(res.statusCode).toBe(503);
      expect(errorOf(res).code).toBe('SERVER_BUSY');
      expect(attempts.get(`model-${key}`)).toBe(3);
    } finally {
      await fx.q('ROLLBACK');
    }
  }, 30_000);

  it('명령 시간 초과(57014)는 다시 하지 않고 SERVER_BUSY로 답한다(2026-11-12 사용자 결정 U-f)', async () => {
    const key = randomUUID();
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/raise/57014', { cookie: await login(), key }),
    );
    expect(res.statusCode).toBe(503);
    expect(errorOf(res).code).toBe('SERVER_BUSY');
    expect(res.headers['retry-after']).toBe('2');
    expect(attempts.get(`raise-${key}`)).toBe(1);
    expect(await fx.saveRequest(key)).toBeUndefined();
  });

  it('트랜잭션 전체 한도(5초)를 넘으면 다시 하지 않고 SERVER_BUSY로 답한다(U-f)', async () => {
    const key = randomUUID();
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/slow', { cookie: await login(), key }),
    );
    expect(res.statusCode).toBe(503);
    expect(errorOf(res).code).toBe('SERVER_BUSY');
    expect(attempts.get(`slow-${key}`)).toBe(1);
    expect(await fx.saveRequest(key)).toBeUndefined();
  }, 20_000);

  it('다시 해도 같은 결과인 오류는 다시 하지 않는다', async () => {
    const key = randomUUID();
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/raise/23514', { cookie: await login(), key }),
    );
    expect(res.statusCode).toBe(500);
    expect(errorOf(res).code).toBe('SERVER_ERROR');
    expect(attempts.get(`raise-${key}`)).toBe(1);
  });

  it('업무 규칙 실패(AppError)는 다시 하지 않는다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const res = await save(cookie, key, { note: 'a', fail: true });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('VERSION_CONFLICT');
  });
});

describe('요청 기록에는 저장 확인 정보만(API 3절과 9절, 통합 검토 B-R2와 B-R5)', () => {
  it('작업 함수가 더 준 값은 응답, 다시 보낸 응답, 요청 기록, 결과 확인 어디에도 없다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const send = () => app.inject(appRequest('POST', '/api/v1/__test/save-extra', { cookie, key }));
    const first = await send();
    const again = await send();
    const checked = await app.inject(
      appRequest('POST', `/api/v1/requests/${key}/check`, { cookie }),
    );
    expect([first.statusCode, again.statusCode, checked.statusCode]).toEqual([200, 200, 200]);
    expect(first.json()).toEqual({
      id: key,
      version: 1,
      savedAt: '2026-11-11T10:00:00+09:00',
      savedByName: '홍길동(1)',
    });
    for (const res of [first, again, checked]) expect(res.body).not.toContain(EXTRA_MARKER);
    expect(JSON.stringify(await fx.saveRequest(key))).not.toContain(EXTRA_MARKER);
  });

  it('본문 없는 저장(204)도 기록하고, 다시 보내기와 결과 확인이 204로 답한다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const send = () => app.inject(appRequest('POST', '/api/v1/__test/save-empty', { cookie, key }));
    const first = await send();
    const again = await send();
    expect([first.statusCode, again.statusCode]).toEqual([204, 204]);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(first.body).toBe('');
    expect(await fx.saveRequest(key)).toMatchObject({ result_status: 204, result: null });
    const checked = await app.inject(
      appRequest('POST', `/api/v1/requests/${key}/check`, { cookie }),
    );
    expect(checked.json()).toEqual({ status: 'done', resultStatus: 204, result: null });
  });

  for (const kind of ['empty-200', 'body-204']) {
    it(`상태 코드와 본문이 맞지 않으면(${kind}) 저장을 취소하고 SERVER_ERROR로 답한다(재검토 R5)`, async () => {
      const key = randomUUID();
      const res = await app.inject(
        appRequest('POST', `/api/v1/__test/save-mismatch/${kind}`, { cookie: await login(), key }),
      );
      expect(res.statusCode).toBe(500);
      expect(errorOf(res).code).toBe('SERVER_ERROR');
      expect(await fx.saveRequest(key)).toBeUndefined();
      const written = await fx.q('SELECT 1 FROM deleted_ids WHERE id = $1', [key]);
      expect(written.rowCount).toBe(0);
    });
  }
});

describe('민감값이 남지 않음(BR-TE-07, API 9절, 검토 R2)', () => {
  const PW = 'pw-marker-must-not-leak';

  it('비밀값 필드가 성공 응답, 다시 보낸 응답, 오류 응답, 결과 확인, 요청 기록, 로그 어디에도 없다', async () => {
    const cookie = await login();
    const key = randomUUID();
    const first = await save(cookie, key, { note: 'a', password: PW });
    const replayed = await save(cookie, key, { note: 'a', password: PW });
    const reused = await save(cookie, key, { note: 'b', password: PW });
    const conflict = await save(cookie, randomUUID(), { note: 'a', password: PW, fail: true });
    const invalid = await save(cookie, randomUUID(), { note: 1, password: PW });
    const checked = await app.inject(
      appRequest('POST', `/api/v1/requests/${key}/check`, { cookie }),
    );
    expect([first.statusCode, replayed.statusCode, reused.statusCode]).toEqual([201, 201, 409]);
    expect([conflict.statusCode, invalid.statusCode, checked.statusCode]).toEqual([409, 400, 200]);
    for (const res of [first, replayed, reused, conflict, invalid, checked]) {
      expect(findSensitive(res.json(), [PW])).toEqual([]);
      expect(JSON.stringify(res.headers)).not.toContain(PW);
    }
    expect(findSensitive(await fx.saveRequest(key), [PW])).toEqual([]);
    expect(findSecretsInText(logs.text(), [PW])).toEqual([]);
  });

  it('세션 쿠키 값이 응답과 로그에 없다', async () => {
    const { id } = await fx.account();
    const ok = await fx.session(id);
    const ended = await fx.session(id, { revokeReason: 'logout' });
    const token = (c: string) => c.split('=')[1] ?? '';
    const a = await save(ok.cookie, randomUUID(), { note: 'a' });
    const b = await save(ended.cookie, randomUUID(), { note: 'a' });
    expect(errorOf(b)).toMatchObject({ code: 'SESSION_ENDED', details: { reason: 'logout' } });
    for (const res of [a, b]) {
      expect(res.body).not.toContain(token(ok.cookie));
      expect(res.body).not.toContain(token(ended.cookie));
      expect(JSON.stringify(res.headers)).not.toContain(token(ok.cookie));
    }
    expect(findSecretsInText(logs.text(), [token(ok.cookie), token(ended.cookie)])).toEqual([]);
  });
});
