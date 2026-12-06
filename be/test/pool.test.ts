// 연결 대기 초과(API 공통 규칙 10절 U-f, 2026-11-12 미커밋 코드 검토 P2와 재검토 R1~R4, R6).
// 풀의 연결을 모두 점유한 채 요청을 보내 SERVER_BUSY(503)와 Retry-After로 답하는지 실제 PostgreSQL로 봅니다.
// 세션 조회는 트랜잭션 밖에서 연결을 얻으므로 runTx의 처리와 따로 시험합니다.
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { DB_LIMITS } from '../src/config/limits.js';
import { timeoutCode } from '../src/lib/db-errors.js';
import { AppError } from '../src/lib/errors.js';
import { IdempotencyHeaders, runSave, runTx, saveRequestOf, sendSave } from '../src/lib/tx.js';
import { createPool, createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';

let pool: pg.Pool;
let prisma: PrismaClient;
let app: AppInstance;
let fx: Fixtures;
let cookie = '';
const logs = captureLogs();

beforeAll(async () => {
  pool = createPool(testDatabaseUrl());
  prisma = createPrisma(testDatabaseUrl(), pool);
  fx = new Fixtures();
  await fx.connect();
  const { id } = await fx.account();
  cookie = (await fx.session(id)).cookie;
  app = await buildApp({ env: testEnv('info'), prisma, logStream: logs.stream });
  app.post(
    '/api/v1/__test/save',
    { schema: { headers: IdempotencyHeaders } },
    async (req, reply) => {
      const outcome = await runSave(prisma, saveRequestOf(req, 'test_save'), () =>
        Promise.resolve({ status: 204 }),
      );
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

/** 앱의 풀 연결을 모두 점유한 채 fn을 돌립니다. 연결 대기 한도(2초)가 지나도록 돌려주지 않습니다. */
async function withPoolExhausted<T>(fn: () => Promise<T>): Promise<T> {
  const held: pg.PoolClient[] = [];
  try {
    for (let i = 0; i < DB_LIMITS.poolSize; i += 1) held.push(await pool.connect());
    return await fn();
  } finally {
    for (const c of held) c.release();
  }
}

function errorOf(res: { json: <T>() => T }): ErrorBody['error'] {
  return res.json<ErrorBody>().error;
}

async function caught(p: Promise<unknown>): Promise<unknown> {
  return p.then(
    () => undefined,
    (e: unknown) => e,
  );
}

describe('풀이 가득 찬 연결 대기 초과(U-f)', () => {
  it('세션 조회에서 연결을 얻지 못하면 SERVER_BUSY(503)와 Retry-After로 답한다', async () => {
    const res = await withPoolExhausted(() =>
      app.inject(appRequest('POST', `/api/v1/requests/${randomUUID()}/check`, { cookie })),
    );
    expect(res.statusCode).toBe(503);
    expect(errorOf(res)).toMatchObject({ code: 'SERVER_BUSY', details: {} });
    expect(res.headers['retry-after']).toBe('2');
  }, 20_000);

  it('대기 초과는 버그가 아니므로 스택 없이 오류 코드와 함께 경고로 남긴다(재검토 R6)', async () => {
    await withPoolExhausted(() =>
      app.inject(appRequest('POST', `/api/v1/requests/${randomUUID()}/check`, { cookie })),
    );
    const lines = logs
      .text()
      .split('\n')
      .filter((l) => l.includes('POOL_TIMEOUT'));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(l).toContain('"level":40');
      expect(l).not.toContain('"stack"');
    }
    expect(logs.text()).not.toContain('처리하지 못한 오류');
  }, 20_000);

  it('ORM 메서드로 읽을 때의 대기 초과도 알아본다(재검토 R3)', async () => {
    const err = await withPoolExhausted(() => caught(prisma.staffAccount.findFirst()));
    expect(timeoutCode(err)).toBeDefined();
  }, 20_000);

  it('저장 트랜잭션을 시작하지 못하면 다시 하지 않고 SERVER_BUSY를 던진다', async () => {
    let ran = 0;
    const err = await withPoolExhausted(() =>
      caught(
        runTx(
          prisma,
          async (tx) => {
            ran += 1;
            return tx.$queryRaw`SELECT 1`;
          },
          { log: app.log },
        ),
      ),
    );
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).errorCode).toBe('SERVER_BUSY');
    expect(ran).toBe(0);
  }, 20_000);

  it('연결이 돌아오면 다시 정상으로 처리한다', async () => {
    const key = randomUUID();
    const res = await app.inject(appRequest('POST', '/api/v1/__test/save', { cookie, key }));
    expect(res.statusCode).toBe(204);
    expect(await fx.saveRequest(key)).toMatchObject({ result_status: 204 });
  });
});

describe('새 연결을 맺는 데 한도를 넘김(재검토 R2)', () => {
  it('DB가 연결을 받기만 하고 답하지 않아도 시간 한도 오류로 알아본다', async () => {
    // 연결을 받아 두고 아무것도 보내지 않는 가짜 서버입니다. 실제 DB가 아니므로 자료를 바꾸지 않습니다.
    const sockets: net.Socket[] = [];
    const server = net.createServer((s) => sockets.push(s));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;
    const silent = createPrisma(`postgresql://u:p@127.0.0.1:${port}/silent_test`);
    try {
      const err = await caught(silent.$queryRaw`SELECT 1`);
      expect(timeoutCode(err)).toBeDefined();
    } finally {
      await silent.$disconnect();
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => server.close(() => r()));
    }
  }, 20_000);
});

describe('풀 정리(재검토 R1)', () => {
  it('$disconnect가 넘겨받은 풀도 닫는다', async () => {
    const own = createPool(testDatabaseUrl());
    const client = createPrisma(testDatabaseUrl(), own);
    await client.$queryRaw`SELECT 1`;
    await client.$disconnect();
    expect(own.ended).toBe(true);
  });
});
