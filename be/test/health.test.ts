import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import {
  TEST_CODE_KEY,
  TEST_PEPPER,
  TEST_RRN_COMPARISON_KEY,
  TEST_RRN_ENCRYPTION_KEY,
} from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';

describe('GET /api/v1/health (API 공통 규칙 14절)', () => {
  let app: AppInstance;
  let prisma: PrismaClient;
  let logs: ReturnType<typeof captureLogs>;

  beforeEach(async () => {
    prisma = createPrisma(testDatabaseUrl());
    logs = captureLogs();
    app = await buildApp({
      env: {
        LOG_LEVEL: 'info',
        TRUST_PROXY: '',
        PASSWORD_PEPPER: TEST_PEPPER,
        VERIFICATION_CODE_KEY: TEST_CODE_KEY,
        RRN_ENCRYPTION_KEY: TEST_RRN_ENCRYPTION_KEY,
        RRN_COMPARISON_KEY: TEST_RRN_COMPARISON_KEY,
      },
      logStream: logs.stream,
      prisma,
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.close();
    await prisma.$disconnect();
  });

  it.each([
    { name: '쿠키 없이', headers: {} },
    { name: '잘못된 세션 쿠키로', headers: { cookie: '__Host-wccm_sid=invalid' } },
  ])('$name 실제 DB 상태를 확인한다', async ({ headers }) => {
    const response = await app.inject({ method: 'GET', url: '/api/v1/health', headers });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('DB 오류 내용은 응답과 로그에 넣지 않는다', async () => {
    const secret = 'health-test-private-db-detail';
    vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error(secret));

    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'error' });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(logs.text()).not.toContain(secret);
  });

  it('느린 DB 질의를 2초까지만 기다린다', async () => {
    const slowQuery = prisma.$queryRaw`SELECT 1 FROM pg_sleep(3)`;
    vi.spyOn(prisma, '$queryRaw').mockReturnValueOnce(slowQuery);
    await app.ready();

    const start = performance.now();
    const response = await app.inject({ method: 'GET', url: '/api/v1/health' });
    const elapsed = performance.now() - start;

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ status: 'error' });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(elapsed).toBeGreaterThanOrEqual(1900);
    expect(elapsed).toBeLessThan(2800);
  });
});
