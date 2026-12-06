// 메일 발송 실패(BR-TE-16, BR-ER-08, BR-ER-09)의 시험(ROOT8.2.2). 시험을 먼저 썼습니다(BR-TE-18, BR-TE-20).
// 근거: 계정·인증·관리자 API A9의 "발송 실패", API 공통 규칙 6절의 "오류가 뜻하는 저장 여부"(A9 예외),
// 감시, 알림, 메일의 "다시 시도하는 방법"(인증번호는 다시 보내지 않음, 링크와 알림은 1분, 5분 뒤 최대 두 번),
// 인증·권한 설계 10절.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../../src/app.js';
import {
  MAIL_RETRY_DELAYS_MS,
  MAIL_TIMEOUT_MS,
  MailSendError,
  unconfiguredMailer,
  withTimeout,
  type Mailer,
} from '../../src/lib/mail.js';
import { createPrisma, type PrismaClient } from '../../src/plugins/db.js';
import { testDatabaseUrl } from '../helpers/db.js';
import { codeOf, FakeMailer, tokenOf } from '../helpers/fake-mailer.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from '../helpers/fixtures.js';
import { captureLogs } from '../helpers/log-capture.js';
import { findSecretsInText } from '../helpers/sensitive.js';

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
  return `10.40.${Math.floor(ipSeq / 250)}.${(ipSeq % 250) + 1}`;
}

function post(url: string, opts: { cookie?: string; key?: string; payload?: unknown }) {
  return app.inject({ ...appRequest('POST', url, opts), remoteAddress: freshIp() });
}

async function unverifiedAdmin() {
  const a = await fx.account({ role: 'admin', emailVerified: false, password: '1111' });
  const s = await fx.session(a.id);
  return { ...a, cookie: s.cookie, email: `${a.id}@example.com` };
}

async function verifiedAdmin() {
  const a = await fx.account({ role: 'admin', password: '1111' });
  const s = await fx.session(a.id);
  return { ...a, cookie: s.cookie, email: `${a.id}@example.com` };
}

describe('A9 인증번호 메일 발송 실패(BR-TE-16)', () => {
  const url = '/api/v1/me/recovery-email/code';

  it('MAIL_SEND_FAILED로 답하고, 인증 행을 지우고, 발송 기록은 남기고, 요청 기록의 결과도 실패로 바꾼다', async () => {
    logs.clear();
    const a = await unverifiedAdmin();
    mailer.failNext(1, true);
    const key = randomUUID();
    const res = await post(url, { cookie: a.cookie, key, payload: { email: a.email } });
    expect(res.statusCode).toBe(502);
    expect(errorOf(res).code).toBe('MAIL_SEND_FAILED');

    const v = await fx.q('SELECT 1 FROM email_verifications WHERE account_id = $1', [a.id]);
    expect(v.rowCount).toBe(0);
    const sends = await fx.q(
      `SELECT count(*)::int AS n FROM auth_mail_sends WHERE account_id = $1 AND kind = 'verification_code'`,
      [a.id],
    );
    expect(sends.rows[0]).toEqual({ n: 1 });

    const saved = await fx.saveRequest(key);
    expect(saved).toMatchObject({ result_status: 502 });
    expect((saved?.['result'] as ErrorBody).error.code).toBe('MAIL_SEND_FAILED');

    // 같은 번호의 재전송과 결과 확인이 성공으로 잘못 답하지 않습니다(T5).
    const again = await post(url, { cookie: a.cookie, key, payload: { email: a.email } });
    expect(again.statusCode).toBe(502);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const check = await post(`/api/v1/requests/${key}/check`, { cookie: a.cookie });
    expect(check.json()).toMatchObject({ status: 'done', resultStatus: 502 });

    // 인증번호 메일은 나중에 다시 보내지 않습니다.
    await app.mail.drain();
    expect(mailer.attempts).toHaveLength(1);

    // 60초 간격을 돌려주므로 바로 다시 받을 수 있습니다.
    const retry = await post(url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email: a.email },
    });
    expect(retry.statusCode).toBe(200);
    expect(codeOf(mailer.to(a.email)[0])).toMatch(/^\d{6}$/);

    // 실패는 서버 기록에 남기되 받는 주소는 남기지 않습니다.
    const text = logs.text();
    expect(text).toContain('"errorCode":"MAIL_SEND_FAILED"');
    expect(findSecretsInText(text, [a.email])).toEqual([]);
  });

  it('연달아 실패해도 발송 기록에 세어 5번이면 멈춘다', async () => {
    const a = await unverifiedAdmin();
    for (let i = 0; i < 5; i += 1) {
      mailer.failNext(1, true);
      const res = await post(url, {
        cookie: a.cookie,
        key: randomUUID(),
        payload: { email: a.email },
      });
      expect(res.statusCode).toBe(502);
    }
    const res = await post(url, {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email: a.email },
    });
    expect(res.statusCode).toBe(429);
    expect(errorOf(res).code).toBe('RATE_LIMITED');
  });
});

describe('A9 실패 기록이 DB 오류로 실패할 때(검토 R1, BR-ER-03)', () => {
  it('실패를 기록하지 못해도 MAIL_SEND_FAILED로 답하고 서버 기록에 남긴다', async () => {
    logs.clear();
    const a = await unverifiedAdmin();
    // 발송 실패 직전에 인증 행을 다른 연결로 잠가, 실패 기록(행 지우기)이 락 대기 한도에 걸리게 합니다.
    const blocker = new pg.Client({ connectionString: testDatabaseUrl() });
    await blocker.connect();
    const original = mailer.send.bind(mailer);
    mailer.send = async (message) => {
      mailer.send = original;
      await blocker.query('BEGIN');
      await blocker.query('SELECT 1 FROM email_verifications WHERE account_id = $1 FOR UPDATE', [
        a.id,
      ]);
      mailer.failNext(1, true);
      await original(message);
    };
    try {
      const res = await post('/api/v1/me/recovery-email/code', {
        cookie: a.cookie,
        key: randomUUID(),
        payload: { email: a.email },
      });
      expect(res.statusCode).toBe(502);
      expect(errorOf(res).code).toBe('MAIL_SEND_FAILED');
      expect(logs.text()).toContain('메일 실패 기록 실패');
    } finally {
      await blocker.query('ROLLBACK');
      await blocker.end();
    }
  }, 30_000);
});

describe('메일 설정 없이 켤 때(검토 R9)', () => {
  it('메일 어댑터가 없으면 시작할 때 경고를 남긴다', async () => {
    const startLogs = captureLogs();
    const plain = await buildApp({ env: testEnv('info'), prisma, logStream: startLogs.stream });
    await plain.ready();
    await plain.close();
    expect(startLogs.text()).toContain('메일 발송 설정이 없습니다');
  });
});

describe('비밀번호 찾기 링크와 주소 변경 알림의 재시도(BR-ER-08)', () => {
  it('일시 오류이면 정한 간격으로 최대 두 번 다시 보낸다', async () => {
    const a = await verifiedAdmin();
    mailer.failNext(2, true);
    const res = await post('/api/v1/password-resets', { payload: { email: a.email } });
    expect(res.statusCode).toBe(202);
    await app.mail.drain();
    expect(mailer.attempts).toHaveLength(3);
    expect(mailer.to(a.email)).toHaveLength(1);
    expect(tokenOf(mailer.to(a.email)[0]).length).toBeGreaterThan(0);
  });

  it('세 번 모두 실패하면 기록만 남기고 그만둔다', async () => {
    logs.clear();
    const a = await verifiedAdmin();
    mailer.failNext(3, true);
    await post('/api/v1/password-resets', { payload: { email: a.email } });
    await app.mail.drain();
    expect(mailer.attempts).toHaveLength(3);
    expect(mailer.sent).toHaveLength(0);
    expect(logs.text()).toContain('"errorCode":"MAIL_SEND_FAILED"');
  });

  it('일시 오류가 아니면 다시 보내지 않는다', async () => {
    const a = await verifiedAdmin();
    mailer.failNext(1, false);
    await post('/api/v1/password-resets', { payload: { email: a.email } });
    await app.mail.drain();
    expect(mailer.attempts).toHaveLength(1);
  });

  it('다시 보내기 전에 링크가 아직 쓸 수 있는지 확인한다', async () => {
    const a = await verifiedAdmin();
    mailer.failNext(1, true);
    const blocker = holdRetries();
    await post('/api/v1/password-resets', { payload: { email: a.email } });
    await blocker.firstAttempt;
    await fx.q('UPDATE password_reset_tokens SET used_at = now() WHERE account_id = $1', [a.id]);
    blocker.release();
    await app.mail.drain();
    expect(mailer.attempts).toHaveLength(1);
  });

  it('주소 변경 알림도 일시 오류이면 다시 보낸다', async () => {
    const a = await verifiedAdmin();
    const newEmail = `n-${a.id}@example.org`;
    const code = await post('/api/v1/me/recovery-email/code', {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { email: newEmail, currentPassword: '1111' },
    });
    expect(code.statusCode).toBe(200);
    mailer.failNext(1, true);
    const res = await post('/api/v1/me/recovery-email/verify', {
      cookie: a.cookie,
      key: randomUUID(),
      payload: { code: codeOf(mailer.to(newEmail)[0]) },
    });
    // 알림 발송이 실패해도 변경은 되돌리지 않습니다(10절).
    expect(res.statusCode).toBe(200);
    await app.mail.drain();
    expect(mailer.to(a.email).filter((m) => m.kind === 'email_changed_notice')).toHaveLength(1);
  });
});

describe('메일 어댑터', () => {
  it('정해 둔 재시도 간격은 1분과 5분, 시간 한도는 10초다', () => {
    expect(MAIL_RETRY_DELAYS_MS).toEqual([60_000, 300_000]);
    expect(MAIL_TIMEOUT_MS).toBe(10_000);
  });

  it('시간 한도를 넘으면 일시 오류로 실패한다(BR-ER-09)', async () => {
    const never: Mailer = { send: () => new Promise<void>(() => undefined) };
    const err: unknown = await withTimeout(never, 20)
      .send({ to: 'a@example.com', kind: 'reset_link', subject: 's', text: 't' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailSendError);
    expect((err as MailSendError).transient).toBe(true);
  });

  it('발송 설정이 없으면 다시 보내지 않는 실패로 답한다', async () => {
    const err: unknown = await unconfiguredMailer
      .send({ to: 'a@example.com', kind: 'reset_link', subject: 's', text: 't' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MailSendError);
    expect((err as MailSendError).transient).toBe(false);
  });
});

/**
 * 첫 발송을 release 전까지 붙잡아 둡니다. 그사이 링크 상태를 바꾼 뒤 첫 발송을 끝내(실패) 재시도가
 * 바뀐 상태를 보게 합니다. 첫 발송이 시작되면 firstAttempt가 풀립니다.
 */
function holdRetries(): { firstAttempt: Promise<void>; release: () => void } {
  let notify = (): void => undefined;
  let release = (): void => undefined;
  const firstAttempt = new Promise<void>((r) => {
    notify = r;
  });
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const original = mailer.send.bind(mailer);
  mailer.send = async (message) => {
    mailer.send = original;
    notify();
    await gate;
    await original(message);
  };
  return { firstAttempt, release };
}
