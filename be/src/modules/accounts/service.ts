// 최초 설정과 로그인, 내 계정(계정·인증·관리자 API A1~A5, A23).
// 근거: 인증·권한 설계 2~4절과 8절, API 공통 규칙 15절(접속기록), 사람과 사건 데이터 2절, 5-1절, 5-5절,
// 2026-11-11 사용자 결정 R5(최초 설정의 공통 항목), D2(session_end 기록).
import { randomBytes } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { writeAccessLog, type ClientInfo } from '../../lib/access-log.js';
import { hashToken } from '../../lib/crypto.js';
import { sqlState } from '../../lib/db-errors.js';
import { AppError } from '../../lib/errors.js';
import type { MailOutbox } from '../../lib/mail.js';
import type { PasswordHasher } from '../../lib/password.js';
import type { AuthKit } from './auth-kit.js';
import { formatKst } from '../../lib/save-info.js';
import { runTx } from '../../lib/tx.js';
import type { LoginIpLimiter } from './ip-limit.js';
import { loginNameKey, normalizeBaseName } from './names.js';
import {
  countLoginAttempt,
  findLoginAccount,
  findMe,
  findSessionByTokenHash,
  insertFirstAdmin,
  insertPermissionChange,
  insertSession,
  isInstalled,
  lockAccountForShare,
  lockLoginName,
  lockedSeconds,
  markRecoveryNoticeSeen,
  resetLoginFailures,
  revokeSession,
  type LoginAccount,
} from './repo.js';
import type {
  AccountSummaryBody,
  LoginBodyType,
  MeResponseBody,
  SetupBodyType,
} from './schemas.js';

/** 기본 날짜 공통 항목의 이름(S-51 시안 "기본 날짜 항목", 2026-11-12 8.2.1 준비도에서 확인). */
export const DEFAULT_DATE_ITEM_NAME = '작성 날짜';

/** 이 수에 이른 시도가 틀리면 잠급니다. 넘은 시도는 비밀번호를 확인하지 않고 잠금으로 답합니다(B6). */
export const MAX_FAILURES = 5;
/** 첫 잠금의 대기(15분). 넘은 시도가 아직 잠금이 걸리기 전에 들어오면 이 값으로 답합니다. */
const FIRST_LOCK_SECONDS = 15 * 60;

export interface AccountDeps {
  prisma: PrismaClient;
  passwords: PasswordHasher;
  ipLimiter: LoginIpLimiter;
  log: FastifyBaseLogger;
  /** 인증 메일 발송(8.2.2) */
  mail: MailOutbox;
  /** 인증번호와 링크 도구, 발송 상한(8.2.2) */
  kit: AuthKit;
}

/** 라우트가 Prisma를 직접 만지지 않도록 서비스에서 꺼냅니다(BR-ST-01). */
export function accountDeps(
  app: {
    prisma: PrismaClient;
    passwords: PasswordHasher;
    loginIpLimiter: LoginIpLimiter;
    mail: MailOutbox;
    authKit: AuthKit;
  },
  log: FastifyBaseLogger,
): AccountDeps {
  return {
    prisma: app.prisma,
    passwords: app.passwords,
    ipLimiter: app.loginIpLimiter,
    log,
    mail: app.mail,
    kit: app.authKit,
  };
}

export interface NewSession {
  account: AccountSummaryBody;
  /** 쿠키로 보낼 세션 값. DB에는 해시만 둡니다(인증·권한 설계 3절). */
  token: string;
}

type Step = AccountSummaryBody['setupStep'];

/** 업무 진입 전 단계(인증·권한 설계 3절). 둘 다 남았으면 비밀번호 변경을 먼저 합니다. */
export function setupStepOf(a: {
  mustChangePassword: boolean;
  role: string;
  emailVerified: boolean;
}): Step {
  if (a.mustChangePassword) return 'change_password';
  if (a.role === 'admin' && !a.emailVerified) return 'verify_email';
  return null;
}

export function summaryOf(a: {
  id: string;
  loginName: string;
  baseName: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  emailVerified: boolean;
}): AccountSummaryBody {
  return {
    id: a.id,
    loginName: a.loginName,
    baseName: a.baseName,
    role: a.role === 'admin' ? 'admin' : 'staff',
    status: a.status === 'suspended' ? 'suspended' : 'active',
    setupStep: setupStepOf(a),
  };
}

function newToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function isUniqueViolation(err: unknown): boolean {
  if (sqlState(err) === '23505') return true;
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export function invalid(field: string, reason: string): AppError {
  return new AppError('VALIDATION_FAILED', { fields: [{ field, reason }] });
}

// ───────────────────────── A1, A2 ─────────────────────────

export async function setupStatus(deps: AccountDeps): Promise<{ installed: boolean }> {
  return { installed: await isInstalled(deps.prisma) };
}

/**
 * A2 최초 관리자 만들기. 한 트랜잭션에서 관리자, 최초 설정 기록, 공통 항목 목록 행, 기본 날짜 항목,
 * 권한 변경 기록(account_created), 세션, login 접속기록을 넣습니다.
 * 동시에 두 명이 보내면 최초 설정 기록(행 하나만 허용)이나 로그인 이름 중복 금지에 걸려 하나만 성공합니다(8절).
 */
export async function setupFirstAdmin(
  deps: AccountDeps,
  body: SetupBodyType,
  client: ClientInfo,
): Promise<NewSession> {
  const baseName = normalizeBaseName(body.name);
  if (baseName.length === 0) throw invalid('name', 'required');
  if (baseName.length > 50) throw invalid('name', 'too_long');
  if (body.passwordConfirm !== body.password) throw invalid('passwordConfirm', 'confirm_mismatch');
  const loginName = loginNameKey(baseName);
  if (await isInstalled(deps.prisma)) throw new AppError('ALREADY_INSTALLED');

  // 해시는 느리므로 트랜잭션 밖에서 만듭니다(트랜잭션 한도 5초).
  const passwordHash = await deps.passwords.hash(body.password);
  const session = newToken();
  const id = body.id.toLowerCase();
  try {
    await runTx(
      deps.prisma,
      async (tx) => {
        if (await isInstalled(tx)) throw new AppError('ALREADY_INSTALLED');
        await insertFirstAdmin(
          tx,
          { id, baseName, loginName, passwordHash },
          DEFAULT_DATE_ITEM_NAME,
        );
        await insertPermissionChange(tx, {
          actorId: id,
          actorName: loginName,
          targetId: id,
          targetName: loginName,
          change: 'account_created',
          requestCode: 'A2',
          clientIp: client.ip,
        });
        await insertSession(tx, id, session.hash);
        await writeAccessLog(tx, client, {
          accountId: id,
          accountName: loginName,
          action: 'login',
          requestCode: 'A2',
          result: 'ok',
        });
      },
      { log: deps.log },
    );
  } catch (err) {
    // 다른 요청이 먼저 설정을 마쳤으면 중복 금지에 걸립니다. 그때만 ALREADY_INSTALLED입니다.
    if (isUniqueViolation(err) && (await isInstalled(deps.prisma))) {
      throw new AppError('ALREADY_INSTALLED');
    }
    throw err;
  }
  return {
    token: session.token,
    account: summaryOf({
      id,
      loginName,
      baseName,
      role: 'admin',
      status: 'active',
      mustChangePassword: false,
      emailVerified: false,
    }),
  };
}

// ───────────────────────── A3 로그인 ─────────────────────────

/**
 * A3 로그인(인증·권한 설계 2절과 4절의 순서).
 * 접속 주소 제한 → 최초 설정 확인 → 이름 정리 → 시도를 먼저 셈 → 비밀번호 확인(없는 이름은 가짜 확인)
 * → 맞으면 실패 수 초기화, 중지 계정이면 ACCOUNT_SUSPENDED, 아니면 새 세션.
 * 실패는 결과에 오류 코드를 넣어 login_failed로 남깁니다(API 15절).
 */
export async function login(
  deps: AccountDeps,
  body: LoginBodyType,
  client: ClientInfo,
): Promise<NewSession> {
  const blocked = deps.ipLimiter.blockedFor(client.ip);
  if (blocked !== undefined) {
    // 막힌 동안의 요청은 처음 한 번만 접속기록에 남깁니다. 요청을 쏟아부어 2년 보관 표를 키우지 못하게
    // 하기 위해서입니다(2026-11-14 사용자 결정, 검토 R5). 막힌 요청 수는 서버 로그에 남깁니다(주소는 남기지 않음).
    const hits = deps.ipLimiter.noteBlocked(client.ip);
    if (hits === 1) await logFailure(deps, client, undefined, 'RATE_LIMITED');
    if (hits === 1 || hits % 1000 === 0) {
      deps.log.warn({ errorCode: 'RATE_LIMITED', blockedRequests: hits }, '접속 주소 제한 중');
    }
    throw new AppError('RATE_LIMITED', { retryAfterSeconds: blocked });
  }
  if (!(await isInstalled(deps.prisma))) throw new AppError('INSTALL_REQUIRED');

  const nameKey = loginNameKey(body.loginName);
  const account = await findLoginAccount(deps.prisma, nameKey);
  const count = await countLoginAttempt(deps.prisma, nameKey);

  if (count === undefined || count > MAX_FAILURES) {
    // 잠겼거나, 동시에 들어온 시도가 한도를 넘었습니다. 비밀번호를 확인하지 않습니다(B6).
    // 넘은 시도는 잠금을 걸지 않고 답만 합니다. 잠금은 5번째 시도가 틀렸을 때만 겁니다. 그래야 같은 때
    // 맞는 비밀번호로 로그인한 본인이 남의 시도 때문에 잠기지 않습니다(2026-11-14 사용자 결정, 검토 R2).
    const seconds = await lockedSeconds(deps.prisma, nameKey);
    return lockedFailure(deps, client, account, seconds > 0 ? seconds : FIRST_LOCK_SECONDS);
  }

  const ok = account
    ? await deps.passwords.verify(account.passwordHash, body.password)
    : await deps.passwords.verifyDummy(body.password);

  if (!ok || !account) {
    if (count >= MAX_FAILURES) {
      return lockedFailure(deps, client, account, await lockLoginName(deps.prisma, nameKey));
    }
    deps.ipLimiter.recordFailure(client.ip);
    await logFailure(deps, client, account, 'LOGIN_FAILED');
    throw new AppError('LOGIN_FAILED');
  }

  await resetLoginFailures(deps.prisma, nameKey);
  if (account.status !== 'active') {
    await logFailure(deps, client, account, 'ACCOUNT_SUSPENDED');
    throw new AppError('ACCOUNT_SUSPENDED');
  }

  // 계정 행을 FOR SHARE로 잠근 뒤 확인한 값과 같을 때만 세션을 넣습니다(2026-11-14 사용자 결정, 검토 R1).
  // 그사이 비밀번호가 바뀌었으면 예전 비밀번호로는 로그인하지 않고, 중지됐으면 ACCOUNT_SUSPENDED입니다.
  const session = newToken();
  const outcome = await runTx(
    deps.prisma,
    async (tx): Promise<LoginAccount | 'LOGIN_FAILED' | 'ACCOUNT_SUSPENDED'> => {
      const now = await lockAccountForShare(tx, account.id);
      if (!now || now.passwordHash !== account.passwordHash) return 'LOGIN_FAILED';
      if (now.status !== 'active') return 'ACCOUNT_SUSPENDED';
      await insertSession(tx, now.id, session.hash);
      await writeAccessLog(tx, client, {
        accountId: now.id,
        accountName: now.loginName,
        action: 'login',
        requestCode: 'A3',
        result: 'ok',
      });
      return now;
    },
    { log: deps.log },
  );
  if (typeof outcome === 'string') {
    await logFailure(deps, client, account, outcome);
    throw new AppError(outcome);
  }
  return { token: session.token, account: summaryOf(outcome) };
}

async function lockedFailure(
  deps: AccountDeps,
  client: ClientInfo,
  account: { id: string; loginName: string } | undefined,
  seconds: number,
): Promise<never> {
  deps.ipLimiter.recordFailure(client.ip);
  await logFailure(deps, client, account, 'LOGIN_LOCKED');
  throw new AppError('LOGIN_LOCKED', { retryAfterSeconds: Math.max(seconds, 1) });
}

/**
 * 로그인 실패 기록. 입력한 이름이 있는 계정과 맞을 때만 계정과 그 이름을 넣고, 아니면 비웁니다.
 * 이름 칸에 비밀번호를 잘못 넣은 경우 그 값이 기록에 남지 않게 하기 위해서입니다(5-4절 L5).
 */
async function logFailure(
  deps: AccountDeps,
  client: ClientInfo,
  account: { id: string; loginName: string } | undefined,
  result: string,
): Promise<void> {
  await writeAccessLog(deps.prisma, client, {
    accountId: account?.id ?? null,
    accountName: account?.loginName ?? null,
    action: 'login_failed',
    requestCode: 'A3',
    result,
  });
}

// ───────────────────────── A4 로그아웃 ─────────────────────────

/** A4. 살아 있는 세션이면 끝내고 logout을 남깁니다. 이미 끝났거나 없으면 아무것도 하지 않습니다. */
export async function logout(
  deps: AccountDeps,
  token: string | undefined,
  client: ClientInfo,
): Promise<void> {
  if (!token) return;
  const found = await findSessionByTokenHash(deps.prisma, hashToken(token));
  if (!found || found.revokeReason !== null) return;
  // 시간이 지나 이미 끝난 세션은 로그아웃이 아니라 시간 만료로 끝냅니다(API 15절, 검토 R3).
  const expired = found.expired ? 'max_age' : found.idle ? 'idle_timeout' : undefined;
  if (expired) {
    await endSession(deps.prisma, deps.log, found, expired, client);
    return;
  }
  await runTx(
    deps.prisma,
    async (tx) => {
      if (!(await revokeSession(tx, found.sessionId, 'logout'))) return;
      await writeAccessLog(tx, client, {
        accountId: found.accountId,
        accountName: found.loginName,
        action: 'logout',
        requestCode: 'A4',
        result: 'ok',
      });
    },
    { log: deps.log },
  );
}

/**
 * 세션 검사 ①②가 세션을 끝낼 때 부릅니다. 서버가 처음 알아챈 때만 session_end를 남깁니다(API 15절, D2).
 * 화면 요청이 아닌 일이라 요청 번호는 SYSTEM입니다.
 */
export async function endSession(
  prisma: PrismaClient,
  log: FastifyBaseLogger,
  session: { sessionId: string; accountId: string; loginName: string },
  reason: string,
  client: ClientInfo,
): Promise<void> {
  await runTx(
    prisma,
    async (tx) => {
      if (!(await revokeSession(tx, session.sessionId, reason))) return;
      await writeAccessLog(tx, client, {
        accountId: session.accountId,
        accountName: session.loginName,
        action: 'session_end',
        requestCode: 'SYSTEM',
        result: 'ok',
      });
    },
    { log },
  );
}

// ───────────────────────── A5, A23 ─────────────────────────

export async function me(deps: AccountDeps, accountId: string): Promise<MeResponseBody> {
  const row = await findMe(deps.prisma, accountId);
  // 세션 검사를 통과한 계정이므로 행이 있습니다. 없으면 그사이 지워진 것이라 세션을 끝난 것으로 봅니다.
  if (!row) throw new AppError('SESSION_ENDED');
  const notice =
    row.recoveredAt && row.restoredTo
      ? { restoredTo: formatKst(row.restoredTo), recoveredAt: formatKst(row.recoveredAt) }
      : null;
  return {
    ...summaryOf(row),
    recoveryEmail: row.role === 'admin' ? row.recoveryEmail : null,
    recoveryNotice: notice,
  };
}

export async function recoveryNoticeSeen(deps: AccountDeps, accountId: string): Promise<void> {
  await markRecoveryNoticeSeen(deps.prisma, accountId);
}
