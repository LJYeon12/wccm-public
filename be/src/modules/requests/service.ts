// 저장 결과 확인(API 공통 규칙 4절, BR-DI-04, 2026-11-11 사용자 결정 D3).
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { AppError } from '../../lib/errors.js';
import { runTx } from '../../lib/tx.js';
import { findRequest, insertClosedRow } from './repo.js';

export type CheckResult =
  { status: 'done'; resultStatus: number; result: unknown } | { status: 'not_done' };

/**
 * 닫음 행을 넣어 "처리되지 않음"을 확정합니다. 원래 요청이 처리 중이면 끝날 때까지 기다립니다.
 * 기다림이 락 대기 한도를 넘으면 다시 하지 않고 SERVER_BUSY로 답합니다(API 10절 끝).
 */
export function checkRequest(
  app: FastifyInstance,
  requestId: string,
  accountId: string,
  log: FastifyBaseLogger,
): Promise<CheckResult> {
  return runTx(
    app.prisma,
    async (tx): Promise<CheckResult> => {
      if (await insertClosedRow(tx, requestId, accountId)) return { status: 'not_done' };
      const row = await findRequest(tx, requestId);
      if (!row) throw new Error('요청 기록을 다시 읽지 못했습니다.');
      if (row.accountId !== accountId) throw new AppError('REQUEST_ID_REUSED');
      if (row.closedAt !== null || row.resultStatus === null) return { status: 'not_done' };
      return { status: 'done', resultStatus: row.resultStatus, result: row.result };
    },
    { log, retry: false },
  );
}
