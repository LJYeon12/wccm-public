// 로그 가림 목록(BR-SE-06). 요청 내용(body)은 기록하지 않습니다.
import type { FastifyServerOptions } from 'fastify';

const SENSITIVE_FIELDS = [
  'password',
  'currentPassword',
  'newPassword',
  // 비밀번호 확인 칸(A2, A6, A7). BR-SE-06 목록에 더함(제안, 8.2.1 검토 R6).
  'passwordConfirm',
  'newPasswordConfirm',
  // A15 직원 계정의 초기 비밀번호(FS-09-02, 8.2.3에서 더함, 제안)
  'initialPassword',
  'initialPasswordConfirm',
  'code',
  'token',
  'rrn',
  'phone',
  'address',
] as const;

export const REDACT_PATHS: string[] = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  // 가림은 로그 객체의 4단계 깊이까지입니다. Pino는 와일드카드 한 단계만 지원하므로 깊이별로 적습니다.
  // 로그에 직접 넣는 객체는 4단계 안에 두고, 요청 본문이나 DB 행을 통째로 넣지 않습니다.
  ...SENSITIVE_FIELDS.flatMap((f) => [f, `*.${f}`, `*.*.${f}`, `*.*.*.${f}`]),
];

interface LoggableError {
  name?: unknown;
  code?: unknown;
  statusCode?: unknown;
  message?: unknown;
  stack?: unknown;
}

/**
 * 오류 기록. 인증번호 필드 `code`를 가리는 규칙과 겹치지 않게 오류 코드는 `errorCode`로 남깁니다.
 * 감시가 교착, 재시도, 외부 호출 실패를 셀 수 있어야 하기 때문입니다(BR-OP-08).
 * 4xx 오류의 문구에는 들어온 값이 섞일 수 있어(예: JSON 해석 오류) 문구와 스택을 남기지 않습니다(BR-SE-05).
 */
export function serializeError(err: LoggableError): {
  type: string;
  message: string;
  stack: string;
  [key: string]: unknown;
} {
  const statusCode = typeof err.statusCode === 'number' ? err.statusCode : undefined;
  const clientError = statusCode !== undefined && statusCode < 500;
  return {
    type: typeof err.name === 'string' ? err.name : 'Error',
    ...(typeof err.code === 'string' || typeof err.code === 'number'
      ? { errorCode: String(err.code) }
      : {}),
    ...(statusCode !== undefined ? { statusCode } : {}),
    message: clientError ? '' : typeof err.message === 'string' ? err.message : '',
    stack: clientError ? '' : typeof err.stack === 'string' ? err.stack : '',
  };
}

/** 남길 것: 방식, 주소(조건 없이), 상태 코드, 문의 번호, 처리 시간. 계정 번호는 세션을 만들 때 더합니다. */
export function loggerOptions(
  level: string,
  stream?: NodeJS.WritableStream,
): NonNullable<FastifyServerOptions['logger']> {
  return {
    level,
    ...(stream ? { stream } : {}),
    redact: { paths: REDACT_PATHS, censor: '[가림]' },
    serializers: {
      req(req: { method: string; url: string; id: string }) {
        // 주소의 ? 뒤(검색 조건)는 남기지 않습니다(BR-SE-05).
        return { method: req.method, url: req.url.split('?')[0] ?? '', traceId: req.id };
      },
      res(res: { statusCode: number }) {
        return { statusCode: res.statusCode };
      },
      err: serializeError,
    },
  };
}
