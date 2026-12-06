import type { AppInstance } from '../../app.js';
import { clientOf } from '../../lib/access-log.js';
import { IdempotencyHeaders, saveRequestOf, sendSave } from '../../lib/tx.js';
import {
  CreatedPatient,
  CreatePatientBody,
  RrnCheckBody,
  RrnCheckResponse,
  PatientParams,
  SearchPatientsBody,
  PatientDetail,
  RevealedRrn,
  PatientSearchResult,
  UpdatePatientBody,
  UpdatedPatient,
} from './schemas.js';
import {
  checkRrn,
  createPatient,
  patientDeps,
  searchPatients,
  readPatient,
  revealPatientRrn,
  updatePatient,
} from './service.js';

export function patientRoutes(app: AppInstance): void {
  // API 3절: 받은 글자 그대로 HMAC에 넣습니다. 입력 정리는 저장 서비스가 따로 합니다.
  const keyedFields = {
    rrn: (value: unknown) => app.patientCrypto.compare(String(value)).toString('hex'),
  };
  app.put(
    '/patients/:patientId',
    {
      config: {
        requestCode: 'B8',
        accessTarget: (req) => ({
          patientIds: [(req.params as { patientId: string }).patientId],
        }),
      },
      schema: {
        params: PatientParams,
        headers: IdempotencyHeaders,
        body: UpdatePatientBody,
        response: { 200: UpdatedPatient },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await updatePatient(
          patientDeps(app),
          req.params.patientId,
          req.body,
          saveRequestOf(req, 'patient_update', [], keyedFields),
          clientOf(req),
        ),
      ),
  );
  app.post(
    '/patients/search',
    { schema: { body: SearchPatientsBody, response: { 200: PatientSearchResult } } },
    (req) => searchPatients(patientDeps(app), req.body, req.account!, clientOf(req), req.log),
  );
  app.get(
    '/patients/:patientId',
    { schema: { params: PatientParams, response: { 200: PatientDetail } } },
    (req) =>
      readPatient(patientDeps(app), req.params.patientId, req.account!, clientOf(req), req.log),
  );
  app.post(
    '/patients/:patientId/rrn/reveal',
    {
      // 거절 기록은 서비스(revealPatientRrn)가 남깁니다(8.3.1 통합 검토 R1).
      config: { requestCode: 'B7', deniedLoggedByService: true },
      schema: { params: PatientParams, response: { 200: RevealedRrn } },
    },
    (req) =>
      revealPatientRrn(
        patientDeps(app),
        req.params.patientId,
        req.account!,
        clientOf(req),
        req.log,
      ),
  );
  app.post(
    '/patients/rrn-check',
    { schema: { body: RrnCheckBody, response: { 200: RrnCheckResponse } } },
    async (req) => {
      return checkRrn(patientDeps(app), req.body.rrn, req.account!, clientOf(req), req.log);
    },
  );
  app.post(
    '/patients',
    {
      schema: {
        headers: IdempotencyHeaders,
        body: CreatePatientBody,
        response: { 201: CreatedPatient },
      },
    },
    async (req, reply) => {
      const result = await createPatient(
        patientDeps(app),
        req.body,
        saveRequestOf(req, 'patient_create', [], keyedFields),
        clientOf(req),
      );
      return sendSave(reply, result, (id) => `/api/v1/patients/${id}`);
    },
  );
}
