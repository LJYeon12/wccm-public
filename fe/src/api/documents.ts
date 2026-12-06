import type { paths } from '@wccm/shared';
import { record, type ApiClient } from './client';
import { parseFormField } from './formSetup';
import { parseFormGroup } from './forms';
import { apiTiming } from './config';
import { DownloadLengthError, downloadFileName } from './downloadResponse';

type SelectableApi = paths['/api/v1/selectable-forms']['get'];
type StartApi = paths['/api/v1/cases/{caseId}/document-jobs']['post'];
type JobApi = paths['/api/v1/document-jobs/{jobId}']['get'];
type JobFileApi = paths['/api/v1/document-jobs/{jobId}/forms/{formId}/file']['get'];
type LastApi = paths['/api/v1/cases/{caseId}/last-common-values']['get'];
type CaseDocumentsApi = paths['/api/v1/cases/{caseId}/documents'];
type DocumentApi = paths['/api/v1/documents/{documentId}'];
type FileApi = paths['/api/v1/documents/{documentId}/file']['get'];
type EditApi = paths['/api/v1/documents/{documentId}/edit-values']['get'];
type ExportApi = paths['/api/v1/documents/export']['post'];

type SelectableForms = SelectableApi['responses'][200]['content']['application/json'];
export type SelectableForm = SelectableForms['items'][number];
export type StartDocumentJobInput = StartApi['requestBody']['content']['application/json'];
export type DocumentJobStarted = StartApi['responses'][201]['content']['application/json'];
export type DocumentJobValues = JobApi['responses'][200]['content']['application/json'];
export type JobForm = DocumentJobValues['forms'][number];
export type DocumentField = JobForm['fields'][number];
export type LastCommonValues = LastApi['responses'][200]['content']['application/json'];
type DocumentList = CaseDocumentsApi['get']['responses'][200]['content']['application/json'];
export type DocumentRow = DocumentList['items'][number];
export type WrittenDocument = DocumentApi['get']['responses'][200]['content']['application/json'];
export type DocumentEditValues = EditApi['responses'][200]['content']['application/json'];
export type DocumentFileQuery = FileApi['parameters']['query'];
export type DocumentFileHeaders = FileApi['responses'][200]['headers'];
export type DownloadFormat = NonNullable<NonNullable<DocumentFileQuery>['format']>;
export type CreateDocumentMeta =
  CaseDocumentsApi['post']['requestBody']['content']['multipart/form-data']['meta'];
export type UpdateDocumentMeta =
  DocumentApi['put']['requestBody']['content']['multipart/form-data']['meta'];
export type DocumentSaveValues = Pick<
  CreateDocumentMeta,
  'authorValue' | 'writeDate' | 'commonValues'
>;
export type DocumentCreated =
  CaseDocumentsApi['post']['responses'][201]['content']['application/json'];
export type DocumentSaved = DocumentApi['put']['responses'][200]['content']['application/json'];
export type ExportDocumentsInput = ExportApi['requestBody']['content']['application/json'];
export type ExportDocumentsHeaders = ExportApi['responses'][200]['headers'];

interface ReadOptions {
  isCurrent?: () => boolean;
  signal?: AbortSignal;
}
type SaveOptions = ReadOptions & { requestId: string; isCurrent: () => boolean };

function invalid(): never {
  throw new TypeError('작성 문서 API의 응답 형식이 다릅니다.');
}
function string(value: unknown): string {
  return typeof value === 'string' ? value : invalid();
}
function integer(value: unknown, min: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min
    ? value
    : invalid();
}
function boolean(value: unknown): boolean {
  return typeof value === 'boolean' ? value : invalid();
}
function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : invalid();
}
function fileFormat(value: unknown): JobForm['fileFormat'] {
  return value === 'hwp' || value === 'hwpx' ? value : invalid();
}
function textOrNull(value: unknown): string | null {
  return value === null ? value : string(value);
}

function parseFormSummary(value: Record<string, unknown>) {
  return {
    id: string(value['id']),
    name: string(value['name']),
    editionLabel: string(value['editionLabel']),
  };
}

function parseSelectableForms(raw: unknown): SelectableForms {
  return {
    items: array(record(raw)['items']).map((item) => {
      const value = record(item);
      return {
        ...parseFormSummary(value),
        group: parseFormGroup(value['group']),
        pageCount: integer(value['pageCount'], 1),
      };
    }),
  };
}

export function parseDocumentJobStarted(raw: unknown): DocumentJobStarted {
  const value = record(raw);
  return { id: string(value['id']), startedAt: string(value['startedAt']) };
}

function parsePatient(raw: unknown): DocumentJobValues['patient'] {
  const value = record(raw);
  return {
    name: string(value['name']),
    phone: string(value['phone']),
    phoneCountry: string(value['phoneCountry']),
    address: string(value['address']),
    occupation: string(value['occupation']),
    rrn: string(value['rrn']),
    birthDate: textOrNull(value['birthDate']),
    canAccessRrn: boolean(value['canAccessRrn']),
  };
}

function parseCase(raw: unknown): DocumentJobValues['case'] {
  const value = record(raw);
  return {
    name: string(value['name']),
    diagnoses: array(value['diagnoses']).map((row) => {
      const diagnosis = record(row);
      const major = diagnosis['major'];
      if (major !== null && major !== 'injury' && major !== 'disease' && major !== 'other')
        invalid();
      return { major, sub: textOrNull(diagnosis['sub']), text: string(diagnosis['text']) };
    }),
  };
}

function parseJobForm(raw: unknown): JobForm {
  const value = record(raw);
  return {
    formId: string(value['formId']),
    revisionId: string(value['revisionId']),
    name: string(value['name']),
    editionLabel: string(value['editionLabel']),
    fileFormat: fileFormat(value['fileFormat']),
    pageCount: integer(value['pageCount'], 1),
    fields: array(value['fields']).map(parseFormField),
  };
}

function parseJob(raw: unknown): DocumentJobValues {
  const value = record(raw);
  const writer = record(value['writer']);
  return {
    forms: array(value['forms']).map(parseJobForm),
    commonItems: array(value['commonItems']).map((item) => {
      const common = record(item);
      return {
        id: string(common['id']),
        name: string(common['name']),
        sortOrder: integer(common['sortOrder'], 0),
      };
    }),
    dateItemId: string(value['dateItemId']),
    patient: parsePatient(value['patient']),
    case: parseCase(value['case']),
    writer: {
      authorDefault: string(writer['authorDefault']),
      writeDateDefault: string(writer['writeDateDefault']),
    },
  };
}

const hwpTypes = {
  'application/x-hwp': true,
  'application/hwp+zip': true,
} satisfies Record<keyof JobFileApi['responses'][200]['content'], true>;

function parseJobFile(raw: unknown, header: (name: string) => string | null): Uint8Array {
  const type = header('content-type')?.split(';')[0]?.trim().toLowerCase();
  const length = header('content-length');
  if (
    !(raw instanceof Uint8Array) ||
    !raw.byteLength ||
    !type ||
    !Object.hasOwn(hwpTypes, type) ||
    (length !== null && raw.byteLength !== Number(length))
  )
    invalid();
  return raw;
}

function parseCommonValue(
  value: Record<string, unknown>,
): DocumentSaveValues['commonValues'][number] {
  return { commonItemId: string(value['commonItemId']), value: string(value['value']) };
}

function parseLastCommonValues(raw: unknown): LastCommonValues {
  const value = record(raw);
  if (value['items'] === null) return { items: null };
  return {
    items: array(value['items']).map((row) => parseCommonValue(record(row))),
    savedByName: string(value['savedByName']),
    savedAt: string(value['savedAt']),
  };
}

function parseDocumentRow(value: Record<string, unknown>): DocumentRow {
  return {
    id: string(value['id']),
    name: string(value['name']),
    form: parseFormSummary(record(value['form'])),
    createdDate: string(value['createdDate']),
  };
}

export function parseWrittenDocument(raw: unknown): WrittenDocument {
  const value = record(raw);
  return {
    ...parseDocumentRow(value),
    caseId: string(value['caseId']),
    revisionId: string(value['revisionId']),
    fileFormat: fileFormat(value['fileFormat']),
    fileSize: integer(value['fileSize'], 1),
    savedAt: string(value['savedAt']),
    savedByName: string(value['savedByName']),
    version: integer(value['version'], 1),
  };
}

function parseEditValues(raw: unknown): DocumentEditValues {
  const value = record(raw);
  const writer = record(value['writer']);
  return {
    document: parseWrittenDocument(value['document']),
    fields: array(value['fields']).map(parseFormField),
    commonValues: array(value['commonValues']).map((item) => {
      const common = record(item);
      return {
        ...parseCommonValue(common),
        name: string(common['name']),
        sortOrder: integer(common['sortOrder'], 0),
        deleted: boolean(common['deleted']),
      };
    }),
    writer: { authorValue: string(writer['authorValue']), writeDate: string(writer['writeDate']) },
    patient: parsePatient(value['patient']),
    case: parseCase(value['case']),
  };
}

function parseSaveReceipt(value: Record<string, unknown>) {
  return {
    id: string(value['id']),
    version: integer(value['version'], 1),
    savedAt: string(value['savedAt']),
    savedByName: string(value['savedByName']),
  };
}

export function parseDocumentCreated(raw: unknown): DocumentCreated {
  const value = record(raw);
  return { ...parseSaveReceipt(value), createdDate: string(value['createdDate']) };
}

export function parseDocumentSaved(raw: unknown): DocumentSaved {
  const value = record(raw);
  const receipt = parseSaveReceipt(value);
  if (value['unchanged'] === undefined) return receipt;
  if (value['unchanged'] !== true) invalid();
  return { ...receipt, unchanged: true };
}

function documentUpload(meta: CreateDocumentMeta | UpdateDocumentMeta, file?: File): FormData {
  const upload = new FormData();
  upload.append('meta', JSON.stringify(meta));
  if (file) upload.append('file', file);
  return upload;
}

type Header = (name: string) => string | null;

function parseDownload(raw: unknown, header: Header, types: Readonly<Record<string, true>>) {
  const length = header('content-length');
  if (
    !(raw instanceof Uint8Array) ||
    !(raw.buffer instanceof ArrayBuffer) ||
    length === null ||
    !/^\d+$/u.test(length)
  )
    invalid();
  // 공용 파서는 예외를 연결 오류로 처리합니다. 크기 불일치는 파서 밖으로 전달합니다.
  if (raw.byteLength !== Number(length)) return null;
  const name = downloadFileName(header('content-disposition'));
  const type = header('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (!raw.byteLength || !name || !type || !Object.hasOwn(types, type)) invalid();
  const contents = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  return { name, blob: new Blob([contents], { type }) };
}

function requireDownload<T>(file: T | null): T {
  if (file === null) throw new DownloadLengthError();
  return file;
}

export function parseDocumentRemoved(raw: unknown): undefined {
  if (raw !== undefined && raw !== null) invalid();
  return undefined;
}

const prefix = '/api/v1';
const segment = encodeURIComponent;
const casePath = (id: string) => prefix + '/cases/' + segment(id);
const jobPath = (id: string) => prefix + '/document-jobs/' + segment(id);
const documentPath = (id: string) => prefix + '/documents/' + segment(id);
function documentFilePath(id: string, version: number, format: DownloadFormat, download = false) {
  const query = new URLSearchParams({ version: String(version), format });
  if (download) query.set('download', 'true');
  return documentPath(id) + '/file?' + query.toString();
}

export function documentsApi(api: ApiClient) {
  return {
    listSelectableForms: (options?: ReadOptions) =>
      api.request(prefix + '/selectable-forms', { ...options, parse: parseSelectableForms }),
    startJob: (caseId: string, body: StartDocumentJobInput, options: SaveOptions) =>
      api.request(casePath(caseId) + '/document-jobs', {
        ...options,
        method: 'POST',
        body,
        parse: parseDocumentJobStarted,
      }),
    readJob: (jobId: string, options?: ReadOptions) =>
      api.request(jobPath(jobId), { ...options, parse: parseJob }),
    readJobFile: (jobId: string, formId: string, options?: ReadOptions) =>
      api.request(jobPath(jobId) + '/forms/' + segment(formId) + '/file', {
        ...options,
        binary: true,
        parse: parseJobFile,
      }),
    readLastCommonValues: (caseId: string, options?: ReadOptions) =>
      api.request(casePath(caseId) + '/last-common-values', {
        ...options,
        parse: parseLastCommonValues,
      }),
    list: (caseId: string, options?: ReadOptions) =>
      api.request(casePath(caseId) + '/documents', {
        ...options,
        parse: (raw): DocumentList => ({
          items: array(record(raw)['items']).map((row) => parseDocumentRow(record(row))),
        }),
      }),
    read: (documentId: string, options?: ReadOptions) =>
      api.request(documentPath(documentId), { ...options, parse: parseWrittenDocument }),
    create: (caseId: string, meta: CreateDocumentMeta, file: File, options: SaveOptions) =>
      api.request(casePath(caseId) + '/documents', {
        ...options,
        method: 'POST',
        upload: documentUpload(meta, file),
        parse: parseDocumentCreated,
      }),
    update: (
      documentId: string,
      meta: UpdateDocumentMeta,
      file: File | undefined,
      options: SaveOptions,
    ) =>
      api.request(documentPath(documentId), {
        ...options,
        method: 'PUT',
        upload: documentUpload(meta, file),
        parse: parseDocumentSaved,
      }),
    readEditValues: (documentId: string, options?: ReadOptions) =>
      api.request(documentPath(documentId) + '/edit-values', {
        ...options,
        parse: parseEditValues,
      }),
    readOriginalFile: (documentId: string, version: number, options?: ReadOptions) =>
      api.request(documentFilePath(documentId, version, 'original'), {
        ...options,
        binary: true,
        parse: (raw, header) => {
          if (header('x-wccm-version') !== String(version)) invalid();
          return parseJobFile(raw, header);
        },
      }),
    downloadDocument: (
      documentId: string,
      version: number,
      format: DownloadFormat,
      options?: ReadOptions,
    ) =>
      api
        .request(documentFilePath(documentId, version, format, true), {
          ...options,
          binary: true,
          timeoutMs: apiTiming.readMs + (format === 'pdf' ? apiTiming.pdfPerDocumentMs : 0),
          parse: (raw, header) => {
            if (header('x-wccm-version') !== String(version)) invalid();
            return parseDownload(
              raw,
              header,
              format === 'original' ? hwpTypes : { 'application/pdf': true },
            );
          },
        })
        .then(requireDownload),
    exportDocuments: (body: ExportDocumentsInput, options?: ReadOptions) => {
      const requestedIds = new Map(body.documents.map(({ id }) => [id.toLowerCase(), id]));
      return api
        .request(prefix + '/documents/export', {
          ...options,
          method: 'POST',
          body: { ...body, allowPartial: body.allowPartial ?? false },
          binary: true,
          timeoutMs:
            apiTiming.readMs +
            (body.format === 'pdf'
              ? Math.min(
                  body.documents.length * apiTiming.pdfPerDocumentMs,
                  apiTiming.documentExportMs,
                )
              : apiTiming.documentExportMs),
          parse: (raw, header) => {
            const file = parseDownload(raw, header, { 'application/zip': true });
            if (!file) return null;
            const excludedDocumentIds = new Set(
              (header('x-wccm-export-excluded') ?? '').split(',').flatMap((value) => {
                const id = requestedIds.get(value.trim().toLowerCase());
                return id ? [id] : [];
              }),
            );
            return { ...file, excludedDocumentIds: [...excludedDocumentIds] };
          },
        })
        .then(requireDownload);
    },
    remove: (documentId: string, options: SaveOptions) =>
      api.request(documentPath(documentId), {
        ...options,
        method: 'DELETE',
        parse: parseDocumentRemoved,
      }),
  };
}
