// 사건 요청의 주소(환자·사건 API B1, B2, B9~B21). 입력을 받아 서비스를 부르기만 합니다(BR-ST-01).
import type { FastifyRequest } from 'fastify';
import type { AppInstance } from '../../app.js';
import { clientOf } from '../../lib/access-log.js';
import { SaveConfirmation } from '../../lib/save-info.js';
import { IdempotencyHeaders, saveRequestOf, sendSave } from '../../lib/tx.js';
import { rejectBody } from '../accounts/routes.js';
import {
  CaseBasic,
  CaseHeader,
  CaseParams,
  CaseProgressView,
  CaseSearchResult,
  CaseStateResult,
  CompleteBody,
  CreateCaseBody,
  CreatedCase,
  DiagnosisCategories,
  DisasterLogView,
  HandoverBody,
  MyCases,
  MyCasesQuery,
  PatientCases,
  PatientCasesParams,
  ReopenBody,
  SaveBasicBody,
  SaveDisasterLogBody,
  SaveProgressBody,
  SearchCasesBody,
  StaffDirectory,
} from './schemas.js';
import {
  caseAccessTarget,
  caseBasic,
  caseDeps,
  caseDisasterLog,
  caseHeader,
  caseProgress,
  changeCaseStatus,
  createCase,
  deleteCase,
  diagnosisCategories,
  handoverCase,
  myCases,
  patientCases,
  saveBasic,
  saveDisasterLog,
  saveProgress,
  searchCases,
  staffDirectory,
} from './service.js';

export function caseRoutes(app: AppInstance): void {
  app.get('/staff-directory', { schema: { response: { 200: StaffDirectory } } }, () =>
    staffDirectory(caseDeps(app)),
  );
  app.get('/diagnosis-categories', { schema: { response: { 200: DiagnosisCategories } } }, () =>
    diagnosisCategories(caseDeps(app)),
  );
  app.get(
    '/patients/:patientId/cases',
    { schema: { params: PatientCasesParams, response: { 200: PatientCases } } },
    (req) =>
      patientCases(caseDeps(app), req.params.patientId, req.account!, clientOf(req), req.log),
  );
  app.post(
    '/cases',
    {
      schema: { headers: IdempotencyHeaders, body: CreateCaseBody, response: { 201: CreatedCase } },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await createCase(caseDeps(app), req.body, saveRequestOf(req, 'case_create'), clientOf(req)),
        (id) => `/api/v1/cases/${id}`,
      ),
  );
  app.get(
    '/cases/:caseId',
    {
      // 열린 화면의 확인이라 세션의 미사용 시간을 늘리지 않습니다(API 03 B11, A5와 같은 이유).
      // 머리글로 나누지 않습니다. 머리글은 참고 표시라 기록 말고는 쓰지 않습니다(공통 규칙 2절, 2026-11-19 사용자 결정).
      config: { keepIdle: true },
      schema: { params: CaseParams, response: { 200: CaseHeader } },
    },
    (req) =>
      caseHeader(
        caseDeps(app),
        req.params.caseId,
        req.account!,
        clientOf(req),
        req.log,
        // 참고 표시일 뿐이며 권한이나 기록 여부에는 쓰지 않습니다(공통 규칙 2절).
        req.headers['x-wccm-auto-check'] === '1',
      ),
  );
  app.get(
    '/cases/:caseId/basic',
    { schema: { params: CaseParams, response: { 200: CaseBasic } } },
    (req) => caseBasic(caseDeps(app), req.params.caseId, req.account!, clientOf(req), req.log),
  );
  app.get(
    '/cases/:caseId/progress',
    { schema: { params: CaseParams, response: { 200: CaseProgressView } } },
    (req) => caseProgress(caseDeps(app), req.params.caseId, req.account!, clientOf(req), req.log),
  );
  app.get(
    '/cases/:caseId/disaster-log',
    { schema: { params: CaseParams, response: { 200: DisasterLogView } } },
    (req) =>
      caseDisasterLog(caseDeps(app), req.params.caseId, req.account!, clientOf(req), req.log),
  );

  // 영역별 저장(API 03 7절). 성공 응답은 저장 확인 정보입니다.
  app.put(
    '/cases/:caseId/basic',
    {
      schema: {
        headers: IdempotencyHeaders,
        params: CaseParams,
        body: SaveBasicBody,
        response: { 200: SaveConfirmation },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await saveBasic(
          caseDeps(app),
          req.params.caseId,
          req.body,
          saveRequestOf(req, 'case_basic_update'),
          clientOf(req),
        ),
      ),
  );
  app.put(
    '/cases/:caseId/progress',
    {
      schema: {
        headers: IdempotencyHeaders,
        params: CaseParams,
        body: SaveProgressBody,
        response: { 200: SaveConfirmation },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await saveProgress(
          caseDeps(app),
          req.params.caseId,
          req.body,
          saveRequestOf(req, 'case_progress_update'),
          clientOf(req),
        ),
      ),
  );
  app.put(
    '/cases/:caseId/disaster-log',
    {
      schema: {
        headers: IdempotencyHeaders,
        params: CaseParams,
        body: SaveDisasterLogBody,
        response: { 200: SaveConfirmation },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await saveDisasterLog(
          caseDeps(app),
          req.params.caseId,
          req.body,
          saveRequestOf(req, 'disaster_log_update'),
          clientOf(req),
        ),
      ),
  );

  // 사건 검색과 내 담당 사건(API 03 9절). 자료를 바꾸지 않으므로 요청 번호를 붙이지 않습니다.
  // B22는 이름과 병명이 주소에 남지 않도록 POST입니다(1절 "검색을 POST로 보내는 이유").
  app.post(
    '/cases/search',
    { schema: { body: SearchCasesBody, response: { 200: CaseSearchResult } } },
    (req) => searchCases(caseDeps(app), req.body, req.account!, clientOf(req), req.log),
  );
  app.get(
    '/me/cases',
    { schema: { querystring: MyCasesQuery, response: { 200: MyCases } } },
    (req) => myCases(caseDeps(app), req.query, req.account!, clientOf(req), req.log),
  );

  // 담당 변경, 완료, 재개, 삭제(API 03 8절). 관리자 또는 현재 담당자만 합니다.
  // 권한 없음(NOT_CASE_OWNER)은 세션 플러그인의 onError 훅이 이 requestCode와 대상(사건과 환자)으로 기록합니다.
  const accessTarget = (req: FastifyRequest) =>
    caseAccessTarget(caseDeps(app), (req.params as { caseId: string }).caseId);
  app.post(
    '/cases/:caseId/handover',
    {
      config: { requestCode: 'B18', accessTarget },
      schema: {
        headers: IdempotencyHeaders,
        params: CaseParams,
        body: HandoverBody,
        response: { 200: CaseStateResult },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await handoverCase(
          caseDeps(app),
          req.params.caseId,
          req.body,
          saveRequestOf(req, 'case_handover'),
          clientOf(req),
        ),
      ),
  );
  app.post(
    '/cases/:caseId/complete',
    {
      config: { requestCode: 'B19', accessTarget },
      schema: {
        headers: IdempotencyHeaders,
        params: CaseParams,
        body: CompleteBody,
        response: { 200: CaseStateResult },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await changeCaseStatus(
          caseDeps(app),
          req.params.caseId,
          req.body,
          'completed',
          saveRequestOf(req, 'case_complete'),
          clientOf(req),
        ),
      ),
  );
  app.post(
    '/cases/:caseId/reopen',
    {
      config: { requestCode: 'B20', accessTarget },
      schema: {
        headers: IdempotencyHeaders,
        params: CaseParams,
        body: ReopenBody,
        response: { 200: CaseStateResult },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await changeCaseStatus(
          caseDeps(app),
          req.params.caseId,
          req.body,
          'in_progress',
          saveRequestOf(req, 'case_reopen'),
          clientOf(req),
        ),
      ),
  );
  // B21. 입력이 없습니다. 요청 번호는 붙입니다. 성공은 204입니다.
  app.delete(
    '/cases/:caseId',
    {
      config: { requestCode: 'B21', accessAction: 'delete', accessTarget },
      preValidation: rejectBody,
      schema: { headers: IdempotencyHeaders, params: CaseParams },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await deleteCase(
          caseDeps(app),
          req.params.caseId,
          saveRequestOf(req, 'case_delete'),
          clientOf(req),
        ),
      ),
  );
}
