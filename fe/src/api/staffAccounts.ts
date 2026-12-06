import type { paths } from '@wccm/shared';
import { parseAccount } from './accounts';
import { record, type ApiClient } from './client';

export type StaffAccount =
  paths['/api/v1/staff-accounts']['get']['responses'][200]['content']['application/json']['items'][number];
export type CreateStaffInput =
  paths['/api/v1/staff-accounts']['post']['requestBody']['content']['application/json'];
type NameInput =
  paths['/api/v1/staff-accounts/{id}/name']['put']['requestBody']['content']['application/json'];
export type ExpectedAccount = NameInput['expected'];
export type StaffAction =
  | 'name'
  | 'suspend'
  | 'resume'
  | 'grant-admin'
  | 'revoke-admin'
  | 'password-reset'
  | 'unlock-login';
type ActionInput<A extends StaffAction> = paths[`/api/v1/staff-accounts/{id}/${A}`] extends {
  post: { requestBody: { content: { 'application/json': infer T } } };
}
  ? T
  : A extends 'name'
    ? NameInput
    : undefined;
type Current = { requestId: string; isCurrent: () => boolean };
export const staffQueryKey = ['staff-accounts'] as const;
export function parseStaffList(raw: unknown): StaffAccount[] {
  const items = record(raw)['items'];
  if (!Array.isArray(items)) throw new TypeError('계정 목록 응답의 모양이 다릅니다.');
  return items.map((item: unknown) => {
    const account = parseAccount(item);
    const value = record(item);
    if (
      typeof value['emailVerified'] !== 'boolean' ||
      typeof value['isSelf'] !== 'boolean' ||
      !(
        value['loginLockedUntil'] === null ||
        (typeof value['loginLockedUntil'] === 'string' &&
          Number.isFinite(Date.parse(value['loginLockedUntil'])))
      )
    )
      throw new TypeError('계정 목록 응답의 모양이 다릅니다.');
    return {
      ...account,
      emailVerified: value['emailVerified'],
      isSelf: value['isSelf'],
      loginLockedUntil: value['loginLockedUntil'],
    };
  });
}
export function staffAccountsApi(api: ApiClient) {
  return {
    list: (signal?: AbortSignal) =>
      api.request('/api/v1/staff-accounts', {
        ...(signal ? { signal } : {}),
        isCurrent: () => !signal?.aborted,
        parse: parseStaffList,
      }),
    create: (body: CreateStaffInput, current: Current) =>
      api.request('/api/v1/staff-accounts', {
        method: 'POST',
        body,
        ...current,
        parse: parseAccount,
      }),
    // A15~A22 모두 요청 번호를 붙입니다(API 공통 규칙 3절, 생성된 OpenAPI 계약).
    action: <A extends StaffAction>(
      id: string,
      action: A,
      body: ActionInput<A>,
      current: Current,
    ) =>
      api.request(`/api/v1/staff-accounts/${encodeURIComponent(id)}/${action}`, {
        method: action === 'name' ? 'PUT' : 'POST',
        ...(body === undefined ? {} : { body }),
        ...current,
        parse:
          action === 'password-reset' || action === 'unlock-login' ? () => undefined : parseAccount,
      }),
  };
}
