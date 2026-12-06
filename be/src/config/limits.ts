// 숫자 한도를 한곳에 둡니다. 근거 문서를 함께 적습니다.

/** DB 시간 한도(BR-DI-15)와 연결 풀(BR-OP-04). 단위는 밀리초. */
export const DB_LIMITS = {
  transactionTimeoutMs: 5_000,
  statementTimeoutMs: 4_000,
  lockTimeoutMs: 3_000,
  connectionTimeoutMs: 2_000,
  idleInTransactionTimeoutMs: 30_000,
  poolSize: 10,
} as const;

/**
 * 요청 본문 크기 한도(BR-SE-13). JSON은 Fastify 기본 1MB(환자·사건 API).
 * 파일을 받는 요청만 따로 늘립니다(양식·문서 API: 양식 20MB, 문서 30MB). 실제 묶음으로 시험한 뒤 바꿀 수 있습니다.
 */
export const BODY_LIMITS = {
  jsonBytes: 1 * 1024 * 1024,
  formFileBytes: 20 * 1024 * 1024,
  documentFileBytes: 30 * 1024 * 1024,
} as const;

/** 양식·문서 API 3절. 저장소의 빈 HWPX는 압축을 풀면 343,498바이트, 항목 10개입니다. */
export const FORM_ARCHIVE_LIMITS = {
  expandedBytes: 64 * 1024 * 1024,
  entries: 512,
} as const;

/** SERVER_BUSY 응답의 Retry-After(초). 2026-11-11 사용자 결정 D4(제안 값, 실제 환경 시험 뒤 바꿀 수 있음). */
export const SERVER_BUSY_RETRY_AFTER_SEC = 2;

/** 종료 신호를 받은 뒤 처리 중인 요청을 기다리는 시간(BR-OP-02). */
export const SHUTDOWN_GRACE_MS = 20_000;
