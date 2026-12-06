// 직원 계정 관리 경로(계정·인증·관리자 API A14~A22, S-50). 입력을 받고 서비스를 부르고 응답만 합니다(BR-ST-01).
// 모두 관리자 전용(④ adminOnly)이고, 권한 없음 기록에 쓰는 요청 번호를 경로 설정에 둡니다(API 15절, 8.2.2 검토 R8).
// 비밀값(currentPassword, initialPassword, newPassword)은 요청 해시에서 뺍니다. 모두 본문 맨 위 단계입니다(U-e).
import type { FastifyRequest } from 'fastify';
import type { AppInstance } from '../../app.js';
import { clientOf } from '../../lib/access-log.js';
import { IdempotencyHeaders, saveRequestOf, sendSave } from '../../lib/tx.js';
import { rejectBody, self } from './routes.js';
import {
  AccountSummary,
  AdminActionBody,
  CreateStaffBody,
  ExpectedOnlyBody,
  RenameStaffBody,
  StaffIdParams,
  StaffListResponse,
  StaffPasswordResetBody,
} from './schemas.js';
import { accountDeps } from './service.js';
import {
  createStaff,
  grantAdmin,
  listStaff,
  renameStaff,
  resetStaffPassword,
  resumeStaff,
  revokeAdmin,
  suspendStaff,
  unlockLogin,
  type StaffCall,
} from './staff-service.js';

const PASSWORD_FIELDS = ['currentPassword'] as const;

export function staffRoutes(app: AppInstance): void {
  const staffCall = (req: FastifyRequest): StaffCall => ({
    deps: accountDeps(app, req.log),
    me: self(req),
    client: clientOf(req),
  });
  const location = (id: string): string => `/api/v1/staff-accounts/${id}`;

  // A14 계정 목록
  app.get(
    '/staff-accounts',
    {
      schema: { response: { 200: StaffListResponse } },
      config: { adminOnly: true, requestCode: 'A14' },
    },
    (req) => listStaff(accountDeps(app, req.log), self(req).id),
  );

  // A15 계정 만들기
  app.post(
    '/staff-accounts',
    {
      schema: {
        headers: IdempotencyHeaders,
        body: CreateStaffBody,
        response: { 201: AccountSummary },
      },
      config: { adminOnly: true, requestCode: 'A15', accessAction: 'create' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'staff_create', [
        'initialPassword',
        'initialPasswordConfirm',
      ]);
      return sendSave(reply, await createStaff(staffCall(req), info, req.body), location);
    },
  );

  // A16 이름 변경
  app.put(
    '/staff-accounts/:id/name',
    {
      schema: {
        headers: IdempotencyHeaders,
        params: StaffIdParams,
        body: RenameStaffBody,
        response: { 200: AccountSummary },
      },
      config: { adminOnly: true, requestCode: 'A16' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'staff_rename');
      return sendSave(reply, await renameStaff(staffCall(req), info, req.params.id, req.body));
    },
  );

  // A17 사용 중지
  app.post(
    '/staff-accounts/:id/suspend',
    {
      schema: {
        headers: IdempotencyHeaders,
        params: StaffIdParams,
        body: ExpectedOnlyBody,
        response: { 200: AccountSummary },
      },
      config: { adminOnly: true, requestCode: 'A17' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'staff_suspend');
      return sendSave(reply, await suspendStaff(staffCall(req), info, req.params.id, req.body));
    },
  );

  // A18 다시 사용
  app.post(
    '/staff-accounts/:id/resume',
    {
      schema: {
        headers: IdempotencyHeaders,
        params: StaffIdParams,
        body: ExpectedOnlyBody,
        response: { 200: AccountSummary },
      },
      config: { adminOnly: true, requestCode: 'A18' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'staff_resume');
      return sendSave(reply, await resumeStaff(staffCall(req), info, req.params.id, req.body));
    },
  );

  // A19 관리자 권한 주기
  app.post(
    '/staff-accounts/:id/grant-admin',
    {
      schema: {
        headers: IdempotencyHeaders,
        params: StaffIdParams,
        body: AdminActionBody,
        response: { 200: AccountSummary },
      },
      config: { adminOnly: true, requestCode: 'A19' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'staff_grant_admin', PASSWORD_FIELDS);
      return sendSave(reply, await grantAdmin(staffCall(req), info, req.params.id, req.body));
    },
  );

  // A20 관리자 권한 해제
  app.post(
    '/staff-accounts/:id/revoke-admin',
    {
      schema: {
        headers: IdempotencyHeaders,
        params: StaffIdParams,
        body: AdminActionBody,
        response: { 200: AccountSummary },
      },
      config: { adminOnly: true, requestCode: 'A20' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'staff_revoke_admin', PASSWORD_FIELDS);
      return sendSave(reply, await revokeAdmin(staffCall(req), info, req.params.id, req.body));
    },
  );

  // A21 직원 비밀번호 재설정. 204입니다.
  app.post(
    '/staff-accounts/:id/password-reset',
    {
      schema: { headers: IdempotencyHeaders, params: StaffIdParams, body: StaffPasswordResetBody },
      config: { adminOnly: true, requestCode: 'A21' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'staff_password_reset', [
        'currentPassword',
        'newPassword',
        'newPasswordConfirm',
      ]);
      return sendSave(
        reply,
        await resetStaffPassword(staffCall(req), info, req.params.id, req.body),
      );
    },
  );

  // A22 로그인 잠금 풀기. 입력이 없습니다. 204입니다.
  app.post(
    '/staff-accounts/:id/unlock-login',
    {
      schema: { headers: IdempotencyHeaders, params: StaffIdParams },
      preValidation: rejectBody,
      config: { adminOnly: true, requestCode: 'A22' },
    },
    async (req, reply) => {
      const info = saveRequestOf(req, 'staff_unlock_login');
      return sendSave(reply, await unlockLogin(staffCall(req), info, req.params.id));
    },
  );
}
