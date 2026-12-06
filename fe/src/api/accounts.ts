import type { paths } from '@wccm/shared';
import { record, type ApiClient } from './client';

export type Account =
  paths['/api/v1/auth/login']['post']['responses'][200]['content']['application/json'];
export type MyAccount = paths['/api/v1/me']['get']['responses'][200]['content']['application/json'];
export type SetupInput =
  paths['/api/v1/setup']['post']['requestBody']['content']['application/json'];
export type LoginInput =
  paths['/api/v1/auth/login']['post']['requestBody']['content']['application/json'];
type Body<P extends keyof paths> = paths[P] extends {
  post: { requestBody: { content: { 'application/json': infer B } } };
}
  ? B
  : never;
export type InitialPasswordInput = Body<'/api/v1/me/initial-password'>;
export type PasswordChangeInput =
  paths['/api/v1/me/password']['put']['requestBody']['content']['application/json'];
export type CodeInput = Body<'/api/v1/me/recovery-email/code'>;
export type VerifyInput = Body<'/api/v1/me/recovery-email/verify'>;
export type ResetRequestInput = Body<'/api/v1/password-resets'>;
export type ResetCompleteInput = Body<'/api/v1/password-resets/complete'>;
export type CodeSent =
  paths['/api/v1/me/recovery-email/code']['post']['responses'][200]['content']['application/json'];
export type VerifiedAccount =
  paths['/api/v1/me/recovery-email/verify']['post']['responses'][200]['content']['application/json'];
export function accountPath(account: Pick<Account, 'setupStep'>): string {
  return account.setupStep === 'change_password'
    ? '/first-password'
    : account.setupStep === 'verify_email'
      ? '/recovery-email'
      : '/me';
}
export function parseAccount(raw: unknown): Account {
  const v = record(raw);
  if (
    typeof v['id'] !== 'string' ||
    typeof v['loginName'] !== 'string' ||
    typeof v['baseName'] !== 'string' ||
    !['admin', 'staff'].includes(String(v['role'])) ||
    !['active', 'suspended'].includes(String(v['status'])) ||
    !(
      v['setupStep'] === null ||
      v['setupStep'] === 'change_password' ||
      v['setupStep'] === 'verify_email'
    )
  )
    throw new TypeError('계정 응답의 모양이 다릅니다.');
  return v as Account;
}
export function parseCodeSent(raw: unknown): CodeSent {
  const v = record(raw);
  if (
    typeof v['expiresAt'] !== 'string' ||
    typeof v['resendAvailableAt'] !== 'string' ||
    !Number.isFinite(Date.parse(v['resendAvailableAt']))
  )
    throw new TypeError('발송 응답의 모양이 다릅니다.');
  return { expiresAt: v['expiresAt'], resendAvailableAt: v['resendAvailableAt'] };
}
export function parseVerified(raw: unknown): VerifiedAccount {
  const account = parseAccount(raw);
  const email = record(raw)['recoveryEmail'];
  if (typeof email !== 'string') throw new TypeError('인증 응답의 모양이 다릅니다.');
  return { ...account, recoveryEmail: email };
}
const none = () => undefined;
type Current = { requestId: string; isCurrent: () => boolean };
function parseMe(raw: unknown): MyAccount {
  const account = parseAccount(raw);
  const v = record(raw);
  const notice = record(v['recoveryNotice']);
  if (
    !(v['recoveryEmail'] === null || typeof v['recoveryEmail'] === 'string') ||
    !(
      v['recoveryNotice'] === null ||
      (typeof notice['restoredTo'] === 'string' &&
        Number.isFinite(Date.parse(notice['restoredTo'])) &&
        typeof notice['recoveredAt'] === 'string')
    )
  )
    throw new TypeError('계정 응답의 모양이 다릅니다.');
  return {
    ...account,
    recoveryEmail: v['recoveryEmail'],
    recoveryNotice: v['recoveryNotice'] as MyAccount['recoveryNotice'],
  };
}
// A1~A5, A23은 요청 번호를 붙이지 않습니다. 비밀번호는 Query 캐시로 보내지 않습니다.
export function accountsApi(api: ApiClient) {
  return {
    setupStatus: (signal?: AbortSignal) =>
      api.request('/api/v1/setup', {
        ...(signal ? { signal } : {}),
        isCurrent: () => !signal?.aborted,
        parse: (raw) => {
          const value = record(raw)['installed'];
          if (typeof value !== 'boolean') throw new TypeError();
          return value;
        },
      }),
    setup: (body: SetupInput, signal: AbortSignal) =>
      api.request('/api/v1/setup', {
        method: 'POST',
        body,
        signal,
        isCurrent: () => !signal.aborted,
        parse: parseAccount,
      }),
    login: (body: LoginInput, signal: AbortSignal) =>
      api.request('/api/v1/auth/login', {
        method: 'POST',
        body,
        signal,
        isCurrent: () => !signal.aborted,
        parse: parseAccount,
      }),
    me: (signal?: AbortSignal) =>
      api.request('/api/v1/me', {
        ...(signal ? { signal } : {}),
        isCurrent: () => !signal?.aborted,
        parse: parseMe,
      }),
    logout: () => api.request('/api/v1/auth/logout', { method: 'POST', parse: () => undefined }),
    seen: () =>
      api.request('/api/v1/me/recovery-notice/seen', { method: 'POST', parse: () => undefined }),
    // A6, A9, A10은 요청 번호를 붙이고 useSaveFlow가 결과를 확인합니다(F04 3·4절).
    initialPassword: (body: InitialPasswordInput, { requestId, isCurrent }: Current) =>
      api.request('/api/v1/me/initial-password', {
        method: 'POST',
        body,
        requestId,
        isCurrent,
        parse: parseAccount,
      }),
    changePassword: (body: PasswordChangeInput, { requestId, isCurrent }: Current) =>
      api.request('/api/v1/me/password', {
        method: 'PUT',
        body,
        requestId,
        isCurrent,
        parse: none,
      }),
    sendCode: (body: CodeInput, { requestId, isCurrent }: Current) =>
      api.request('/api/v1/me/recovery-email/code', {
        method: 'POST',
        body,
        requestId,
        isCurrent,
        parse: parseCodeSent,
      }),
    verifyCode: (body: VerifyInput, { requestId, isCurrent }: Current) =>
      api.request('/api/v1/me/recovery-email/verify', {
        method: 'POST',
        body,
        requestId,
        isCurrent,
        parse: parseVerified,
      }),
    // A8은 요청 번호를 붙이지 않습니다. 다시 보내도 결과가 같습니다(API 02 A8).
    reverify: (password: string) =>
      api.request('/api/v1/me/password-verification', {
        method: 'POST',
        body: { password },
        parse: none,
      }),
  };
}

/** A11~A13. 로그인 전 요청이라 요청 번호를 붙이지 않습니다(API 02 5절). /reset 진입도 이 함수를 씁니다. */
export function resetApi(api: ApiClient) {
  return {
    request: (body: ResetRequestInput) =>
      api.request('/api/v1/password-resets', { method: 'POST', body, parse: none }),
    inspect: (token: string) =>
      api.request('/api/v1/password-resets/inspect', {
        method: 'POST',
        body: { token },
        parse: (raw) => {
          if (record(raw)['usable'] !== true) throw new TypeError();
          return true as const;
        },
      }),
    complete: (body: ResetCompleteInput) =>
      api.request('/api/v1/password-resets/complete', { method: 'POST', body, parse: none }),
  };
}
