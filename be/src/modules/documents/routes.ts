import multipart from '@fastify/multipart';
import { Type, type TSchema } from 'typebox';
import type { AppInstance } from '../../app.js';
import { clientOf } from '../../lib/access-log.js';
import { contentDisposition } from '../../lib/download-name.js';
import type { DocumentDiskCopy, DocumentStorage, ObjectStorage } from '../../lib/object-storage.js';
import { IdempotencyHeaders, saveRequestOf, sendSave } from '../../lib/tx.js';
import { BODY_LIMITS } from '../../config/limits.js';
import { rejectBody } from '../accounts/routes.js';
import { listDocuments, readDocument, readDocumentEditValues, removeDocument } from './records.js';
import * as schemas from './schemas.js';
import { receiveDocumentSave } from './upload.js';
import {
  documentDb,
  readJob,
  readJobFile,
  readLastCommonValues,
  selectableForms,
  startJob,
} from './service.js';

const formFileResponse = {
  content: {
    'application/x-hwp': { schema: { type: 'string', format: 'binary' } },
    'application/hwp+zip': { schema: { type: 'string', format: 'binary' } },
  },
};

export function documentRoutes(app: AppInstance, storage: ObjectStorage | undefined): void {
  app.get(
    '/selectable-forms',
    { config: { requestCode: 'C15' }, schema: { response: { 200: schemas.SelectableForms } } },
    () => selectableForms(documentDb(app)),
  );
  app.post(
    '/cases/:caseId/document-jobs',
    {
      config: { requestCode: 'C16' },
      schema: {
        headers: IdempotencyHeaders,
        params: schemas.CaseParams,
        body: schemas.StartJob,
        response: { 201: schemas.JobStarted },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await startJob(
          documentDb(app),
          saveRequestOf(req, 'document_job_start'),
          req.account!.sessionId,
          clientOf(req),
          req.params.caseId,
          req.body,
        ),
        (id) => '/api/v1/document-jobs/' + id,
      ),
  );
  app.get(
    '/document-jobs/:jobId',
    {
      config: { requestCode: 'C17' },
      schema: { params: schemas.JobParams, response: { 200: schemas.JobValues } },
    },
    (req) =>
      readJob(
        documentDb(app),
        app.patientCrypto,
        { account: req.account!, client: clientOf(req), log: req.log },
        req.params.jobId,
      ),
  );
  app.get(
    '/document-jobs/:jobId/forms/:formId/file',
    {
      config: { requestCode: 'C18' },
      schema: { params: schemas.JobFileParams, response: { 200: formFileResponse } },
    },
    async (req, reply) => {
      const file = await readJobFile(
        documentDb(app),
        storage,
        req.account!,
        req.params.jobId,
        req.params.formId,
      );
      return reply
        .header('Content-Disposition', contentDisposition(file.filename))
        .type(file.contentType)
        .send(file.bytes);
    },
  );
  app.get(
    '/cases/:caseId/last-common-values',
    {
      config: { requestCode: 'C19' },
      schema: { params: schemas.CaseParams, response: { 200: schemas.LastCommonValues } },
    },
    (req) =>
      readLastCommonValues(
        documentDb(app),
        { account: req.account!, client: clientOf(req), log: req.log },
        req.params.caseId,
      ),
  );
}

function multipartBody(meta: TSchema, required: boolean) {
  const file = Type.String({ format: 'binary' });
  return Type.Object(
    { meta, file: required ? file : Type.Optional(file) },
    { additionalProperties: false },
  );
}

export async function writtenDocumentRoutes(
  app: AppInstance,
  storage: DocumentStorage | undefined,
  diskCopy: DocumentDiskCopy | undefined,
) {
  await app.register(multipart);
  const traceLimit = app.log.level === 'trace' ? { logLevel: 'debug' as const } : {};
  const casePath = '/cases/:caseId/documents';
  const documentPath = '/documents/:documentId';

  app.get(
    casePath,
    {
      config: { requestCode: 'C20' },
      schema: { params: schemas.CaseParams, response: { 200: schemas.DocumentList } },
    },
    (req) =>
      listDocuments(
        documentDb(app),
        { account: req.account!, client: clientOf(req), log: req.log },
        req.params.caseId,
      ),
  );
  app.get(
    documentPath,
    {
      config: { requestCode: 'C21' },
      schema: { params: schemas.DocumentParams, response: { 200: schemas.Document } },
    },
    (req) =>
      readDocument(
        documentDb(app),
        { account: req.account!, client: clientOf(req), log: req.log },
        req.params.documentId,
      ),
  );
  app.get(
    documentPath + '/edit-values',
    {
      config: { requestCode: 'C23' },
      schema: { params: schemas.DocumentParams, response: { 200: schemas.EditValues } },
    },
    (req) =>
      readDocumentEditValues(
        documentDb(app),
        app.patientCrypto,
        { account: req.account!, client: clientOf(req), log: req.log },
        req.params.documentId,
      ),
  );
  app.post(
    casePath,
    {
      ...traceLimit,
      bodyLimit: BODY_LIMITS.documentFileBytes + BODY_LIMITS.jsonBytes,
      config: {
        requestCode: 'C24',
        swaggerTransform: ({ schema, url }) => ({
          url,
          schema: {
            ...schema,
            consumes: ['multipart/form-data'],
            body: multipartBody(schemas.CreateMeta, true),
          },
        }),
      },
      schema: {
        params: schemas.CaseParams,
        headers: IdempotencyHeaders,
        response: { 201: schemas.DocumentCreated },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await receiveDocumentSave(req, documentDb(app), req.params, storage, diskCopy),
        (id) => '/api/v1/documents/' + id,
      ),
  );
  app.put(
    documentPath,
    {
      ...traceLimit,
      bodyLimit: BODY_LIMITS.documentFileBytes + BODY_LIMITS.jsonBytes,
      config: {
        requestCode: 'C25',
        swaggerTransform: ({ schema, url }) => ({
          url,
          schema: {
            ...schema,
            consumes: ['multipart/form-data'],
            body: multipartBody(schemas.UpdateMeta, false),
          },
        }),
      },
      schema: {
        params: schemas.DocumentParams,
        headers: IdempotencyHeaders,
        response: { 200: schemas.DocumentSaved },
      },
    },
    async (req, reply) =>
      sendSave(
        reply,
        await receiveDocumentSave(req, documentDb(app), req.params, storage, diskCopy),
      ),
  );
  app.delete(
    documentPath,
    {
      config: { requestCode: 'C26' },
      schema: {
        params: schemas.DocumentParams,
        headers: IdempotencyHeaders,
        response: { 204: Type.Null() },
      },
      preHandler: rejectBody,
    },
    async (req, reply) =>
      sendSave(
        reply,
        await removeDocument(
          documentDb(app),
          saveRequestOf(req, 'document_delete'),
          clientOf(req),
          req.params.documentId,
        ),
      ),
  );
}
