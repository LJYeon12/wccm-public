// 실제 PostgreSQL에서 연결 설정이 걸리는지 봅니다(BR-DI-15, BR-OP-04).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { DB_LIMITS } from '../src/config/limits.js';
import { createPrisma, poolConfig, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import {
  TEST_CODE_KEY,
  TEST_PEPPER,
  TEST_RRN_ENCRYPTION_KEY,
  TEST_RRN_COMPARISON_KEY,
} from './helpers/fixtures.js';

let prisma: PrismaClient;

beforeAll(() => {
  prisma = createPrisma(testDatabaseUrl());
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function show(name: string): Promise<string> {
  // 시험에서 연결 설정을 읽는 질의입니다. 제품 코드의 직접 SQL은 repo.ts에만 둡니다(BR-ST-03).
  const rows = await prisma.$queryRawUnsafe<Record<string, string>[]>(`SHOW ${name}`);
  const row = rows[0] ?? {};
  return Object.values(row)[0] ?? '';
}

describe('DB 연결 설정', () => {
  it('명령, 락 대기, 멈춘 트랜잭션 한도가 걸린다', async () => {
    expect(await show('statement_timeout')).toBe('4s');
    expect(await show('lock_timeout')).toBe('3s');
    expect(await show('idle_in_transaction_session_timeout')).toBe('30s');
  });

  it('UTF-8과 UTC 시간대를 쓴다', async () => {
    expect(await show('client_encoding')).toBe('UTF8');
    expect(await show('TimeZone')).toBe('UTC');
  });

  // lane f가 찾은 공용 문제(2026-11-18): Prisma pg 어댑터는 연결 시간대가 UTC라고 보고 시각을 주고받습니다.
  // SQL이 만든 시각과 Prisma가 넘긴 시각이 실제 시각과 같아야 합니다.
  it('SQL now()를 Prisma로 읽으면 실제 현재 시각이다', async () => {
    const before = Date.now();
    const [row] = await prisma.$queryRaw<{ t: Date }[]>`SELECT now() AS t`;
    expect(Math.abs(row!.t.getTime() - before)).toBeLessThan(60_000);
  });

  it('Prisma가 넘긴 시각을 DB가 같은 순간으로 저장한다', async () => {
    const at = new Date('2026-01-01T00:00:00Z');
    const [row] = await prisma.$queryRaw<{ e: number }[]>`
      SELECT extract(epoch FROM ${at}::timestamptz)::float8 AS e`;
    expect(row!.e * 1000).toBe(at.getTime());
  });

  // 날짜만 있는 열(@db.Date)은 연결 시간대와 관계없이 같은 날로 오가야 합니다(DB 설계 6절, 시간대 수정 검토 권장).
  it('날짜 값이 하루 밀리지 않고 오간다', async () => {
    const day = new Date('2026-02-03T00:00:00Z');
    const [row] = await prisma.$queryRaw<{ d: Date; s: string }[]>`
      SELECT '2026-02-03'::date AS d, ${day}::date::text AS s`;
    expect(row!.d.toISOString()).toBe('2026-02-03T00:00:00.000Z');
    expect(row!.s).toBe('2026-02-03');
  });

  it('명령 한도를 넘으면 멈춘다', async () => {
    await expect(prisma.$executeRawUnsafe('SELECT pg_sleep(5)')).rejects.toThrow();
  }, 10_000);

  it('풀 크기와 연결 대기 한도를 설정한다', () => {
    const cfg = poolConfig('postgresql://x');
    expect(cfg.max).toBe(DB_LIMITS.poolSize);
    expect(cfg.connectionTimeoutMillis).toBe(DB_LIMITS.connectionTimeoutMs);
  });

  it('앱에 DB를 넘기면 app.prisma로 쓴다', async () => {
    const app = await buildApp({
      env: {
        LOG_LEVEL: 'error',
        TRUST_PROXY: '',
        PASSWORD_PEPPER: TEST_PEPPER,
        VERIFICATION_CODE_KEY: TEST_CODE_KEY,
        RRN_ENCRYPTION_KEY: TEST_RRN_ENCRYPTION_KEY,
        RRN_COMPARISON_KEY: TEST_RRN_COMPARISON_KEY,
      },
      prisma,
    });
    await app.ready();
    expect(app.prisma).toBe(prisma);
    await app.close();
  });

  it('DB를 넘기면서 PASSWORD_PEPPER가 없으면 만들지 않는다', async () => {
    await expect(
      buildApp({ env: { LOG_LEVEL: 'error', TRUST_PROXY: '' }, prisma }),
    ).rejects.toThrow(/PASSWORD_PEPPER/);
  });

  it('DB를 넘기면서 VERIFICATION_CODE_KEY가 없으면 만들지 않는다', async () => {
    await expect(
      buildApp({
        env: { LOG_LEVEL: 'error', TRUST_PROXY: '', PASSWORD_PEPPER: TEST_PEPPER },
        prisma,
      }),
    ).rejects.toThrow(/VERIFICATION_CODE_KEY/);
  });
});
