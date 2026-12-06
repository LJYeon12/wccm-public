// DB 연결. 시간 한도(BR-DI-15)는 연결마다 PostgreSQL 설정으로 겁니다. 풀 크기는 BR-OP-04.
// 트랜잭션 5초 한도는 아래 기본값으로 걸고, lib/tx의 공통 함수도 같은 값을 씁니다(BR-ST-02).
import { PrismaPg } from '@prisma/adapter-pg';
import pg, { type PoolConfig } from 'pg';
import { DB_LIMITS } from '../config/limits.js';
import { PrismaClient } from '../generated/prisma/client.js';

export function poolConfig(databaseUrl: string): PoolConfig {
  return {
    connectionString: databaseUrl,
    max: DB_LIMITS.poolSize,
    connectionTimeoutMillis: DB_LIMITS.connectionTimeoutMs,
    statement_timeout: DB_LIMITS.statementTimeoutMs,
    lock_timeout: DB_LIMITS.lockTimeoutMs,
    idle_in_transaction_session_timeout: DB_LIMITS.idleInTransactionTimeoutMs,
    // 한글 파일 이름과 값이 깨지지 않게 UTF-8로 둡니다(BR-SE-11).
    // 시간대는 UTC입니다. Prisma pg 어댑터가 연결 시간대를 UTC로 보고 시각의 시간대 표시를 지우고 붙이므로,
    // 다른 시간대면 Prisma와 SQL now() 사이가 어긋납니다(2026-11-18 lane f 발견, 사용자 결정).
    // 응답의 한국 시간 표시는 formatKst가 합니다(BR-SY-11).
    options: '-c client_encoding=UTF8 -c TimeZone=UTC',
  };
}

/** 앱이 쓰는 연결 풀. 시험이 같은 풀을 점유해 대기 초과를 재현할 수 있게 따로 만듭니다. */
export function createPool(databaseUrl: string): pg.Pool {
  return new pg.Pool(poolConfig(databaseUrl));
}

export function createPrisma(
  databaseUrl: string,
  pool: pg.Pool = createPool(databaseUrl),
): PrismaClient {
  return new PrismaClient({
    // 밖에서 만든 풀도 $disconnect가 닫게 합니다. 종료 처리(BR-OP-02)와 시험 정리(재검토 R1).
    adapter: new PrismaPg(pool, { disposeExternalPool: true }),
    // lib/tx를 거치지 않은 트랜잭션에도 같은 한도를 겁니다(BR-DI-15).
    transactionOptions: {
      timeout: DB_LIMITS.transactionTimeoutMs,
      maxWait: DB_LIMITS.connectionTimeoutMs,
    },
  });
}

export type { PrismaClient };
