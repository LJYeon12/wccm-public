// 접속기록 쓰기(BR-SE-15, API 공통 규칙 15절, 사람과 사건 데이터 5-4절).
// 요청 처리 때는 해시 없이 넣기만 합니다. prev_hash, row_hash는 1시간마다 도는 내보내기 작업이 id 순서로 채웁니다
// (5-4절 "해시는 내보내기 작업이 매깁니다"). 락도 잡지 않습니다.
// 기록에는 이름(환자), 주민번호, 연락처, 검색어, 요청 본문을 넣지 않습니다. account_name은 계정의 구분 이름입니다.
// 모든 영역이 쓰므로 영역 저장소가 아니라 lib에 둡니다(BR-ST-06의 lib/locks와 같은 예외).
import type { FastifyRequest } from 'fastify';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';

type Db = PrismaClient | Prisma.TransactionClient;

/** 접속지 정보(API 15절). 신뢰 프록시 설정으로 얻은 IP와 앱 버전 머리글입니다. */
export interface ClientInfo {
  ip: string;
  appVersion: string | null;
}

export type AccessAction =
  | 'login'
  | 'login_failed'
  | 'logout'
  | 'session_end'
  | 'view'
  | 'auto_view'
  | 'search'
  | 'create'
  | 'update'
  | 'delete'
  | 'reveal_rrn'
  | 'output'
  | 'download';

export interface AccessLogEntry {
  accountId: string | null;
  /** 기록 당시 구분 이름(login_name). 로그인 실패 때는 입력한 이름이 있는 계정과 맞을 때만(L5). */
  accountName: string | null;
  action: AccessAction;
  /** 요청 번호(예: A3). 화면 요청이 아닌 일은 SYSTEM */
  requestCode: string;
  /** ok 또는 오류 코드 */
  result: string;
  patientIds?: readonly string[];
  caseId?: string | null;
  documentId?: string | null;
}

export function clientOf(req: FastifyRequest): ClientInfo {
  const v = req.headers['x-wccm-app-version'];
  return {
    ip: req.ip,
    appVersion: typeof v === 'string' && v.length > 0 && v.length <= 32 ? v : null,
  };
}

export async function writeAccessLog(
  db: Db,
  client: ClientInfo,
  entry: AccessLogEntry,
): Promise<void> {
  await db.accessLog.create({
    data: {
      occurredAt: new Date(),
      accountId: entry.accountId,
      accountName: entry.accountName,
      clientIp: client.ip,
      appVersion: client.appVersion,
      action: entry.action,
      requestCode: entry.requestCode,
      result: entry.result,
      patientIds: [...(entry.patientIds ?? [])],
      caseId: entry.caseId ?? null,
      documentId: entry.documentId ?? null,
    },
  });
}
