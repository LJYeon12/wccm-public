// 저장 트랜잭션 공통 함수(BR-ST-02). 요청 번호 기록, 같은 요청 다시 보내기, 교착 재시도, 시간 한도를 맡습니다.
// 근거: API 공통 규칙 3절과 10절, DB 공통 규칙 4절, BR-DI-03, BR-DI-14, BR-DI-15,
// 2026-11-11 사용자 결정 D4(요청 해시 방식, Retry-After 2초). 8.1.1 검토 R11의 처리입니다.
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';
import { Type, type Static, type TObject } from 'typebox';
import { Value } from 'typebox/value';
import { DB_LIMITS } from '../config/limits.js';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import {
  findRequest,
  insertSaveRequest,
  recordSaveResult,
  type RequestRecord,
} from '../modules/requests/repo.js';
import { retryableCode, timeoutCode } from './db-errors.js';
import { AppError } from './errors.js';
import { SaveConfirmation } from './save-info.js';

/** 저장 요청의 머리글 스키마. 없거나 UUID가 아니면 VALIDATION_FAILED입니다(API 3절, BR-ST-09). */
export const IdempotencyHeaders = Type.Object({
  'idempotency-key': Type.String({ format: 'uuid' }),
});

export type Tx = Prisma.TransactionClient;

export interface SaveRequestInfo {
  requestId: string;
  accountId: string;
  /** 문의 번호. 기록에 남는 실패의 응답 모양(API 5절)에 넣습니다. */
  traceId: string;
  /** 저장 종류(예: patient_update). 요청 기록의 kind 열 */
  kind: string;
  /** 방식, 주소, 비밀값을 뺀 본문의 해시 */
  bodySha256: string;
  log: FastifyBaseLogger;
}

export interface SaveResult<S extends TObject = typeof SaveConfirmation> {
  /** 204이면 body가 없고, 그 밖의 성공이면 body가 있어야 합니다(재검토 R5). */
  status: number;
  /** 저장 확인 정보(API 7절). 본문 없는 응답(204)이면 넣지 않습니다. */
  body?: Static<S>;
  /**
   * 7절 밖의 값을 더하는 요청(2~4번 문서, 예: 동명이인 번호)만 그 응답 스키마를 넘깁니다. 없으면 7절 스키마입니다.
   * 요청 기록과 응답에는 이 스키마에 있는 값만 남깁니다(API 3절과 9절, 8.1 통합 검토 B-R2).
   * - 경로의 응답 스키마와 같은 객체를 넘깁니다. 다르면 커밋 뒤 직렬화가 실패할 수 있습니다(재검토 R4).
   * - additionalProperties: false인 Object만 받습니다. 속성에 Unknown, Any, Record를 두면 그 아래 값은 걸러지지
   *   않으므로 쓰지 않습니다(재검토 R2, typebox Value.Clean의 동작).
   */
  schema?: S;
  targetId?: string;
}

/**
 * 커밋한 뒤 실패로 답하는 결과(API 3절 "기록하는 결과"의 예외). 실패 자체가 횟수 기록을 바꾸는 요청만 씁니다
 * (02 A10의 CODE_INCORRECT, EMAIL_IN_USE). 요청 기록에는 5절의 실패 모양이 남고, 같은 번호로 다시 보내면 같은
 * 실패를 돌려받습니다. details에는 민감값을 넣지 않습니다(API 9절).
 */
export interface SaveFailure {
  failure: AppError;
}

/** 요청 기록과 응답에 남기는 실패 모양(API 5절). */
export function failureBody(
  err: AppError,
  traceId: string,
): { error: { code: string; message: string; traceId: string; details: Record<string, unknown> } } {
  return { error: { code: err.errorCode, message: err.message, traceId, details: err.details } };
}

export interface SaveOutcome {
  status: number;
  body: unknown;
  replayed: boolean;
  /** 만든 자료의 번호. 201의 Location을 처음과 다시 보낼 때 같게 만듭니다(U-c). */
  targetId: string | null;
}

const MAX_ATTEMPTS = 3;

/** 키를 순서대로 정렬한 JSON. 같은 내용이면 키 순서와 관계없이 같은 글이 됩니다. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/**
 * 해시하기 전에 키가 있는 값으로 바꿀 맨 위 단계 필드와 바꾸는 함수(API 3절, 2026-11-15 사용자 결정).
 * 함수는 받은 값을 정리하지 않고 그대로 바꿉니다. 문자열이 아니면 던지지 말고 그 값을 글자로 바꿔 씁니다.
 * secretFields에도 있는 필드는 빼는 쪽이 이깁니다.
 */
export type KeyedFields = Readonly<Record<string, (value: unknown) => string>>;

/**
 * 같은 요청인지 비교하는 해시(API 3절). 방식, 주소(경로 틀과 경로 값), 비밀값 필드를 뺀 본문을 줄바꿈으로 잇습니다.
 * 비밀값(비밀번호, 인증번호, 링크 값)은 짧아 해시로 풀릴 수 있어 뺍니다. 맨 위 단계의 필드만 뺍니다.
 * 주민번호처럼 빼면 안 되는 민감값(번호만 바꾼 수정도 다른 요청)은 keyedFields로 키 있는 값으로 바꿔 넣습니다.
 * 키 없는 해시에 평문을 넣으면 나머지 값과 앞 7자리로 남은 자리를 대입해 되찾을 수 있기 때문입니다(lane d 검토 R3).
 */
export function requestHash(
  method: string,
  path: string,
  body: unknown,
  secretFields: readonly string[] = [],
  keyedFields: KeyedFields = {},
): string {
  let rest = body;
  if (
    body !== null &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    (secretFields.length > 0 || Object.keys(keyedFields).length > 0)
  ) {
    rest = Object.fromEntries(
      Object.entries(body as Record<string, unknown>)
        .filter(([k]) => !secretFields.includes(k))
        .map(([k, v]) => {
          const toKeyed = Object.hasOwn(keyedFields, k) ? keyedFields[k] : undefined;
          return [k, toKeyed ? toKeyed(v) : v];
        }),
    );
  }
  return createHash('sha256')
    .update(`${method}\n${path}\n${canonicalJson(rest ?? null)}`, 'utf8')
    .digest('hex');
}

/** 인코딩 표현이 달라도 라우터가 같은 주소 값으로 해석하면 같은 저장입니다. */
export function saveRequestPath(req: FastifyRequest): string {
  return `${req.routeOptions.url ?? ''} ${canonicalJson(req.params ?? {})}`;
}

/** 요청에서 저장 정보를 꺼냅니다. 세션 검사(①~③)와 IdempotencyHeaders 스키마를 통과한 경로에서만 씁니다. */
export function saveRequestOf(
  req: FastifyRequest,
  kind: string,
  secretFields: readonly string[] = [],
  keyedFields: KeyedFields = {},
): SaveRequestInfo {
  const key = req.headers['idempotency-key'];
  if (!req.account || typeof key !== 'string') {
    throw new Error('saveRequestOf는 세션과 요청 번호 스키마가 있는 경로에서만 씁니다.');
  }
  return {
    requestId: key.toLowerCase(),
    accountId: req.account.id,
    traceId: req.id,
    kind,
    // 주소는 받은 글자가 아니라 경로 틀과 라우터가 푼 경로 값으로 만듭니다. 인코딩만 다른 같은 주소를
    // 다른 요청으로 보지 않기 위해서입니다(8.1.2 검토 R4).
    bodySha256: requestHash(req.method, saveRequestPath(req), req.body, secretFields, keyedFields),
    log: req.log,
  };
}

interface TxOptions {
  log: FastifyBaseLogger;
  /** 교착 재시도를 할지. 결과 확인 요청은 락 대기 한도를 넘으면 바로 SERVER_BUSY입니다(API 10절 끝). */
  retry?: boolean;
  /**
   * 여러 조회를 한 시점의 DB 상태로 읽을 때만 RepeatableRead를 줍니다(C10). 저장 트랜잭션은 기본값
   * READ COMMITTED를 씁니다(BR-DI-16).
   */
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

/**
 * 트랜잭션을 열고, 재시도할 수 있는 오류면 처음부터 다시 합니다. 모두 3번 실패하면 SERVER_BUSY입니다.
 * 트랜잭션 안에서 바깥 호출(객체 저장소, 메일, PDF)을 하지 않습니다(BR-DI-06).
 */
export async function runTx<T>(
  prisma: PrismaClient,
  work: (tx: Tx) => Promise<T>,
  opts: TxOptions,
): Promise<T> {
  const maxAttempts = opts.retry === false ? 1 : MAX_ATTEMPTS;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(work, {
        timeout: DB_LIMITS.transactionTimeoutMs,
        maxWait: DB_LIMITS.connectionTimeoutMs,
        ...(opts.isolationLevel ? { isolationLevel: opts.isolationLevel } : {}),
      });
    } catch (err) {
      const timeout = timeoutCode(err);
      if (timeout) {
        opts.log.warn({ errorCode: timeout, attempt }, '시간 한도 초과');
        throw new AppError('SERVER_BUSY');
      }
      const code = retryableCode(err);
      if (!code) throw err;
      // 교착과 재시도는 문의 번호(로그의 traceId)와 함께 남깁니다(API 10절, BR-OP-08).
      opts.log.warn(
        { errorCode: code, attempt },
        attempt < maxAttempts ? '트랜잭션 재시도' : '재시도 끝',
      );
      if (attempt >= maxAttempts) throw new AppError('SERVER_BUSY');
      await sleep(50 + Math.floor(Math.random() * 151));
    }
  }
}

/**
 * 저장 하나를 처리합니다(API 3절의 서버가 하는 일).
 * 1. 트랜잭션 맨 앞에서 요청 기록에 번호를 넣습니다. 같은 번호가 처리 중이면 끝날 때까지 기다립니다.
 * 2. 이미 있으면: 닫은 번호는 REQUEST_CLOSED, 다른 계정이나 다른 요청은 REQUEST_ID_REUSED,
 *    같은 요청은 처음 결과를 같은 상태 코드로 돌려줍니다.
 * 3. 새 번호면 저장하고 결과를 같은 트랜잭션에서 기록합니다. 실패하면 기록도 함께 취소됩니다.
 * 격리 수준은 PostgreSQL 기본값 READ COMMITTED를 전제로 합니다(BR-DI-16). 기다린 뒤 다시 읽을 때
 * 방금 커밋된 기록을 보기 때문입니다. 격리 수준을 올리면 이 동작을 다시 시험합니다.
 */
export function runSave<S extends TObject = typeof SaveConfirmation>(
  prisma: PrismaClient,
  info: SaveRequestInfo,
  work: (tx: Tx) => Promise<SaveResult<S> | SaveFailure>,
): Promise<SaveOutcome> {
  return runTx(
    prisma,
    async (tx): Promise<SaveOutcome> => {
      if (!(await insertSaveRequest(tx, info))) return replay(tx, info);
      const result = await work(tx);
      if ('failure' in result) {
        const failed = failureBody(result.failure, info.traceId);
        const status = result.failure.statusCode;
        await recordSaveResult(tx, info.requestId, { status, body: failed });
        return { status, body: failed, replayed: false, targetId: null };
      }
      const body = keptBody(result);
      await recordSaveResult(tx, info.requestId, {
        status: result.status,
        body,
        targetId: result.targetId,
      });
      return {
        status: result.status,
        body: body ?? undefined,
        replayed: false,
        targetId: result.targetId ?? null,
      };
    },
    { log: info.log },
  );
}

/**
 * 커밋 뒤의 바깥 호출이 실패해 결과를 실패로 바꿉니다. 02 A9의 메일 발송 실패만 씁니다(API 6절 "오류가 뜻하는
 * 저장 여부"의 예외, T5). 같은 트랜잭션에서 undo(방금 넣은 행 지우기)를 하고 요청 기록의 결과를 실패로 고칩니다.
 * 그래야 결과 확인이나 같은 번호의 재전송이 성공으로 잘못 답하지 않습니다.
 */
export async function markSaveFailed(
  prisma: PrismaClient,
  info: SaveRequestInfo,
  failure: AppError,
  undo: (tx: Tx) => Promise<void>,
): Promise<void> {
  await runTx(
    prisma,
    async (tx) => {
      await undo(tx);
      await recordSaveResult(tx, info.requestId, {
        status: failure.statusCode,
        body: failureBody(failure, info.traceId),
      });
    },
    { log: info.log },
  );
}

/**
 * 스키마에 있는 값만 남깁니다. 상태 코드와 본문이 짝이 맞지 않거나 남긴 값이 스키마와 맞지 않으면 코드의
 * 잘못이므로 트랜잭션 안에서 던져 저장을 취소합니다(BR-ER-03, 8.1 재검토 R2, R5).
 */
function keptBody<S extends TObject>(result: SaveResult<S>): unknown {
  if ((result.status === 204) !== (result.body === undefined))
    throw new Error('저장 결과의 상태 코드와 본문이 맞지 않습니다(204만 본문이 없습니다).');
  if (result.body === undefined) return null;
  const schema: TObject = result.schema ?? SaveConfirmation;
  if ((schema as { additionalProperties?: unknown }).additionalProperties !== false)
    throw new Error('저장 확인 정보 스키마는 additionalProperties: false여야 합니다.');
  const kept = Value.Clean(schema, structuredClone(result.body));
  if (!Value.Check(schema, kept))
    throw new Error('저장 확인 정보의 모양이 응답 스키마와 다릅니다.');
  return kept;
}

async function replay(tx: Tx, info: SaveRequestInfo): Promise<SaveOutcome> {
  const row = await findRequest(tx, info.requestId);
  if (!row) throw new Error('요청 기록을 다시 읽지 못했습니다.');
  return replaySavedResult(row, info);
}

function checkSaveOwner(row: RequestRecord, accountId: string): void {
  if (row.accountId !== accountId) throw new AppError('REQUEST_ID_REUSED');
  if (row.closedAt !== null) throw new AppError('REQUEST_CLOSED');
}

export async function lookupSaveRequest(db: PrismaClient, info: SaveRequestInfo) {
  const row = await findRequest(db, info.requestId);
  if (row) checkSaveOwner(row, info.accountId);
  return row;
}

export function replaySavedResult(row: RequestRecord, info: SaveRequestInfo): SaveOutcome {
  checkSaveOwner(row, info.accountId);
  if (row.bodySha256 !== info.bodySha256 || row.resultStatus === null) {
    throw new AppError('REQUEST_ID_REUSED');
  }
  return {
    status: row.resultStatus,
    body: row.result ?? undefined,
    replayed: true,
    targetId: row.targetId,
  };
}

/**
 * 저장 결과를 보냅니다. 다시 보낸 처음 결과에는 Idempotent-Replayed: true를 붙입니다(API 2절).
 * 만들기(201)는 location으로 새 자료의 주소를 붙입니다. 다시 보낼 때도 요청 기록의 target_id로
 * 같은 주소를 만듭니다(2026-11-12 사용자 결정 U-c).
 */
export function sendSave(
  reply: FastifyReply,
  outcome: SaveOutcome,
  location?: (targetId: string) => string,
): FastifyReply {
  if (outcome.replayed) reply.header('Idempotent-Replayed', 'true');
  if (outcome.status === 201 && location && outcome.targetId) {
    reply.header('Location', location(outcome.targetId));
  }
  return reply.status(outcome.status).send(outcome.body);
}
