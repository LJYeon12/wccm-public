// 모든 /api/ 요청의 공통 검사(BR-ST-04). 순서: 앱 버전 → CSRF → 세션 ① → 계정 상태 ② → 업무 진입 관문 ③
// → 역할 ④. 역할은 경로 config의 adminOnly로 표시하고 이 훅에서 봅니다. onRequest는 본문 해석과 입력 검사보다
// 앞서므로 API 8절의 "역할 → 입력 형식" 순서가 지켜집니다(2026-11-12 사용자 결정, 8.1 통합 검토 B-R1).
// 근거: 인증·권한 설계 3절과 6절, API 공통 규칙 2절, 설치형 앱 구조와 배포의 "쿠키와 CSRF 막기"와
// "버전과 호환 규칙", 2026-11-11 사용자 결정 D1(세 공통 검사를 같은 훅에), D4(쿠키 이름 제안).
//
// 공통 검사는 /api/ 아래 경로에만 겁니다. 제품 경로는 모두 /api/v1/ 아래에 두며 시험이 지킵니다.
// 세션을 끝낼 때 서버가 처음 알아챈 경우 session_end 접속기록을 남깁니다(D2, ROOT8.2.1).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import {
  clientOf,
  writeAccessLog,
  type AccessAction,
  type AccessLogEntry,
} from '../lib/access-log.js';
import { hashToken } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import {
  findSessionByTokenHash,
  hasRecentRecovery,
  touchSession,
} from '../modules/accounts/repo.js';
import { endSession } from '../modules/accounts/service.js';

/** 세션 쿠키 이름(제안, D4). HttpOnly, Secure, SameSite=Strict, Path=/로 보냅니다(8.2 로그인). */
export const SESSION_COOKIE = '__Host-wccm_sid';

export type SetupStep = 'change_password' | 'verify_email';
export type Role = 'staff' | 'admin';

export interface SessionAccount {
  id: string;
  sessionId: string;
  loginName: string;
  role: Role;
}

declare module 'fastify' {
  interface FastifyContextConfig {
    /** 로그인 없이 부르는 요청(최초 설정, 로그인, 비밀번호 찾기 등). 앱 버전과 CSRF 검사는 그대로 합니다. */
    public?: boolean;
    /** 업무 진입 전 단계에서도 허용하는 단계(인증·권한 3절 표). */
    setupSteps?: readonly SetupStep[];
    /** 미사용 30분 판단의 last_seen_at을 고치지 않음(A5 계정 상태 확인). */
    keepIdle?: boolean;
    /** 앱 버전 머리글 없이 받는 요청(A12, A13). 머리글이 있으면 최소 버전과 비교합니다. */
    allowNoAppVersion?: boolean;
    /** 관리자 전용 요청(④). 저장 요청은 트랜잭션 안에서 락 뒤에 다시 확인합니다(⑤, BR-DI-02). */
    adminOnly?: boolean;
    /**
     * 요청 번호(예: A14). 권한 없음을 접속기록에 남길 때 씁니다(API 15절 "실패한 요청", 8.2.2 검토 R8).
     * adminOnly 경로는 반드시 둡니다.
     */
    requestCode?: string;
    /** 권한 없음 기록의 수행업무. 없으면 GET은 view, 그 밖은 update입니다. */
    accessAction?: AccessAction;
    /**
     * 권한 없음 기록의 처리한 정보주체(API 15절 표: 대상 환자, 사건). 경로 값 등으로 구합니다.
     * 구하지 못하거나 1초를 넘으면 대상 없이 남기고 서버 로그에 남깁니다(2026-11-15 lane d 검토 R1).
     * 오류 응답 전에 불리므로 DB를 읽을 때는 락 없이 한 번만 짧게 읽습니다. 관리자 전용 거절(④)에서는
     * 경로 값 검사 전이라 params가 검사 전 값이고 body가 없습니다.
     */
    accessTarget?: (req: FastifyRequest) => AccessTarget | Promise<AccessTarget>;
    /**
     * 권한 없음을 서비스가 이미 접속기록에 남기는 경로(B7). 공통 훅은 이 경로의 거절을 기록하지 않습니다.
     * 서비스 기록이 실패하면 응답이 503이 되는 경로입니다(8.3.1 통합 검토 R1, 2026-11-18 사용자 결정 b).
     */
    deniedLoggedByService?: boolean;
  }
  interface FastifyRequest {
    /** ①~③을 통과한 계정. 로그인 없이 부르는 요청이면 null. */
    account: SessionAccount | null;
  }
}

/** 권한 없음 기록에 넣을 처리한 정보주체. */
export type AccessTarget = Pick<AccessLogEntry, 'patientIds' | 'caseId'>;

/** 대상 구하기의 시간 한도(제안). 넘으면 기다리지 않고 대상 없이 남깁니다(공용 변경 검토 R2). */
const ACCESS_TARGET_TIMEOUT_MS = 1000;

function errorName(e: unknown): string {
  const name = (e as { name?: unknown } | null)?.name;
  return typeof name === 'string' ? name : 'Error';
}

/**
 * 경로의 accessTarget으로 대상을 구합니다. 실패하거나 시간 한도를 넘으면 빈 대상입니다.
 * 오류 메시지는 로그에 넣지 않고 종류만 남깁니다(BR-SE-05).
 */
async function accessTargetOf(req: FastifyRequest): Promise<AccessTarget> {
  const find = req.routeOptions.config.accessTarget;
  if (!find) return {};
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ACCESS_TARGET_TIMEOUT_MS);
    timer.unref();
  });
  try {
    return await Promise.race([Promise.resolve().then(() => find(req)), timeout]);
  } catch (e) {
    req.log.error({ type: errorName(e) }, '권한 없음 기록의 대상 구하기 실패');
    return {};
  } finally {
    clearTimeout(timer);
  }
}

export interface SessionPluginOptions {
  appOrigin: string;
  minAppVersion: string;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** 접속기록에 남기는 권한 없음 코드(API 15절). */
const DENIED_CODES: ReadonlySet<string> = new Set([
  'ADMIN_REQUIRED',
  'NOT_CASE_OWNER',
  'RRN_ACCESS_DENIED',
]);
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

function parseVersion(v: string): [number, number, number] | undefined {
  const m = VERSION.exec(v);
  if (!m) return undefined;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function isBelow(v: [number, number, number], min: [number, number, number]): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (v[i] !== min[i]) return (v[i] ?? 0) < (min[i] ?? 0);
  }
  return false;
}

function header(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name];
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** 쿠키의 세션 값. 로그아웃(A4)도 씁니다. */
export function sessionToken(req: FastifyRequest): string | undefined {
  const raw = header(req, 'cookie');
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE) {
      const value = part.slice(eq + 1).trim();
      return value.length > 0 && value.length <= 256 ? value : undefined;
    }
  }
  return undefined;
}

function checkAppVersion(req: FastifyRequest, minAppVersion: string): void {
  const min = parseVersion(minAppVersion);
  if (!min) throw new Error('MIN_APP_VERSION 모양이 틀렸습니다.');
  const sent = header(req, 'x-wccm-app-version');
  if (sent === undefined) {
    if (req.routeOptions.config.allowNoAppVersion) return;
    throw new AppError('APP_UPDATE_REQUIRED', { minVersion: minAppVersion });
  }
  const v = parseVersion(sent);
  if (!v || isBelow(v, min))
    throw new AppError('APP_UPDATE_REQUIRED', { minVersion: minAppVersion });
}

/** 다른 사이트가 몰래 보낸 요청을 막습니다. 실패 코드는 설계에 없어 VALIDATION_FAILED를 씁니다(제안). */
function checkCsrf(req: FastifyRequest, appOrigin: string): void {
  if (SAFE_METHODS.has(req.method)) return;
  const client = header(req, 'x-wccm-client');
  if (client !== 'app') {
    const reason = client === undefined ? 'required' : 'invalid_value';
    throw new AppError('VALIDATION_FAILED', { fields: [{ field: 'x-wccm-client', reason }] });
  }
  const origin = header(req, 'origin');
  if (origin !== appOrigin) {
    const reason = origin === undefined ? 'required' : 'invalid_value';
    throw new AppError('VALIDATION_FAILED', { fields: [{ field: 'origin', reason }] });
  }
}

async function checkSession(
  app: FastifyInstance,
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const db = app.prisma;
  const token = sessionToken(req);
  const found = token ? await findSessionByTokenHash(db, hashToken(token)) : undefined;
  if (!found) {
    // 쿠키는 있는데 행이 없으면 DB 시점 복구로 사라진 세션일 수 있습니다(통합 검토 R6).
    if (token && (await hasRecentRecovery(db)))
      throw new AppError('SESSION_ENDED', { reason: 'recovery' });
    throw new AppError('SESSION_ENDED');
  }
  if (found.revokeReason !== null)
    throw new AppError('SESSION_ENDED', { reason: found.revokeReason });

  // ① 시간 제한. 12시간을 먼저 봅니다. ② 중지 계정은 세션을 끝냅니다. 처음 알아챈 때 session_end를 남깁니다.
  const ended = found.expired
    ? 'max_age'
    : found.idle
      ? 'idle_timeout'
      : found.status !== 'active'
        ? 'account_suspended'
        : undefined;
  if (ended) {
    await endSession(db, req.log, found, ended, clientOf(req));
    throw new AppError('SESSION_ENDED', { reason: ended });
  }

  const role: Role = found.role === 'admin' ? 'admin' : 'staff';
  req.account = {
    id: found.accountId,
    sessionId: found.sessionId,
    loginName: found.loginName,
    role,
  };
  req.log = req.log.child({ accountId: found.accountId });
  reply.header('X-Wccm-Role', role);

  if (found.stale && !req.routeOptions.config.keepIdle) await touchSession(db, found.sessionId);

  // ③ 업무 진입 관문. 두 단계가 모두 남았으면 비밀번호 변경을 먼저 합니다.
  const step: SetupStep | undefined = found.mustChangePassword
    ? 'change_password'
    : role === 'admin' && !found.emailVerified
      ? 'verify_email'
      : undefined;
  if (step && !(req.routeOptions.config.setupSteps ?? []).includes(step)) {
    throw new AppError('SETUP_REQUIRED', { step });
  }

  // ④ 관리자 전용 요청.
  if (req.routeOptions.config.adminOnly && role !== 'admin') throw new AppError('ADMIN_REQUIRED');
}

function sessionPluginImpl(app: FastifyInstance, opts: SessionPluginOptions): Promise<void> {
  app.decorateRequest('account', null);
  // 로그인 없는 경로는 ①~④를 건너뛰므로 관리자 전용 표시가 조용히 무시됩니다. 등록할 때 막습니다(8.1 재검토 R1).
  app.addHook('onRoute', (route) => {
    if (route.config?.public && route.config.adminOnly) {
      throw new Error(`${route.url}: public 경로에는 adminOnly를 둘 수 없습니다.`);
    }
    // 권한 없음 기록에 요청 번호가 필요합니다(request_code는 필수 열, DB 02 5-4절).
    if (route.config?.adminOnly && !route.config.requestCode) {
      throw new Error(`${route.url}: adminOnly 경로에는 requestCode가 필요합니다.`);
    }
    // ④ 관리자 전용 거절은 서비스가 아니라 이 훅만 기록하므로, 건너뛰면 기록이 빠집니다(R1 검토 권장).
    if (route.config?.adminOnly && route.config.deniedLoggedByService) {
      throw new Error(`${route.url}: adminOnly 경로에는 deniedLoggedByService를 둘 수 없습니다.`);
    }
  });
  // 권한 없음은 결과에 오류 코드를 넣어 접속기록에 남깁니다(API 15절 "실패한 요청", 8.2.2 검토 R8).
  // ④에서 막힌 경우와 서비스가 락 뒤에 다시 확인해 막은 경우(⑤)를 이 한 곳에서 남깁니다. 서비스의 트랜잭션은
  // 이미 취소됐으므로 따로 넣습니다. 넣지 못해도 응답은 그대로 보내고 서버 로그에 남깁니다(작성자 판단).
  app.addHook('onError', async (req, _reply, err) => {
    if (!(err instanceof AppError) || !DENIED_CODES.has(err.errorCode)) return;
    if (req.routeOptions.config.deniedLoggedByService) return;
    const account = req.account;
    const code = req.routeOptions.config.requestCode;
    if (!account) return;
    if (!code) {
      // 관리자 전용이 아닌 경로(NOT_CASE_OWNER 등)에 요청 번호를 빠뜨리면 기록이 빠집니다. 조용히 넘기지 않습니다(검토 R3).
      req.log.error({ errorCode: err.errorCode }, '권한 없음 기록에 요청 번호가 없음');
      return;
    }
    const target = await accessTargetOf(req);
    const entry = {
      accountId: account.id,
      accountName: account.loginName,
      action: req.routeOptions.config.accessAction ?? (req.method === 'GET' ? 'view' : 'update'),
      requestCode: code,
      result: err.errorCode,
    } as const;
    try {
      await writeAccessLog(app.prisma, clientOf(req), { ...entry, ...target });
    } catch (e) {
      // ④에서 막히면 경로 값 검사 전이라 대상이 UUID가 아닐 수 있습니다. 그때 기록 전체를 잃지 않도록
      // 대상 없이 한 번 더 넣습니다(공용 변경 검토 R1).
      const retried =
        (target.patientIds?.length ?? 0) > 0 || target.caseId
          ? await writeAccessLog(app.prisma, clientOf(req), entry).then(
              () => true,
              () => false,
            )
          : false;
      req.log.error(
        { type: errorName(e) },
        retried ? '권한 없음 기록의 대상을 넣지 못해 대상 없이 남김' : '권한 없음 기록 실패',
      );
    }
  });
  app.addHook('onRequest', async (req, reply) => {
    // 받은 주소(req.url)가 아니라 라우터가 고른 경로 틀로 판단합니다. 라우터는 %61 같은 글자를 풀어서
    // 경로를 찾으므로, 받은 주소로 판단하면 인코딩만 바꿔 검사를 건너뛸 수 있습니다(8.1.2 검토 R1).
    const route = req.routeOptions.url;
    if (req.is404 || route === undefined || !route.startsWith('/api/')) return;
    checkAppVersion(req, opts.minAppVersion);
    checkCsrf(req, opts.appOrigin);
    if (req.routeOptions.config.public) return;
    await checkSession(app, req, reply);
  });
  return Promise.resolve();
}

export const sessionPlugin = fp(sessionPluginImpl, { name: 'session' });
