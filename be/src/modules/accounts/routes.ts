// 최초 설정과 로그인, 내 계정 경로(계정·인증·관리자 API A1~A5, A23). 입력을 받고 서비스를 부르고 응답만 합니다(BR-ST-01).
// 이 요청들은 요청 번호(Idempotency-Key)를 붙이지 않습니다(API 3절, 02 A2~A4, A23).
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppInstance } from '../../app.js';
import { clientOf } from '../../lib/access-log.js';
import { AppError } from '../../lib/errors.js';
import { IdempotencyHeaders, saveRequestOf, sendSave } from '../../lib/tx.js';
import { SESSION_COOKIE, sessionToken } from '../../plugins/session.js';
import { completePasswordReset, inspectResetLink, requestPasswordReset } from './reset-service.js';
import {
  AccountSummary,
  ChangePasswordBody,
  CodeRequestBody,
  CodeSentResponse,
  CompleteBody,
  InitialPasswordBody,
  InspectBody,
  InspectResponse,
  LoginBody,
  MeResponse,
  RecoveryEmailResponse,
  ResetRequestBody,
  SetupBody,
  SetupStatus,
  VerifyCodeBody,
  VerifyPasswordBody,
} from './schemas.js';
import {
  changeInitialPassword,
  changeOwnPassword,
  reverifyPassword,
  sendVerificationCode,
  verifyRecoveryEmail,
  type Me,
} from './self-service.js';
import {
  accountDeps,
  login,
  logout,
  me,
  recoveryNoticeSeen,
  setupFirstAdmin,
  setupStatus,
  type AccountDeps,
} from './service.js';

/** 세션 쿠키의 유효 기간(초). 로그인 후 12시간 이하(인증·권한 설계 3절). */
const SESSION_MAX_AGE_SEC = 12 * 60 * 60;

/** HttpOnly, Secure, SameSite=Strict, Path=/. __Host- 이름이라 Domain을 두지 않습니다(D4). */
function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_MAX_AGE_SEC}`,
  );
}

function clearSessionCookie(reply: FastifyReply): void {
  reply.header(
    'set-cookie',
    `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`,
  );
}

/**
 * 입력이 없는 요청(A4, A23)에 필드를 붙이면 unknown_field로 거절합니다(BR-ST-05, 검토 R4).
 * Fastify는 본문 스키마가 있으면 본문이 없을 때도 검사해 실패하므로, 스키마 대신 이 검사를 둡니다.
 */
export function rejectBody(req: FastifyRequest): Promise<void> {
  const body: unknown = req.body;
  if (body === undefined || body === null) return Promise.resolve();
  const keys = typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : ['body'];
  const first = keys[0];
  if (first === undefined) return Promise.resolve();
  return Promise.reject(
    new AppError('VALIDATION_FAILED', {
      fields: [{ field: first, reason: first === 'body' ? 'invalid_value' : 'unknown_field' }],
    }),
  );
}

function accountId(req: FastifyRequest): string {
  return self(req).id;
}

export function self(req: FastifyRequest): Me {
  if (!req.account) throw new Error('세션 검사를 거치지 않았습니다.');
  const { id, sessionId, loginName } = req.account;
  return { id, sessionId, loginName };
}

export function accountRoutes(app: AppInstance): void {
  const deps = (req: FastifyRequest): AccountDeps => accountDeps(app, req.log);

  // A1 최초 설정 여부
  app.get(
    '/setup',
    { schema: { response: { 200: SetupStatus } }, config: { public: true } },
    (req) => setupStatus(deps(req)),
  );

  // A2 최초 관리자 만들기
  app.post(
    '/setup',
    { schema: { body: SetupBody, response: { 201: AccountSummary } }, config: { public: true } },
    async (req, reply) => {
      const { token, account } = await setupFirstAdmin(deps(req), req.body, clientOf(req));
      setSessionCookie(reply, token);
      return reply.status(201).send(account);
    },
  );

  // A3 로그인
  app.post(
    '/auth/login',
    { schema: { body: LoginBody, response: { 200: AccountSummary } }, config: { public: true } },
    async (req, reply) => {
      const { token, account } = await login(deps(req), req.body, clientOf(req));
      setSessionCookie(reply, token);
      return account;
    },
  );

  // A4 로그아웃. 이미 끝난 세션이어도 204이므로 세션 검사를 거치지 않고 쿠키를 직접 읽습니다.
  app.post(
    '/auth/logout',
    { preValidation: rejectBody, config: { public: true } },
    async (req, reply) => {
      await logout(deps(req), sessionToken(req), clientOf(req));
      clearSessionCookie(reply);
      return reply.status(204).send();
    },
  );

  // A5 내 계정과 상태 확인. 업무 진입 전에도 부르고, 미사용 시각을 고치지 않습니다.
  app.get(
    '/me',
    {
      schema: { response: { 200: MeResponse } },
      config: { setupSteps: ['change_password', 'verify_email'], keepIdle: true },
    },
    (req) => me(deps(req), accountId(req)),
  );

  // ───────────── A6~A10 본인 계정과 복구 이메일(8.2.2) ─────────────
  // 비밀값은 요청 해시에서 뺍니다(API 3절). 모두 본문 맨 위 단계의 필드입니다(U-e).

  // A6 첫 비밀번호 변경. 이미 바꾼 관리자가 이메일 인증 단계에서 보내도 ACCOUNT_CHANGED로 답하도록 두 단계를 엽니다.
  app.post(
    '/me/initial-password',
    {
      schema: {
        headers: IdempotencyHeaders,
        body: InitialPasswordBody,
        response: { 200: AccountSummary },
      },
      config: { setupSteps: ['change_password', 'verify_email'] },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'initial_password', ['newPassword', 'newPasswordConfirm']);
      const outcome = await changeInitialPassword(
        deps(req),
        self(req),
        info,
        req.body,
        clientOf(req),
      );
      return sendSave(reply, outcome);
    },
  );

  // A7 본인 비밀번호 변경(업무에 들어간 본인)
  app.put(
    '/me/password',
    { schema: { headers: IdempotencyHeaders, body: ChangePasswordBody } },
    async (req, reply) => {
      const info = saveRequestOf(req, 'password_change', [
        'currentPassword',
        'newPassword',
        'newPasswordConfirm',
      ]);
      const outcome = await changeOwnPassword(deps(req), self(req), info, req.body, clientOf(req));
      return sendSave(reply, outcome);
    },
  );

  // A8 비밀번호 다시 확인. 요청 번호를 붙이지 않습니다(API 3절).
  app.post(
    '/me/password-verification',
    {
      schema: { body: VerifyPasswordBody },
      config: { setupSteps: ['verify_email'], adminOnly: true, requestCode: 'A8' },
    },
    async (req, reply) => {
      await reverifyPassword(deps(req), self(req), req.body, clientOf(req));
      return reply.status(204).send();
    },
  );

  // A9 복구 이메일 인증번호 받기
  app.post(
    '/me/recovery-email/code',
    {
      schema: {
        headers: IdempotencyHeaders,
        body: CodeRequestBody,
        response: { 200: CodeSentResponse },
      },
      config: { setupSteps: ['verify_email'], adminOnly: true, requestCode: 'A9' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'recovery_email_code', ['currentPassword']);
      const outcome = await sendVerificationCode(
        deps(req),
        self(req),
        info,
        req.body,
        clientOf(req),
      );
      return sendSave(reply, outcome);
    },
  );

  // A10 복구 이메일 인증
  app.post(
    '/me/recovery-email/verify',
    {
      schema: {
        headers: IdempotencyHeaders,
        body: VerifyCodeBody,
        response: { 200: RecoveryEmailResponse },
      },
      config: { setupSteps: ['verify_email'], adminOnly: true, requestCode: 'A10' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'recovery_email_verify', ['code']);
      const outcome = await verifyRecoveryEmail(
        deps(req),
        self(req),
        info,
        req.body,
        clientOf(req),
      );
      return sendSave(reply, outcome);
    },
  );

  // ───────────── A11~A13 관리자 비밀번호 찾기(로그인 전, 8.2.2) ─────────────

  // A11 재설정 링크 받기. 언제나 같은 202입니다. 메일은 응답 뒤에 보냅니다.
  app.post(
    '/password-resets',
    { schema: { body: ResetRequestBody }, config: { public: true } },
    (req, reply) => {
      requestPasswordReset(deps(req), req.body, clientOf(req));
      return reply.status(202).send();
    },
  );

  // A12 링크 확인. 메일 링크를 연 브라우저 화면이 부르므로 앱 버전 머리글 없이 받습니다.
  app.post(
    '/password-resets/inspect',
    {
      schema: { body: InspectBody, response: { 200: InspectResponse } },
      config: { public: true, allowNoAppVersion: true },
    },
    (req) => inspectResetLink(deps(req), req.body),
  );

  // A13 새 비밀번호 정하기. 자동 로그인하지 않습니다(FS-09-09).
  app.post(
    '/password-resets/complete',
    { schema: { body: CompleteBody }, config: { public: true, allowNoAppVersion: true } },
    async (req, reply) => {
      await completePasswordReset(deps(req), req.body, clientOf(req));
      return reply.status(204).send();
    },
  );

  // A23 복구 안내 확인
  app.post(
    '/me/recovery-notice/seen',
    { preValidation: rejectBody, config: { setupSteps: ['change_password', 'verify_email'] } },
    async (req, reply) => {
      await recoveryNoticeSeen(deps(req), accountId(req));
      return reply.status(204).send();
    },
  );
}
