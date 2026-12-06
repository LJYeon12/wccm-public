// 저장 확인 정보(API 공통 규칙 7절)와 시각 모양(API 1절, BR-SY-11). 2026-11-12 사용자 결정 U-g.
// 모든 저장 요청이 같은 응답 모양을 씁니다. 요청 기록에도 이 값만 남깁니다(API 3절, 9절).
import { Type, type Static } from 'typebox';

export const SaveConfirmation = Type.Object(
  {
    id: Type.String({ format: 'uuid' }),
    version: Type.Integer({ minimum: 0 }),
    savedAt: Type.String({ format: 'date-time' }),
    savedByName: Type.String(),
  },
  { additionalProperties: false },
);

export type SaveConfirmationBody = Static<typeof SaveConfirmation>;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 한국 시간대를 붙인 ISO 8601, 초까지. 예: 2026-11-05T14:03:27+09:00 */
export function formatKst(d: Date): string {
  const local = new Date(d.getTime() + KST_OFFSET_MS).toISOString();
  return `${local.slice(0, 19)}+09:00`;
}

/** 행의 저장 기록 열(DB 공통 규칙 5절)로 저장 확인 정보를 만듭니다. */
export function saveConfirmation(row: {
  id: string;
  version: number;
  lastSavedAt: Date;
  lastSavedByName: string;
}): SaveConfirmationBody {
  return {
    id: row.id,
    version: row.version,
    savedAt: formatKst(row.lastSavedAt),
    savedByName: row.lastSavedByName,
  };
}
