// 오류를 한 곳에서 코드로 바꿉니다(API 공통 규칙 6절의 "오류를 코드로 바꾸는 곳" K8, BR-ER-02).
// 응답은 API 5절의 모양이고, 문구에는 SQL, 내부 경로, 들어온 값을 넣지 않습니다(BR-ER-05, API 9절).
// 7.4.2 검토 R2의 처리입니다.
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { BODY_LIMITS, SERVER_BUSY_RETRY_AFTER_SEC } from '../config/limits.js';
import { AppError, ERROR_CODES, type ErrorCode } from '../lib/errors.js';
import { prismaConstraint, retryableCode, timeoutCode } from '../lib/db-errors.js';

/**
 * 중복 금지 제약 → DUPLICATE_VALUE의 field(BR-ER-04, 환자·사건 API, 양식·문서 API).
 * 추가 정보가 필요 없는 칸만 둡니다. 여기에 없는 제약의 중복은 SERVER_ERROR로 답합니다.
 * 서비스가 직접 AppError를 던져야 하는 칸(검토 R2):
 * - 주민번호(patients_rrn_hmac_key): 기존 환자를 다시 읽어 existingPatient를 넣음(BR-DI-22, B5, B8)
 * - 양식 파일(forms_live_file_sha256_key): existingForm을 넣음(C5)
 * - 공통 항목 이름: items[n].name처럼 행 번호가 필요함(C2)
 */
const DUPLICATE_FIELDS: Readonly<Record<string, string>> = {
  patients_pkey: 'id',
  // B10 사건 등록의 화면이 만든 번호(환자·사건 API B10, lane f 검토 R2).
  cases_pkey: 'id',
  documents_case_name_key: 'name',
  documents_pkey: 'id',
  document_jobs_pkey: 'id',
  forms_live_name_key: 'name',
  forms_pkey: 'id',
  // A15 계정 만들기의 화면이 만든 번호(02 A15, 2026-11-07 사용자 결정). 로그인 이름 중복은 서비스가 한 번 더 합니다.
  staff_accounts_pkey: 'id',
};

/**
 * 연결 제약 → TARGET_DELETED의 target. 사건 삭제와 겹쳐 사건에 딸린 행을 넣을 때 납니다
 * (API 6절, 2026-11-07 별도 검토 R15).
 */
const DELETED_TARGETS: Readonly<Record<string, string>> = {
  case_diagnoses_case_id_fkey: 'case',
  case_progress_case_id_fkey: 'case',
  disaster_logs_case_id_fkey: 'case',
  document_jobs_case_id_fkey: 'case',
  documents_case_id_fkey: 'case',
  case_last_common_values_case_id_fkey: 'case',
};

interface FieldError {
  field: string;
  reason: string;
}

interface Failure {
  code: ErrorCode;
  details: Record<string, unknown>;
}

interface AjvError {
  keyword: string;
  instancePath: string;
  params: Record<string, unknown>;
}

// 이유 코드는 API 명세의 코드를 씁니다(환자·사건 API 입력 검사 표, 양식·문서 API C24 표, 검토 R3).
// 명세에서 length는 주민번호 13자리처럼 정확한 자리 수에만 쓰므로 길이 한도에는 쓰지 않습니다.
// type, format, range, invalid_value, unknown_field는 스키마 검사에서만 나는 공통 코드입니다(제안).
const REASONS: Readonly<Record<string, string>> = {
  required: 'required',
  additionalProperties: 'unknown_field',
  maxLength: 'too_long',
  minLength: 'required',
  maxItems: 'too_long',
  minItems: 'required',
  format: 'format',
  pattern: 'format',
  type: 'type',
  enum: 'invalid_value',
  const: 'invalid_value',
  anyOf: 'invalid_value',
  oneOf: 'invalid_value',
  minimum: 'range',
  maximum: 'range',
  exclusiveMinimum: 'range',
  exclusiveMaximum: 'range',
};

/** Ajv의 /items/1/label을 화면이 쓰는 items[1].label로 바꿉니다(환자·사건 API 2절). */
function fieldPath(segments: string[]): string {
  return segments.reduce((path, seg) => {
    if (/^\d+$/.test(seg)) return `${path}[${seg}]`;
    return path ? `${path}.${seg}` : seg;
  }, '');
}

function toFieldError(e: AjvError): FieldError {
  const segments = e.instancePath
    .split('/')
    .slice(1)
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  const extra = e.params['missingProperty'] ?? e.params['additionalProperty'];
  if (typeof extra === 'string') segments.push(extra);
  return { field: fieldPath(segments), reason: REASONS[e.keyword] ?? 'invalid' };
}

function classify(err: FastifyError, request: FastifyRequest): Failure {
  if (err instanceof AppError) return { code: err.errorCode, details: err.details };

  if (err.validation) {
    const fields = (err.validation as AjvError[]).map(toFieldError);
    return { code: 'VALIDATION_FAILED', details: { fields } };
  }

  if (err.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
    const maxBytes = request.routeOptions.bodyLimit ?? BODY_LIMITS.jsonBytes;
    return { code: 'FILE_TOO_LARGE', details: { maxBytes } };
  }

  // lib/tx 밖(읽기 요청 등)에서 난 교착과 락 대기 초과도 저장되지 않았으므로 SERVER_BUSY입니다(8.1.1 검토 R11).
  // 시간 한도 초과도 저장되지 않았으므로 SERVER_BUSY입니다(2026-11-12 사용자 결정 U-f).
  if (retryableCode(err) || timeoutCode(err)) return { code: 'SERVER_BUSY', details: {} };

  const db = prismaConstraint(err);
  if (db?.code === 'P2002' && db.constraint && DUPLICATE_FIELDS[db.constraint]) {
    return { code: 'DUPLICATE_VALUE', details: { field: DUPLICATE_FIELDS[db.constraint] } };
  }
  if (db?.code === 'P2003' && db.constraint && DELETED_TARGETS[db.constraint]) {
    return { code: 'TARGET_DELETED', details: { target: DELETED_TARGETS[db.constraint] } };
  }
  if (db) return { code: 'SERVER_ERROR', details: {} };

  const status = typeof err.statusCode === 'number' ? err.statusCode : 500;
  if (status === 400 && (err instanceof SyntaxError || err.code?.startsWith('FST_ERR_CTP_'))) {
    return {
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'body', reason: 'invalid_json' }] },
    };
  }
  if (status === 415) {
    return {
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'content-type', reason: 'invalid_value' }] },
    };
  }
  if (status >= 400 && status < 500) return { code: 'VALIDATION_FAILED', details: { fields: [] } };
  return { code: 'SERVER_ERROR', details: {} };
}

function logFailure(err: FastifyError, request: FastifyRequest, status: number): void {
  if (status < 500) return;
  // 업무 규칙이 정한 5xx(예: runTx가 재시도 뒤 던진 SERVER_BUSY)는 원인을 이미 남겼으므로 코드만 남깁니다.
  if (err instanceof AppError) {
    request.log.warn({ errorCode: err.errorCode }, '저장하지 못함');
    return;
  }
  // 시간 한도와 연결 대기 초과는 버그가 아니라 과부하입니다. 스택 없이 경고로 남깁니다(재검토 R6, BR-OP-08).
  const timeout = timeoutCode(err);
  if (timeout) {
    request.log.warn({ errorCode: timeout }, 'DB 시간 한도 초과');
    return;
  }
  const db = prismaConstraint(err);
  if (db) {
    // DB 오류의 원문과 detail에는 행 내용(Failing row contains …)이 들어 있어 남기지 않습니다(BR-SE-06).
    request.log.error(
      { errorCode: db.code, constraint: db.constraint ?? null, type: 'PrismaError' },
      'DB 오류',
    );
    return;
  }
  if (typeof err.name === 'string' && err.name.startsWith('Prisma')) {
    // Prisma의 다른 오류(검사 오류 등) 문구에는 호출 인자 값이 그대로 들어 있습니다(검토 R1, BR-SE-06).
    // 종류와 코드만 남기고 문구와 스택은 남기지 않습니다.
    const code = (err as { code?: unknown }).code;
    request.log.error(
      { type: err.name, ...(typeof code === 'string' ? { errorCode: code } : {}) },
      'DB 오류',
    );
    return;
  }
  request.log.error({ err }, '처리하지 못한 오류');
}

function errorHandlerPlugin(app: FastifyInstance): Promise<void> {
  app.setErrorHandler((err: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
    const { code, details } = classify(err, request);
    const { status, message } = ERROR_CODES[code];
    logFailure(err, request, status);
    // 다시 시도해도 되는 때까지의 초(API 2절). SERVER_BUSY는 고정값, 잠금과 발송 상한은 details의 값입니다.
    const retryAfter =
      code === 'SERVER_BUSY' ? SERVER_BUSY_RETRY_AFTER_SEC : details['retryAfterSeconds'];
    if (typeof retryAfter === 'number') reply.header('Retry-After', String(retryAfter));
    return reply.status(status).send({
      error: { code, message, traceId: request.id, details },
    });
  });
  // 없는 경로도 5절 모양으로 답합니다. 들어온 주소와 조건은 되돌려 보내지 않습니다(검토 R9, BR-ER-05).
  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const { status, message } = ERROR_CODES.NOT_FOUND;
    return reply.status(status).send({
      error: { code: 'NOT_FOUND', message, traceId: request.id, details: {} },
    });
  });
  return Promise.resolve();
}

export const errorHandler = fp(errorHandlerPlugin, { name: 'error-handler' });
