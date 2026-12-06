// DB 오류 판정(API 공통 규칙 10절, BR-DI-14). lib/tx와 plugins/error-handler가 함께 씁니다.
// 2026-11-12 재검토 R5: lib가 plugins를 가져오지 않도록 판정과 문구 상수를 이곳에 모았습니다.
import { Prisma } from '../generated/prisma/client.js';

/** 다시 하면 성공할 수 있는 SQLSTATE: 교착, 직렬화 실패, 락 대기 초과 */
const RETRY_SQLSTATES = new Set(['40P01', '40001', '55P03']);
/** 명령 시간 초과. 다시 해도 오래 걸리므로 다시 하지 않고 SERVER_BUSY로 답합니다(2026-11-12 사용자 결정 U-f). */
const TIMEOUT_SQLSTATES = new Set(['57014']);
/** Prisma의 트랜잭션 한도 초과와 시작 대기 실패(P2028), 연결 풀 대기 초과(P2024) */
const TIMEOUT_PRISMA_CODES = new Set(['P2028', 'P2024']);

/**
 * pg-pool이 연결 대기 한도(connectionTimeoutMillis)를 넘기면 코드 없이 이 문구의 일반 Error를 던지고,
 * PrismaPg는 알아보지 못한 오류를 그대로 다시 던집니다. 그래서 문구로 알아봅니다(2026-11-12 미커밋 코드 검토 P2).
 * pg-pool을 올려 문구가 바뀌면 test/pool.test.ts가 실패해 알려 줍니다.
 */
export const PG_POOL_TIMEOUT_MESSAGES: readonly string[] = [
  // 풀이 가득 차 빈 연결을 기다리다 한도를 넘김
  'timeout exceeded when trying to connect',
  // 풀에 빈자리는 있지만 새 연결을 맺는 데 한도를 넘김. DB가 느리게 연결을 받는 과부하 때 납니다(재검토 R2).
  'Connection terminated due to connection timeout',
];

/** PostgreSQL 오류 번호(SQLSTATE). Prisma 7 드라이버 어댑터가 meta에 담아 줍니다. */
export function sqlState(err: unknown): string | undefined {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const meta = err.meta as
    { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined;
  const code = meta?.driverAdapterError?.cause?.originalCode;
  return typeof code === 'string' ? code : undefined;
}

/** 다시 하면 성공할 수 있는 오류: 교착, 직렬화 실패, 락 대기 초과(API 10절, BR-DI-14). */
export function retryableCode(err: unknown): string | undefined {
  const state = sqlState(err);
  if (state && RETRY_SQLSTATES.has(state)) return state;
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2034') return 'P2034';
  return undefined;
}

/** 시간 한도에 걸린 오류. 트랜잭션이 취소됐거나 시작되지 않아 저장되지 않았습니다(U-f). */
export function timeoutCode(err: unknown): string | undefined {
  const state = sqlState(err);
  if (state && TIMEOUT_SQLSTATES.has(state)) return state;
  if (err instanceof Prisma.PrismaClientKnownRequestError && TIMEOUT_PRISMA_CODES.has(err.code)) {
    return err.code;
  }
  if (isPoolTimeout(err)) return 'POOL_TIMEOUT';
  return undefined;
}

export interface PrismaConstraint {
  code: string;
  constraint: string | undefined;
}

/**
 * Prisma 7 드라이버 어댑터 오류에서 제약 이름을 꺼냅니다. 행 내용(detail)은 읽지 않습니다.
 * plugins/error-handler와 서비스(중복 제약 뒤 한 번 더 하기, BR-DI-22)가 함께 씁니다(8.2.3에서 옮김).
 */
export function prismaConstraint(err: unknown): PrismaConstraint | undefined {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return undefined;
  const meta = err.meta as
    | {
        driverAdapterError?: {
          cause?: { constraint?: { index?: unknown }; originalMessage?: unknown };
        };
      }
    | undefined;
  const cause = meta?.driverAdapterError?.cause;
  const index = cause?.constraint?.index;
  if (typeof index === 'string') return { code: err.code, constraint: index };
  // 직접 쓴 SQL의 오류(P2010)는 원문에서 제약 이름만 찾습니다.
  const message = typeof cause?.originalMessage === 'string' ? cause.originalMessage : '';
  return { code: err.code, constraint: /constraint "([^"]+)"/.exec(message)?.[1] };
}

/** pg-pool의 연결 대기 초과. 세션 조회처럼 트랜잭션 밖에서 연결을 얻을 때도 납니다(검토 P2). */
function isPoolTimeout(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 3; depth += 1) {
    if (PG_POOL_TIMEOUT_MESSAGES.includes(e.message)) return true;
    e = e.cause;
  }
  return false;
}
