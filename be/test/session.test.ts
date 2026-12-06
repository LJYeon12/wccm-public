// 공통 검사 훅: 앱 버전, CSRF, 세션 ①~③, 역할 ④의 틀, X-Wccm-Role(ROOT8.1.2).
// 근거: 인증·권한 설계 3절과 6절, API 공통 규칙 2절과 6절, 설치형 앱 구조와 배포의 "버전과 호환 규칙",
// 2026-11-11 사용자 결정 D1(세 공통 검사를 같은 훅에), D4(쿠키 이름 제안).
import { randomUUID } from 'node:crypto';
import { Type } from 'typebox';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';
import { IdempotencyHeaders } from '../src/lib/tx.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { captureLogs } from './helpers/log-capture.js';
import {
  appRequest,
  Fixtures,
  TEST_MIN_APP_VERSION,
  TEST_ORIGIN,
  testEnv,
  type ErrorBody,
} from './helpers/fixtures.js';

let prisma: PrismaClient;
let app: AppInstance;
let fx: Fixtures;
const logs = captureLogs();

beforeAll(async () => {
  prisma = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  app = await buildApp({ env: testEnv('info'), prisma, logStream: logs.stream });
  // 시험용 경로입니다. 제품 경로가 아닙니다. /api/ 아래라 공통 검사를 받습니다.
  app.get('/api/v1/__test/me', (req) => ({ accountId: req.account?.id ?? null }));
  app.post('/api/v1/__test/write', () => ({ ok: true }));
  app.post(
    '/api/v1/__test/setup',
    { config: { setupSteps: ['change_password', 'verify_email'] } },
    () => ({ ok: true }),
  );
  app.post('/api/v1/__test/verify-only', { config: { setupSteps: ['verify_email'] } }, () => ({
    ok: true,
  }));
  app.get('/api/v1/__test/status', { config: { keepIdle: true } }, () => ({ ok: true }));
  app.post(
    '/api/v1/__test/public',
    { config: { public: true, allowNoAppVersion: true } },
    (req) => ({ accountId: req.account?.id ?? null }),
  );
  app.get('/api/v1/__test/admin', { config: { adminOnly: true, requestCode: 'TEST' } }, () => ({
    ok: true,
  }));
  // 권한 없음 기록에 처리한 정보주체를 넣는지 봅니다(API 15절, 2026-11-15 lane d 검토 R1).
  app.post(
    '/api/v1/__test/denied/:patientId',
    {
      config: {
        requestCode: 'TEST',
        accessTarget: (req) => ({
          patientIds: [(req.params as { patientId: string }).patientId],
        }),
      },
    },
    () => {
      throw new AppError('RRN_ACCESS_DENIED');
    },
  );
  app.post(
    '/api/v1/__test/denied-broken-target',
    {
      config: {
        requestCode: 'TEST',
        accessTarget: () => {
          throw new Error('target-marker-not-logged');
        },
      },
    },
    () => {
      throw new AppError('RRN_ACCESS_DENIED');
    },
  );
  // 비동기 대상(8.4의 사건 → 환자 읽기 자리), 거부, 느린 대상, 관리자 전용 ④의 검사 전 경로 값(검토 재검토 R1, R2, R8).
  app.post(
    '/api/v1/__test/denied-async/:caseId/:patientId',
    {
      config: {
        requestCode: 'TEST',
        accessTarget: async (req) => {
          const p = req.params as { caseId: string; patientId: string };
          await Promise.resolve();
          return { caseId: p.caseId, patientIds: [p.patientId] };
        },
      },
    },
    () => {
      throw new AppError('NOT_CASE_OWNER');
    },
  );
  app.post(
    '/api/v1/__test/denied-reject',
    {
      config: {
        requestCode: 'TEST',
        accessTarget: () => Promise.reject(new Error('target-marker-not-logged')),
      },
    },
    () => {
      throw new AppError('NOT_CASE_OWNER');
    },
  );
  app.post(
    '/api/v1/__test/denied-slow',
    { config: { requestCode: 'TEST', accessTarget: () => new Promise<never>(() => {}) } },
    () => {
      throw new AppError('NOT_CASE_OWNER');
    },
  );
  app.get(
    '/api/v1/__test/admin-target/:patientId',
    {
      config: {
        adminOnly: true,
        requestCode: 'TEST',
        accessTarget: (req) => ({
          patientIds: [(req.params as { patientId: string }).patientId],
        }),
      },
    },
    () => ({ ok: true }),
  );
  // 관리자 전용 저장. 역할 확인 ④가 본문 해석과 입력 검사보다 먼저인지 봅니다(API 8절, 통합 검토 B-R1).
  app.post(
    '/api/v1/__test/admin-save',
    {
      config: { adminOnly: true, requestCode: 'TEST' },
      schema: {
        headers: IdempotencyHeaders,
        body: Type.Object({ note: Type.String() }, { additionalProperties: false }),
      },
    },
    () => ({ ok: true }),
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

async function staffCookie(): Promise<string> {
  const { id } = await fx.account();
  return (await fx.session(id)).cookie;
}

describe('세션 확인 ①', () => {
  it('쿠키가 없으면 SESSION_ENDED(401)이다', async () => {
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me'));
    expect(res.statusCode).toBe(401);
    expect(errorOf(res)).toMatchObject({ code: 'SESSION_ENDED', details: {} });
  });

  it('DB에 없는 세션 값이면 SESSION_ENDED이다', async () => {
    const res = await app.inject(
      appRequest('GET', '/api/v1/__test/me', { cookie: fx.unknownCookie() }),
    );
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('SESSION_ENDED');
  });

  it('살아 있는 세션이면 통과하고 계정을 요청에 붙인다', async () => {
    const { id } = await fx.account();
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie }));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ accountId: id });
  });

  it('끝낸 세션은 끝낸 이유로 답한다', async () => {
    const { id } = await fx.account();
    const { cookie } = await fx.session(id, { revokeReason: 'password_changed' });
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie }));
    expect(res.statusCode).toBe(401);
    expect(errorOf(res)).toMatchObject({
      code: 'SESSION_ENDED',
      details: { reason: 'password_changed' },
    });
  });

  it('12시간이 지나면 max_age로 끝내고 세션 행에 남긴다', async () => {
    const { id } = await fx.account();
    const s = await fx.session(id, { expiresInSec: -1 });
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie: s.cookie }));
    expect(errorOf(res)).toMatchObject({ code: 'SESSION_ENDED', details: { reason: 'max_age' } });
    const row = await fx.sessionRow(s.id);
    expect(row.revoke_reason).toBe('max_age');
    expect(row.revoked_at).not.toBeNull();
  });

  it('미사용 31분이 지나면 idle_timeout으로 끝낸다', async () => {
    const { id } = await fx.account();
    const s = await fx.session(id, { lastSeenAgoSec: 31 * 60 + 5 });
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie: s.cookie }));
    expect(errorOf(res)).toMatchObject({
      code: 'SESSION_ENDED',
      details: { reason: 'idle_timeout' },
    });
    expect((await fx.sessionRow(s.id)).revoke_reason).toBe('idle_timeout');
  });

  it('미사용 30분은 아직 끝내지 않는다(31분 판정, 인증·권한 3절)', async () => {
    const { id } = await fx.account();
    const s = await fx.session(id, { lastSeenAgoSec: 30 * 60 });
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie: s.cookie }));
    expect(res.statusCode).toBe(200);
  });

  it('세션 행이 없고 12시간 안에 복구 기록이 있으면 recovery로 답한다(통합 검토 R6)', async () => {
    await fx.recoveryEvent(1);
    const res = await app.inject(
      appRequest('GET', '/api/v1/__test/me', { cookie: fx.unknownCookie() }),
    );
    expect(errorOf(res)).toMatchObject({ code: 'SESSION_ENDED', details: { reason: 'recovery' } });
  });
});

describe('마지막 사용 시각 갱신', () => {
  it('앞 기록에서 1분 넘게 지났으면 last_seen_at을 지금으로 고친다', async () => {
    const { id } = await fx.account();
    const s = await fx.session(id, { lastSeenAgoSec: 120 });
    const before = (await fx.sessionRow(s.id)).last_seen_at;
    await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie: s.cookie }));
    const after = (await fx.sessionRow(s.id)).last_seen_at;
    expect(after.getTime() - before.getTime()).toBeGreaterThan(100_000);
  });

  it('1분이 지나지 않았으면 고치지 않는다', async () => {
    const { id } = await fx.account();
    const s = await fx.session(id, { lastSeenAgoSec: 30 });
    const before = (await fx.sessionRow(s.id)).last_seen_at;
    await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie: s.cookie }));
    expect((await fx.sessionRow(s.id)).last_seen_at).toEqual(before);
  });

  it('계정 상태 확인(keepIdle)은 고치지 않는다(API 02 A5)', async () => {
    const { id } = await fx.account();
    const s = await fx.session(id, { lastSeenAgoSec: 120 });
    const before = (await fx.sessionRow(s.id)).last_seen_at;
    const res = await app.inject(appRequest('GET', '/api/v1/__test/status', { cookie: s.cookie }));
    expect(res.statusCode).toBe(200);
    expect((await fx.sessionRow(s.id)).last_seen_at).toEqual(before);
  });
});

describe('계정 상태 ②', () => {
  it('중지된 계정이면 세션을 끝내고 account_suspended로 답한다', async () => {
    const { id } = await fx.account({ status: 'suspended' });
    const s = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie: s.cookie }));
    expect(res.statusCode).toBe(401);
    expect(errorOf(res)).toMatchObject({
      code: 'SESSION_ENDED',
      details: { reason: 'account_suspended' },
    });
    expect((await fx.sessionRow(s.id)).revoke_reason).toBe('account_suspended');
  });
});

describe('업무 진입 관문 ③', () => {
  it('비밀번호 변경이 남았으면 일반 요청을 SETUP_REQUIRED(change_password)로 막는다', async () => {
    const { id } = await fx.account({ mustChangePassword: true });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie }));
    expect(res.statusCode).toBe(403);
    expect(errorOf(res)).toMatchObject({
      code: 'SETUP_REQUIRED',
      details: { step: 'change_password' },
    });
  });

  it('관리자의 이메일 첫 인증이 남았으면 verify_email로 막는다', async () => {
    const { id } = await fx.account({ role: 'admin', emailVerified: false });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie }));
    expect(errorOf(res)).toMatchObject({
      code: 'SETUP_REQUIRED',
      details: { step: 'verify_email' },
    });
  });

  it('두 단계가 모두 남았으면 비밀번호 변경을 먼저 알린다', async () => {
    const { id } = await fx.account({
      role: 'admin',
      emailVerified: false,
      mustChangePassword: true,
    });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie }));
    expect(errorOf(res)).toMatchObject({ details: { step: 'change_password' } });
  });

  it('그 단계에서 허용한 요청은 통과한다', async () => {
    const { id } = await fx.account({ mustChangePassword: true });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('POST', '/api/v1/__test/setup', { cookie }));
    expect(res.statusCode).toBe(200);
  });

  it('다른 단계만 허용한 요청은 막는다', async () => {
    const { id } = await fx.account({ mustChangePassword: true });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('POST', '/api/v1/__test/verify-only', { cookie }));
    expect(errorOf(res)).toMatchObject({
      code: 'SETUP_REQUIRED',
      details: { step: 'change_password' },
    });
  });

  it('직원은 이메일 인증이 없어도 막지 않는다', async () => {
    const { id } = await fx.account({ role: 'staff', emailVerified: false });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie }));
    expect(res.statusCode).toBe(200);
  });
});

describe('역할 확인 ④의 틀과 X-Wccm-Role', () => {
  it('로그인한 요청의 응답에 현재 역할을 붙인다(API 2절)', async () => {
    const staff = await staffCookie();
    const { id } = await fx.account({ role: 'admin' });
    const admin = (await fx.session(id)).cookie;
    const a = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie: staff }));
    const b = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie: admin }));
    expect(a.headers['x-wccm-role']).toBe('staff');
    expect(b.headers['x-wccm-role']).toBe('admin');
  });

  it('업무 진입 전 단계의 거절 응답에도 역할을 붙인다', async () => {
    const { id } = await fx.account({ mustChangePassword: true });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me', { cookie }));
    expect(res.headers['x-wccm-role']).toBe('staff');
  });

  it('세션이 끝난 응답에는 역할을 붙이지 않는다', async () => {
    const res = await app.inject(appRequest('GET', '/api/v1/__test/me'));
    expect(res.headers['x-wccm-role']).toBeUndefined();
  });

  it('관리자 전용 요청을 직원이 부르면 ADMIN_REQUIRED(403)이다', async () => {
    const res = await app.inject(
      appRequest('GET', '/api/v1/__test/admin', { cookie: await staffCookie() }),
    );
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('ADMIN_REQUIRED');
  });

  it('관리자는 관리자 전용 요청을 부를 수 있다', async () => {
    const { id } = await fx.account({ role: 'admin' });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/admin', { cookie }));
    expect(res.statusCode).toBe(200);
  });
});

describe('권한 없음 기록의 처리한 정보주체(API 15절, lane d 검토 R1)', () => {
  it('경로가 accessTarget을 두면 권한 없음 기록에 대상 환자를 남긴다', async () => {
    const { id } = await fx.account();
    const { cookie } = await fx.session(id);
    const patientId = randomUUID();
    const res = await app.inject(
      appRequest('POST', `/api/v1/__test/denied/${patientId}`, { cookie }),
    );
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('RRN_ACCESS_DENIED');
    expect(await fx.accessLogs(id)).toEqual([
      expect.objectContaining({
        request_code: 'TEST',
        action: 'update',
        result: 'RRN_ACCESS_DENIED',
        patient_ids: [patientId],
      }),
    ]);
  });

  it.each(['/api/v1/__test/denied-broken-target', '/api/v1/__test/denied-reject'])(
    '대상을 구하지 못해도(%s) 권한 없음 기록은 대상 없이 남기고, 응답은 그대로이며, 서버 로그에는 오류 종류만 남는다',
    async (path) => {
      const { id } = await fx.account();
      const { cookie } = await fx.session(id);
      logs.clear();
      const res = await app.inject(appRequest('POST', path, { cookie }));
      expect(res.statusCode).toBe(403);
      expect(['RRN_ACCESS_DENIED', 'NOT_CASE_OWNER']).toContain(errorOf(res).code);
      expect(await fx.accessLogs(id)).toEqual([expect.objectContaining({ patient_ids: [] })]);
      expect(logs.text()).toContain('권한 없음 기록의 대상 구하기 실패');
      expect(logs.text()).not.toContain('target-marker-not-logged');
    },
  );

  it('비동기 대상의 사건과 환자를 남긴다(8.4 NOT_CASE_OWNER 자리)', async () => {
    const { id } = await fx.account();
    const { cookie } = await fx.session(id);
    const caseId = randomUUID();
    const patientId = randomUUID();
    const res = await app.inject(
      appRequest('POST', `/api/v1/__test/denied-async/${caseId}/${patientId}`, { cookie }),
    );
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('NOT_CASE_OWNER');
    const rows = await prisma.accessLog.findMany({ where: { accountId: id } });
    expect(rows).toEqual([
      expect.objectContaining({ result: 'NOT_CASE_OWNER', caseId, patientIds: [patientId] }),
    ]);
  });

  it('대상 구하기가 시간 한도를 넘으면 기다리지 않고 대상 없이 남긴다', async () => {
    const { id } = await fx.account();
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('POST', '/api/v1/__test/denied-slow', { cookie }));
    expect(res.statusCode).toBe(403);
    expect(await fx.accessLogs(id)).toEqual([
      expect.objectContaining({ result: 'NOT_CASE_OWNER', patient_ids: [] }),
    ]);
  });

  it('관리자 전용 거절(④)은 검사 전 경로 값이 UUID가 아니어도 대상 없이 기록을 남긴다', async () => {
    const { id } = await fx.account();
    const { cookie } = await fx.session(id);
    const bad = await app.inject(
      appRequest('GET', '/api/v1/__test/admin-target/not-a-uuid', { cookie }),
    );
    expect(bad.statusCode).toBe(403);
    expect(errorOf(bad).code).toBe('ADMIN_REQUIRED');
    const patientId = randomUUID();
    await app.inject(appRequest('GET', `/api/v1/__test/admin-target/${patientId}`, { cookie }));
    expect(await fx.accessLogs(id)).toEqual([
      expect.objectContaining({ result: 'ADMIN_REQUIRED', patient_ids: [] }),
      expect.objectContaining({ result: 'ADMIN_REQUIRED', patient_ids: [patientId] }),
    ]);
  });
});

describe('역할 확인 ④는 입력 검사보다 먼저(API 8절, BR-DI-01, 통합 검토 B-R1)', () => {
  async function adminCookie(): Promise<string> {
    const { id } = await fx.account({ role: 'admin' });
    return (await fx.session(id)).cookie;
  }

  it('직원이 틀린 본문과 요청 번호 없이 보내도 ADMIN_REQUIRED이다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/admin-save', {
        cookie: await staffCookie(),
        payload: { note: 1, extra: true },
      }),
    );
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('ADMIN_REQUIRED');
  });

  it('직원이 깨진 JSON을 보내도 ADMIN_REQUIRED이다', async () => {
    const req = appRequest('POST', '/api/v1/__test/admin-save', { cookie: await staffCookie() });
    const res = await app.inject({
      ...req,
      headers: { ...req.headers, 'content-type': 'application/json' },
      payload: '{"note":',
    });
    expect(errorOf(res).code).toBe('ADMIN_REQUIRED');
  });

  it('직원이 1MB를 넘는 본문을 보내도 ADMIN_REQUIRED이다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/admin-save', {
        cookie: await staffCookie(),
        payload: { note: 'x'.repeat(1024 * 1024 + 10) },
      }),
    );
    expect(errorOf(res).code).toBe('ADMIN_REQUIRED');
  });

  it('업무 진입 관문 ③이 역할 ④보다 먼저다', async () => {
    const { id } = await fx.account({ mustChangePassword: true });
    const { cookie } = await fx.session(id);
    const res = await app.inject(appRequest('GET', '/api/v1/__test/admin', { cookie }));
    expect(errorOf(res)).toMatchObject({
      code: 'SETUP_REQUIRED',
      details: { step: 'change_password' },
    });
  });

  it('관리자가 틀린 본문을 보내면 입력 검사로 넘어가 VALIDATION_FAILED이다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/admin-save', {
        cookie: await adminCookie(),
        key: randomUUID(),
        payload: { note: 1 },
      }),
    );
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_FAILED');
  });
});

describe('로그인 없이 부르는 요청', () => {
  it('public 경로는 쿠키 없이 통과하고 계정을 붙이지 않는다', async () => {
    const res = await app.inject(appRequest('POST', '/api/v1/__test/public'));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ accountId: null });
  });
});

describe('앱 버전 검사(설치형 앱 구조와 배포의 버전과 호환 규칙)', () => {
  it('버전 머리글이 없으면 APP_UPDATE_REQUIRED(426)와 minVersion으로 답한다', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/__test/me',
      headers: { cookie: await staffCookie() },
    });
    expect(res.statusCode).toBe(426);
    expect(errorOf(res)).toMatchObject({
      code: 'APP_UPDATE_REQUIRED',
      details: { minVersion: TEST_MIN_APP_VERSION },
    });
  });

  it('최소 버전보다 낮으면 거절하고, 같거나 높으면 받는다(숫자로 비교)', async () => {
    const cookie = await staffCookie();
    const ask = (v: string) =>
      app.inject(
        appRequest('GET', '/api/v1/__test/me', { cookie, headers: { 'x-wccm-app-version': v } }),
      );
    expect((await ask('1.1.9')).statusCode).toBe(426);
    expect((await ask('1.2.0')).statusCode).toBe(200);
    expect((await ask('1.10.0')).statusCode).toBe(200);
    expect((await ask('2.0.0')).statusCode).toBe(200);
  });

  it('모양이 틀린 버전은 거절한다', async () => {
    const res = await app.inject(
      appRequest('GET', '/api/v1/__test/me', {
        cookie: await staffCookie(),
        headers: { 'x-wccm-app-version': 'abc' },
      }),
    );
    expect(res.statusCode).toBe(426);
  });

  it('버전 머리글 없이 받기로 한 경로(A12, A13)는 머리글이 없어도 통과한다', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/__test/public',
      headers: { 'x-wccm-client': 'app', origin: TEST_ORIGIN },
    });
    expect(res.statusCode).toBe(200);
  });

  it('그런 경로도 버전 머리글이 있는데 낮으면 거절한다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/public', { headers: { 'x-wccm-app-version': '0.9.0' } }),
    );
    expect(res.statusCode).toBe(426);
  });

  it('세션보다 먼저 본다', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/__test/me' });
    expect(errorOf(res).code).toBe('APP_UPDATE_REQUIRED');
  });
});

describe('CSRF 막기(인증·권한 3절, API 2절 K10)', () => {
  it('자료를 바꾸는 요청에 X-Wccm-Client가 없으면 거절한다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/write', {
        cookie: await staffCookie(),
        headers: { 'x-wccm-client': '' },
      }),
    );
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'x-wccm-client', reason: 'required' }] },
    });
  });

  it('Origin이 서버 자신의 출처가 아니면 거절한다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/write', {
        cookie: await staffCookie(),
        headers: { origin: 'https://evil.example' },
      }),
    );
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      details: { fields: [{ field: 'origin', reason: 'invalid_value' }] },
    });
  });

  it('Origin이 없어도 거절한다', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/__test/write',
      headers: {
        'x-wccm-app-version': '1.2.0',
        'x-wccm-client': 'app',
        cookie: await staffCookie(),
      },
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      details: { fields: [{ field: 'origin', reason: 'required' }] },
    });
  });

  it('로그인 없이 부르는 요청에도 건다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/public', { headers: { origin: 'https://evil.example' } }),
    );
    expect(res.statusCode).toBe(400);
  });

  it('자료를 바꾸지 않는 GET에는 걸지 않는다', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/__test/me',
      headers: { 'x-wccm-app-version': '1.2.0', cookie: await staffCookie() },
    });
    expect(res.statusCode).toBe(200);
  });

  it('머리글이 맞으면 통과한다', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/__test/write', { cookie: await staffCookie() }),
    );
    expect(res.statusCode).toBe(200);
  });
});

describe('검사 범위', () => {
  it('/api/ 아래의 없는 경로는 공통 검사 없이 NOT_FOUND로 답한다', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/no-such-path' });
    expect(res.statusCode).toBe(404);
    expect(errorOf(res).code).toBe('NOT_FOUND');
  });

  it('/api/ 밖의 없는 경로도 NOT_FOUND로 답한다', async () => {
    const res = await app.inject({ method: 'GET', url: '/no-such-path' });
    expect(res.statusCode).toBe(404);
    expect(errorOf(res).code).toBe('NOT_FOUND');
  });

  // 검토 R1: 라우터는 경로를 찾기 전에 %61 같은 글자를 풉니다. 받은 주소 그대로 판단하면 검사를 건너뜁니다.
  for (const url of ['/%61pi/v1/__test/me', '/api/v1/__test/%6De', '/API/v1/__test/me']) {
    it(`인코딩하거나 대소문자를 바꾼 주소(${url})도 공통 검사를 받는다`, async () => {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).not.toBe(200);
      expect(['APP_UPDATE_REQUIRED', 'NOT_FOUND']).toContain(errorOf(res).code);
    });
  }

  it('인코딩한 주소의 저장 요청도 CSRF와 세션 검사를 받는다', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/%61pi/v1/__test/public',
      headers: {
        'x-wccm-app-version': '1.2.0',
        origin: 'https://evil.example',
        'x-wccm-client': 'app',
      },
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'origin', reason: 'invalid_value' }],
    });
  });

  it('제품 경로는 모두 /api/v1/ 아래에 있다(공통 검사를 빠뜨리지 않기 위함)', async () => {
    const spec = await buildApp({ env: testEnv() });
    await spec.ready();
    const paths = Object.keys((spec.swagger() as { paths?: Record<string, unknown> }).paths ?? {});
    await spec.close();
    expect(paths.length).toBeGreaterThan(0);
    for (const p of paths) expect(p.startsWith('/api/v1/')).toBe(true);
  });

  it('로그인 없는 경로(public)에 관리자 전용(adminOnly)을 함께 두면 등록할 때 막는다(재검토 R1)', async () => {
    const spec = await buildApp({ env: testEnv() });
    let error: unknown;
    try {
      spec.post('/api/v1/__test/bad', { config: { public: true, adminOnly: true } }, () => ({}));
      await spec.ready();
    } catch (e) {
      error = e;
    }
    await spec.close();
    expect(String(error)).toContain('adminOnly');
  });

  it('관리자 전용 경로에 요청 번호(requestCode)가 없으면 등록할 때 막는다(권한 없음 기록, 8.2.3)', async () => {
    const spec = await buildApp({ env: testEnv() });
    let error: unknown;
    try {
      spec.get('/api/v1/__test/no-code', { config: { adminOnly: true } }, () => ({}));
      await spec.ready();
    } catch (e) {
      error = e;
    }
    await spec.close();
    expect(String(error)).toContain('requestCode');
  });

  // ④ 관리자 전용 거절은 훅만 기록하므로, 훅을 건너뛰는 표시와 함께 두면 기록이 빠집니다(R1 검토 권장, 2026-11-18).
  it('관리자 전용 경로에 deniedLoggedByService를 두면 등록할 때 막는다', async () => {
    const spec = await buildApp({ env: testEnv() });
    let error: unknown;
    try {
      spec.get(
        '/api/v1/__test/skip-admin',
        { config: { adminOnly: true, requestCode: 'T1', deniedLoggedByService: true } },
        () => ({}),
      );
      await spec.ready();
    } catch (e) {
      error = e;
    }
    await spec.close();
    expect(String(error)).toContain('deniedLoggedByService');
  });

  // API 3절 "붙이지 않는 요청" 목록입니다. 경로를 더할 때 이 목록도 3절과 맞춥니다(통합 검토 B-R6).
  // A2(로그인 전 최초 설정, 3절 끝 문단), A3과 A4(로그인과 로그아웃), A23(2번 문서 A23의 "요청 번호" 칸).
  // A8(비밀번호 다시 확인, 3절 목록), A11~A13(로그인 전 비밀번호 찾기, 2번 문서 5절). 8.2.2에서 더함.
  const NO_IDEMPOTENCY_KEY = new Set([
    // B3·B4는 민감값을 주소에 넣지 않는 검색·확인, B7은 주민번호 공개용 읽기 POST입니다(API 3절).
    'post /api/v1/patients/rrn-check',
    'post /api/v1/patients/search',
    'post /api/v1/patients/{patientId}/rrn/reveal',
    // B22는 이름과 병명을 주소에 넣지 않는 사건 검색입니다(API 3절 목록, 3번 문서 1절). 8.4.4에서 더함.
    'post /api/v1/cases/search',
    // C13과 C27은 파일을 만드는 읽기 요청입니다(API 04 2절 "요청 번호를 붙이지 않는 POST").
    'post /api/v1/forms/{formId}/settings/check-pdf',
    'post /api/v1/documents/export',
    'post /api/v1/requests/{requestId}/check',
    'post /api/v1/setup',
    'post /api/v1/auth/login',
    'post /api/v1/auth/logout',
    'post /api/v1/me/recovery-notice/seen',
    'post /api/v1/me/password-verification',
    'post /api/v1/password-resets',
    'post /api/v1/password-resets/inspect',
    'post /api/v1/password-resets/complete',
  ]);

  it('자료를 바꾸는 제품 경로는 3절 예외를 빼고 모두 Idempotency-Key 머리글 스키마를 가진다', async () => {
    const spec = await buildApp({ env: testEnv() });
    await spec.ready();
    type Op = { parameters?: { in: string; name: string; required?: boolean }[] };
    const paths = (spec.swagger() as { paths?: Record<string, Record<string, Op>> }).paths ?? {};
    await spec.close();
    const missing: string[] = [];
    for (const [path, ops] of Object.entries(paths)) {
      for (const [method, op] of Object.entries(ops)) {
        if (!['post', 'put', 'patch', 'delete'].includes(method)) continue;
        if (NO_IDEMPOTENCY_KEY.has(`${method} ${path}`)) continue;
        const ok = (op.parameters ?? []).some(
          (p) => p.in === 'header' && p.name === 'idempotency-key' && p.required === true,
        );
        if (!ok) missing.push(`${method} ${path}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
