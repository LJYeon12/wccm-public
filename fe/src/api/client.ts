import type { paths } from '@wccm/shared';
import { getShell } from '../shell';
import { apiTiming } from './config';
import { sendUpload } from './upload';
import { errorMessage } from './messages';

export type CheckResult =
  paths['/api/v1/requests/{requestId}/check']['post']['responses'][200]['content']['application/json'];
export type Role = 'admin' | 'staff';
export const globalErrorCodes = new Set([
  'SESSION_ENDED',
  'SETUP_REQUIRED',
  'ADMIN_REQUIRED',
  'APP_UPDATE_REQUIRED',
  'RECOVERY_IN_PROGRESS',
]);
export class ApiError extends Error {
  handled = false;
  constructor(
    readonly status: number,
    readonly code: string,
    readonly traceId = '',
    readonly details: Record<string, unknown> = {},
  ) {
    super(errorMessage(code, status));
    this.name = 'ApiError';
  }
}
export class ConnectionError extends Error {
  constructor() {
    super('응답을 받지 못했습니다.');
    this.name = 'ConnectionError';
  }
}
export function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
/**
 * 실패 응답을 읽습니다. 코드가 없는 4xx(예: 프록시의 HTML 413)는 빈 코드로 두어 상태 코드로 4xx 문구를 고르게
 * 합니다(F04 3절 "표에 없는 코드", 8.1 통합 검토 F-R4). 코드가 없는 5xx는 request가 먼저 끊김으로 봅니다.
 */
export function parseApiError(body: unknown, status: number, traceId = ''): ApiError {
  const error = record(record(body)['error']);
  return new ApiError(
    status,
    typeof error['code'] === 'string' ? error['code'] : status >= 500 ? 'SERVER_ERROR' : '',
    typeof error['traceId'] === 'string' ? error['traceId'] : traceId,
    record(error['details']),
  );
}
interface ClientOptions {
  getGeneration?: () => number;
  entry?: 'app' | 'reset';
  onRole?: (role: Role) => void;
  onGlobalError?: (error: ApiError) => void;
}
export interface RequestOptions<T> {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  upload?: FormData;
  binary?: boolean;
  requestId?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  autoCheck?: boolean;
  isCurrent?: () => boolean;
  parse: (value: unknown, header: (name: string) => string | null) => T;
}
async function sendRequest(
  url: URL,
  method: NonNullable<RequestOptions<unknown>['method']>,
  headers: Headers,
  input: RequestOptions<unknown>,
) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  input.signal?.addEventListener('abort', abort, { once: true });
  if (input.signal?.aborted) abort();
  const timer = setTimeout(
    abort,
    input.timeoutMs ?? (method === 'GET' ? apiTiming.readMs : apiTiming.saveMs),
  );
  try {
    const response = await fetch(url, {
      method,
      headers,
      credentials: 'same-origin',
      redirect: 'error',
      ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
      signal: controller.signal,
    });
    return {
      status: response.status,
      body:
        input.binary && response.ok
          ? new Uint8Array(await response.arrayBuffer())
          : await response.text(),
      header: (name: string) => response.headers.get(name),
    };
  } catch {
    throw new ConnectionError();
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', abort);
  }
}

export function createApiClient(options: ClientOptions = {}) {
  function handleError(error: ApiError, isCurrent: () => boolean = () => true): ApiError {
    if (isCurrent() && globalErrorCodes.has(error.code) && options.onGlobalError) {
      error.handled = true;
      options.onGlobalError(error);
    }
    return error;
  }
  async function request<T>(path: string, input: RequestOptions<T>): Promise<T> {
    const generation = options.getGeneration?.();
    const url = new URL(path, window.location.origin);
    if (url.origin !== window.location.origin)
      throw new TypeError('같은 출처의 API만 사용할 수 있습니다.');
    const method = input.method ?? 'GET';
    const headers = new Headers();
    const shell = getShell();
    if (options.entry !== 'reset' && shell) headers.set('X-Wccm-App-Version', shell.version);
    if (method !== 'GET') headers.set('X-Wccm-Client', 'app');
    if (input.requestId) headers.set('Idempotency-Key', input.requestId);
    if (method === 'GET' && input.autoCheck) headers.set('X-Wccm-Auto-Check', '1');
    if (input.body !== undefined) headers.set('Content-Type', 'application/json');
    const response = input.upload
      ? await sendUpload(method, url, headers, input.upload, input.signal, input.binary).catch(
          () => {
            throw new ConnectionError();
          },
        )
      : await sendRequest(url, method, headers, input);
    const { status, body: payload, header } = response;
    const ok = status >= 200 && status < 300;
    let body: unknown;
    try {
      if (input.binary && ok) body = payload;
      else {
        const text = typeof payload === 'string' ? payload : new TextDecoder().decode(payload);
        body = text ? (JSON.parse(text) as unknown) : undefined;
      }
    } catch {
      if (status >= 500 || ok) throw new ConnectionError();
    }
    // API 공통 규칙 6절: 오류 모양이 아닌 5xx는 처리되었을 수 있으므로 끊김으로 봅니다.
    if (status >= 500 && typeof record(record(body)['error'])['code'] !== 'string')
      throw new ConnectionError();
    const current = () => (input.isCurrent?.() ?? true) && options.getGeneration?.() === generation;
    // 역할은 같은 로그인 세대의 모든 응답에서 반영합니다(F04 3절, 8.1 통합 검토 F-R6).
    const role = header('X-Wccm-Role');
    if (options.getGeneration?.() === generation && (role === 'admin' || role === 'staff'))
      options.onRole?.(role);
    if (!ok)
      throw handleError(parseApiError(body, status, header('X-Wccm-Trace-Id') ?? ''), current);
    try {
      return input.parse(body, header);
    } catch {
      throw new ConnectionError();
    }
  }
  async function checkRequest(
    requestId: string,
    isCurrent: () => boolean = () => true,
  ): Promise<CheckResult> {
    return request(`/api/v1/requests/${encodeURIComponent(requestId)}/check`, {
      method: 'POST',
      timeoutMs: apiTiming.checkMs,
      isCurrent,
      parse: (raw) => {
        const value = record(raw);
        if (value['status'] === 'not_done') return { status: 'not_done' };
        if (value['status'] === 'done' && typeof value['resultStatus'] === 'number') {
          return { status: 'done', resultStatus: value['resultStatus'], result: value['result'] };
        }
        throw new ConnectionError();
      },
    });
  }
  return { request, checkRequest, handleError };
}
export type ApiClient = ReturnType<typeof createApiClient>;
