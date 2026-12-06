// 관리자 비밀번호 찾기(A11~A13)의 시험(ROOT8.2.2). 시험을 먼저 썼습니다(BR-TE-18, BR-TE-20).
// 근거: 계정·인증·관리자 API 5절, 인증·권한 설계 4절(잠금 풀기), 9절, 10절(링크를 한 명령으로, 발송 상한,
// 응답 뒤 발송), 11절(이메일 비밀번호 찾기는 그 계정 세션 전부 종료), 사람과 사건 데이터 5절, 5-2절,
// 설치형 앱 구조와 배포(링크는 https://<도메인>/reset#<링크 값>, 2026-11-09 사용자 결정).
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { FakeMailer, tokenOf } from './helpers/fake-mailer.js';
import { appRequest, Fixtures, TEST_ORIGIN, testEnv, type ErrorBody } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';
import { findSecretsInText } from './helpers/sensitive.js';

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

function errorOf(res: Res): ErrorBody['error'] {
  return res.json<ErrorBody>().error;
}

let ipSeq = 0;
function freshIp(): string {
  ipSeq += 1;
  return `10.30.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
}

function requestReset(email: string, ip = freshIp()) {
  return app.inject({
    ...appRequest('POST', '/api/v1/password-resets', { payload: { email } }),
    remoteAddress: ip,
  });
}

/** 메일 링크를 연 브라우저 화면은 앱 버전 머리글 없이 부릅니다(config.allowNoAppVersion). */
function browserPost(url: string, payload: unknown) {
  const req = appRequest('POST', url, { payload });
  const headers = { ...(req.headers as Record<string, string>) };
  delete headers['x-wccm-app-version'];
  return app.inject({ ...req, headers });
}

function inspect(token: string) {
  return browserPost('/api/v1/password-resets/inspect', { token });
}

function complete(token: string, newPassword: string, confirm = newPassword) {
  return browserPost('/api/v1/password-resets/complete', {
    token,
    newPassword,
    newPasswordConfirm: confirm,
  });
}

function login(loginName: string, password: string) {
  fx.trackLoginName(loginName);
  return app.inject(appRequest('POST', '/api/v1/auth/login', { payload: { loginName, password } }));
}

async function admin(opts: Parameters<Fixtures['account']>[0] = {}) {
  const a = await fx.account({ role: 'admin', password: '1111', ...opts });
  return { ...a, email: `${a.id}@example.com` };
}

/** 링크를 받아 메일에서 값을 꺼냅니다. */
async function issueLink(email: string): Promise<string> {
  const res = await requestReset(email);
  expect(res.statusCode).toBe(202);
  await app.mail.drain();
  const list = mailer.to(email);
  return tokenOf(list[list.length - 1]);
}

async function tokenRows(accountId: string) {
  const res = await fx.q(
    `SELECT used_at, replaced_at, expires_at, created_at FROM password_reset_tokens
      WHERE account_id = $1 ORDER BY created_at`,
    [accountId],
  );
  return res.rows as {
    used_at: Date | null;
    replaced_at: Date | null;
    expires_at: Date;
    created_at: Date;
  }[];
}

async function ageResetSends(accountId: string, seconds: number): Promise<void> {
  await fx.q(
    `UPDATE auth_mail_sends SET sent_at = sent_at - make_interval(secs => $2)
      WHERE account_id = $1 AND kind = 'reset_link'`,
    [accountId, seconds],
  );
}

// ───────────────────────── A11 재설정 링크 받기 ─────────────────────────

describe('A11 재설정 링크 받기', () => {
  it('사용 중인 관리자에게 15분짜리 링크를 응답 뒤에 보내고 발송 기록을 남긴다', async () => {
    const a = await admin();
    const res = await requestReset(`  ${a.email.toUpperCase()} `);
    expect(res.statusCode).toBe(202);
    expect(res.body).toBe('');
    await app.mail.drain();

    const sent = mailer.to(a.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe('reset_link');
    expect(sent[0]?.text).toContain(`${TEST_ORIGIN}/reset#`);
    const token = tokenOf(sent[0]);
    expect(token.length).toBeGreaterThanOrEqual(43);

    const rows = await tokenRows(a.id);
    expect(rows).toHaveLength(1);
    const minutes =
      ((rows[0]?.expires_at.getTime() ?? 0) - (rows[0]?.created_at.getTime() ?? 0)) / 60000;
    expect(minutes).toBeCloseTo(15, 1);
    // 링크 값은 SHA-256 해시로만 둡니다(10절).
    const hashed = await fx.q('SELECT 1 FROM password_reset_tokens WHERE token_hash = $1', [
      createHash('sha256').update(token, 'utf8').digest(),
    ]);
    expect(hashed.rowCount).toBe(1);
    const sends = await fx.q(
      `SELECT count(*)::int AS n FROM auth_mail_sends WHERE account_id = $1 AND kind = 'reset_link'`,
      [a.id],
    );
    expect(sends.rows[0]).toEqual({ n: 1 });
  });

  it('주소가 없거나, 관리자가 아니거나, 중지됐거나, 인증 전이면 같은 답을 하고 보내지 않는다', async () => {
    const ok = await admin();
    const expected = await requestReset(ok.email);
    // 권한이 해제된 관리자는 인증한 주소를 그대로 가집니다(DB 02 1절).
    const staffEmail = `staff-${randomUUID()}@example.com`;
    await fx.account({ role: 'staff', recoveryEmail: staffEmail });
    const suspended = await admin({ status: 'suspended' });
    const emails = [`nobody-${randomUUID()}@example.com`, staffEmail, suspended.email];
    for (const email of emails) {
      const res = await requestReset(email);
      expect(res.statusCode).toBe(expected.statusCode);
      expect(res.body).toBe(expected.body);
    }
    await app.mail.drain();
    expect(mailer.sent.map((message) => message.to)).toEqual([ok.email]);
    expect(await tokenRows(suspended.id)).toHaveLength(0);
  });

  it('60초 안에 다시 요청하면 같은 답을 하고 보내지 않는다. 60초 뒤에는 새 링크를 보내고 이전 링크를 무효로 한다', async () => {
    const a = await admin();
    const first = await issueLink(a.email);
    const again = await requestReset(a.email);
    expect(again.statusCode).toBe(202);
    await app.mail.drain();
    expect(mailer.to(a.email)).toHaveLength(1);

    await ageResetSends(a.id, 61);
    const second = await issueLink(a.email);
    expect(second).not.toBe(first);
    const rows = await tokenRows(a.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.replaced_at).not.toBeNull();
    expect(rows[1]?.replaced_at).toBeNull();
    const old = await inspect(first);
    expect(errorOf(old).details).toEqual({ reason: 'replaced' });
  });

  it('연달아 5번 보냈으면 1시간 동안 같은 답만 하고 보내지 않는다', async () => {
    const a = await admin();
    for (const min of [50, 40, 30, 20, 10]) {
      await fx.q(
        `INSERT INTO auth_mail_sends (id, account_id, kind, sent_at)
         VALUES ($1, $2, 'reset_link', now() - make_interval(mins => $3))`,
        [randomUUID(), a.id, min],
      );
    }
    const res = await requestReset(a.email);
    expect(res.statusCode).toBe(202);
    await app.mail.drain();
    expect(mailer.sent).toHaveLength(0);
  });

  it('한 접속 주소에서 1시간 10회를 넘으면 RATE_LIMITED', async () => {
    const ip = freshIp();
    for (let i = 0; i < 10; i += 1) {
      expect((await requestReset(`n${i}-${randomUUID()}@example.com`, ip)).statusCode).toBe(202);
    }
    const res = await requestReset(`n-${randomUUID()}@example.com`, ip);
    expect(res.statusCode).toBe(429);
    expect(errorOf(res).code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('주소 형식이 틀리면 VALIDATION_FAILED', async () => {
    const res = await requestReset('not-an-address');
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({ fields: [{ field: 'email', reason: 'format' }] });
  });
});

// ───────────────────────── A12 링크 확인 ─────────────────────────

describe('A12 링크 확인', () => {
  it('쓸 수 있는 링크이면 usable과 만료 시각만 돌려주고 사용 처리하지 않는다', async () => {
    const a = await admin();
    const token = await issueLink(a.email);
    const res = await inspect(token);
    expect(res.statusCode).toBe(200);
    const body = res.json<{ usable: boolean; expiresAt: string }>();
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'usable']);
    expect(body.usable).toBe(true);
    expect((await tokenRows(a.id))[0]?.used_at).toBeNull();
    expect((await inspect(token)).statusCode).toBe(200);
  });

  it('없는 링크, 쓴 링크, 바뀐 링크, 만료된 링크, 쓸 수 없는 계정을 나눠 알린다', async () => {
    const unknown = await inspect('x'.repeat(43));
    expect(unknown.statusCode).toBe(410);
    expect(errorOf(unknown)).toMatchObject({
      code: 'RESET_LINK_INVALID',
      details: { reason: 'not_usable' },
    });

    const a = await admin();
    const token = await issueLink(a.email);
    await fx.q(
      `UPDATE password_reset_tokens SET expires_at = now() - interval '1 second' WHERE account_id = $1`,
      [a.id],
    );
    expect(errorOf(await inspect(token)).details).toEqual({ reason: 'expired' });

    const b = await admin();
    const used = await issueLink(b.email);
    await fx.q('UPDATE password_reset_tokens SET used_at = now() WHERE account_id = $1', [b.id]);
    expect(errorOf(await inspect(used)).details).toEqual({ reason: 'used' });

    const c = await admin();
    const cToken = await issueLink(c.email);
    await fx.q(`UPDATE staff_accounts SET status = 'suspended' WHERE id = $1`, [c.id]);
    expect(errorOf(await inspect(cToken)).details).toEqual({ reason: 'not_usable' });
  });

  it('앱 버전 머리글이 없어도 받는다. 모르는 필드는 거절한다', async () => {
    const res = await browserPost('/api/v1/password-resets/inspect', {
      token: 'x'.repeat(43),
      email: 'a@example.com',
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({ fields: [{ field: 'email', reason: 'unknown_field' }] });
  });
});

// ───────────────────────── A13 새 비밀번호 정하기 ─────────────────────────

describe('A13 새 비밀번호 정하기', () => {
  it('비밀번호를 바꾸고, 그 계정 세션을 모두 끝내고, 로그인 잠금을 풀고, 링크를 쓴 것으로 한다', async () => {
    const a = await admin();
    const s1 = await fx.session(a.id);
    const s2 = await fx.session(a.id);
    const token = await issueLink(a.email);
    fx.trackLoginName(a.loginName);
    await fx.q(
      `INSERT INTO login_throttles (name_key, failed_count, locked_until, lock_level, updated_at)
       VALUES ($1, 5, now() + interval '15 minutes', 2, now())`,
      [a.loginName],
    );

    const res = await complete(token, '2468');
    expect(res.statusCode).toBe(204);
    expect(res.headers['set-cookie']).toBeUndefined();

    for (const s of [s1, s2]) {
      expect((await fx.sessionRow(s.id)).revoke_reason).toBe('email_recovery');
    }
    expect(await fx.throttle(a.loginName)).toMatchObject({
      failed_count: 0,
      locked_until: null,
      lock_level: 0,
    });
    expect((await tokenRows(a.id))[0]?.used_at).not.toBeNull();
    expect((await login(a.loginName, '2468')).statusCode).toBe(200);
    expect((await login(a.loginName, '1111')).statusCode).toBe(401);

    const rows = await fx.accessLogs(a.id);
    expect(rows).toContainEqual(
      expect.objectContaining({ action: 'update', request_code: 'A13', result: 'ok' }),
    );
    expect(rows.filter((r) => r['action'] === 'session_end')).toHaveLength(2);

    // 한 번만 쓸 수 있습니다.
    const again = await complete(token, '1357');
    expect(again.statusCode).toBe(410);
    expect(errorOf(again).details).toEqual({ reason: 'used' });
  });

  it('확인 칸이 다르거나 형식이 틀리면 VALIDATION_FAILED이고 링크는 그대로다', async () => {
    const a = await admin();
    const token = await issueLink(a.email);
    const mismatch = await complete(token, '2468', '2469');
    expect(mismatch.statusCode).toBe(400);
    expect(errorOf(mismatch).details).toEqual({
      fields: [{ field: 'newPasswordConfirm', reason: 'confirm_mismatch' }],
    });
    const format = await complete(token, 'abcd');
    expect(errorOf(format).details).toEqual({
      fields: [{ field: 'newPassword', reason: 'format' }],
    });
    expect((await inspect(token)).statusCode).toBe(200);
  });

  it('만료, 교체, 없는 링크는 RESET_LINK_INVALID와 이유', async () => {
    const a = await admin();
    const first = await issueLink(a.email);
    await ageResetSends(a.id, 61);
    const second = await issueLink(a.email);
    expect(errorOf(await complete(first, '2468')).details).toEqual({ reason: 'replaced' });
    await fx.q(
      `UPDATE password_reset_tokens SET expires_at = now() - interval '1 second'
        WHERE account_id = $1 AND replaced_at IS NULL`,
      [a.id],
    );
    expect(errorOf(await complete(second, '2468')).details).toEqual({ reason: 'expired' });
    expect(errorOf(await complete('y'.repeat(43), '2468')).details).toEqual({
      reason: 'not_usable',
    });
    expect((await login(a.loginName, '1111')).statusCode).toBe(200);
  });

  it('링크를 받은 뒤 계정이 중지되면 되돌리고 not_usable이며 링크는 쓰지 않은 채로 남는다', async () => {
    const a = await admin();
    const token = await issueLink(a.email);
    await fx.q(`UPDATE staff_accounts SET status = 'suspended' WHERE id = $1`, [a.id]);
    const res = await complete(token, '2468');
    expect(res.statusCode).toBe(410);
    expect(errorOf(res).details).toEqual({ reason: 'not_usable' });
    expect((await tokenRows(a.id))[0]?.used_at).toBeNull();
  });

  it('같은 링크로 동시에 두 번 제출하면 하나만 성공한다', async () => {
    const a = await admin();
    const token = await issueLink(a.email);
    const results = await Promise.all([complete(token, '2468'), complete(token, '1357')]);
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([204, 410]);
    const failed = results.find((r) => r.statusCode === 410);
    expect(failed && errorOf(failed).details).toEqual({ reason: 'used' });
  });

  it('민감값: 링크 값과 비밀번호가 응답과 로그에 없다(BR-TE-07)', async () => {
    logs.clear();
    const a = await admin();
    const token = await issueLink(a.email);
    const bad = await complete(token, '9753108642', '9754108642');
    const ok = await complete(token, '9753108642');
    expect(ok.statusCode).toBe(204);
    const secrets = [token, '9753108642', '9754108642'];
    expect(findSecretsInText(bad.body, secrets)).toEqual([]);
    expect(findSecretsInText(logs.text(), secrets)).toEqual([]);
  });
});
