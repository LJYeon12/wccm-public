// 직원 계정 관리(A14~A22)의 시험(ROOT8.2.3). 시험을 먼저 썼습니다(BR-TE-18, BR-TE-20).
// 근거: 계정·인증·관리자 API 2절과 6절, 인증·권한 설계 2절(동명이인 번호), 3절(비밀번호 다시 확인), 4절(잠금 풀기),
// 5절(자기 계정 대상 행동), 6절(검사 단계), 9절(락 순서, 계정 행의 락 종류, 마지막 관리자 지키기), 11절,
// API 공통 규칙 3절, 5절, 8절, 9절, 15절(실패한 요청의 접속기록), 사람과 사건 데이터 1절, 5-1절, 5-5절.
// 동시성 시험 BR-TE-10, BR-TE-11은 실제 PostgreSQL에서 돌립니다.
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { FakeMailer } from './helpers/fake-mailer.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';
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
  await fx.ensureInstalled();
  app = await buildApp({
    env: testEnv('info'),
    prisma,
    logStream: logs.stream,
    mailer: new FakeMailer(),
    mailRetryDelaysMs: [5, 10],
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await fx.cleanup();
  await prisma.$disconnect();
});

type Res = Awaited<ReturnType<AppInstance['inject']>>;
type Method = 'GET' | 'POST' | 'PUT';
type Summary = {
  id: string;
  loginName: string;
  baseName: string;
  role: string;
  status: string;
  setupStep: string | null;
};

const ADMIN_PW = '1357924680';
const BASE = '/api/v1/staff-accounts';

function errorOf(res: Res): ErrorBody['error'] {
  return res.json<ErrorBody>().error;
}

function call(
  method: Method,
  url: string,
  opts: { cookie?: string; key?: string; payload?: unknown } = {},
) {
  return app.inject(appRequest(method, url, opts));
}

/** 요청 번호를 새로 붙여 부릅니다. */
function save(method: 'POST' | 'PUT', url: string, cookie: string, payload?: unknown) {
  return call(method, url, { cookie, key: randomUUID(), payload });
}

async function account(
  opts: Parameters<Fixtures['account']>[0] = {},
  session: Parameters<Fixtures['session']>[1] = {},
) {
  const a = await fx.account(opts);
  const s = await fx.session(a.id, session);
  return { ...a, cookie: s.cookie, sessionId: s.id };
}

function admin(opts: Parameters<Fixtures['account']>[0] = {}) {
  return account({ role: 'admin', password: ADMIN_PW, ...opts });
}

function staff(opts: Parameters<Fixtures['account']>[0] = {}) {
  return account({ role: 'staff', ...opts });
}

/** 화면이 목록에서 본 상태(02 2절 expected) */
function expectedOf(
  a: { baseName: string },
  role: 'staff' | 'admin' = 'staff',
  status: 'active' | 'suspended' = 'active',
) {
  return { baseName: a.baseName, role, status };
}

function uniqueName(prefix: string): string {
  return `${prefix}${randomUUID().slice(0, 8)}`;
}

async function row(id: string) {
  const res = await fx.q(
    `SELECT base_name, login_name, role, status, must_change_password, password_hash,
            created_by::text AS created_by, last_saved_by::text AS last_saved_by, last_saved_by_name
       FROM staff_accounts WHERE id = $1`,
    [id],
  );
  return res.rows[0] as
    | {
        base_name: string;
        login_name: string;
        role: string;
        status: string;
        must_change_password: boolean;
        password_hash: string;
        created_by: string;
        last_saved_by: string;
        last_saved_by_name: string;
      }
    | undefined;
}

async function permissionChanges(targetId: string) {
  const res = await fx.q(
    `SELECT actor_id::text AS actor_id, actor_name, target_name, change, request_code
       FROM permission_changes WHERE target_id = $1 ORDER BY id`,
    [targetId],
  );
  return res.rows as {
    actor_id: string;
    actor_name: string;
    target_name: string;
    change: string;
    request_code: string;
  }[];
}

async function liveSessions(accountId: string): Promise<number> {
  const res = await fx.q(
    'SELECT count(*)::int AS n FROM sessions WHERE account_id = $1 AND revoked_at IS NULL',
    [accountId],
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

async function lockName(name: string, failed = 5, level = 2): Promise<void> {
  fx.trackLoginName(name);
  await fx.q(
    `INSERT INTO login_throttles (name_key, failed_count, locked_until, lock_level, updated_at)
     VALUES ($1, $2, now() + interval '30 minutes', $3, now())
     ON CONFLICT (name_key) DO UPDATE
        SET failed_count = $2, locked_until = now() + interval '30 minutes', lock_level = $3`,
    [name, failed, level],
  );
}

function login(loginName: string, password: string) {
  fx.trackLoginName(loginName);
  return call('POST', '/api/v1/auth/login', { payload: { loginName, password } });
}

/** 앱이 만든 계정을 끝에 지우도록 적어 둡니다. */
function adoptCreated(res: Res): Summary {
  const body = res.json<Summary>();
  fx.adopt(body.id, body.loginName);
  return body;
}

/**
 * 이 시험이 만든 두 관리자만 "업무에 들어갈 수 있는 관리자"로 남기고, 나머지 관리자는 잠시 중지 상태로 둡니다.
 * 시험 DB에 다른 관리자(최초 설정 관리자 등)가 남아 있어도 마지막 관리자 규칙을 확인하기 위해서입니다.
 * 끝나면 되돌립니다.
 */
async function onlyTheseAdmins(keep: readonly string[]): Promise<() => Promise<void>> {
  const res = await fx.q(
    `UPDATE staff_accounts SET status = 'suspended'
      WHERE role = 'admin' AND status = 'active' AND NOT (id = ANY($1::uuid[]))
      RETURNING id::text AS id`,
    [keep],
  );
  const ids = (res.rows as { id: string }[]).map((r) => r.id);
  return async () => {
    await fx.q(`UPDATE staff_accounts SET status = 'active' WHERE id = ANY($1::uuid[])`, [ids]);
  };
}

async function usableAdmins(ids: readonly string[]): Promise<number> {
  const res = await fx.q(
    `SELECT count(*)::int AS n FROM staff_accounts
      WHERE id = ANY($1::uuid[]) AND role = 'admin' AND status = 'active'
        AND recovery_email_verified_at IS NOT NULL AND NOT must_change_password`,
    [ids],
  );
  return (res.rows[0] as { n: number }).n;
}

/**
 * 다른 연결이 change 문을 담은 트랜잭션을 열어 둔 채 요청을 보냅니다. 요청이 그 연결의 락을 실제로 기다리는지
 * 확인한 뒤 커밋합니다. 기다리지 않는 구현이면 waited가 false입니다.
 */
async function during(
  statements: readonly { sql: string; params: unknown[] }[],
  send: () => Promise<Res>,
): Promise<{ res: Res; waited: boolean }> {
  const other = new Fixtures();
  await other.connect();
  try {
    await other.q('BEGIN');
    for (const s of statements) await other.q(s.sql, s.params);
    const holder = (await other.q('SELECT pg_backend_pid() AS pid')).rows[0] as { pid: number };
    const pending = send();
    let waited = false;
    for (let i = 0; i < 100 && !waited; i += 1) {
      const res = await fx.q(
        'SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
        [holder.pid],
      );
      waited = (res.rows[0] as { n: number }).n > 0;
      if (!waited) await new Promise((r) => setTimeout(r, 20));
    }
    await other.q('COMMIT');
    return { res: await pending, waited };
  } finally {
    await other.client.end();
  }
}

// ───────────────────────── 권한 없음의 접속기록(R8) ─────────────────────────

describe('관리자 전용 요청을 직원이 부르면(ADMIN_REQUIRED, API 15절, 8.2.2 검토 R8)', () => {
  const cases: [string, Method, string, unknown][] = [
    ['A14', 'GET', BASE, undefined],
    ['A15', 'POST', BASE, { id: 'not-uuid' }],
    ['A16', 'PUT', `${BASE}/${randomUUID()}/name`, {}],
    ['A17', 'POST', `${BASE}/${randomUUID()}/suspend`, {}],
    ['A18', 'POST', `${BASE}/${randomUUID()}/resume`, {}],
    ['A19', 'POST', `${BASE}/${randomUUID()}/grant-admin`, {}],
    ['A20', 'POST', `${BASE}/${randomUUID()}/revoke-admin`, {}],
    ['A21', 'POST', `${BASE}/${randomUUID()}/password-reset`, {}],
    ['A22', 'POST', `${BASE}/${randomUUID()}/unlock-login`, undefined],
    ['A9', 'POST', '/api/v1/me/recovery-email/code', { email: 'x@example.com' }],
  ];

  it.each(cases)(
    '%s: 입력 검사보다 먼저 403 ADMIN_REQUIRED이고, 결과 코드와 요청 번호를 접속기록에 남긴다',
    async (code, method, url, payload) => {
      const s = await staff();
      const res = await call(method, url, {
        cookie: s.cookie,
        ...(method !== 'GET' ? { key: randomUUID() } : {}),
        payload,
      });
      expect(res.statusCode).toBe(403);
      expect(errorOf(res).code).toBe('ADMIN_REQUIRED');
      const logRows = await fx.accessLogs(s.id);
      expect(logRows).toEqual([
        expect.objectContaining({
          account_id: s.id,
          account_name: s.loginName,
          request_code: code,
          result: 'ADMIN_REQUIRED',
        }),
      ]);
    },
  );

  it('로그인하지 않으면 SESSION_ENDED이고 접속기록을 남기지 않는다', async () => {
    const before = await fx.lastAccessLogId();
    const res = await call('GET', BASE);
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).code).toBe('SESSION_ENDED');
    const after = await fx.lastAccessLogId();
    expect(after).toBe(before);
  });
});

// ───────────────────────── A14 계정 목록 ─────────────────────────

describe('A14 계정 목록', () => {
  it('모든 계정을 요약과 잠금 시각, 이메일 인증 여부, 본인 여부와 함께 돌려준다', async () => {
    const me = await admin();
    const s = await staff();
    const suspended = await staff({ status: 'suspended' });
    const pending = await account({ role: 'admin', emailVerified: false });
    await lockName(s.loginName);

    const res = await call('GET', BASE, { cookie: me.cookie });
    expect(res.statusCode).toBe(200);
    const items = res.json<{ items: Record<string, unknown>[] }>().items;
    const byId = new Map(items.map((i) => [i['id'], i]));

    expect(byId.get(me.id)).toEqual({
      id: me.id,
      loginName: me.loginName,
      baseName: me.baseName,
      role: 'admin',
      status: 'active',
      setupStep: null,
      loginLockedUntil: null,
      emailVerified: true,
      isSelf: true,
    });
    const staffItem = byId.get(s.id);
    expect(staffItem).toMatchObject({ role: 'staff', isSelf: false, emailVerified: false });
    expect(typeof staffItem?.['loginLockedUntil']).toBe('string');
    expect(byId.get(suspended.id)).toMatchObject({ status: 'suspended' });
    expect(byId.get(pending.id)).toMatchObject({ setupStep: 'verify_email', emailVerified: false });
  });

  it('다른 관리자의 복구 이메일과 비밀번호 관련 값을 보내지 않는다(BR-TE-07)', async () => {
    const me = await admin();
    const other = await admin({ recoveryEmail: `secret-${randomUUID()}@example.com` });
    const res = await call('GET', BASE, { cookie: me.cookie });
    const body = res.json<{ items: Record<string, unknown>[] }>();
    expect(findSensitive(body, [`secret-`, 'hash'])).toEqual([]);
    expect(Object.keys(body.items.find((i) => i['id'] === other.id) ?? {})).not.toContain(
      'recoveryEmail',
    );
  });

  it('지난 잠금은 null로 보낸다', async () => {
    const me = await admin();
    const s = await staff();
    fx.trackLoginName(s.loginName);
    await fx.q(
      `INSERT INTO login_throttles (name_key, failed_count, locked_until, lock_level, updated_at)
       VALUES ($1, 0, now() - interval '1 minute', 1, now())`,
      [s.loginName],
    );
    const res = await call('GET', BASE, { cookie: me.cookie });
    const item = res
      .json<{ items: Record<string, unknown>[] }>()
      .items.find((i) => i['id'] === s.id);
    expect(item?.['loginLockedUntil']).toBeNull();
  });
});

// ───────────────────────── A15 계정 만들기 ─────────────────────────

describe('A15 계정 만들기(FS-09-02)', () => {
  function create(cookie: string, name: string, extra: Record<string, unknown> = {}, key?: string) {
    return call('POST', BASE, {
      cookie,
      key: key ?? randomUUID(),
      payload: {
        id: randomUUID(),
        name,
        initialPassword: '2468',
        initialPasswordConfirm: '2468',
        ...extra,
      },
    });
  }

  it('직원을 만들고 201, Location, 요약을 돌려준다. 필수 변경을 켜고 권한 변경 기록과 접속기록을 남긴다', async () => {
    const me = await admin();
    const name = uniqueName('새직원');
    const res = await create(me.cookie, name);
    expect(res.statusCode).toBe(201);
    const body = adoptCreated(res);
    expect(res.headers['location']).toBe(`${BASE}/${body.id}`);
    expect(body).toEqual({
      id: body.id,
      loginName: name,
      baseName: name,
      role: 'staff',
      status: 'active',
      setupStep: 'change_password',
    });
    const r = await row(body.id);
    expect(r).toMatchObject({
      role: 'staff',
      status: 'active',
      must_change_password: true,
      created_by: me.id,
      last_saved_by: me.id,
      last_saved_by_name: me.loginName,
    });
    expect(await permissionChanges(body.id)).toEqual([
      {
        actor_id: me.id,
        actor_name: me.loginName,
        target_name: name,
        change: 'account_created',
        request_code: 'A15',
      },
    ]);
    expect(await fx.accessLogs(me.id)).toEqual([
      expect.objectContaining({ action: 'create', request_code: 'A15', result: 'ok' }),
    ]);
  });

  it('만든 직원은 초기 비밀번호로 로그인하면 비밀번호 변경 단계다(FS-09-02)', async () => {
    const me = await admin();
    const name = uniqueName('첫로그인');
    const created = adoptCreated(await create(me.cookie, name));
    const res = await login(created.loginName, '2468');
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>().setupStep).toBe('change_password');
  });

  it('같은 기본 이름은 비어 있는 가장 작은 번호를 붙이고, 빈 번호는 다시 쓴다(인증·권한 설계 2절)', async () => {
    const me = await admin();
    const name = uniqueName('동명');
    const a = adoptCreated(await create(me.cookie, name));
    const b = adoptCreated(await create(me.cookie, name));
    const c = adoptCreated(await create(me.cookie, name));
    expect([a.loginName, b.loginName, c.loginName]).toEqual([name, `${name}(1)`, `${name}(2)`]);

    // (1)의 이름을 바꾸면 (1)이 비고, 다음 같은 이름이 그 번호를 씁니다.
    const renamed = await save('PUT', `${BASE}/${b.id}/name`, me.cookie, {
      name: uniqueName('바꾼이름'),
      expected: expectedOf(b),
    });
    expect(renamed.statusCode).toBe(200);
    const d = adoptCreated(await create(me.cookie, name));
    expect(d.loginName).toBe(`${name}(1)`);
  });

  it('기본 이름 끝의 (숫자)는 막지 않고, 번호를 고를 때 이미 쓰인 로그인 이름을 건너뛴다', async () => {
    const me = await admin();
    const name = uniqueName('괄호');
    const a = adoptCreated(await create(me.cookie, name));
    const b = adoptCreated(await create(me.cookie, `${name}(1)`));
    const c = adoptCreated(await create(me.cookie, name));
    expect(a.loginName).toBe(name);
    expect(b.loginName).toBe(`${name}(1)`);
    expect(b.baseName).toBe(`${name}(1)`);
    expect(c.loginName).toBe(`${name}(2)`);
  });

  it('이름은 앞뒤 공백을 정리해 저장한다', async () => {
    const me = await admin();
    const name = uniqueName('공백');
    const created = adoptCreated(await create(me.cookie, `  ${name}  `));
    expect(created.baseName).toBe(name);
    expect(created.loginName).toBe(name);
  });

  it('같은 이름을 동시에 만들어도 서로 다른 로그인 이름을 받는다(9절 동명이인 번호 동시 생성)', async () => {
    const me = await admin();
    const name = uniqueName('동시');
    const results = await Promise.all([1, 2, 3].map(() => create(me.cookie, name)));
    for (const r of results) expect(r.statusCode).toBe(201);
    const names = results.map((r) => adoptCreated(r).loginName).sort();
    expect(names).toEqual([name, `${name}(1)`, `${name}(2)`].sort());
  });

  it('기본 이름이 달라도 결과가 같아지는 이름을 동시에 만들면 중복 금지에 걸린 쪽이 한 번 더 해서 성공한다', async () => {
    const me = await admin();
    const name = uniqueName('겹침');
    adoptCreated(await create(me.cookie, name));
    // 하나는 name(1)을 고르고, 다른 하나는 기본 이름이 name(1)이라 번호 없이 name(1)을 고릅니다.
    const results = await Promise.all([create(me.cookie, name), create(me.cookie, `${name}(1)`)]);
    for (const r of results) expect(r.statusCode).toBe(201);
    const names = results.map((r) => adoptCreated(r).loginName);
    expect(new Set(names).size).toBe(2);
    expect(names).toContain(`${name}(1)`);
  });

  it.each([
    ['빈 이름', { name: '   ' }, 'name', 'name_length'],
    ['51자 이름', { name: '가'.repeat(51) }, 'name', 'name_length'],
    ['빈 글자', { name: '' }, 'name', 'name_length'],
    ['아주 긴 이름', { name: '가'.repeat(300) }, 'name', 'name_length'],
    [
      '확인 불일치',
      { initialPasswordConfirm: '2469' },
      'initialPasswordConfirm',
      'confirm_mismatch',
    ],
    [
      '숫자가 아닌 비밀번호',
      { initialPassword: 'abcd', initialPasswordConfirm: 'abcd' },
      'initialPassword',
      'format',
    ],
    ['모르는 필드', { role: 'admin' }, 'role', 'unknown_field'],
  ])('%s는 VALIDATION_FAILED이고 계정을 만들지 않는다', async (_t, extra, field, reason) => {
    const me = await admin();
    const id = randomUUID();
    const res = await create(me.cookie, uniqueName('검사'), { id, ...extra });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field, reason }] },
    });
    expect(await row(id)).toBeUndefined();
  });

  it('화면이 만든 번호가 이미 있으면 DUPLICATE_VALUE(field: id)다', async () => {
    const me = await admin();
    const existing = await staff();
    const res = await create(me.cookie, uniqueName('번호'), { id: existing.id });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toMatchObject({ code: 'DUPLICATE_VALUE', details: { field: 'id' } });
  });

  it('같은 요청 번호로 다시 보내면 처음 결과와 Location을 그대로 돌려주고 한 번만 만든다(BR-TE-05)', async () => {
    const me = await admin();
    const key = randomUUID();
    const payload = {
      id: randomUUID(),
      name: uniqueName('다시'),
      initialPassword: '2468',
      initialPasswordConfirm: '2468',
    };
    const first = await call('POST', BASE, { cookie: me.cookie, key, payload });
    const again = await call('POST', BASE, { cookie: me.cookie, key, payload });
    expect(first.statusCode).toBe(201);
    adoptCreated(first);
    expect(again.statusCode).toBe(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.headers['location']).toBe(first.headers['location']);
    expect(again.json()).toEqual(first.json());
    expect(await permissionChanges(payload.id)).toHaveLength(1);

    const other = await call('POST', BASE, {
      cookie: me.cookie,
      key,
      payload: { ...payload, name: uniqueName('딴이름') },
    });
    expect(other.statusCode).toBe(409);
    expect(errorOf(other).code).toBe('REQUEST_ID_REUSED');
  });

  it('초기 비밀번호를 응답, 요청 기록, 로그에 남기지 않는다(BR-TE-07, FS-09-02)', async () => {
    const me = await admin();
    const key = randomUUID();
    logs.clear();
    const res = await call('POST', BASE, {
      cookie: me.cookie,
      key,
      payload: {
        id: randomUUID(),
        name: uniqueName('비밀'),
        initialPassword: '80808080',
        initialPasswordConfirm: '80808080',
      },
    });
    expect(res.statusCode).toBe(201);
    adoptCreated(res);
    expect(findSensitive(res.json(), ['80808080'])).toEqual([]);
    const saved = await fx.saveRequest(key);
    expect(findSensitive(saved?.['result'], ['80808080'])).toEqual([]);
    expect(findSecretsInText(logs.text(), ['80808080'])).toEqual([]);
  });

  it('번호를 고른 뒤 다른 트랜잭션이 같은 로그인 이름을 먼저 넣으면 처음부터 한 번 더 해 다음 번호를 쓴다(9절, BR-DI-22)', async () => {
    const me = await admin();
    const name = uniqueName('재시도');
    adoptCreated(await create(me.cookie, name));
    const blockerId = await fx.account({ baseName: uniqueName('다른기본') }).then((a) => a.id);
    const { res, waited } = await during(
      [
        // 기본 이름은 다르지만 로그인 이름이 name(1)인 행을 커밋하지 않고 둡니다. 요청은 이 행을 보지 못해 (1)을 고르고,
        // 중복 금지 색인에서 기다렸다가 커밋 뒤 중복으로 실패합니다.
        {
          sql: `UPDATE staff_accounts SET login_name = $2 WHERE id = $1`,
          params: [blockerId, `${name}(1)`],
        },
      ],
      () => create(me.cookie, name),
    );
    expect(waited).toBe(true);
    expect(res.statusCode).toBe(201);
    expect(adoptCreated(res).loginName).toBe(`${name}(2)`);
  });

  it('요청 번호가 없으면 VALIDATION_FAILED다', async () => {
    const me = await admin();
    const res = await call('POST', BASE, {
      cookie: me.cookie,
      payload: {
        id: randomUUID(),
        name: 'x',
        initialPassword: '1234',
        initialPasswordConfirm: '1234',
      },
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_FAILED');
  });
});

// ───────────────────────── A16 이름 변경 ─────────────────────────

describe('A16 이름 변경(FS-09-04)', () => {
  it('새 기본 이름과 번호 규칙으로 로그인 이름을 바꾸고 접속기록에 남긴다. 권한 변경 기록은 남기지 않는다', async () => {
    const me = await admin();
    const s = await staff();
    const name = uniqueName('개명');
    const res = await save('PUT', `${BASE}/${s.id}/name`, me.cookie, {
      name,
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>()).toMatchObject({ id: s.id, baseName: name, loginName: name });
    expect(await row(s.id)).toMatchObject({
      base_name: name,
      login_name: name,
      last_saved_by: me.id,
    });
    expect(await permissionChanges(s.id)).toEqual([]);
    expect(await fx.accessLogs(me.id)).toEqual([
      expect.objectContaining({ action: 'update', request_code: 'A16', result: 'ok' }),
    ]);
  });

  it('새 이름이 이미 있으면 번호를 붙인다. 다음 로그인부터 새 이름을 쓴다', async () => {
    const me = await admin();
    const taken = await staff({ password: '1111' });
    const s = await staff({ password: '2222' });
    const res = await save('PUT', `${BASE}/${s.id}/name`, me.cookie, {
      name: taken.baseName,
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(200);
    // 시험 도구가 만든 taken의 로그인 이름이 base(1)이므로 같은 기본 이름의 다음 빈 번호는 (2)입니다.
    expect(res.json<Summary>().loginName).toBe(`${taken.baseName}(2)`);
    expect((await login(`${taken.baseName}(2)`, '2222')).statusCode).toBe(200);
    expect((await login(s.loginName, '2222')).statusCode).toBe(401);
  });

  it('같은 이름으로 바꾸면 로그인 이름을 그대로 둔다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await save('PUT', `${BASE}/${s.id}/name`, me.cookie, {
      name: s.baseName,
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>().loginName).toBe(s.loginName);
  });

  it('화면이 본 상태와 지금 상태가 다르면 ACCOUNT_CHANGED와 지금 상태를 돌려준다(02 2절)', async () => {
    const me = await admin();
    const s = await staff({ status: 'suspended' });
    const res = await save('PUT', `${BASE}/${s.id}/name`, me.cookie, {
      name: uniqueName('충돌'),
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toMatchObject({
      code: 'ACCOUNT_CHANGED',
      details: { current: { id: s.id, status: 'suspended', loginName: s.loginName } },
    });
    expect((await row(s.id))?.base_name).toBe(s.baseName);
  });

  it('없는 계정이면 TARGET_DELETED(account)다', async () => {
    const me = await admin();
    const res = await save('PUT', `${BASE}/${randomUUID()}/name`, me.cookie, {
      name: '아무개',
      expected: { baseName: '아무개', role: 'staff', status: 'active' },
    });
    expect(res.statusCode).toBe(404);
    expect(errorOf(res)).toMatchObject({ code: 'TARGET_DELETED', details: { target: 'account' } });
  });

  it('경로의 번호가 UUID가 아니면 VALIDATION_FAILED다', async () => {
    const me = await admin();
    const res = await save('PUT', `${BASE}/abc/name`, me.cookie, {
      name: '아무개',
      expected: { baseName: '아무개', role: 'staff', status: 'active' },
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_FAILED');
  });

  it('번호를 고른 뒤 다른 트랜잭션이 같은 로그인 이름을 먼저 넣으면 처음부터 한 번 더 한다(직접 쓴 SQL의 중복 판정)', async () => {
    const me = await admin();
    const taken = await staff();
    const s = await staff();
    const blockerId = await fx.account({ baseName: uniqueName('다른기본') }).then((a) => a.id);
    // taken의 로그인 이름이 base(1)이므로 요청은 base(2)를 고릅니다. 그 이름을 다른 트랜잭션이 먼저 잡습니다.
    const { res, waited } = await during(
      [
        {
          sql: `UPDATE staff_accounts SET login_name = $2 WHERE id = $1`,
          params: [blockerId, `${taken.baseName}(2)`],
        },
      ],
      () =>
        save('PUT', `${BASE}/${s.id}/name`, me.cookie, {
          name: taken.baseName,
          expected: expectedOf(s),
        }),
    );
    expect(waited).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>().loginName).toBe(`${taken.baseName}(3)`);
  });

  it('빈 이름은 name_length다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await save('PUT', `${BASE}/${s.id}/name`, me.cookie, {
      name: '  ',
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({ fields: [{ field: 'name', reason: 'name_length' }] });
  });
});

// ───────────────────────── A17, A18 중지와 재사용 ─────────────────────────

describe('A17 사용 중지(FS-09-03)', () => {
  it('직원을 중지하고 그 계정 세션을 모두 끝낸다. 권한 변경 기록과 session_end를 남긴다', async () => {
    const me = await admin();
    const s = await staff();
    await fx.session(s.id);
    const res = await save('POST', `${BASE}/${s.id}/suspend`, me.cookie, {
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>()).toMatchObject({ id: s.id, status: 'suspended' });
    expect(await liveSessions(s.id)).toBe(0);
    expect((await fx.sessionRow(s.sessionId)).revoke_reason).toBe('account_suspended');
    expect(await permissionChanges(s.id)).toEqual([
      expect.objectContaining({ actor_id: me.id, change: 'suspended', request_code: 'A17' }),
    ]);
    const targetLogs = await fx.accessLogs(s.id);
    expect(targetLogs.filter((l) => l['action'] === 'session_end')).toHaveLength(2);
    expect(targetLogs[0]).toMatchObject({ request_code: 'A17', result: 'ok' });

    const after = await call('GET', '/api/v1/me', { cookie: s.cookie });
    expect(after.statusCode).toBe(401);
    expect(errorOf(after).details).toEqual({ reason: 'account_suspended' });
  });

  it('관리자를 중지하면 쓰지 않은 비밀번호 찾기 링크도 무효가 된다', async () => {
    const me = await admin();
    const other = await admin();
    const link = await liveResetLink(other.id);
    const res = await save('POST', `${BASE}/${other.id}/suspend`, me.cookie, {
      expected: expectedOf(other, 'admin'),
    });
    expect(res.statusCode).toBe(200);
    expect(await resetLinkReplaced(link)).toBe(true);
  });

  it('자기 계정은 중지할 수 없다(SELF_ACTION_FORBIDDEN)', async () => {
    const me = await admin();
    const res = await save('POST', `${BASE}/${me.id}/suspend`, me.cookie, {
      expected: expectedOf(me, 'admin'),
    });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('SELF_ACTION_FORBIDDEN');
    expect((await row(me.id))?.status).toBe('active');
  });

  it('화면이 본 상태가 다르면 ACCOUNT_CHANGED다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await save('POST', `${BASE}/${s.id}/suspend`, me.cookie, {
      expected: { ...expectedOf(s), baseName: '옛이름' },
    });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('ACCOUNT_CHANGED');
    expect((await row(s.id))?.status).toBe('active');
  });

  it('화면이 이미 중지된 계정에 보내면 VALIDATION_FAILED(target_state)다', async () => {
    const me = await admin();
    const s = await staff({ status: 'suspended' });
    const res = await save('POST', `${BASE}/${s.id}/suspend`, me.cookie, {
      expected: expectedOf(s, 'staff', 'suspended'),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'expected.status', reason: 'target_state' }],
    });
  });

  it('없는 계정이면 TARGET_DELETED다', async () => {
    const me = await admin();
    const res = await save('POST', `${BASE}/${randomUUID()}/suspend`, me.cookie, {
      expected: { baseName: '없음', role: 'staff', status: 'active' },
    });
    expect(res.statusCode).toBe(404);
    expect(errorOf(res).code).toBe('TARGET_DELETED');
  });

  it('직원을 중지하던 중 대상이 관리자가 되면 처음부터 다시 해서 화면이 본 상태와 비교한다(9절)', async () => {
    const me = await admin();
    const s = await staff();
    const { res, waited } = await during(
      [
        { sql: 'SELECT 1 FROM staff_accounts WHERE id = $1 FOR UPDATE', params: [s.id] },
        { sql: `UPDATE staff_accounts SET role = 'admin' WHERE id = $1`, params: [s.id] },
      ],
      () => save('POST', `${BASE}/${s.id}/suspend`, me.cookie, { expected: expectedOf(s) }),
    );
    expect(waited).toBe(true);
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toMatchObject({
      code: 'ACCOUNT_CHANGED',
      details: { current: { role: 'admin', status: 'active' } },
    });
    expect((await row(s.id))?.status).toBe('active');
  });
});

describe('A18 다시 사용(FS-09-03)', () => {
  it('상태만 바꾸고 끝난 세션은 되살리지 않는다. 다시 로그인할 수 있다', async () => {
    const me = await admin();
    const s = await staff({ password: '4321' });
    await save('POST', `${BASE}/${s.id}/suspend`, me.cookie, { expected: expectedOf(s) });
    const res = await save('POST', `${BASE}/${s.id}/resume`, me.cookie, {
      expected: expectedOf(s, 'staff', 'suspended'),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>().status).toBe('active');
    expect((await fx.sessionRow(s.sessionId)).revoke_reason).toBe('account_suspended');
    expect(await permissionChanges(s.id)).toEqual([
      expect.objectContaining({ change: 'suspended' }),
      expect.objectContaining({ change: 'resumed', request_code: 'A18' }),
    ]);
    expect((await login(s.loginName, '4321')).statusCode).toBe(200);
  });

  it('화면이 본 상태가 다르면 ACCOUNT_CHANGED다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await save('POST', `${BASE}/${s.id}/resume`, me.cookie, {
      expected: { ...expectedOf(s, 'staff', 'suspended'), role: 'admin' },
    });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('ACCOUNT_CHANGED');
  });

  it('화면이 사용 중인 계정에 보내면 VALIDATION_FAILED(target_state)다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await save('POST', `${BASE}/${s.id}/resume`, me.cookie, {
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'expected.status', reason: 'target_state' }],
    });
  });
});

// ───────────────────────── A19, A20 관리자 권한 ─────────────────────────

describe('A19 관리자 권한 주기(FS-09-05)', () => {
  it('인증한 주소가 없는 직원은 관리자가 되고 이메일 인증 단계다. 업무 요청은 SETUP_REQUIRED다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await save('POST', `${BASE}/${s.id}/grant-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>()).toMatchObject({ role: 'admin', setupStep: 'verify_email' });
    expect(await permissionChanges(s.id)).toEqual([
      expect.objectContaining({
        actor_id: me.id,
        change: 'role_granted_admin',
        request_code: 'A19',
      }),
    ]);
    const next = await call('GET', BASE, { cookie: s.cookie });
    expect(next.statusCode).toBe(403);
    expect(errorOf(next)).toMatchObject({
      code: 'SETUP_REQUIRED',
      details: { step: 'verify_email' },
    });
    // 기존 관리자는 그대로 남습니다(FS-09-05 추가 관리자와 기존 관리자가 함께 유지).
    expect((await row(me.id))?.role).toBe('admin');
  });

  it('이미 인증한 주소가 있으면 다시 등록하지 않는다(setupStep null)', async () => {
    const me = await admin();
    const s = await staff({ recoveryEmail: `old-${randomUUID()}@example.com` });
    const res = await save('POST', `${BASE}/${s.id}/grant-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>().setupStep).toBeNull();
  });

  it('비밀번호가 틀리면 PASSWORD_INCORRECT와 남은 횟수이고 바꾸지 않는다. 횟수는 남는다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await save('POST', `${BASE}/${s.id}/grant-admin`, me.cookie, {
      currentPassword: '0000',
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'PASSWORD_INCORRECT',
      details: { remainingAttempts: 4 },
    });
    expect((await row(s.id))?.role).toBe('staff');
    expect((await fx.throttle(me.loginName))?.failed_count).toBe(1);
  });

  it('다시 확인이 잠금 단계에 이르면 세션을 끝낸다(password_reverify_locked)', async () => {
    const me = await admin();
    const s = await staff();
    fx.trackLoginName(me.loginName);
    await fx.q(
      `INSERT INTO login_throttles (name_key, failed_count, locked_until, lock_level, updated_at)
       VALUES ($1, 4, NULL, 0, now())`,
      [me.loginName],
    );
    const res = await save('POST', `${BASE}/${s.id}/grant-admin`, me.cookie, {
      currentPassword: '0000',
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).details).toEqual({ reason: 'password_reverify_locked' });
    expect((await fx.sessionRow(me.sessionId)).revoke_reason).toBe('password_reverify_locked');
  });

  it('화면이 처음부터 관리자나 중지 계정에 보내면 VALIDATION_FAILED(target_state)다(T10)', async () => {
    const me = await admin();
    const other = await admin();
    const res = await save('POST', `${BASE}/${other.id}/grant-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(other, 'admin'),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'expected.role', reason: 'target_state' }],
    });
    const s = await staff({ status: 'suspended' });
    const res2 = await save('POST', `${BASE}/${s.id}/grant-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(s, 'staff', 'suspended'),
    });
    expect(res2.statusCode).toBe(400);
    expect(errorOf(res2).details).toEqual({
      fields: [{ field: 'expected.status', reason: 'target_state' }],
    });
  });

  it('대상이 그사이 중지됐으면 ACCOUNT_CHANGED다', async () => {
    const me = await admin();
    const s = await staff({ status: 'suspended' });
    const res = await save('POST', `${BASE}/${s.id}/grant-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('ACCOUNT_CHANGED');
    expect((await row(s.id))?.role).toBe('staff');
  });

  it('비밀번호를 요청 기록과 로그에 남기지 않고, 해시 비교에서 뺀다(U-e)', async () => {
    const me = await admin();
    const s = await staff();
    const key = randomUUID();
    logs.clear();
    const url = `${BASE}/${s.id}/grant-admin`;
    const first = await call('POST', url, {
      cookie: me.cookie,
      key,
      payload: { currentPassword: ADMIN_PW, expected: expectedOf(s) },
    });
    expect(first.statusCode).toBe(200);
    // 비밀번호만 다른 같은 요청은 같은 요청으로 봅니다(API 3절).
    const again = await call('POST', url, {
      cookie: me.cookie,
      key,
      payload: { currentPassword: '9999', expected: expectedOf(s) },
    });
    expect(again.statusCode).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(findSensitive((await fx.saveRequest(key))?.['result'], [ADMIN_PW])).toEqual([]);
    expect(findSecretsInText(logs.text(), [ADMIN_PW])).toEqual([]);
  });
});

describe('A20 관리자 권한 해제(FS-09-05)', () => {
  it('역할만 직원으로 바꾸고 세션은 그대로 둔다. 쓰지 않은 링크는 무효로 한다', async () => {
    const me = await admin();
    const other = await admin();
    const link = await liveResetLink(other.id);
    const res = await save('POST', `${BASE}/${other.id}/revoke-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(other, 'admin'),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Summary>()).toMatchObject({ role: 'staff', status: 'active' });
    expect(await liveSessions(other.id)).toBe(1);
    expect(await resetLinkReplaced(link)).toBe(true);
    expect(await permissionChanges(other.id)).toEqual([
      expect.objectContaining({ change: 'role_revoked_admin', request_code: 'A20' }),
    ]);
    // 다음 요청부터 관리자 요청은 막힙니다(FS-09-05, U1).
    const next = await call('GET', BASE, { cookie: other.cookie });
    expect(next.statusCode).toBe(403);
    expect(errorOf(next).code).toBe('ADMIN_REQUIRED');
  });

  it('자기 권한은 해제할 수 없다(SELF_ACTION_FORBIDDEN)', async () => {
    const me = await admin();
    const res = await save('POST', `${BASE}/${me.id}/revoke-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(me, 'admin'),
    });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('SELF_ACTION_FORBIDDEN');
  });

  it('비밀번호가 틀리면 PASSWORD_INCORRECT이고 바꾸지 않는다', async () => {
    const me = await admin();
    const other = await admin();
    const res = await save('POST', `${BASE}/${other.id}/revoke-admin`, me.cookie, {
      currentPassword: '0000',
      expected: expectedOf(other, 'admin'),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).code).toBe('PASSWORD_INCORRECT');
    expect((await row(other.id))?.role).toBe('admin');
  });

  it('화면이 본 상태가 다르면 ACCOUNT_CHANGED다', async () => {
    const me = await admin();
    const other = await admin({ status: 'suspended' });
    const res = await save('POST', `${BASE}/${other.id}/revoke-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(other, 'admin'),
    });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('ACCOUNT_CHANGED');
  });

  it('화면이 직원에게 보내면 VALIDATION_FAILED(target_state)다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await save('POST', `${BASE}/${s.id}/revoke-admin`, me.cookie, {
      currentPassword: ADMIN_PW,
      expected: expectedOf(s),
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'expected.role', reason: 'target_state' }],
    });
  });
});

// ───────────────────────── A21 직원 비밀번호 재설정 ─────────────────────────

describe('A21 직원 비밀번호 재설정(FS-09-07)', () => {
  function reset(
    cookie: string,
    id: string,
    expected: unknown,
    extra: Record<string, unknown> = {},
  ) {
    return save('POST', `${BASE}/${id}/password-reset`, cookie, {
      currentPassword: ADMIN_PW,
      newPassword: '97531',
      newPasswordConfirm: '97531',
      expected,
      ...extra,
    });
  }

  it('비밀번호를 바꾸고 필수 변경을 켜고 모든 세션을 끝내고 잠금을 푼다. 다시 로그인하면 필수 변경이다', async () => {
    const me = await admin();
    const s = await staff({ password: '1111' });
    await fx.session(s.id);
    await lockName(s.loginName);
    const res = await reset(me.cookie, s.id, expectedOf(s));
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');
    expect(await liveSessions(s.id)).toBe(0);
    expect((await fx.sessionRow(s.sessionId)).revoke_reason).toBe('password_reset');
    expect(await fx.throttle(s.loginName)).toMatchObject({
      failed_count: 0,
      lock_level: 0,
      locked_until: null,
    });
    expect((await row(s.id))?.must_change_password).toBe(true);
    expect(await permissionChanges(s.id)).toEqual([
      expect.objectContaining({ change: 'password_reset_by_admin', request_code: 'A21' }),
    ]);
    expect((await fx.accessLogs(s.id)).filter((l) => l['action'] === 'session_end')).toHaveLength(
      2,
    );

    const relogin = await login(s.loginName, '97531');
    expect(relogin.statusCode).toBe(200);
    expect(relogin.json<Summary>().setupStep).toBe('change_password');
  });

  it('그사이 관리자가 된 대상은 ACCOUNT_CHANGED로 거절하고 비밀번호와 세션을 유지한다(R4)', async () => {
    const me = await admin();
    const other = await admin();
    const before = await fx.q(
      'SELECT password_hash, must_change_password FROM staff_accounts WHERE id = $1',
      [other.id],
    );
    const res = await reset(me.cookie, other.id, expectedOf(other, 'staff'));
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('ACCOUNT_CHANGED');
    expect(errorOf(res).details).toMatchObject({ current: { id: other.id, role: 'admin' } });
    const after = await fx.q(
      'SELECT password_hash, must_change_password FROM staff_accounts WHERE id = $1',
      [other.id],
    );
    expect(after.rows).toEqual(before.rows);
    const sessions = await fx.q('SELECT revoked_at FROM sessions WHERE account_id = $1', [
      other.id,
    ]);
    expect(sessions.rows.length).toBeGreaterThan(0);
    expect(
      (sessions.rows as { revoked_at: Date | null }[]).every((row) => row.revoked_at === null),
    ).toBe(true);
  });

  it('관리자 계정과 자기 계정은 대상이 아니다(TARGET_NOT_STAFF)', async () => {
    const me = await admin();
    const other = await admin();
    const res = await reset(me.cookie, other.id, expectedOf(other, 'admin'));
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('TARGET_NOT_STAFF');
    const self = await reset(me.cookie, me.id, expectedOf(me, 'admin'));
    expect(self.statusCode).toBe(409);
    expect(errorOf(self).code).toBe('TARGET_NOT_STAFF');
  });

  it('중지 계정도 재설정할 수 있지만 그것만으로는 로그인할 수 없다', async () => {
    const me = await admin();
    const s = await staff({ status: 'suspended' });
    const res = await reset(me.cookie, s.id, expectedOf(s, 'staff', 'suspended'));
    expect(res.statusCode).toBe(204);
    const relogin = await login(s.loginName, '97531');
    expect(relogin.statusCode).toBe(403);
    expect(errorOf(relogin).code).toBe('ACCOUNT_SUSPENDED');
  });

  it('화면이 본 상태가 다르면 ACCOUNT_CHANGED다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await reset(me.cookie, s.id, { ...expectedOf(s), baseName: '옛이름' });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res).code).toBe('ACCOUNT_CHANGED');
  });

  it('수행 관리자의 비밀번호가 틀리면 PASSWORD_INCORRECT이고 바꾸지 않는다', async () => {
    const me = await admin();
    const s = await staff();
    const before = (await row(s.id))?.password_hash;
    const res = await reset(me.cookie, s.id, expectedOf(s), { currentPassword: '0000' });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).code).toBe('PASSWORD_INCORRECT');
    expect((await row(s.id))?.password_hash).toBe(before);
  });

  it('새 비밀번호 확인이 다르면 VALIDATION_FAILED(confirm_mismatch)다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await reset(me.cookie, s.id, expectedOf(s), { newPasswordConfirm: '97532' });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'newPasswordConfirm', reason: 'confirm_mismatch' }],
    });
  });

  it('같은 요청 번호로 비밀값만 다르게 다시 보내면 같은 요청으로 보고 처음 결과를 돌려준다(API 3절, BR-TE-05)', async () => {
    const me = await admin();
    const s = await staff();
    const key = randomUUID();
    const url = `${BASE}/${s.id}/password-reset`;
    const payload = {
      currentPassword: ADMIN_PW,
      newPassword: '97531',
      newPasswordConfirm: '97531',
      expected: expectedOf(s),
    };
    const first = await call('POST', url, { cookie: me.cookie, key, payload });
    expect(first.statusCode).toBe(204);
    const hashAfterFirst = (await row(s.id))?.password_hash;
    const again = await call('POST', url, {
      cookie: me.cookie,
      key,
      payload: { ...payload, newPassword: '11111', newPasswordConfirm: '11111' },
    });
    expect(again.statusCode).toBe(204);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect((await row(s.id))?.password_hash).toBe(hashAfterFirst);
    expect(await permissionChanges(s.id)).toHaveLength(1);
  });

  it('비밀번호를 응답, 요청 기록, 로그에 남기지 않는다(BR-TE-07, FS-09-07)', async () => {
    const me = await admin();
    const s = await staff();
    const key = randomUUID();
    logs.clear();
    const res = await call('POST', `${BASE}/${s.id}/password-reset`, {
      cookie: me.cookie,
      key,
      payload: {
        currentPassword: ADMIN_PW,
        newPassword: '86420864',
        newPasswordConfirm: '86420864',
        expected: expectedOf(s),
      },
    });
    expect(res.statusCode).toBe(204);
    expect(findSensitive((await fx.saveRequest(key))?.['result'], ['86420864', ADMIN_PW])).toEqual(
      [],
    );
    expect(findSecretsInText(logs.text(), ['86420864', ADMIN_PW])).toEqual([]);
  });
});

// ───────────────────────── A22 로그인 잠금 풀기 ─────────────────────────

describe('A22 로그인 잠금 풀기(인증·권한 설계 4절)', () => {
  it('지금 로그인 이름의 실패 수와 대기 단계를 0으로 돌린다. 바로 로그인할 수 있다', async () => {
    const me = await admin();
    const s = await staff({ password: '3333' });
    await lockName(s.loginName);
    const res = await call('POST', `${BASE}/${s.id}/unlock-login`, {
      cookie: me.cookie,
      key: randomUUID(),
    });
    expect(res.statusCode).toBe(204);
    expect(await fx.throttle(s.loginName)).toMatchObject({
      failed_count: 0,
      lock_level: 0,
      locked_until: null,
    });
    expect((await login(s.loginName, '3333')).statusCode).toBe(200);
    expect(await fx.accessLogs(me.id)).toEqual([
      expect.objectContaining({ action: 'update', request_code: 'A22', result: 'ok' }),
    ]);
  });

  it('잠금 기록이 없어도 204다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await call('POST', `${BASE}/${s.id}/unlock-login`, {
      cookie: me.cookie,
      key: randomUUID(),
    });
    expect(res.statusCode).toBe(204);
  });

  it('없는 계정이면 TARGET_DELETED(account)다', async () => {
    const me = await admin();
    const res = await call('POST', `${BASE}/${randomUUID()}/unlock-login`, {
      cookie: me.cookie,
      key: randomUUID(),
    });
    expect(res.statusCode).toBe(404);
    expect(errorOf(res)).toMatchObject({ code: 'TARGET_DELETED', details: { target: 'account' } });
  });

  it('입력이 없는 요청에 필드를 붙이면 unknown_field다', async () => {
    const me = await admin();
    const s = await staff();
    const res = await call('POST', `${BASE}/${s.id}/unlock-login`, {
      cookie: me.cookie,
      key: randomUUID(),
      payload: { force: true },
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).details).toEqual({ fields: [{ field: 'force', reason: 'unknown_field' }] });
  });
});

// ───────────────────────── BR-TE-10 계정 중지나 권한 해제와 저장이 동시에 ─────────────────────────

describe('BR-TE-10 계정 중지나 권한 해제와 저장이 동시에 들어옴(BR-DI-09)', () => {
  it('권한 해제가 커밋되기 전에 시작한 저장은 해제를 기다렸다가 ADMIN_REQUIRED로 거절되고 기록에 남는다', async () => {
    const x = await admin();
    const name = uniqueName('해제중');
    const id = randomUUID();
    const { res, waited } = await during(
      [
        { sql: 'SELECT 1 FROM staff_accounts WHERE id = $1 FOR UPDATE', params: [x.id] },
        { sql: `UPDATE staff_accounts SET role = 'staff' WHERE id = $1`, params: [x.id] },
      ],
      () =>
        call('POST', BASE, {
          cookie: x.cookie,
          key: randomUUID(),
          payload: { id, name, initialPassword: '2468', initialPasswordConfirm: '2468' },
        }),
    );
    expect(waited).toBe(true);
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('ADMIN_REQUIRED');
    expect(await row(id)).toBeUndefined();
    expect(await fx.accessLogs(x.id)).toEqual([
      expect.objectContaining({ request_code: 'A15', result: 'ADMIN_REQUIRED' }),
    ]);
  });

  it('중지가 커밋되기 전에 시작한 저장은 중지를 기다렸다가 SESSION_ENDED(account_suspended)로 거절된다', async () => {
    const x = await admin();
    const s = await staff();
    const { res, waited } = await during(
      [
        { sql: 'SELECT 1 FROM staff_accounts WHERE id = $1 FOR UPDATE', params: [x.id] },
        { sql: `UPDATE staff_accounts SET status = 'suspended' WHERE id = $1`, params: [x.id] },
      ],
      () =>
        save('PUT', `${BASE}/${s.id}/name`, x.cookie, {
          name: uniqueName('중지중'),
          expected: expectedOf(s),
        }),
    );
    expect(waited).toBe(true);
    expect(res.statusCode).toBe(401);
    expect(errorOf(res).details).toEqual({ reason: 'account_suspended' });
    expect((await row(s.id))?.base_name).toBe(s.baseName);
  });

  it('진행 중인 저장(내 계정 행 FOR KEY SHARE)이 있으면 중지는 그 저장이 끝날 때까지 기다린 뒤 처리된다', async () => {
    const me = await admin();
    const s = await staff();
    const { res, waited } = await during(
      [{ sql: 'SELECT 1 FROM staff_accounts WHERE id = $1 FOR KEY SHARE', params: [s.id] }],
      () => save('POST', `${BASE}/${s.id}/suspend`, me.cookie, { expected: expectedOf(s) }),
    );
    expect(waited).toBe(true);
    expect(res.statusCode).toBe(200);
    expect((await row(s.id))?.status).toBe('suspended');
  });

  it('권한 해제와 대상 관리자의 저장이 실제로 겹쳐도 해제 뒤의 저장은 들어가지 않는다', async () => {
    const me = await admin();
    const x = await admin();
    const id = randomUUID();
    const [revoke, create] = await Promise.all([
      save('POST', `${BASE}/${x.id}/revoke-admin`, me.cookie, {
        currentPassword: ADMIN_PW,
        expected: expectedOf(x, 'admin'),
      }),
      call('POST', BASE, {
        cookie: x.cookie,
        key: randomUUID(),
        payload: {
          id,
          name: uniqueName('겹친저장'),
          initialPassword: '2468',
          initialPasswordConfirm: '2468',
        },
      }),
    ]);
    expect(revoke.statusCode).toBe(200);
    if (create.statusCode === 201) {
      adoptCreated(create);
      // 저장이 해제보다 먼저 커밋됐습니다. 만든 행의 저장 시각이 해제 기록보다 이릅니다.
      const order = await fx.q(
        `SELECT (a.created_at <= p.occurred_at) AS before
           FROM staff_accounts a, permission_changes p
          WHERE a.id = $1 AND p.target_id = $2 AND p.change = 'role_revoked_admin'`,
        [id, x.id],
      );
      expect(order.rows[0]).toEqual({ before: true });
    } else {
      expect(create.statusCode).toBe(403);
      expect(errorOf(create).code).toBe('ADMIN_REQUIRED');
      expect(await row(id)).toBeUndefined();
    }
  });
});

// ───────────────────────── BR-TE-11 두 관리자가 서로를 동시에 해제 ─────────────────────────

describe('BR-TE-11 두 관리자가 서로를 동시에 해제하거나 중지함(BR-DI-10)', () => {
  let restore: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await restore?.();
    restore = undefined;
  });

  it('서로를 동시에 해제해도 관리자가 0명이 되지 않는다', async () => {
    const a = await admin();
    const b = await admin();
    restore = await onlyTheseAdmins([a.id, b.id]);
    const results = await Promise.all([
      save('POST', `${BASE}/${b.id}/revoke-admin`, a.cookie, {
        currentPassword: ADMIN_PW,
        expected: expectedOf(b, 'admin'),
      }),
      save('POST', `${BASE}/${a.id}/revoke-admin`, b.cookie, {
        currentPassword: ADMIN_PW,
        expected: expectedOf(a, 'admin'),
      }),
    ]);
    const ok = results.filter((r) => r.statusCode === 200);
    expect(ok).toHaveLength(1);
    const failed = results.find((r) => r.statusCode !== 200);
    expect(['ADMIN_REQUIRED', 'LAST_ADMIN']).toContain(failed ? errorOf(failed).code : '');
    expect(await usableAdmins([a.id, b.id])).toBe(1);
  });

  it('서로를 동시에 중지해도 관리자가 0명이 되지 않는다', async () => {
    const a = await admin();
    const b = await admin();
    restore = await onlyTheseAdmins([a.id, b.id]);
    const results = await Promise.all([
      save('POST', `${BASE}/${b.id}/suspend`, a.cookie, { expected: expectedOf(b, 'admin') }),
      save('POST', `${BASE}/${a.id}/suspend`, b.cookie, { expected: expectedOf(a, 'admin') }),
    ]);
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(await usableAdmins([a.id, b.id])).toBe(1);
  });

  it('한 명은 해제하고 한 명은 중지해도 관리자가 0명이 되지 않는다', async () => {
    const a = await admin();
    const b = await admin();
    restore = await onlyTheseAdmins([a.id, b.id]);
    const results = await Promise.all([
      save('POST', `${BASE}/${b.id}/revoke-admin`, a.cookie, {
        currentPassword: ADMIN_PW,
        expected: expectedOf(b, 'admin'),
      }),
      save('POST', `${BASE}/${a.id}/suspend`, b.cookie, { expected: expectedOf(a, 'admin') }),
    ]);
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(await usableAdmins([a.id, b.id])).toBe(1);
  });
});
