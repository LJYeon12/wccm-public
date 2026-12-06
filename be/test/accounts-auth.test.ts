// 최초 설정과 로그인(A1~A5, A23), 접속기록(login, login_failed, logout, session_end)의 시험(ROOT8.2.1).
// 근거: 계정·인증·관리자 API 3~4절, 인증·권한 설계 2~4절과 8절, API 공통 규칙 15절,
// 사람과 사건 데이터 2절, 5-1절, 5-3절, 5-4절, 5-5절, 2026-11-11 사용자 결정 R5(최초 설정의 공통 항목),
// 2026-11-11 사용자 결정 D2(session_end 기록), S-51 시안의 기본 날짜 항목 이름 "작성 날짜".
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import {
  appRequest,
  Fixtures,
  TEST_APP_VERSION,
  testEnv,
  type ErrorBody,
} from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';
import { findSecretsInText, findSensitive } from './helpers/sensitive.js';

let prisma: PrismaClient;
let app: AppInstance;
let fx: Fixtures;
const logs = captureLogs();

beforeAll(async () => {
  prisma = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  app = await buildApp({ env: testEnv('info'), prisma, logStream: logs.stream });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await fx.cleanup();
  await prisma.$disconnect();
});

type Res = Awaited<ReturnType<AppInstance['inject']>>;

function errorOf(res: Res): ErrorBody['error'] {
  return res.json<ErrorBody>().error;
}

/** 응답의 세션 쿠키를 "이름=값"으로 돌려줍니다. */
function sessionCookieOf(res: Res): string {
  const raw = res.headers['set-cookie'];
  const line = Array.isArray(raw) ? raw[0] : raw;
  if (typeof line !== 'string') throw new Error('Set-Cookie가 없습니다.');
  return line.split(';')[0] ?? '';
}

function setCookieLine(res: Res): string {
  const raw = res.headers['set-cookie'];
  const line = Array.isArray(raw) ? raw[0] : raw;
  return typeof line === 'string' ? line : '';
}

function login(loginName: string, password: string, ip = '127.0.0.1') {
  fx.trackLoginName(loginName.normalize('NFC').trim());
  return app.inject({
    ...appRequest('POST', '/api/v1/auth/login', { payload: { loginName, password } }),
    remoteAddress: ip,
  });
}

function setup(payload: Record<string, unknown>) {
  return app.inject(appRequest('POST', '/api/v1/setup', { payload }));
}

function setupPayload(name = '최초관리자'): Record<string, unknown> {
  return { id: randomUUID(), name, password: '1234', passwordConfirm: '1234' };
}

// ───────────────────────── A1, A2 최초 설정 ─────────────────────────

describe('A1 최초 설정 여부와 A2 최초 관리자 만들기', () => {
  beforeEach(async () => {
    await fx.clearInstallation();
  });

  it('A1: 최초 설정 전에는 installed가 false이고 다른 정보는 보내지 않는다', async () => {
    const res = await app.inject(appRequest('GET', '/api/v1/setup'));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ installed: false });
  });

  it('A2: 관리자, 최초 설정 기록, 공통 항목 목록 행, 기본 날짜 항목을 한 번에 만들고 로그인시킨다', async () => {
    const payload = setupPayload('  홍길동 ');
    const res = await setup(payload);
    expect(res.statusCode).toBe(201);
    const body = res.json<Record<string, unknown>>();
    fx.adopt(String(body['id']), String(body['loginName']));
    expect(body).toEqual({
      id: payload['id'],
      loginName: '홍길동',
      baseName: '홍길동',
      role: 'admin',
      status: 'active',
      setupStep: 'verify_email',
    });

    // 세션 쿠키: HttpOnly, Secure, SameSite=Strict, Path=/, 12시간 이하(인증·권한 설계 3절)
    const line = setCookieLine(res);
    expect(line).toMatch(/^__Host-wccm_sid=[A-Za-z0-9_-]{43};/);
    expect(line).toContain('HttpOnly');
    expect(line).toContain('Secure');
    expect(line).toContain('SameSite=Strict');
    expect(line).toContain('Path=/');
    expect(line).toContain('Max-Age=43200');

    const inst = await fx.q('SELECT first_admin_id::text AS id FROM installation');
    expect(inst.rows).toEqual([{ id: payload['id'] }]);
    const list = await fx.q(
      'SELECT id, version, created_by::text AS by, last_saved_by_name FROM common_item_list',
    );
    expect(list.rows).toEqual([
      { id: 1, version: 1, by: payload['id'], last_saved_by_name: '홍길동' },
    ]);
    const items = await fx.q(
      `SELECT kind, name, deleted_at, created_by::text AS by FROM common_items WHERE kind = 'date'`,
    );
    expect(items.rows).toEqual([
      { kind: 'date', name: '작성 날짜', deleted_at: null, by: payload['id'] },
    ]);

    // 권한 변경 기록: 최초 설정은 최초 관리자 자신이 만든 것으로 남깁니다(5-5절).
    const changes = await fx.q(
      `SELECT actor_id::text AS actor, actor_name, target_id::text AS target, target_name, change,
              request_code FROM permission_changes WHERE target_id = $1`,
      [payload['id']],
    );
    expect(changes.rows).toEqual([
      {
        actor: payload['id'],
        actor_name: '홍길동',
        target: payload['id'],
        target_name: '홍길동',
        change: 'account_created',
        request_code: 'A2',
      },
    ]);

    // 비밀번호 원문은 저장하지 않습니다(Argon2id 해시).
    const acc = await fx.q(
      'SELECT password_hash, must_change_password FROM staff_accounts WHERE id = $1',
      [payload['id']],
    );
    const row = acc.rows[0] as { password_hash: string; must_change_password: boolean };
    expect(row.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(row.must_change_password).toBe(false);

    // 받은 쿠키로 로그인한 상태입니다. 이메일 첫 인증 전이라 A5만 됩니다.
    const me = await app.inject(appRequest('GET', '/api/v1/me', { cookie: sessionCookieOf(res) }));
    expect(me.statusCode).toBe(200);
    expect(me.json<Record<string, unknown>>()['setupStep']).toBe('verify_email');

    const after = await app.inject(appRequest('GET', '/api/v1/setup'));
    expect(after.json()).toEqual({ installed: true });
  });

  it('A2: 최초 설정 뒤에는 ALREADY_INSTALLED(409)이고 아무것도 더 만들지 않는다', async () => {
    const first = await setup(setupPayload('첫관리자'));
    expect(first.statusCode).toBe(201);
    fx.adopt(String(first.json<Record<string, unknown>>()['id']));

    const again = setupPayload('둘째관리자');
    const res = await setup(again);
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('ALREADY_INSTALLED');
    expect(res.headers['set-cookie']).toBeUndefined();
    const acc = await fx.q('SELECT 1 FROM staff_accounts WHERE id = $1', [again['id']]);
    expect(acc.rowCount).toBe(0);
  });

  it('A2: 두 사람이 동시에 보내면 하나만 성공한다(인증·권한 설계 8절)', async () => {
    const a = setupPayload('동시관리자');
    const b = setupPayload('동시관리자');
    const c = setupPayload('다른관리자');
    const results = await Promise.all([setup(a), setup(b), setup(c)]);
    for (const p of [a, b, c]) fx.adopt(String(p['id']));
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([201, 409, 409]);
    for (const r of results.filter((x) => x.statusCode === 409)) {
      expect(errorOf(r).code).toBe('ALREADY_INSTALLED');
    }
    const admins = await fx.q('SELECT count(*)::int AS n FROM staff_accounts WHERE id = ANY($1)', [
      [a['id'], b['id'], c['id']],
    ]);
    expect(admins.rows[0]).toEqual({ n: 1 });
    const items = await fx.q(`SELECT count(*)::int AS n FROM common_items WHERE kind = 'date'`);
    expect(items.rows[0]).toEqual({ n: 1 });
  });

  it('A2: 비밀번호가 숫자 4~10자가 아니면 VALIDATION_FAILED(format)이다', async () => {
    for (const password of ['123', '12345678901', '12a4']) {
      const res = await setup({ ...setupPayload(), password, passwordConfirm: password });
      expect(res.statusCode).toBe(400);
      expect(errorOf(res).details).toEqual({ fields: [{ field: 'password', reason: 'format' }] });
    }
  });

  it('A2: 확인 값이 다르면 VALIDATION_FAILED(confirm_mismatch)이다', async () => {
    const res = await setup({ ...setupPayload(), passwordConfirm: '4321' });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'passwordConfirm', reason: 'confirm_mismatch' }],
    });
  });

  it('A2: 이름이 공백뿐이면 required, 50자를 넘으면 too_long, 모르는 필드는 unknown_field이다', async () => {
    const blank = await setup(setupPayload('   '));
    expect(errorOf(blank).details).toEqual({ fields: [{ field: 'name', reason: 'required' }] });
    const long = await setup(setupPayload('가'.repeat(51)));
    expect(errorOf(long).details).toEqual({ fields: [{ field: 'name', reason: 'too_long' }] });
    const extra = await setup({ ...setupPayload(), role: 'admin' });
    expect(errorOf(extra).details).toEqual({
      fields: [{ field: 'role', reason: 'unknown_field' }],
    });
    const noId = await setup({ name: '관리자', password: '1234', passwordConfirm: '1234' });
    expect(errorOf(noId).details).toEqual({ fields: [{ field: 'id', reason: 'required' }] });
  });

  it('A2: 이름 길이는 앞뒤 공백을 지우고 NFC로 정리한 뒤 센다(검토 R7)', async () => {
    const name = `  ${'가'.repeat(50)}  `;
    const ok = await setup(setupPayload(name));
    expect(ok.statusCode).toBe(201);
    fx.adopt(String(ok.json<Record<string, unknown>>()['id']));
    expect(ok.json<Record<string, unknown>>()['baseName']).toBe('가'.repeat(50));
  });

  it('A2: 정리한 이름이 50자를 넘으면 too_long이다', async () => {
    // NFD로 나눈 한글 50자는 글자 수가 늘지만 정리하면 50자라 받습니다. 51자는 거절합니다.
    const res = await setup(setupPayload('가'.repeat(51).normalize('NFD')));
    expect(errorOf(res).details).toEqual({ fields: [{ field: 'name', reason: 'too_long' }] });
  });

  it('A2: 응답, 오류, 접속기록, 권한 변경 기록, 로그에 비밀번호와 세션 값이 없다(BR-TE-07, 검토 R10)', async () => {
    const pw = '8642097315';
    const bad = await setup({ ...setupPayload(), password: pw, passwordConfirm: '864201' });
    expect(findSensitive(bad.json(), [pw])).toEqual([]);
    const payload: Record<string, unknown> = {
      ...setupPayload('민감값관리자'),
      password: pw,
      passwordConfirm: pw,
    };
    const res = await setup(payload);
    expect(res.statusCode).toBe(201);
    fx.adopt(String(payload['id']));
    const token = sessionCookieOf(res).split('=')[1] ?? '';
    expect(findSensitive(res.json(), [pw, token])).toEqual([]);
    expect(findSensitive(await fx.accessLogs(String(payload['id'])), [pw, token])).toEqual([]);
    const changes = await fx.q('SELECT * FROM permission_changes WHERE target_id = $1', [
      payload['id'],
    ]);
    expect(findSensitive(changes.rows, [pw, token])).toEqual([]);
    expect(findSecretsInText(logs.text(), [pw, token])).toEqual([]);
  });

  it('A3: 최초 설정 전에는 INSTALL_REQUIRED(409)이다', async () => {
    const res = await login('아무개', '1234');
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('INSTALL_REQUIRED');
  });
});

// ───────────────────────── A3 로그인 ─────────────────────────

describe('A3 로그인', () => {
  beforeAll(async () => {
    await fx.ensureInstalled();
  });

  it('맞는 이름과 비밀번호이면 새 세션과 계정 요약을 돌려주고 login 접속기록을 남긴다', async () => {
    const acc = await fx.account({ password: '5678' });
    const res = await login(acc.loginName, '5678');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: acc.id,
      loginName: acc.loginName,
      baseName: acc.baseName,
      role: 'staff',
      status: 'active',
      setupStep: null,
    });
    expect(setCookieLine(res)).toContain('Max-Age=43200');

    const sessions = await fx.q(
      `SELECT (expires_at - created_at) AS life FROM sessions WHERE account_id = $1`,
      [acc.id],
    );
    expect(sessions.rowCount).toBe(1);
    expect((sessions.rows[0] as { life: { hours: number } }).life.hours).toBe(12);

    const me = await app.inject(appRequest('GET', '/api/v1/me', { cookie: sessionCookieOf(res) }));
    expect(me.statusCode).toBe(200);

    expect(await fx.accessLogs(acc.id)).toEqual([
      {
        account_id: acc.id,
        account_name: acc.loginName,
        client_ip: '127.0.0.1',
        app_version: TEST_APP_VERSION,
        action: 'login',
        request_code: 'A3',
        result: 'ok',
        patient_ids: [],
      },
    ]);
  });

  it('로그인할 때마다 새 세션을 만든다', async () => {
    const acc = await fx.account({ password: '5678' });
    const a = await login(acc.loginName, '5678');
    const b = await login(acc.loginName, '5678');
    expect(sessionCookieOf(a)).not.toBe(sessionCookieOf(b));
    const n = await fx.q('SELECT count(*)::int AS n FROM sessions WHERE account_id = $1', [acc.id]);
    expect(n.rows[0]).toEqual({ n: 2 });
  });

  it('남은 업무 진입 전 단계를 setupStep으로 알린다', async () => {
    const mustChange = await fx.account({ password: '1111', mustChangePassword: true });
    const unverified = await fx.account({ password: '1111', role: 'admin', emailVerified: false });
    const both = await fx.account({
      password: '1111',
      role: 'admin',
      emailVerified: false,
      mustChangePassword: true,
    });
    const r1 = await login(mustChange.loginName, '1111');
    const r2 = await login(unverified.loginName, '1111');
    const r3 = await login(both.loginName, '1111');
    expect(r1.json<Record<string, unknown>>()['setupStep']).toBe('change_password');
    expect(r2.json<Record<string, unknown>>()['setupStep']).toBe('verify_email');
    expect(r3.json<Record<string, unknown>>()['setupStep']).toBe('change_password');
  });

  it('이름은 같은 방식으로 정리해 비교한다(NFC, 앞뒤 공백, 전각 괄호, 괄호 앞 공백)', async () => {
    const acc = await fx.account({ password: '2468' });
    const typed = `  ${acc.baseName} （1） `;
    const res = await login(typed, '2468');
    expect(res.statusCode).toBe(200);
    expect(res.json<Record<string, unknown>>()['loginName']).toBe(acc.loginName);
  });

  it('비밀번호가 틀리면 LOGIN_FAILED(401)이고 login_failed를 계정 이름과 함께 남긴다', async () => {
    const acc = await fx.account({ password: '5678' });
    const res = await login(acc.loginName, '0000');
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('LOGIN_FAILED');
    expect(res.headers['set-cookie']).toBeUndefined();
    const rows = await fx.accessLogs(acc.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      account_name: acc.loginName,
      action: 'login_failed',
      request_code: 'A3',
      result: 'LOGIN_FAILED',
    });
  });

  it('없는 이름도 같은 LOGIN_FAILED이고, 기록에는 계정과 이름을 비운다(L5)', async () => {
    const since = await fx.lastAccessLogId();
    const name = `없는사람${randomUUID().slice(0, 8)}`;
    const res = await login(name, '0000');
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('LOGIN_FAILED');
    const rows = await fx.anonymousFailures(since);
    expect(rows).toEqual([
      {
        account_id: null,
        account_name: null,
        action: 'login_failed',
        request_code: 'A3',
        result: 'LOGIN_FAILED',
      },
    ]);
  });

  it('중지된 계정은 비밀번호가 맞을 때만 ACCOUNT_SUSPENDED(403)이다', async () => {
    const acc = await fx.account({ password: '5678', status: 'suspended' });
    const wrong = await login(acc.loginName, '0000');
    expect(errorOf(wrong).code).toBe('LOGIN_FAILED');
    const right = await login(acc.loginName, '5678');
    expect(right.statusCode).toBe(403);
    expect(errorOf(right).code).toBe('ACCOUNT_SUSPENDED');
    expect(right.headers['set-cookie']).toBeUndefined();
    const n = await fx.q('SELECT count(*)::int AS n FROM sessions WHERE account_id = $1', [acc.id]);
    expect(n.rows[0]).toEqual({ n: 0 });
    const results = (await fx.accessLogs(acc.id)).map((r) => r['result']);
    expect(results).toEqual(['LOGIN_FAILED', 'ACCOUNT_SUSPENDED']);
  });

  it('비밀번호 형식이 틀리면 VALIDATION_FAILED이고 시도를 세지 않는다', async () => {
    const acc = await fx.account({ password: '5678' });
    const res = await login(acc.loginName, 'abcd');
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({ fields: [{ field: 'password', reason: 'format' }] });
    expect(await fx.throttle(acc.loginName)).toBeUndefined();
  });

  it('응답, 오류, 접속기록, 로그에 비밀번호가 없다(BR-TE-07)', async () => {
    const acc = await fx.account({ password: '9753108642' });
    const ok = await login(acc.loginName, '9753108642');
    const bad = await login(acc.loginName, '8642097531');
    expect(findSensitive(ok.json(), ['9753108642'])).toEqual([]);
    expect(findSensitive(bad.json(), ['8642097531'])).toEqual([]);
    expect(findSensitive(await fx.accessLogs(acc.id), ['9753108642', '8642097531'])).toEqual([]);
    expect(findSecretsInText(logs.text(), ['9753108642', '8642097531'])).toEqual([]);
  });
});

// ───────────────────────── A3 이름별 잠금과 접속 주소별 제한 ─────────────────────────

describe('A3 추측 시도 제한(인증·권한 설계 4절)', () => {
  beforeAll(async () => {
    await fx.ensureInstalled();
  });

  // 이름별 잠금 시험이 접속 주소별 제한(30회)에 걸리지 않도록 시험마다 다른 주소를 씁니다.
  let ipSeq = 0;
  async function failTimes(name: string, n: number, ip?: string): Promise<Res[]> {
    ipSeq += 1;
    ip ??= `10.1.${ipSeq}.1`;
    const out: Res[] = [];
    for (let i = 0; i < n; i += 1) out.push(await login(name, '0000', ip));
    return out;
  }

  it('5회 연속 틀리면 15분 잠그고, 잠긴 동안은 맞는 비밀번호도 LOGIN_LOCKED(429)이다', async () => {
    const acc = await fx.account({ password: '5678' });
    const res = await failTimes(acc.loginName, 5);
    expect(res.slice(0, 4).map((r) => errorOf(r).code)).toEqual(Array(4).fill('LOGIN_FAILED'));
    const fifth = res[4] as Res;
    expect(fifth.statusCode).toBe(429);
    expect(errorOf(fifth).code).toBe('LOGIN_LOCKED');
    const wait = errorOf(fifth).details['retryAfterSeconds'];
    expect(wait).toBeGreaterThan(890);
    expect(wait).toBeLessThanOrEqual(900);
    expect(fifth.headers['retry-after']).toBe(String(wait));

    const right = await login(acc.loginName, '5678');
    expect(right.statusCode).toBe(429);
    expect(errorOf(right).code).toBe('LOGIN_LOCKED');
    expect((await fx.accessLogs(acc.id)).at(-1)).toMatchObject({
      action: 'login_failed',
      result: 'LOGIN_LOCKED',
    });
  });

  it('로그인에 성공하면 실패 수를 0으로 돌린다', async () => {
    const acc = await fx.account({ password: '5678' });
    await failTimes(acc.loginName, 4);
    expect((await login(acc.loginName, '5678')).statusCode).toBe(200);
    expect((await fx.throttle(acc.loginName))?.failed_count).toBe(0);
    const again = await failTimes(acc.loginName, 4);
    expect(again.map((r) => errorOf(r).code)).toEqual(Array(4).fill('LOGIN_FAILED'));
  });

  it('잠금이 풀린 뒤에는 로그인되고, 24시간 안에 다시 잠기면 대기가 두 배(30분)이다', async () => {
    const acc = await fx.account({ password: '5678' });
    await failTimes(acc.loginName, 5);
    // 잠금이 1분 전에 풀린 것으로 둡니다.
    await fx.q(
      `UPDATE login_throttles SET locked_until = now() - interval '1 minute',
                                 updated_at = now() - interval '16 minutes'
        WHERE name_key = $1`,
      [acc.loginName],
    );
    const res = await failTimes(acc.loginName, 5);
    expect(res.slice(0, 4).map((r) => errorOf(r).code)).toEqual(Array(4).fill('LOGIN_FAILED'));
    const wait = errorOf(res[4] as Res).details['retryAfterSeconds'];
    expect(wait).toBeGreaterThan(1790);
    expect(wait).toBeLessThanOrEqual(1800);

    await fx.q(
      `UPDATE login_throttles SET locked_until = now() - interval '1 minute',
                                 updated_at = now() - interval '31 minutes'
        WHERE name_key = $1`,
      [acc.loginName],
    );
    expect((await login(acc.loginName, '5678')).statusCode).toBe(200);
  });

  it('잠금이 풀린 시각에서 24시간이 지나 다시 잠기면 대기가 15분으로 돌아간다', async () => {
    const acc = await fx.account({ password: '5678' });
    await failTimes(acc.loginName, 5);
    await fx.q(
      `UPDATE login_throttles SET locked_until = now() - interval '25 hours', lock_level = 3,
                                 updated_at = now() - interval '27 hours'
        WHERE name_key = $1`,
      [acc.loginName],
    );
    const res = await failTimes(acc.loginName, 5);
    const wait = errorOf(res[4] as Res).details['retryAfterSeconds'];
    expect(wait).toBeGreaterThan(890);
    expect(wait).toBeLessThanOrEqual(900);
  });

  it('대기는 최대 24시간이다', async () => {
    const acc = await fx.account({ password: '5678' });
    await failTimes(acc.loginName, 5);
    await fx.q(
      `UPDATE login_throttles SET locked_until = now() - interval '1 minute', lock_level = 7,
                                 updated_at = now() - interval '25 hours'
        WHERE name_key = $1`,
      [acc.loginName],
    );
    const res = await failTimes(acc.loginName, 5);
    const wait = errorOf(res[4] as Res).details['retryAfterSeconds'];
    expect(wait).toBeGreaterThan(86390);
    expect(wait).toBeLessThanOrEqual(86400);
  });

  it('없는 이름도 똑같이 세고 잠근다(잠금으로 계정 유무를 알 수 없음)', async () => {
    const name = `없는이름${randomUUID().slice(0, 8)}`;
    const res = await failTimes(name, 6);
    expect(res.slice(0, 4).map((r) => errorOf(r).code)).toEqual(Array(4).fill('LOGIN_FAILED'));
    expect(res.slice(4).map((r) => errorOf(r).code)).toEqual(['LOGIN_LOCKED', 'LOGIN_LOCKED']);
  });

  it('동시에 많이 보내도 잠금 전 시도는 5번을 넘지 않는다(시도를 먼저 셈)', async () => {
    const acc = await fx.account({ password: '5678' });
    const res = await Promise.all(
      Array.from({ length: 12 }, () => login(acc.loginName, '0000', '10.9.9.9')),
    );
    const failed = res.filter((r) => errorOf(r).code === 'LOGIN_FAILED').length;
    expect(failed).toBeLessThanOrEqual(4);
    expect(res.filter((r) => errorOf(r).code === 'LOGIN_LOCKED').length).toBeGreaterThanOrEqual(8);
    expect((await fx.throttle(acc.loginName))?.lock_level).toBe(0);
  });

  it('잠금 만료 뒤 다섯 번의 확인이 진행 중이면 여섯 번째는 맞는 비밀번호도 확인하지 않는다', async () => {
    const acc = await fx.account({ password: '5678' });
    await failTimes(acc.loginName, 5);
    await fx.q(
      `UPDATE login_throttles SET locked_until = now() - interval '1 minute',
                                 updated_at = now() - interval '16 minutes'
        WHERE name_key = $1`,
      [acc.loginName],
    );
    const previousLock = (await fx.throttle(acc.loginName))?.locked_until;
    const verify = app.passwords.verify.bind(app.passwords);
    let entered = (): void => {};
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let checks = 0;
    const spy = vi.spyOn(app.passwords, 'verify').mockImplementation(async (hash, password) => {
      checks += 1;
      if (checks <= 5) {
        entered();
        await gate;
      }
      return verify(hash, password);
    });
    const pending: Promise<Res>[] = [];
    try {
      // 실제 DB에서 시도를 센 뒤 비밀번호 확인만 멈춰, 다섯 요청이 겹친 상태를 만듭니다.
      for (let i = 0; i < 5; i += 1) {
        const started = new Promise<void>((resolve) => {
          entered = resolve;
        });
        pending.push(Promise.resolve(login(acc.loginName, '0000', '10.9.9.10')));
        await started;
      }
      const sixth = await login(acc.loginName, '5678', '10.9.9.10');
      expect(sixth.statusCode).toBe(429);
      expect(errorOf(sixth).code).toBe('LOGIN_LOCKED');
      expect(checks).toBe(5);
      // 다음 잠금의 대기 단계 계산에 쓸 지난 잠금 시각은 보존합니다.
      expect((await fx.throttle(acc.loginName))?.locked_until).toEqual(previousLock);
    } finally {
      release();
      await Promise.all(pending);
      spy.mockRestore();
    }
  });

  it('한 접속 주소에서 10분에 30회를 넘게 틀리면 그 주소를 15분 막는다(RATE_LIMITED)', async () => {
    const ip = '10.20.30.40';
    const acc = await fx.account({ password: '5678' });
    // 여러 이름을 돌려 가며 틀립니다. 이름별 잠금(5회)에 걸리지 않게 이름마다 4번씩입니다.
    for (let i = 0; i < 8; i += 1) {
      const name = `돌림${i}${randomUUID().slice(0, 6)}`;
      const n = i === 7 ? 3 : 4;
      const res = await failTimes(name, n, ip);
      for (const r of res) expect(errorOf(r).code).toBe('LOGIN_FAILED');
    }
    // 31번째 실패까지는 실패 안내이고, 그 뒤로는 맞는 비밀번호도 막힙니다.
    const blocked = await login(acc.loginName, '5678', ip);
    expect(blocked.statusCode).toBe(429);
    expect(errorOf(blocked).code).toBe('RATE_LIMITED');
    const wait = errorOf(blocked).details['retryAfterSeconds'];
    expect(wait).toBeGreaterThan(890);
    expect(wait).toBeLessThanOrEqual(900);
    expect(blocked.headers['retry-after']).toBe(String(wait));
    // 다른 주소는 막지 않습니다.
    expect((await login(acc.loginName, '5678', '10.20.30.41')).statusCode).toBe(200);
  });

  it('막힌 동안의 요청은 처음 한 번만 접속기록에 남긴다(2026-11-14 사용자 결정, 검토 R5)', async () => {
    const ip = '10.20.30.50';
    for (let i = 0; i < 8; i += 1) {
      await failTimes(`막힘${i}${randomUUID().slice(0, 6)}`, i === 7 ? 3 : 4, ip);
    }
    const since = await fx.lastAccessLogId();
    for (let i = 0; i < 3; i += 1) {
      expect(errorOf(await login(`막힘끝${i}`, '0000', ip)).code).toBe('RATE_LIMITED');
    }
    const rows = (await fx.anonymousFailures(since)).filter((r) => r['result'] === 'RATE_LIMITED');
    expect(rows).toHaveLength(1);
  });

  it('5번을 넘어 센 동시 시도는 비밀번호를 보지 않고 답만 하며 잠금을 걸지 않는다(사용자 결정, 검토 R2)', async () => {
    const acc = await fx.account({ password: '5678' });
    // 5번째 시도가 아직 확인 중인 상태를 흉내 냅니다(실패 수 5, 잠금 없음).
    await fx.q(
      `INSERT INTO login_throttles (name_key, failed_count, locked_until, lock_level, updated_at)
       VALUES ($1, 5, NULL, 0, now())`,
      [acc.loginName],
    );
    const res = await login(acc.loginName, '5678', '10.3.3.3');
    expect(res.statusCode).toBe(429);
    expect(errorOf(res).code).toBe('LOGIN_LOCKED');
    expect(errorOf(res).details['retryAfterSeconds']).toBe(900);
    expect((await fx.throttle(acc.loginName))?.locked_until).toBeNull();
  });

  it('5번째 시도가 끝나지 못해 잠금 없이 남은 실패 수는 1분 뒤 처음부터 다시 센다(검토 R2)', async () => {
    const acc = await fx.account({ password: '5678' });
    await fx.q(
      `INSERT INTO login_throttles (name_key, failed_count, locked_until, lock_level, updated_at)
       VALUES ($1, 7, NULL, 0, now() - interval '2 minutes')`,
      [acc.loginName],
    );
    expect((await login(acc.loginName, '5678', '10.3.3.4')).statusCode).toBe(200);
  });
});

// ───────────────────────── A3과 계정 변경이 겹칠 때 ─────────────────────────

describe('A3 로그인이 계정 변경과 겹칠 때(2026-11-14 사용자 결정, 검토 R1)', () => {
  beforeAll(async () => {
    await fx.ensureInstalled();
  });

  /**
   * 다른 연결이 계정 행을 바꾸는 트랜잭션을 열어 둔 채 로그인을 보냅니다. 로그인은 비밀번호를 예전 값으로
   * 확인한 뒤 계정 행 FOR SHARE에서 기다리고, 바꾸기가 커밋된 뒤 다시 확인합니다.
   */
  async function loginDuring(
    accountId: string,
    loginName: string,
    change: string,
    params: unknown[],
  ): Promise<Res> {
    const other = new Fixtures();
    await other.connect();
    try {
      await other.q('BEGIN');
      await other.q(change, [accountId, ...params]);
      const holder = (await other.q('SELECT pg_backend_pid() AS pid')).rows[0] as { pid: number };
      const pending = login(loginName, '5678', '10.4.4.4');
      // 로그인이 이 연결의 계정 행 락을 실제로 기다리는지 확인한 뒤 커밋합니다(재검토 N2).
      // 기다리지 않는 구현이면 여기서 시간이 다 되어 실패합니다.
      let waiting = false;
      for (let i = 0; i < 100 && !waiting; i += 1) {
        const res = await fx.q(
          'SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
          [holder.pid],
        );
        waiting = (res.rows[0] as { n: number }).n > 0;
        if (!waiting) await new Promise((r) => setTimeout(r, 20));
      }
      await other.q('COMMIT');
      expect(waiting).toBe(true);
      return await pending;
    } finally {
      await other.client.end();
    }
  }

  it('그사이 비밀번호가 바뀌면 예전 비밀번호로는 세션을 만들지 않는다(LOGIN_FAILED)', async () => {
    const acc = await fx.account({ password: '5678' });
    const res = await loginDuring(
      acc.id,
      acc.loginName,
      `UPDATE staff_accounts SET password_hash = 'reset-by-admin' WHERE id = $1`,
      [],
    );
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('LOGIN_FAILED');
    const n = await fx.q('SELECT count(*)::int AS n FROM sessions WHERE account_id = $1', [acc.id]);
    expect(n.rows[0]).toEqual({ n: 0 });
  });

  it('그사이 이름이 바뀌면 응답과 접속기록에 새 이름을 쓴다(재검토 N1)', async () => {
    const acc = await fx.account({ password: '5678' });
    const res = await loginDuring(
      acc.id,
      acc.loginName,
      `UPDATE staff_accounts SET base_name = '새이름', login_name = $2 WHERE id = $1`,
      [`새이름${acc.id.slice(0, 8)}`],
    );
    expect(res.statusCode).toBe(200);
    const newName = `새이름${acc.id.slice(0, 8)}`;
    expect(res.json<Record<string, unknown>>()['loginName']).toBe(newName);
    expect((await fx.accessLogs(acc.id)).map((r) => r['account_name'])).toEqual([newName]);
  });

  it('그사이 계정이 중지되면 세션을 만들지 않는다(ACCOUNT_SUSPENDED)', async () => {
    const acc = await fx.account({ password: '5678' });
    const res = await loginDuring(
      acc.id,
      acc.loginName,
      `UPDATE staff_accounts SET status = 'suspended' WHERE id = $1`,
      [],
    );
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('ACCOUNT_SUSPENDED');
    const n = await fx.q('SELECT count(*)::int AS n FROM sessions WHERE account_id = $1', [acc.id]);
    expect(n.rows[0]).toEqual({ n: 0 });
    expect((await fx.accessLogs(acc.id)).map((r) => r['result'])).toEqual(['ACCOUNT_SUSPENDED']);
  });
});

// ───────────────────────── A4 로그아웃 ─────────────────────────

describe('A4 로그아웃', () => {
  beforeAll(async () => {
    await fx.ensureInstalled();
  });

  it('세션을 끝내고 쿠키를 지우며 logout 기록을 남긴다. 그 쿠키는 SESSION_ENDED(logout)이다', async () => {
    const acc = await fx.account({ password: '5678' });
    const cookie = sessionCookieOf(await login(acc.loginName, '5678'));
    const res = await app.inject(appRequest('POST', '/api/v1/auth/logout', { cookie }));
    expect(res.statusCode).toBe(204);
    const line = setCookieLine(res);
    expect(line).toMatch(/^__Host-wccm_sid=;/);
    expect(line).toContain('Max-Age=0');

    const me = await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    expect(me.statusCode).toBe(401);
    expect(errorOf(me).details).toEqual({ reason: 'logout' });
    expect((await fx.accessLogs(acc.id)).map((r) => [r['action'], r['request_code']])).toEqual([
      ['login', 'A3'],
      ['logout', 'A4'],
    ]);
  });

  it('쿠키가 없거나 이미 끝난 세션이어도 204이고 기록을 더 남기지 않는다', async () => {
    const none = await app.inject(appRequest('POST', '/api/v1/auth/logout'));
    expect(none.statusCode).toBe(204);

    const acc = await fx.account();
    const { cookie } = await fx.session(acc.id, { revokeReason: 'logout' });
    const ended = await app.inject(appRequest('POST', '/api/v1/auth/logout', { cookie }));
    expect(ended.statusCode).toBe(204);
    expect(await fx.accessLogs(acc.id)).toEqual([]);
  });

  it.each([
    ['미사용 30분', { lastSeenAgoSec: 31 * 60 + 5 }, 'idle_timeout'],
    ['12시간', { expiresInSec: -1 }, 'max_age'],
  ] as const)(
    '%s로 이미 끝난 세션을 로그아웃하면 logout이 아니라 session_end로 남긴다(검토 R3)',
    async (_l, opts, reason) => {
      const acc = await fx.account();
      const sess = await fx.session(acc.id, opts);
      const res = await app.inject(
        appRequest('POST', '/api/v1/auth/logout', { cookie: sess.cookie }),
      );
      expect(res.statusCode).toBe(204);
      expect((await fx.sessionRow(sess.id)).revoke_reason).toBe(reason);
      expect((await fx.accessLogs(acc.id)).map((r) => [r['action'], r['request_code']])).toEqual([
        ['session_end', 'SYSTEM'],
      ]);
    },
  );

  it('모르는 필드를 붙이면 VALIDATION_FAILED(unknown_field)이다(검토 R4)', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/auth/logout', { payload: { anything: 1 } }),
    );
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'anything', reason: 'unknown_field' }],
    });
  });

  it('로그아웃도 CSRF 검사를 받는다', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { 'x-wccm-app-version': TEST_APP_VERSION },
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_FAILED');
  });
});

// ───────────────────────── A5 내 계정, A23 복구 안내 ─────────────────────────

describe('A5 내 계정과 상태 확인, A23 복구 안내 확인', () => {
  it('직원은 recoveryEmail이 null이고, 관리자는 전체 주소를 받는다', async () => {
    const staff = await fx.account();
    const admin = await fx.account({ role: 'admin' });
    const s = await app.inject(
      appRequest('GET', '/api/v1/me', { cookie: (await fx.session(staff.id)).cookie }),
    );
    const a = await app.inject(
      appRequest('GET', '/api/v1/me', { cookie: (await fx.session(admin.id)).cookie }),
    );
    expect(s.json()).toEqual({
      id: staff.id,
      loginName: staff.loginName,
      baseName: staff.baseName,
      role: 'staff',
      status: 'active',
      setupStep: null,
      recoveryEmail: null,
      recoveryNotice: null,
    });
    expect(a.json<Record<string, unknown>>()['recoveryEmail']).toBe(`${admin.id}@example.com`);
    expect(a.json<Record<string, unknown>>()['role']).toBe('admin');
  });

  it('업무 진입 전 단계에서도 부를 수 있고, 단계를 setupStep으로 알린다', async () => {
    const acc = await fx.account({ mustChangePassword: true });
    const { cookie } = await fx.session(acc.id);
    const res = await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    expect(res.statusCode).toBe(200);
    expect(res.json<Record<string, unknown>>()['setupStep']).toBe('change_password');
  });

  it('미사용 30분 판단의 마지막 사용 시각을 고치지 않는다', async () => {
    const acc = await fx.account();
    const sess = await fx.session(acc.id, { lastSeenAgoSec: 600 });
    const before = (await fx.sessionRow(sess.id)).last_seen_at;
    await app.inject(appRequest('GET', '/api/v1/me', { cookie: sess.cookie }));
    expect((await fx.sessionRow(sess.id)).last_seen_at).toEqual(before);
  });

  it('A5는 접속기록을 남기지 않는다(환자 자료를 다루지 않는 요청)', async () => {
    const acc = await fx.account();
    const { cookie } = await fx.session(acc.id);
    await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    expect(await fx.accessLogs(acc.id)).toEqual([]);
  });

  it('복구 뒤 처음이면 recoveryNotice를 주고, A23 뒤에는 null이다', async () => {
    await fx.recoveryEvent(1);
    const acc = await fx.account({ createdAgoSec: 3 * 3600 });
    const { cookie } = await fx.session(acc.id);
    const first = await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    const notice = first.json<Record<string, unknown>>()['recoveryNotice'] as Record<
      string,
      string
    >;
    expect(notice['recoveredAt']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
    expect(notice['restoredTo']).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
    expect(Object.keys(notice).sort()).toEqual(['recoveredAt', 'restoredTo']);

    const seen = await app.inject(
      appRequest('POST', '/api/v1/me/recovery-notice/seen', { cookie }),
    );
    expect(seen.statusCode).toBe(204);
    const second = await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    expect(second.json<Record<string, unknown>>()['recoveryNotice']).toBeNull();
    // 여러 번 불러도 결과가 같습니다.
    const again = await app.inject(
      appRequest('POST', '/api/v1/me/recovery-notice/seen', { cookie }),
    );
    expect(again.statusCode).toBe(204);
  });

  it('복구 뒤에 만든 계정에는 복구 안내를 하지 않는다', async () => {
    await fx.recoveryEvent(2);
    const acc = await fx.account();
    const { cookie } = await fx.session(acc.id);
    const res = await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    expect(res.json<Record<string, unknown>>()['recoveryNotice']).toBeNull();
  });

  it('A23은 업무 진입 전 단계에서도 되고, 요청 번호를 받지 않는다', async () => {
    const acc = await fx.account({ role: 'admin', emailVerified: false });
    const { cookie } = await fx.session(acc.id);
    const res = await app.inject(appRequest('POST', '/api/v1/me/recovery-notice/seen', { cookie }));
    expect(res.statusCode).toBe(204);
    const row = await fx.q('SELECT recovery_notice_seen_at FROM staff_accounts WHERE id = $1', [
      acc.id,
    ]);
    expect(
      (row.rows[0] as { recovery_notice_seen_at: Date | null }).recovery_notice_seen_at,
    ).not.toBeNull();
  });

  it('A23에 모르는 필드를 붙이면 VALIDATION_FAILED(unknown_field)이다(검토 R4)', async () => {
    const acc = await fx.account();
    const { cookie } = await fx.session(acc.id);
    const res = await app.inject(
      appRequest('POST', '/api/v1/me/recovery-notice/seen', { cookie, payload: { x: 1 } }),
    );
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({ fields: [{ field: 'x', reason: 'unknown_field' }] });
  });

  it('A5, A23은 로그인하지 않으면 SESSION_ENDED(401)이다', async () => {
    const me = await app.inject(appRequest('GET', '/api/v1/me'));
    expect(errorOf(me).code).toBe('SESSION_ENDED');
    const seen = await app.inject(appRequest('POST', '/api/v1/me/recovery-notice/seen'));
    expect(errorOf(seen).code).toBe('SESSION_ENDED');
  });
});

// ───────────────────────── session_end 접속기록 ─────────────────────────

describe('세션 종료를 서버가 처음 알아챌 때 session_end를 남긴다(API 15절, D2)', () => {
  it.each([
    ['미사용 30분', { lastSeenAgoSec: 31 * 60 + 5 }, 'idle_timeout'],
    ['12시간', { expiresInSec: -1 }, 'max_age'],
  ] as const)('%s로 끝난 세션', async (_label, opts, reason) => {
    const acc = await fx.account();
    const { cookie } = await fx.session(acc.id, opts);
    const first = await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    expect(errorOf(first).details).toEqual({ reason });
    const second = await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    expect(errorOf(second).details).toEqual({ reason });
    expect(await fx.accessLogs(acc.id)).toEqual([
      {
        account_id: acc.id,
        account_name: acc.loginName,
        client_ip: '127.0.0.1',
        app_version: TEST_APP_VERSION,
        action: 'session_end',
        request_code: 'SYSTEM',
        result: 'ok',
        patient_ids: [],
      },
    ]);
  });

  it('중지된 계정의 세션을 끝낼 때도 남긴다', async () => {
    const acc = await fx.account({ status: 'suspended' });
    const { cookie } = await fx.session(acc.id);
    const res = await app.inject(appRequest('GET', '/api/v1/me', { cookie }));
    expect(errorOf(res).details).toEqual({ reason: 'account_suspended' });
    expect((await fx.accessLogs(acc.id)).map((r) => r['action'])).toEqual(['session_end']);
  });
});
