// POST /api/v1/requests/{requestId}/check — 저장 결과 확인(API 공통 규칙 4절).
// 로그인한 모든 계정이 업무 진입 전 단계에서도 부릅니다. 요청 번호(Idempotency-Key)는 붙이지 않습니다(API 3절).
import type { AppInstance } from '../../app.js';
import { CheckParams, CheckResponse } from './schemas.js';
import { checkRequest } from './service.js';

export function requestRoutes(app: AppInstance): void {
  app.post(
    '/requests/:requestId/check',
    {
      schema: { params: CheckParams, response: { 200: CheckResponse } },
      config: { setupSteps: ['change_password', 'verify_email'] },
    },
    async (req) => {
      const account = req.account;
      if (!account) throw new Error('세션 검사를 거치지 않았습니다.');
      return checkRequest(app, req.params.requestId.toLowerCase(), account.id, req.log);
    },
  );
}
