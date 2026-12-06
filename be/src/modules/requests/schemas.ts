// 결과 확인 요청의 스키마(API 공통 규칙 4절, 2026-11-11 사용자 결정 D3).
import { Type } from 'typebox';

export const CheckParams = Type.Object(
  { requestId: Type.String({ format: 'uuid' }) },
  { additionalProperties: false },
);

// result는 요청 기록에 남긴 처음 결과입니다. 기록에는 저장 확인 정보만 넣으므로(API 3절, 9절) 그대로 보냅니다.
export const CheckResponse = Type.Union([
  Type.Object(
    {
      status: Type.Literal('done'),
      resultStatus: Type.Integer(),
      result: Type.Unknown(),
    },
    { additionalProperties: false },
  ),
  Type.Object({ status: Type.Literal('not_done') }, { additionalProperties: false }),
]);
