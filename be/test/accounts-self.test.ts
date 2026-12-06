// 본인 계정과 복구 이메일(A6~A10)의 시험(ROOT8.2.2). 시험을 먼저 썼습니다(BR-TE-18, BR-TE-20).
// 근거: 계정·인증·관리자 API 2절과 4절, 인증·권한 설계 3절(비밀번호 다시 확인), 4절, 9절(계정 행 락),
// 10절(인증번호, 발송 상한, 완료 알림), 11절(세션 종료 범위), API 공통 규칙 3절(요청 번호, 기록에 남는 실패),
// 6절, 9절, 15절, 사람과 사건 데이터 1절, 4절, 5-2절, 5-5절(권한과 관계없는 변경은 접속기록에만).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { codeOf, FakeMailer } from './helpers/fake-mailer.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';
import { findSecretsInText, findSensitive } from './helpers/sensitive.js';

let prisma: PrismaClient;
let app: AppInstance;
let fx: Fixtures;
const mailer = new FakeMailer();
const logs = captureLogs();

beforeAll(async () => {
  prisma = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  app = await buildApp({
    env: testEnv('info'),
    prisma,
    logStream: logs.stream,
    mailer,
    mailRetryDelaysMs: [5, 10],
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await fx.cleanup();
  await prisma.$disconnect();
});

beforeEach(() => {
  mailer.clear();
});

type Res = Awaited<ReturnType<AppInstance['inject']>>;
type Method = 'GET' | 'POST' | 'PUT';

function errorOf(res: Res): ErrorBody['error'] {
  return res.json<ErrorBody>().error;
}

let ipSeq = 0;
/** 접속 주소별 발송 상한이 시험끼리 섞이지 않도록 시험마다 다른 주소를 씁니다. */
function freshIp(): string {
  ipSeq += 1;
  return `10.20.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
}

function call(
  method: Method,
  url: string,
  opts: { cookie?: string; key?: string; payload?: unknown; ip?: string } = {},
) {
  return app.inject({
    ...appRequest(method, url, opts),
    remoteAddress: opts.ip ?? '127.0.0.1',
  });
}

function login(loginName: string, password: string) {
  fx.trackLoginName(loginName);
  return call('POST', '/api/v1/auth/login', { payload: { loginName, password } });
}

async function account(
  opts: Parameters<Fixtures['account']>[0] = {},
  session: Parameters<Fixtures['session']>[1] = {},
) {
  const a = await fx.account(opts);
  const s = await fx.session(a.id, session);
  return { ...a, cookie: s.cookie, sessionId: s.id };
}

async function accountRow(id: string) {
  const res = await fx.q(
    `SELECT must_change_password, recovery_email, recovery_email_verified_at, last_saved_by::text AS by,
            last_saved_by_name FROM staff_accounts WHERE id = $1`,
    [id],
  );
  return res.rows[0] as {
    must_change_password: boolean;
    recovery_email: string | null;
    recovery_email_verified_at: Date | null;
    by: string;
    last_saved_by_name: string;
  };
}

async function verification(id: string) {
  const res = await fx.q(
    `SELECT email, attempt_count, sent_at, expires_at FROM email_verifications WHERE account_id = $1`,
    [id],
  );
  return res.rows[0] as
    { email: string; attempt_count: number; sent_at: Date; expires_at: Date } | undefined;
}

async function mailSends(id: string, kind: string): Promise<number> {
  const res = await fx.q(
    `SELECT count(*)::int AS n FROM auth_mail_sends WHERE account_id = $1 AND kind = $2`,
    [id, kind],
  );
  return (res.rows[0] as { n: number }).n;
}

async function liveResetLink(accountId: string): Promise<string> {
  const id = randomUUID();
  await fx.q(
    `INSERT INTO password_reset_tokens (id, account_id, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + interval '15 minutes')`,
    [id, accountId, Buffer.from(randomUUID())],
  );
  return id;
}

async function resetLinkReplaced(id: string): Promise<boolean> {
  const res = await fx.q('SELECT replaced_at FROM password_reset_tokens WHERE id = $1', [id]);
  return (res.rows[0] as { replaced_at: Date | null }).replaced_at !== null;
}

async function setFailures(name: string, count: number): Promise<void> {
  fx.trackLoginName(name);
  await fx.q(
    `INSERT INTO login_throttles (name_key, failed_count, locked_until, lock_level, updated_at)
     VALUES ($1, $2, NULL, 0, now())
     ON CONFLICT (name_key) DO UPDATE SET failed_count = $2, locked_until = NULL, updated_at = now()`,
    [name, count],
  );
}

function expectNoSecrets(res: Res, secrets: string[]): void {
  expect(findSensitive(res.body.length > 0 ? res.json() : null, secrets)).toEqual([]);
}

// ───────────────────────── A6 첫 비밀번호 변경 ─────────────────────────

describe('A6 첫 비밀번호 변경', () => {
  const url = '/api/v1/me/initial-password';

  it('필수 변경을 끄고 새 비밀번호로 바꾸며, 세션은 그대로 둔다', async () => {
    const a = await account({ mustChangePassword: true, password: '1111' });
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { newPassword: '2222', newPasswordConfirm: '2222' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: a.id,
      loginName: a.loginName,
      baseName: a.baseName,
      role: 'staff',
      status: 'active',
      setupStep: null,
    });
    const row = await accountRow(a.id);
    expect(row.must_change_password).toBe(false);
    expect(row.by).toBe(a.id);

    // 세션을 끝내지 않습니다(02 A6).
    expect((await call('GET', '/api/v1/me', { cookie: a.cookie })).statusCode).toBe(200);
    expect((await login(a.loginName, '2222')).statusCode).toBe(200);
    expect((await login(a.loginName, '1111')).statusCode).toBe(401);

    // 권한과 관계없는 변경은 접속기록에 남깁니다(DB 02 5-5절, API 15절).
    const logsOf = await fx.accessLogs(a.id);
    expect(logsOf).toContainEqual(
      expect.objectContaining({ action: 'update', request_code: 'A6', result: 'ok' }),
    );
  });

  it('관리자이고 인증한 이메일이 없으면 다음 단계가 verify_email이다', async () => {
    const a = await account({
      role: 'admin',
      emailVerified: false,
      mustChangePassword: true,
      password: '1111',
    });
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { newPassword: '2468', newPasswordConfirm: '2468' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ setupStep: string }>().setupStep).toBe('verify_email');
  });

  it('새 값이 초기값과 같으면 same_as_initial로 거절하고 필수 변경을 그대로 둔다', async () => {
    const a = await account({ mustChangePassword: true, password: '1111' });
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { newPassword: '1111', newPasswordConfirm: '1111' },
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'newPassword', reason: 'same_as_initial' }] },
    });
    expect((await accountRow(a.id)).must_change_password).toBe(true);
  });

  it('확인 칸이 다르면 confirm_mismatch, 형식이 틀리면 format, 모르는 필드는 unknown_field', async () => {
    const a = await account({ mustChangePassword: true, password: '1111' });
    const cases: [Record<string, unknown>, string, string][] = [
      [
        { newPassword: '2222', newPasswordConfirm: '2223' },
        'newPasswordConfirm',
        'confirm_mismatch',
      ],
      [{ newPassword: '12a4', newPasswordConfirm: '12a4' }, 'newPassword', 'format'],
      [{ newPassword: '123', newPasswordConfirm: '123' }, 'newPassword', 'format'],
      [
        { newPassword: '2222', newPasswordConfirm: '2222', currentPassword: '1111' },
        'currentPassword',
        'unknown_field',
      ],
    ];
    for (const [payload, field, reason] of cases) {
      const res = await call('POST', url, { cookie: a.cookie, key: randomUUID(), payload });
      expect(res.statusCode).toBe(400);
      expect(errorOf(res)).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field, reason }] },
      });
    }
  });

  it('요청 번호가 없으면 거절한다', async () => {
    const a = await account({ mustChangePassword: true, password: '1111' });
    const res = await call('POST', url, {
      cookie: a.cookie,
      payload: { newPassword: '2222', newPasswordConfirm: '2222' },
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'idempotency-key', reason: 'required' }],
    });
  });

  it('이미 바꾼 뒤에 다시 오면 ACCOUNT_CHANGED와 지금 상태를 돌려준다', async () => {
    const a = await account({ password: '1111' });
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { newPassword: '2222', newPasswordConfirm: '2222' },
    });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toMatchObject({
      code: 'ACCOUNT_CHANGED',
      details: { current: { id: a.id, setupStep: null } },
    });

    // 비밀번호를 바꾼 관리자가 이메일 인증 단계에서 다시 보내도 같습니다(다른 창에서 먼저 바꿈).
    const admin = await account({ role: 'admin', emailVerified: false, password: '1111' });
    const again = await call('POST', url, {
      cookie: admin.cookie,
      key: randomUUID(),
      payload: { newPassword: '2222', newPasswordConfirm: '2222' },
    });
    expect(again.statusCode).toBe(409);
    expect(errorOf(again).details).toMatchObject({ current: { setupStep: 'verify_email' } });
  });

  it('같은 요청 번호로 다시 보내면 처음 결과를 돌려주고 다시 바꾸지 않는다', async () => {
    const a = await account({ mustChangePassword: true, password: '1111' });
    const key = randomUUID();
    const first = await call('POST', url, {
      cookie: a.cookie,
      key,
      payload: { newPassword: '2222', newPasswordConfirm: '2222' },
    });
    expect(first.statusCode).toBe(200);
    // 비밀값만 다른 요청은 같은 요청으로 봅니다(API 3절 T13).
    const second = await call('POST', url, {
      cookie: a.cookie,
      key,
      payload: { newPassword: '3333', newPasswordConfirm: '3333' },
    });
    expect(second.statusCode).toBe(200);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(second.json()).toEqual(first.json());
    expect((await login(a.loginName, '2222')).statusCode).toBe(200);
  });

  it('로그인하지 않았거나 중지된 계정은 SESSION_ENDED이다', async () => {
    const none = await call('POST', url, {
      key: randomUUID(),
      payload: { newPassword: '2222', newPasswordConfirm: '2222' },
    });
    expect(none.statusCode).toBe(401);
    const suspended = await account({ mustChangePassword: true, status: 'suspended' });
    const res = await call('POST', url, {
      cookie: suspended.cookie,
      key: randomUUID(),
      payload: { newPassword: '2222', newPasswordConfirm: '2222' },
    });
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).details).toEqual({ reason: 'account_suspended' });
  });

  it('민감값: 응답, 오류, 요청 기록의 결과, 로그에 비밀번호가 없다(BR-TE-07)', async () => {
    logs.clear();
    const a = await account({ mustChangePassword: true, password: '7531086429' });
    const key = randomUUID();
    const ok = await call('POST', url, {
      cookie: a.cookie,
      key,
      payload: { newPassword: '8642097531', newPasswordConfirm: '8642097531' },
    });
    const bad = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { newPassword: '9753108642', newPasswordConfirm: '9754108642' },
    });
    const secrets = ['7531086429', '8642097531', '9753108642', '9754108642'];
    expectNoSecrets(ok, secrets);
    expectNoSecrets(bad, secrets);
    expect(findSensitive(await fx.saveRequest(key), secrets)).toEqual([]);
    expect(findSecretsInText(logs.text(), secrets)).toEqual([]);
  });
});

// ───────────────────────── A7 본인 비밀번호 변경 ─────────────────────────

describe('A7 본인 비밀번호 변경', () => {
  const url = '/api/v1/me/password';
  const body = (current: string, next: string, confirm = next) => ({
    currentPassword: current,
    newPassword: next,
    newPasswordConfirm: confirm,
  });

  it('이 기기는 유지하고 다른 기기의 세션을 끝내며, 쓰지 않은 링크를 무효로 한다', async () => {
    const a = await account({ role: 'admin', password: '1111' });
    const other = await fx.session(a.id);
    const link = await liveResetLink(a.id);
    const res = await call('PUT', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: body('1111', '2222'),
    });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');

    expect((await call('GET', '/api/v1/me', { cookie: a.cookie })).statusCode).toBe(200);
    const ended = await call('GET', '/api/v1/me', { cookie: other.cookie });
    expect(ended.statusCode).toBe(401);
    expect(errorOf(ended).details).toEqual({ reason: 'password_changed' });
    expect(await resetLinkReplaced(link)).toBe(true);

    expect((await login(a.loginName, '2222')).statusCode).toBe(200);
    expect((await login(a.loginName, '1111')).statusCode).toBe(401);

    const rows = await fx.accessLogs(a.id);
    expect(rows).toContainEqual(
      expect.objectContaining({ action: 'update', request_code: 'A7', result: 'ok' }),
    );
    // 강제로 끝난 다른 기기의 세션은 그때 session_end로 남깁니다(API 15절).
    expect(rows).toContainEqual(
      expect.objectContaining({ action: 'session_end', request_code: 'A7', result: 'ok' }),
    );
  });

  it('현재 비밀번호가 틀리면 PASSWORD_INCORRECT와 남은 횟수를 돌려주고, 횟수는 따로 남는다', async () => {
    const a = await account({ password: '1111' });
    const key = randomUUID();
    const res = await call('PUT', url, { cookie: a.cookie, key, payload: body('9999', '2222') });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'PASSWORD_INCORRECT',
      details: { remainingAttempts: 4 },
    });
    expect((await fx.throttle(a.loginName))?.failed_count).toBe(1);
    // 이 실패는 저장 요청 기록에 남기지 않습니다(02 A7, T4).
    expect(await fx.saveRequest(key)).toBeUndefined();

    // 같은 번호로 다시 보내면 비밀번호를 다시 검사하고 횟수가 한 번 더 오릅니다.
    const again = await call('PUT', url, { cookie: a.cookie, key, payload: body('9998', '2222') });
    expect(errorOf(again).details).toEqual({ remainingAttempts: 3 });
    expect((await login(a.loginName, '1111')).statusCode).toBe(200);
  });

  it('잠금 단계에 이르면 이 세션을 끝낸다(password_reverify_locked)', async () => {
    const a = await account({ password: '1111' });
    await setFailures(a.loginName, 4);
    const res = await call('PUT', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: body('9999', '2222'),
    });
    expect(res.statusCode).toBe(401);
    expect(errorOf(res)).toMatchObject({
      code: 'SESSION_ENDED',
      details: { reason: 'password_reverify_locked' },
    });
    expect((await fx.sessionRow(a.sessionId)).revoke_reason).toBe('password_reverify_locked');
    expect((await fx.throttle(a.loginName))?.locked_until).not.toBeNull();
    expect(await fx.accessLogs(a.id)).toContainEqual(
      expect.objectContaining({ action: 'session_end' }),
    );
  });

  it('맞는 비밀번호는 실패 수를 0으로 돌리고, 새 값이 현재 값과 같으면 same_as_current', async () => {
    const a = await account({ password: '1111' });
    await setFailures(a.loginName, 2);
    const res = await call('PUT', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: body('1111', '1111'),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'newPassword', reason: 'same_as_current' }],
    });
    expect((await fx.throttle(a.loginName))?.failed_count).toBe(0);
  });

  it('확인 칸이 다르면 confirm_mismatch이고 실패 수를 세지 않는다', async () => {
    const a = await account({ password: '1111' });
    const res = await call('PUT', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: body('9999', '2222', '3333'),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'newPasswordConfirm', reason: 'confirm_mismatch' }],
    });
    expect(await fx.throttle(a.loginName)).toBeUndefined();
  });

  it('업무 진입 전 단계에서는 SETUP_REQUIRED이다', async () => {
    const a = await account({ mustChangePassword: true, password: '1111' });
    const res = await call('PUT', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: body('1111', '2222'),
    });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res)).toMatchObject({
      code: 'SETUP_REQUIRED',
      details: { step: 'change_password' },
    });
  });

  it('같은 요청 번호로 다시 보내면 204를 다시 돌려주고 다른 세션을 다시 끝내지 않는다', async () => {
    const a = await account({ password: '1111' });
    const key = randomUUID();
    expect(
      (await call('PUT', url, { cookie: a.cookie, key, payload: body('1111', '2222') })).statusCode,
    ).toBe(204);
    const newer = await fx.session(a.id);
    const again = await call('PUT', url, { cookie: a.cookie, key, payload: body('1111', '2222') });
    expect(again.statusCode).toBe(204);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect((await call('GET', '/api/v1/me', { cookie: newer.cookie })).statusCode).toBe(200);
  });

  it('민감값: 응답, 오류, 요청 기록, 로그에 비밀번호가 없다(BR-TE-07)', async () => {
    logs.clear();
    const a = await account({ password: '1357924680' });
    const key = randomUUID();
    const bad = await call('PUT', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: body('2468013579', '3579146802'),
    });
    const ok = await call('PUT', url, {
      cookie: a.cookie,
      key,
      payload: body('1357924680', '8024613579'),
    });
    expect(ok.statusCode).toBe(204);
    const secrets = ['1357924680', '2468013579', '3579146802', '8024613579'];
    expectNoSecrets(bad, secrets);
    expect(findSensitive(await fx.saveRequest(key), secrets)).toEqual([]);
    expect(findSecretsInText(logs.text(), secrets)).toEqual([]);
  });
});

// ───────────────────────── A8 비밀번호 다시 확인 ─────────────────────────

describe('A8 비밀번호 다시 확인', () => {
  const url = '/api/v1/me/password-verification';

  it('이메일 첫 인증 단계의 관리자가 요청 번호 없이 부르고, 맞으면 확인 시각을 고친다', async () => {
    const a = await account(
      { role: 'admin', emailVerified: false, password: '1111' },
      { passwordVerifiedAgoSec: 600 },
    );
    const res = await call('POST', url, { cookie: a.cookie, payload: { password: '1111' } });
    expect(res.statusCode).toBe(204);
    const row = await fx.q(
      `SELECT password_verified_at > now() - interval '5 seconds' AS fresh FROM sessions WHERE id = $1`,
      [a.sessionId],
    );
    expect(row.rows[0]).toEqual({ fresh: true });
  });

  it('틀리면 PASSWORD_INCORRECT와 남은 횟수', async () => {
    const a = await account({ role: 'admin', emailVerified: false, password: '1111' });
    const res = await call('POST', url, { cookie: a.cookie, payload: { password: '2222' } });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'PASSWORD_INCORRECT',
      details: { remainingAttempts: 4 },
    });
  });

  it('직원은 ADMIN_REQUIRED이다', async () => {
    const a = await account({ password: '1111' });
    const res = await call('POST', url, { cookie: a.cookie, payload: { password: '1111' } });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('ADMIN_REQUIRED');
  });
});

// ───────────────────────── A9 복구 이메일 인증번호 받기 ─────────────────────────

describe('A9 복구 이메일 인증번호 받기', () => {
  const url = '/api/v1/me/recovery-email/code';

  it('첫 등록은 로그인 5분 안이면 비밀번호 없이 보내고, 주소를 정리해 인증 행과 발송 기록을 남긴다', async () => {
    const a = await account({ role: 'admin', emailVerified: false, password: '1111' });
    const address = `${a.id}@Example.com`;
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email: `  ${address} ` },
      ip: freshIp(),
    });
    expect(res.statusCode).toBe(200);
    const out = res.json<{ expiresAt: string; resendAvailableAt: string }>();
    expect(Object.keys(out).sort()).toEqual(['expiresAt', 'resendAvailableAt']);
    const sec = (Date.parse(out.expiresAt) - Date.parse(out.resendAvailableAt)) / 1000;
    expect(sec).toBeGreaterThanOrEqual(539);
    expect(sec).toBeLessThanOrEqual(541);

    const lower = address.toLowerCase();
    const sent = mailer.to(lower);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe('verification_code');
    expect(codeOf(sent[0])).toMatch(/^\d{6}$/);

    const v = await verification(a.id);
    expect(v).toMatchObject({ email: lower, attempt_count: 0 });
    expect(await mailSends(a.id, 'verification_code')).toBe(1);
    // 인증 전에는 계정의 복구 주소를 바꾸지 않습니다(FS-09-08).
    expect((await accountRow(a.id)).recovery_email).toBeNull();
  });

  it('첫 등록이라도 로그인 5분이 지났으면 비밀번호가 필요하다', async () => {
    const a = await account(
      { role: 'admin', emailVerified: false, password: '1111' },
      { passwordVerifiedAgoSec: 301 },
    );
    const email = `${a.id}@example.com`;
    const need = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email },
      ip: freshIp(),
    });
    expect(need.statusCode).toBe(403);
    expect(errorOf(need).code).toBe('PASSWORD_REVERIFY_REQUIRED');
    expect(mailer.sent).toHaveLength(0);

    const ok = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email, currentPassword: '1111' },
      ip: freshIp(),
    });
    expect(ok.statusCode).toBe(200);
    expect(mailer.to(email)).toHaveLength(1);
  });

  it('주소 변경은 언제나 현재 비밀번호가 필요하고, 틀리면 PASSWORD_INCORRECT', async () => {
    const a = await account({ role: 'admin', password: '1111' });
    const email = `new-${a.id}@example.com`;
    const need = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email },
      ip: freshIp(),
    });
    expect(errorOf(need).code).toBe('PASSWORD_REVERIFY_REQUIRED');
    const wrong = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email, currentPassword: '9999' },
      ip: freshIp(),
    });
    expect(wrong.statusCode).toBe(400);
    expect(errorOf(wrong)).toMatchObject({
      code: 'PASSWORD_INCORRECT',
      details: { remainingAttempts: 4 },
    });
    expect(await verification(a.id)).toBeUndefined();
    const ok = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email, currentPassword: '1111' },
      ip: freshIp(),
    });
    expect(ok.statusCode).toBe(200);
    // 새 주소 인증 전에는 기존 주소를 유지합니다(FS-09-08).
    expect((await accountRow(a.id)).recovery_email).toBe(`${a.id}@example.com`);
  });

  it('다른 관리자가 쓰는 주소는 보내기 전에 막는다(EMAIL_IN_USE)', async () => {
    const other = await fx.account({ role: 'admin' });
    const a = await account({ role: 'admin', emailVerified: false });
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email: `${other.id}@EXAMPLE.com` },
      ip: freshIp(),
    });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('EMAIL_IN_USE');
    expect(mailer.sent).toHaveLength(0);
  });

  it('60초 안에 다시 받으면 RATE_LIMITED와 Retry-After', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    const email = `${a.id}@example.com`;
    const ip = freshIp();
    expect(
      (await call('POST', url, { cookie: a.cookie, key: randomUUID(), payload: { email }, ip }))
        .statusCode,
    ).toBe(200);
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email },
      ip,
    });
    expect(res.statusCode).toBe(429);
    const wait = errorOf(res).details['retryAfterSeconds'] as number;
    expect(wait).toBeGreaterThanOrEqual(55);
    expect(wait).toBeLessThanOrEqual(60);
    expect(res.headers['retry-after']).toBe(String(wait));
    expect(mailer.sent).toHaveLength(1);
  });

  it('60초가 지나 다시 받으면 새 번호를 보내고 이전 번호는 무효가 된다', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    const email = `${a.id}@example.com`;
    await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email },
      ip: freshIp(),
    });
    const oldCode = codeOf(mailer.to(email)[0]);
    await fx.q(
      `UPDATE email_verifications SET sent_at = sent_at - interval '61 seconds' WHERE account_id = $1`,
      [a.id],
    );
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email },
      ip: freshIp(),
    });
    expect(res.statusCode).toBe(200);
    const newCode = codeOf(mailer.to(email)[1]);
    if (oldCode !== newCode) {
      const verify = await call('POST', '/api/v1/me/recovery-email/verify', {
        cookie: a.cookie,
        key: randomUUID(),
        payload: { code: oldCode },
      });
      expect(errorOf(verify).code).toBe('CODE_INCORRECT');
    }
    expect(await mailSends(a.id, 'verification_code')).toBe(2);
  });

  it('마지막 발송에서 1시간 안에 이어진 발송이 5번이면 1시간 멈춘다', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    for (const min of [50, 40, 30, 20, 10]) {
      await fx.q(
        `INSERT INTO auth_mail_sends (id, account_id, kind, sent_at)
         VALUES ($1, $2, 'verification_code', now() - make_interval(mins => $3))`,
        [randomUUID(), a.id, min],
      );
    }
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email: `${a.id}@example.com` },
      ip: freshIp(),
    });
    expect(res.statusCode).toBe(429);
    const wait = errorOf(res).details['retryAfterSeconds'] as number;
    expect(wait).toBeGreaterThan(49 * 60);
    expect(wait).toBeLessThanOrEqual(50 * 60);
    expect(mailer.sent).toHaveLength(0);
  });

  it('1시간 넘게 끊긴 발송은 이어진 것으로 세지 않는다', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    for (const min of [200, 190, 180, 170, 61]) {
      await fx.q(
        `INSERT INTO auth_mail_sends (id, account_id, kind, sent_at)
         VALUES ($1, $2, 'verification_code', now() - make_interval(mins => $3))`,
        [randomUUID(), a.id, min],
      );
    }
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email: `${a.id}@example.com` },
      ip: freshIp(),
    });
    expect(res.statusCode).toBe(200);
  });

  it('한 접속 주소에서 1시간 20번 보냈으면 RATE_LIMITED. 보내지 않은 요청은 세지 않는다(검토 R5)', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    const ip = freshIp();
    const email = `${a.id}@example.com`;
    const send = () =>
      call('POST', url, { cookie: a.cookie, key: randomUUID(), payload: { email }, ip });
    // 60초 간격에 걸린 요청은 보내지 않았으므로 상한에 세지 않습니다(10절의 상한은 발송 횟수).
    expect((await send()).statusCode).toBe(200);
    for (let i = 0; i < 25; i += 1) expect((await send()).statusCode).toBe(429);
    for (let i = 1; i < 20; i += 1) {
      // 60초 간격과 연달아 5번 상한을 비켜 다음 발송을 허용합니다.
      await fx.q(
        `UPDATE email_verifications SET sent_at = sent_at - interval '61 seconds' WHERE account_id = $1`,
        [a.id],
      );
      await fx.q('DELETE FROM auth_mail_sends WHERE account_id = $1', [a.id]);
      expect((await send()).statusCode).toBe(200);
    }
    await fx.q(
      `UPDATE email_verifications SET sent_at = sent_at - interval '61 seconds' WHERE account_id = $1`,
      [a.id],
    );
    await fx.q('DELETE FROM auth_mail_sends WHERE account_id = $1', [a.id]);
    const res = await send();
    expect(res.statusCode).toBe(429);
    expect(errorOf(res).details['retryAfterSeconds'] as number).toBeGreaterThan(60);
    expect(mailer.sent).toHaveLength(20);
  });

  it('직원은 ADMIN_REQUIRED, 주소 형식이 틀리면 VALIDATION_FAILED', async () => {
    const staff = await account();
    const res = await call('POST', url, {
      cookie: staff.cookie,
      key: randomUUID(),
      payload: { email: 'a@example.com' },
      ip: freshIp(),
    });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('ADMIN_REQUIRED');

    const admin = await account({ role: 'admin', emailVerified: false });
    const bad = await call('POST', url, {
      cookie: admin.cookie,
      key: randomUUID(),
      payload: { email: 'not-an-address' },
      ip: freshIp(),
    });
    expect(bad.statusCode).toBe(400);
    expect(errorOf(bad).details).toEqual({ fields: [{ field: 'email', reason: 'format' }] });
  });

  it('같은 요청 번호로 다시 보내면 처음 결과를 돌려주고 메일을 다시 보내지 않는다', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    const key = randomUUID();
    const payload = { email: `${a.id}@example.com` };
    const first = await call('POST', url, { cookie: a.cookie, key, payload, ip: freshIp() });
    const again = await call('POST', url, { cookie: a.cookie, key, payload, ip: freshIp() });
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.json()).toEqual(first.json());
    expect(mailer.sent).toHaveLength(1);
  });
});

// ───────────────────────── A10 복구 이메일 인증 ─────────────────────────

describe('A10 복구 이메일 인증', () => {
  const codeUrl = '/api/v1/me/recovery-email/code';
  const url = '/api/v1/me/recovery-email/verify';

  async function requestCode(
    a: { cookie: string },
    email: string,
    currentPassword?: string,
  ): Promise<string> {
    const res = await call('POST', codeUrl, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: currentPassword ? { email, currentPassword } : { email },
      ip: freshIp(),
    });
    expect(res.statusCode).toBe(200);
    const list = mailer.to(email);
    return codeOf(list[list.length - 1]);
  }

  it('첫 인증이면 주소를 넣고 업무에 들어가며, 인증 행을 지운다', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    const email = `${a.id}@example.com`;
    const code = await requestCode(a, email);
    const res = await call('POST', url, { cookie: a.cookie, key: randomUUID(), payload: { code } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: a.id,
      loginName: a.loginName,
      baseName: a.baseName,
      role: 'admin',
      status: 'active',
      setupStep: null,
      recoveryEmail: email,
    });
    const row = await accountRow(a.id);
    expect(row.recovery_email).toBe(email);
    expect(row.recovery_email_verified_at).not.toBeNull();
    expect(await verification(a.id)).toBeUndefined();
    expect(await fx.accessLogs(a.id)).toContainEqual(
      expect.objectContaining({ action: 'update', request_code: 'A10', result: 'ok' }),
    );
    // 첫 등록은 알림 메일을 보내지 않습니다(바꾼 경우만 예전 주소로, 10절).
    await app.mail.drain();
    expect(mailer.sent.filter((m) => m.kind === 'email_changed_notice')).toHaveLength(0);
  });

  it('번호가 틀리면 CODE_INCORRECT를 커밋하고, 같은 번호로 다시 보내면 같은 실패를 돌려받는다', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    const email = `${a.id}@example.com`;
    const code = await requestCode(a, email);
    const wrong = code === '000000' ? '000001' : '000000';
    const key = randomUUID();
    const res = await call('POST', url, { cookie: a.cookie, key, payload: { code: wrong } });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'CODE_INCORRECT',
      details: { remainingAttempts: 4 },
    });
    expect((await verification(a.id))?.attempt_count).toBe(1);
    const saved = await fx.saveRequest(key);
    expect(saved).toMatchObject({ result_status: 400 });
    expect((saved?.['result'] as ErrorBody).error.code).toBe('CODE_INCORRECT');

    const again = await call('POST', url, { cookie: a.cookie, key, payload: { code: wrong } });
    expect(again.statusCode).toBe(400);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(errorOf(again).code).toBe('CODE_INCORRECT');
    expect((await verification(a.id))?.attempt_count).toBe(1);

    // 결과 확인도 기록에 남은 실패를 5절 모양으로 돌려줍니다(API 4절).
    const check = await call('POST', `/api/v1/requests/${key}/check`, { cookie: a.cookie });
    expect(check.json()).toMatchObject({
      status: 'done',
      resultStatus: 400,
      result: { error: { code: 'CODE_INCORRECT' } },
    });
  });

  it('시도 초과, 만료, 받은 번호 없음을 나눠 알린다', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    const none = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { code: '123456' },
    });
    expect(none.statusCode).toBe(409);
    expect(errorOf(none).code).toBe('NO_PENDING_CODE');

    const email = `${a.id}@example.com`;
    const code = await requestCode(a, email);
    await fx.q('UPDATE email_verifications SET attempt_count = 5 WHERE account_id = $1', [a.id]);
    const exceeded = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { code },
    });
    expect(exceeded.statusCode).toBe(429);
    expect(errorOf(exceeded).code).toBe('CODE_ATTEMPTS_EXCEEDED');

    await fx.q(
      `UPDATE email_verifications SET attempt_count = 0, expires_at = now() - interval '1 second'
        WHERE account_id = $1`,
      [a.id],
    );
    const expired = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { code },
    });
    expect(expired.statusCode).toBe(410);
    expect(errorOf(expired).code).toBe('CODE_EXPIRED');
    expect((await accountRow(a.id)).recovery_email).toBeNull();
  });

  it('주소를 바꾸면 쓰지 않은 링크를 무효로 하고, 예전 주소로 가린 새 주소의 알림을 보낸다', async () => {
    const a = await account({ role: 'admin', password: '1111' });
    const oldEmail = `${a.id}@example.com`;
    const newEmail = `ne-${a.id}@example.org`;
    const link = await liveResetLink(a.id);
    const code = await requestCode(a, newEmail, '1111');
    const res = await call('POST', url, { cookie: a.cookie, key: randomUUID(), payload: { code } });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ recoveryEmail: string }>().recoveryEmail).toBe(newEmail);
    expect(await resetLinkReplaced(link)).toBe(true);

    await app.mail.drain();
    const notices = mailer.to(oldEmail).filter((m) => m.kind === 'email_changed_notice');
    expect(notices).toHaveLength(1);
    expect(notices[0]?.text).toContain('ne***@example.org');
    expect(notices[0]?.text).not.toContain(newEmail);
    expect(await mailSends(a.id, 'email_changed_notice')).toBe(1);
  });

  it('그사이 다른 관리자가 같은 주소를 먼저 인증하면 EMAIL_IN_USE이고 횟수는 남고 주소는 그대로다', async () => {
    const a = await account({ role: 'admin', password: '1111' });
    const email = `dup-${a.id}@example.com`;
    const code = await requestCode(a, email, '1111');
    const other = await fx.account({ role: 'admin', recoveryEmail: email });
    expect(other.id).toBeDefined();
    const key = randomUUID();
    const res = await call('POST', url, { cookie: a.cookie, key, payload: { code } });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('EMAIL_IN_USE');
    expect((await accountRow(a.id)).recovery_email).toBe(`${a.id}@example.com`);
    expect((await verification(a.id))?.attempt_count).toBe(1);
    expect(await fx.saveRequest(key)).toMatchObject({ result_status: 409 });
  });

  it('번호 형식이 틀리면 VALIDATION_FAILED, 직원은 ADMIN_REQUIRED', async () => {
    const a = await account({ role: 'admin', emailVerified: false });
    const bad = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { code: '12345' },
    });
    expect(bad.statusCode).toBe(400);
    expect(errorOf(bad).details).toEqual({ fields: [{ field: 'code', reason: 'format' }] });
    const staff = await account();
    const res = await call('POST', url, {
      cookie: staff.cookie,
      key: randomUUID(),
      payload: { code: '123456' },
    });
    expect(errorOf(res).code).toBe('ADMIN_REQUIRED');
  });

  it('민감값: 인증번호가 응답, 요청 기록, 로그에 없다(BR-TE-07)', async () => {
    logs.clear();
    const a = await account({ role: 'admin', emailVerified: false });
    const email = `${a.id}@example.com`;
    const codeKey = randomUUID();
    const sent = await call('POST', codeUrl, {
      cookie: a.cookie,
      key: codeKey,
      payload: { email },
      ip: freshIp(),
    });
    const code = codeOf(mailer.to(email)[0]);
    const wrongKey = randomUUID();
    const wrong = await call('POST', url, {
      cookie: a.cookie,
      key: wrongKey,
      payload: { code: code === '999999' ? '999998' : '999999' },
    });
    const okKey = randomUUID();
    const ok = await call('POST', url, { cookie: a.cookie, key: okKey, payload: { code } });
    expect(ok.statusCode).toBe(200);
    for (const res of [sent, wrong, ok]) expectNoSecrets(res, [code]);
    for (const k of [codeKey, wrongKey, okKey]) {
      expect(findSensitive(await fx.saveRequest(k), [code])).toEqual([]);
    }
    expect(findSecretsInText(logs.text(), [code])).toEqual([]);
  });
});

// ───────────────────────── 검토(2026-11-14 8.2.2 backend-reviewer)에서 더한 시험 ─────────────────────────

describe('A9 민감값과 본인 확인 시각(검토 R2, R6)', () => {
  const url = '/api/v1/me/recovery-email/code';

  it('민감값: 현재 비밀번호와 인증번호가 응답, 오류, 요청 기록, 로그에 없다(BR-TE-07)', async () => {
    logs.clear();
    const a = await account({ role: 'admin', password: '4826093751' });
    const email = `s-${a.id}@example.com`;
    const wrong = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email, currentPassword: '9173048265' },
      ip: freshIp(),
    });
    expect(wrong.statusCode).toBe(400);
    const key = randomUUID();
    const ok = await call('POST', url, {
      cookie: a.cookie,
      key,
      payload: { email, currentPassword: '4826093751' },
      ip: freshIp(),
    });
    expect(ok.statusCode).toBe(200);
    const code = codeOf(mailer.to(email)[0]);
    const secrets = ['4826093751', '9173048265', code];
    expectNoSecrets(wrong, secrets);
    expectNoSecrets(ok, secrets);
    expect(findSensitive(await fx.saveRequest(key), secrets)).toEqual([]);
    expect(findSecretsInText(logs.text(), secrets)).toEqual([]);
  });

  it('비밀번호가 맞으면 뒤에서 거절돼도 확인 시각을 고친다(3절 "성공하면 password_verified_at을 지금으로")', async () => {
    const other = await fx.account({ role: 'admin' });
    const a = await account({ role: 'admin', password: '1111' }, { passwordVerifiedAgoSec: 600 });
    const res = await call('POST', url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email: `${other.id}@example.com`, currentPassword: '1111' },
      ip: freshIp(),
    });
    expect(errorOf(res).code).toBe('EMAIL_IN_USE');
    const row = await fx.q(
      `SELECT password_verified_at > now() - interval '5 seconds' AS fresh FROM sessions WHERE id = $1`,
      [a.sessionId],
    );
    expect(row.rows[0]).toEqual({ fresh: true });
  });
});

describe('A8, A9, A10 세션과 업무 진입 전 단계(BR-TE-02, 검토 R3)', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['/api/v1/me/password-verification', { password: '1111' }],
    ['/api/v1/me/recovery-email/code', { email: 'x@example.com' }],
    ['/api/v1/me/recovery-email/verify', { code: '123456' }],
  ];

  it('로그인하지 않았으면 SESSION_ENDED, 중지된 계정은 account_suspended이다', async () => {
    const suspended = await account({ role: 'admin', status: 'suspended' });
    for (const [url, payload] of cases) {
      const none = await call('POST', url, { key: randomUUID(), payload, ip: freshIp() });
      expect(none.statusCode).toBe(401);
      const res = await call('POST', url, {
        cookie: suspended.cookie,
        key: randomUUID(),
        payload,
        ip: freshIp(),
      });
      expect(res.statusCode).toBe(401);
      expect(errorOf(res).details).toEqual({ reason: 'account_suspended' });
    }
  });

  it('비밀번호 변경이 남았으면 SETUP_REQUIRED(change_password)이다', async () => {
    for (const [url, payload] of cases) {
      const a = await account({ role: 'admin', emailVerified: false, mustChangePassword: true });
      const res = await call('POST', url, {
        cookie: a.cookie,
        key: randomUUID(),
        payload,
        ip: freshIp(),
      });
      expect(res.statusCode).toBe(403);
      expect(errorOf(res)).toMatchObject({
        code: 'SETUP_REQUIRED',
        details: { step: 'change_password' },
      });
    }
  });
});

describe('A6, A7, A9, A10 요청 번호(BR-TE-05, 검토 R3)', () => {
  it('같은 번호에 다른 내용이면 REQUEST_ID_REUSED, 닫은 번호면 REQUEST_CLOSED', async () => {
    const a = await account({ role: 'admin', emailVerified: false, password: '1111' });
    const key = randomUUID();
    const url = '/api/v1/me/recovery-email/code';
    const first = await call('POST', url, {
      cookie: a.cookie,
      key,
      payload: { email: `${a.id}@example.com` },
      ip: freshIp(),
    });
    expect(first.statusCode).toBe(200);
    const other = await call('POST', url, {
      cookie: a.cookie,
      key,
      payload: { email: `x-${a.id}@example.com` },
      ip: freshIp(),
    });
    expect(other.statusCode).toBe(409);
    expect(errorOf(other).code).toBe('REQUEST_ID_REUSED');
    expect(mailer.sent).toHaveLength(1);

    const closed = randomUUID();
    const check = await call('POST', `/api/v1/requests/${closed}/check`, { cookie: a.cookie });
    expect(check.json()).toEqual({ status: 'not_done' });
    const late = await call('POST', '/api/v1/me/recovery-email/verify', {
      cookie: a.cookie,
      key: closed,
      payload: { code: codeOf(mailer.sent[0]) },
    });
    expect(late.statusCode).toBe(409);
    expect(errorOf(late).code).toBe('REQUEST_CLOSED');
    expect((await accountRow(a.id)).recovery_email).toBeNull();
  });

  it('A6, A7도 다른 경로에 같은 번호를 쓰면 REQUEST_ID_REUSED이다', async () => {
    const a = await account({ mustChangePassword: true, password: '1111' });
    const key = randomUUID();
    const first = await call('POST', '/api/v1/me/initial-password', {
      cookie: a.cookie,
      key,
      payload: { newPassword: '2222', newPasswordConfirm: '2222' },
    });
    expect(first.statusCode).toBe(200);
    const res = await call('PUT', '/api/v1/me/password', {
      cookie: a.cookie,
      key,
      payload: { currentPassword: '2222', newPassword: '3333', newPasswordConfirm: '3333' },
    });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('REQUEST_ID_REUSED');
    expect((await login(a.loginName, '2222')).statusCode).toBe(200);
  });
});
