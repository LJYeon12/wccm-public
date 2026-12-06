import multipart from '@fastify/multipart';
import { Type } from 'typebox';
import type { AppInstance } from '../../app.js';
import type { ObjectStorage } from '../../lib/object-storage.js';
import type { PdfQueue } from '../../lib/pdf.js';
import { IdempotencyHeaders, saveRequestOf, sendSave } from '../../lib/tx.js';
import { rejectBody } from '../accounts/routes.js';
import { checkPdf } from './check-pdf.js';
import * as schemas from './schemas.js';
import {
  applySettings,
  formFile,
  formSettings,
  recordSettingsChecks,
  saveSettings,
} from './settings.js';
import {
  changeFormState,
  commonItemList,
  formDb,
  formList,
  removeCommonItem,
  saveCommonItems,
} from './service.js';
import { receiveFormUpload } from './upload.js';

/** 파일을 그대로 보내는 응답의 OpenAPI 표기(API 04 3절 "파일을 받는 요청") */
const binary = (...types: string[]) => ({
  content: Object.fromEntries(
    types.map((type) => [type, { schema: { type: 'string', format: 'binary' } }]),
  ),
});

export async function formRoutes(
  app: AppInstance,
  storage: ObjectStorage | undefined,
  pdf: PdfQueue,
): Promise<void> {
  await app.register(multipart);
  if (app.hasDecorator('prisma') && !storage) {
    app.log.warn('공용 양식 객체 저장소가 연결되지 않아 새 양식을 등록할 수 없습니다.');
  }
  app.get(
    '/common-items',
    {
      config: { adminOnly: true, requestCode: 'C1' },
      schema: { response: { 200: schemas.CommonItems } },
    },
    () => commonItemList(formDb(app)),
  );
  app.put(
    '/common-items',
    {
      config: { adminOnly: true, requestCode: 'C2' },
      schema: {
        headers: IdempotencyHeaders,
        body: schemas.SaveCommonItems,
        response: { 200: schemas.CommonItemsSaved },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await saveCommonItems(formDb(app), saveRequestOf(req, 'common_items_save'), req.body),
      ),
  );
  app.delete(
    '/common-items/:itemId',
    {
      config: { adminOnly: true, requestCode: 'C3' },
      preValidation: rejectBody,
      schema: {
        headers: IdempotencyHeaders,
        params: schemas.ItemParams,
        response: { 200: schemas.CommonItemDeleted },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await removeCommonItem(
          formDb(app),
          saveRequestOf(req, 'common_item_delete'),
          req.params.itemId,
        ),
      ),
  );
  app.get(
    '/forms',
    {
      config: { adminOnly: true, requestCode: 'C4' },
      schema: { response: { 200: schemas.Forms } },
    },
    () => formList(formDb(app)),
  );
  app.post(
    '/forms',
    {
      // multipart의 trace 로그는 요청 머리글 전체를 담습니다. 이 경로는 debug까지만 남깁니다.
      ...(app.log.level === 'trace' ? { logLevel: 'debug' } : {}),
      config: {
        adminOnly: true,
        requestCode: 'C5',
        // 실제 본문은 meta를 먼저 검사하는 스트림입니다. OpenAPI에 전송할 각 부분을 기록합니다.
        swaggerTransform: ({ schema, url }) => ({
          schema: {
            ...schema,
            consumes: ['multipart/form-data'],
            body: Type.Object(
              { meta: schemas.FormMeta, file: Type.String({ format: 'binary' }) },
              { additionalProperties: false },
            ),
          },
          url,
        }),
      },
      schema: { headers: IdempotencyHeaders, response: { 201: schemas.FormCreated } },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await receiveFormUpload(req, formDb(app), storage),
        (id) => `/api/v1/forms/${id}`,
      ),
  );
  app.post(
    '/forms/:formId/suspend',
    {
      config: { adminOnly: true, requestCode: 'C6' },
      schema: {
        headers: IdempotencyHeaders,
        params: schemas.FormParams,
        body: schemas.SuspendForm,
        response: { 200: schemas.FormState },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await changeFormState(
          formDb(app),
          saveRequestOf(req, 'form_suspend'),
          req.params.formId,
          req.body.expected.status,
        ),
      ),
  );
  app.post(
    '/forms/:formId/resume',
    {
      config: { adminOnly: true, requestCode: 'C7' },
      schema: {
        headers: IdempotencyHeaders,
        params: schemas.FormParams,
        body: schemas.ResumeForm,
        response: { 200: schemas.FormState },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await changeFormState(
          formDb(app),
          saveRequestOf(req, 'form_resume'),
          req.params.formId,
          req.body.expected.status,
        ),
      ),
  );
  app.delete(
    '/forms/:formId',
    {
      config: { adminOnly: true, requestCode: 'C8' },
      preValidation: rejectBody,
      schema: {
        headers: IdempotencyHeaders,
        params: schemas.FormParams,
        response: { 204: { type: 'null' } },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await changeFormState(formDb(app), saveRequestOf(req, 'form_delete'), req.params.formId),
      ),
  );

  // ── 공용 폼 설정 C9~C14 (S-53) ──
  app.get(
    '/forms/:formId/file',
    {
      config: { adminOnly: true, requestCode: 'C9' },
      schema: {
        params: schemas.FormParams,
        response: { 200: binary('application/x-hwp', 'application/hwp+zip') },
      },
    },
    async (req, reply) => {
      const file = await formFile(formDb(app), storage, req.params.formId);
      return reply.type(file.contentType).send(file.bytes);
    },
  );
  app.get(
    '/forms/:formId/settings',
    {
      config: { adminOnly: true, requestCode: 'C10' },
      schema: { params: schemas.FormParams, response: { 200: schemas.FormSettings } },
    },
    (req) => formSettings(formDb(app), req.params.formId, req.log),
  );
  app.put(
    '/forms/:formId/settings',
    {
      config: { adminOnly: true, requestCode: 'C11' },
      schema: {
        headers: IdempotencyHeaders,
        params: schemas.FormParams,
        body: schemas.SaveSettings,
        response: { 200: schemas.SettingsSaved },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await saveSettings(
          formDb(app),
          saveRequestOf(req, 'form_settings_save'),
          req.params.formId,
          req.body,
        ),
      ),
  );
  app.post(
    '/forms/:formId/settings/checks',
    {
      config: { adminOnly: true, requestCode: 'C12' },
      schema: {
        headers: IdempotencyHeaders,
        params: schemas.FormParams,
        body: schemas.RecordChecks,
        response: { 200: schemas.ChecksRecorded },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await recordSettingsChecks(
          formDb(app),
          saveRequestOf(req, 'form_settings_checks'),
          req.params.formId,
          req.body,
        ),
      ),
  );
  app.post(
    '/forms/:formId/settings/check-pdf',
    {
      // 요청 번호를 붙이지 않는 POST(API 04 2절). multipart 머리글은 C5와 같이 debug까지만 남깁니다.
      ...(app.log.level === 'trace' ? { logLevel: 'debug' } : {}),
      config: {
        adminOnly: true,
        requestCode: 'C13',
        swaggerTransform: ({ schema, url }) => ({
          schema: {
            ...schema,
            consumes: ['multipart/form-data'],
            body: Type.Object(
              { meta: schemas.CheckPdfMeta, file: Type.String({ format: 'binary' }) },
              { additionalProperties: false },
            ),
          },
          url,
        }),
      },
      schema: { params: schemas.FormParams, response: { 200: binary('application/pdf') } },
    },
    async (req, reply) => {
      // 응답을 다 보내기 전에 연결이 닫히면 요청한 쪽이 떠난 것입니다. 기다리던 PDF는 대기열에서 빼고, 만들던
      // PDF는 중단합니다(2026-11-20 지휘 결정 R2).
      const client = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableFinished) client.abort();
      };
      reply.raw.once('close', onClose);
      try {
        const bytes = await checkPdf(req, formDb(app), pdf, req.params.formId, client.signal);
        return await reply.type('application/pdf').send(bytes);
      } finally {
        reply.raw.off('close', onClose);
      }
    },
  );
  app.post(
    '/forms/:formId/settings/apply',
    {
      config: { adminOnly: true, requestCode: 'C14' },
      schema: {
        headers: IdempotencyHeaders,
        params: schemas.FormParams,
        body: schemas.ApplySettings,
        response: { 200: schemas.SettingsApplied },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await applySettings(
          formDb(app),
          saveRequestOf(req, 'form_settings_apply'),
          req.params.formId,
          req.body.basis,
        ),
      ),
  );
}
