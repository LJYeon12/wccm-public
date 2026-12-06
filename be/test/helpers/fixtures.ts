// 세션과 요청 번호 시험의 자료 준비. 로그인 요청(A3)은 8.2이므로 세션을 DB에 직접 넣습니다(8.1.2 계획).
// 앱이 따로 연결을 열어 커밋하므로 되돌리기 대신 시험이 만든 행을 끝에 지웁니다.
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import type { InjectOptions } from 'fastify';
import { SESSION_COOKIE } from '../../src/plugins/session.js';
import { hashToken } from '../../src/lib/crypto.js';
import { createPasswordHasher } from '../../src/lib/password.js';
import { testDatabaseUrl } from './db.js';

export const TEST_ORIGIN = 'https://wccm.test';
export const TEST_MIN_APP_VERSION = '1.2.0';
export const TEST_APP_VERSION = '1.2.0';
/** 시험을 돌릴 때마다 새로 만드는 비밀번호 키(pepper). 파일에 키를 두지 않습니다(BR-SE-08). */
export const TEST_PEPPER = randomBytes(32).toString('base64url');
/** 인증번호 HMAC 키. 비밀번호 키와 따로 둡니다(인증·권한 설계 10절). */
export const TEST_CODE_KEY = randomBytes(32).toString('base64url');
export const TEST_RRN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
export const TEST_RRN_COMPARISON_KEY = randomBytes(32).toString('base64');

export function testEnv(level: 'fatal' | 'info' = 'fatal') {
  return {
    LOG_LEVEL: level,
    TRUST_PROXY: '',
    APP_ORIGIN: TEST_ORIGIN,
    MIN_APP_VERSION: TEST_MIN_APP_VERSION,
    PASSWORD_PEPPER: TEST_PEPPER,
    VERIFICATION_CODE_KEY: TEST_CODE_KEY,
    RRN_ENCRYPTION_KEY: TEST_RRN_ENCRYPTION_KEY,
    RRN_COMPARISON_KEY: TEST_RRN_COMPARISON_KEY,
  };
}

const passwords = createPasswordHasher(TEST_PEPPER);

export interface AccountOptions {
  role?: 'staff' | 'admin';
  status?: 'active' | 'suspended';
  mustChangePassword?: boolean;
  /** 관리자의 복구 이메일 첫 인증을 마쳤는지. 기본은 마침. */
  emailVerified?: boolean;
  /** 로그인 시험용 비밀번호. 없으면 로그인할 수 없는 해시를 둡니다. */
  password?: string;
  /** 기본 이름. 없으면 시험용 이름을 만듭니다. 로그인 이름은 이 값에 (1)을 붙입니다. */
  baseName?: string;
  /** 계정을 만든 시각을 지금보다 몇 초 앞으로 둘지(복구 안내 시험) */
  createdAgoSec?: number;
  /** 관리자의 복구 이메일. 없으면 `<id>@example.com`입니다. null이면 비웁니다. */
  recoveryEmail?: string | null;
}

export interface SessionOptions {
  /** 마지막 사용 시각을 지금보다 몇 초 앞으로 둘지 */
  lastSeenAgoSec?: number;
  /** 만료 시각까지 남은 초. 음수이면 이미 지남 */
  expiresInSec?: number;
  revokeReason?: string;
  /** 비밀번호를 마지막으로 확인한 시각을 지금보다 몇 초 앞으로 둘지(5분 규칙 시험) */
  passwordVerifiedAgoSec?: number;
}

/** 시험 하나가 만든 계정, 세션, 요청 기록을 모아 두었다가 지웁니다. */
export class Fixtures {
  readonly client: pg.Client;
  private readonly accounts: string[] = [];
  private readonly recoveryEvents: string[] = [];
  private readonly throttleNames: string[] = [];
  private installationTouched = false;

  constructor() {
    this.client = new pg.Client({ connectionString: testDatabaseUrl() });
  }

  async connect(): Promise<void> {
    await this.client.connect();
  }

  q(sql: string, params?: unknown[]): Promise<pg.QueryResult> {
    return this.client.query(sql, params);
  }

  async account(
    opts: AccountOptions = {},
  ): Promise<{ id: string; loginName: string; baseName: string }> {
    const id = randomUUID();
    const baseName = opts.baseName ?? `시험${id.slice(0, 8)}`;
    const loginName = `${baseName}(1)`;
    const role = opts.role ?? 'staff';
    const verified = opts.emailVerified ?? true;
    // 인증한 주소만 계정 표에 둡니다(DB 02 1절). 인증 전 관리자는 주소가 없습니다.
    const email =
      opts.recoveryEmail !== undefined
        ? opts.recoveryEmail
        : role === 'admin' && verified
          ? `${id}@example.com`
          : null;
    const hash = opts.password === undefined ? 'hash' : await passwords.hash(opts.password);
    await this.q(
      `INSERT INTO staff_accounts (id, base_name, login_name, password_hash, must_change_password,
         role, status, recovery_email, recovery_email_verified_at, password_changed_at,
         created_by, created_at, last_saved_by, last_saved_by_name, last_saved_at)
       VALUES ($1, $8, $2, $9, $3, $4, $5, $6, $7, now(), $1, now() - make_interval(secs => $10),
         $1, '시험', now())`,
      [
        id,
        loginName,
        opts.mustChangePassword ?? false,
        role,
        opts.status ?? 'active',
        email,
        email !== null ? new Date() : null,
        baseName,
        hash,
        opts.createdAgoSec ?? 0,
      ],
    );
    this.accounts.push(id);
    this.throttleNames.push(loginName);
    return { id, loginName, baseName };
  }

  /** 앱이 만든 계정(최초 설정 등)을 끝에 지우도록 적어 둡니다. */
  adopt(accountId: string, loginName?: string): void {
    if (!this.accounts.includes(accountId)) this.accounts.push(accountId);
    if (loginName) this.throttleNames.push(loginName);
  }

  /** 시험이 쓴 로그인 이름(없는 이름 포함)의 시도 기록을 끝에 지우도록 적어 둡니다. */
  trackLoginName(name: string): void {
    this.throttleNames.push(name);
  }

  /** 최초 설정 기록, 공통 항목 목록 행, 기본 날짜 항목을 지웁니다. A1, A2 시험의 준비입니다. */
  async clearInstallation(): Promise<void> {
    this.installationTouched = true;
    await this.q('DELETE FROM installation');
    await this.q(`DELETE FROM common_items WHERE kind = 'date'`);
    await this.q('DELETE FROM common_item_list');
  }

  /** 최초 설정을 마친 상태로 둡니다. 로그인(A3) 시험의 준비입니다. */
  async ensureInstalled(): Promise<void> {
    const res = await this.q('SELECT 1 FROM installation');
    if (res.rowCount && res.rowCount > 0) return;
    const { id } = await this.account({ role: 'admin' });
    this.installationTouched = true;
    await this.q(
      'INSERT INTO installation (id, initialized_at, first_admin_id) VALUES (true, now(), $1)',
      [id],
    );
  }

  /** 계정의 접속기록(오래된 것부터) */
  async accessLogs(accountId: string): Promise<Record<string, unknown>[]> {
    const res = await this.q(
      `SELECT account_id, account_name, host(client_ip) AS client_ip, app_version, action,
              request_code, result, patient_ids
         FROM access_logs WHERE account_id = $1 ORDER BY id`,
      [accountId],
    );
    return res.rows as Record<string, unknown>[];
  }

  /** 계정이 없는 로그인 실패 기록(id가 since보다 큰 것) */
  async anonymousFailures(since: bigint): Promise<Record<string, unknown>[]> {
    const res = await this.q(
      `SELECT account_id, account_name, action, request_code, result
         FROM access_logs WHERE account_id IS NULL AND id > $1 ORDER BY id`,
      [since.toString()],
    );
    return res.rows as Record<string, unknown>[];
  }

  async lastAccessLogId(): Promise<bigint> {
    const res = await this.q('SELECT coalesce(max(id), 0)::text AS id FROM access_logs');
    return BigInt((res.rows[0] as { id: string }).id);
  }

  async throttle(
    name: string,
  ): Promise<{ failed_count: number; locked_until: Date | null; lock_level: number } | undefined> {
    const res = await this.q(
      'SELECT failed_count, locked_until, lock_level FROM login_throttles WHERE name_key = $1',
      [name],
    );
    return res.rows[0] as
      { failed_count: number; locked_until: Date | null; lock_level: number } | undefined;
  }

  /** 세션 행을 넣고 쿠키 머리글 값을 돌려줍니다. */
  async session(
    accountId: string,
    opts: SessionOptions = {},
  ): Promise<{ id: string; cookie: string }> {
    const token = randomBytes(32).toString('base64url');
    const id = randomUUID();
    const revoked = opts.revokeReason !== undefined;
    await this.q(
      `INSERT INTO sessions (id, token_hash, account_id, last_seen_at, expires_at, password_verified_at,
         revoked_at, revoke_reason)
       VALUES ($1, $2, $3, now() - make_interval(secs => $4), now() + make_interval(secs => $5),
         now() - make_interval(secs => $8), $6, $7)`,
      [
        id,
        hashToken(token),
        accountId,
        opts.lastSeenAgoSec ?? 0,
        opts.expiresInSec ?? 12 * 3600,
        revoked ? new Date() : null,
        opts.revokeReason ?? null,
        opts.passwordVerifiedAgoSec ?? 0,
      ],
    );
    return { id, cookie: `${SESSION_COOKIE}=${token}` };
  }

  /** 쿠키는 있지만 DB에 행이 없는 세션(DB 시점 복구 뒤 같은 경우) */
  unknownCookie(): string {
    return `${SESSION_COOKIE}=${randomBytes(32).toString('base64url')}`;
  }

  async recoveryEvent(hoursAgo: number): Promise<void> {
    const id = randomUUID();
    await this.q(
      `INSERT INTO recovery_events (id, recovered_at, restored_to)
       VALUES ($1, now() - make_interval(hours => $2), now() - make_interval(hours => $2 + 1))`,
      [id, hoursAgo],
    );
    this.recoveryEvents.push(id);
  }

  async sessionRow(
    id: string,
  ): Promise<{ last_seen_at: Date; revoked_at: Date | null; revoke_reason: string | null }> {
    const res = await this.q(
      'SELECT last_seen_at, revoked_at, revoke_reason FROM sessions WHERE id = $1',
      [id],
    );
    return res.rows[0] as {
      last_seen_at: Date;
      revoked_at: Date | null;
      revoke_reason: string | null;
    };
  }

  async saveRequest(requestId: string): Promise<Record<string, unknown> | undefined> {
    const res = await this.q('SELECT * FROM save_requests WHERE request_id = $1', [requestId]);
    return res.rows[0] as Record<string, unknown> | undefined;
  }

  /** 시험 저장 경로가 실제로 쓴 횟수. 요청 번호를 deleted_ids 행 번호로 씁니다. */
  async writes(requestId: string): Promise<number> {
    const res = await this.q('SELECT count(*)::int AS n FROM deleted_ids WHERE id = $1', [
      requestId,
    ]);
    return (res.rows[0] as { n: number }).n;
  }

  async cleanup(): Promise<void> {
    if (this.installationTouched) await this.clearInstallation();
    if (this.throttleNames.length > 0) {
      await this.q('DELETE FROM login_throttles WHERE name_key = ANY($1::text[])', [
        this.throttleNames,
      ]);
    }
    if (this.accounts.length > 0) {
      await this.q('DELETE FROM access_logs WHERE account_id = ANY($1::uuid[])', [this.accounts]);
      await this.q('DELETE FROM permission_changes WHERE target_id = ANY($1::uuid[])', [
        this.accounts,
      ]);
      await this.q(
        `DELETE FROM deleted_ids WHERE id IN (SELECT request_id FROM save_requests WHERE account_id = ANY($1::uuid[]))`,
        [this.accounts],
      );
      await this.q('DELETE FROM save_requests WHERE account_id = ANY($1::uuid[])', [this.accounts]);
      await this.q('DELETE FROM sessions WHERE account_id = ANY($1::uuid[])', [this.accounts]);
      for (const table of ['email_verifications', 'password_reset_tokens', 'auth_mail_sends']) {
        await this.q(`DELETE FROM ${table} WHERE account_id = ANY($1::uuid[])`, [this.accounts]);
      }
      await this.q('DELETE FROM staff_accounts WHERE id = ANY($1::uuid[])', [this.accounts]);
    }
    if (this.recoveryEvents.length > 0) {
      await this.q('DELETE FROM recovery_events WHERE id = ANY($1::uuid[])', [this.recoveryEvents]);
    }
    await this.client.end();
  }
}

/** 앱이 보내는 공통 머리글(API 2절). 자료를 바꾸는 요청에는 X-Wccm-Client와 Origin을 더합니다. */
export function appHeaders(
  method: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const base: Record<string, string> = { 'x-wccm-app-version': TEST_APP_VERSION };
  if (method !== 'GET') {
    base['x-wccm-client'] = 'app';
    base['origin'] = TEST_ORIGIN;
  }
  return { ...base, ...extra };
}

export function appRequest(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  opts: { cookie?: string; key?: string; payload?: unknown; headers?: Record<string, string> } = {},
): InjectOptions {
  const headers = appHeaders(method, opts.headers);
  if (opts.cookie) headers['cookie'] = opts.cookie;
  if (opts.key) headers['idempotency-key'] = opts.key;
  return {
    method,
    url,
    headers,
    ...(opts.payload !== undefined ? { payload: opts.payload as Record<string, unknown> } : {}),
  };
}

export interface ErrorBody {
  error: { code: string; message: string; traceId: string; details: Record<string, unknown> };
}
