// 저장 요청 기록(save_requests)의 DB 접근(BR-ST-03). lib/tx와 결과 확인 요청이 함께 씁니다.
// 근거: API 공통 규칙 3절과 4절, 양식과 문서 데이터 10절의 저장 요청 기록 표.
import type { Prisma } from '../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

export interface RequestRecord {
  accountId: string;
  bodySha256: string | null;
  closedAt: Date | null;
  result: unknown;
  resultStatus: number | null;
  targetId: string | null;
}

/**
 * 트랜잭션 맨 앞에서 요청 번호를 넣습니다. 같은 번호가 처리 중이면 중복 금지 색인이 그 트랜잭션이 끝날 때까지
 * 기다리게 합니다(락 대기 한도 3초를 넘으면 55P03). 넣었으면 true, 이미 있으면 false입니다.
 */
export async function insertSaveRequest(
  tx: Tx,
  row: { requestId: string; accountId: string; kind: string; bodySha256: string },
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ request_id: string }[]>`
    INSERT INTO save_requests (request_id, account_id, kind, body_sha256)
    VALUES (${row.requestId}::uuid, ${row.accountId}::uuid, ${row.kind}, ${row.bodySha256})
    ON CONFLICT (request_id) DO NOTHING
    RETURNING request_id::text`;
  return rows.length > 0;
}

/** 저장 결과(저장 확인 정보)를 같은 트랜잭션에서 남깁니다. 민감값은 넣지 않습니다(API 9절). */
export async function recordSaveResult(
  tx: Tx,
  requestId: string,
  result: { status: number; body: unknown; targetId?: string | undefined },
): Promise<void> {
  await tx.$executeRaw`
    UPDATE save_requests
       SET result = ${JSON.stringify(result.body ?? null)}::jsonb, result_status = ${result.status},
           target_id = ${result.targetId ?? null}::uuid
     WHERE request_id = ${requestId}::uuid`;
}

/** 결과 확인이 넣는 "닫음" 행. 원래 요청을 모르므로 kind, body_sha256, result를 비웁니다(API 4절). */
export async function insertClosedRow(
  tx: Tx,
  requestId: string,
  accountId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ request_id: string }[]>`
    INSERT INTO save_requests (request_id, account_id, closed_at)
    VALUES (${requestId}::uuid, ${accountId}::uuid, now())
    ON CONFLICT (request_id) DO NOTHING
    RETURNING request_id::text`;
  return rows.length > 0;
}

export async function findRequest(tx: Tx, requestId: string): Promise<RequestRecord | undefined> {
  const rows = await tx.$queryRaw<RequestRecord[]>`
    SELECT account_id::text AS "accountId", body_sha256 AS "bodySha256", closed_at AS "closedAt",
           result, result_status AS "resultStatus", target_id::text AS "targetId"
      FROM save_requests WHERE request_id = ${requestId}::uuid`;
  return rows[0];
}
