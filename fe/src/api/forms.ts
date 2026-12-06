import type { paths } from '@wccm/shared';
import { record, type ApiClient } from './client';

const path = '/api/v1/forms';
type FormsApi = paths[typeof path];
type FormList = FormsApi['get']['responses'][200]['content']['application/json'];
export type FormRow = FormList['items'][number];
export type FormStatus = FormRow['status'];
export type FormMeta = FormsApi['post']['requestBody']['content']['multipart/form-data']['meta'];
export type FormCreated = FormsApi['post']['responses'][201]['content']['application/json'];
type Suspend = paths['/api/v1/forms/{formId}/suspend']['post'];
type Resume = paths['/api/v1/forms/{formId}/resume']['post'];
type SuspendInput = Suspend['requestBody']['content']['application/json'];
type ResumeInput = Resume['requestBody']['content']['application/json'];
type StateResult = Suspend['responses'][200]['content']['application/json'];
type Current = { requestId: string; isCurrent: () => boolean };

export const formsKey = ['forms'] as const;

function readText(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('양식의 응답 형식이 다릅니다.');
  return value;
}

function readNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1)
    throw new TypeError('양식의 응답 형식이 다릅니다.');
  return value;
}

function readFormat(value: unknown): FormRow['fileFormat'] {
  if (value !== 'hwp' && value !== 'hwpx') throw new TypeError('양식 파일 형식이 다릅니다.');
  return value;
}

export function parseFormState(raw: unknown): StateResult {
  const status = record(raw)['status'];
  if (status !== 'setup' && status !== 'active' && status !== 'suspended')
    throw new TypeError('양식 상태가 다릅니다.');
  return { status };
}

function parseFormFile(value: Record<string, unknown>) {
  return {
    id: readText(value['id']),
    fileFormat: readFormat(value['fileFormat']),
    pageCount: readNumber(value['pageCount']),
    savedAt: readText(value['savedAt']),
    savedByName: readText(value['savedByName']),
  };
}

export function parseFormCreated(raw: unknown): FormCreated {
  const value = record(raw);
  if (value['status'] !== 'setup') throw new TypeError('등록한 양식 상태가 다릅니다.');
  return { ...parseFormFile(value), version: readNumber(value['version']), status: 'setup' };
}

export function parseFormGroup(raw: unknown): FormRow['group'] {
  if (raw === null) return null;
  const group = record(raw);
  return { code: readNumber(group['code']), label: readText(group['label']) };
}

function parseList(raw: unknown): FormList {
  const items = record(raw)['items'];
  if (!Array.isArray(items)) throw new TypeError('양식 목록의 응답 형식이 다릅니다.');
  return {
    items: items.map((item: unknown) => {
      const value = record(item);
      const hasPendingDraft = value['hasPendingDraft'];
      if (typeof hasPendingDraft !== 'boolean') throw new TypeError('양식 설정 상태가 다릅니다.');
      return {
        ...parseFormFile(value),
        ...parseFormState(value),
        name: readText(value['name']),
        editionLabel: readText(value['editionLabel']),
        group: parseFormGroup(value['group']),
        hasPendingDraft,
      };
    }),
  };
}

export function parseFormRemoved(raw: unknown): undefined {
  if (raw !== null && raw !== undefined) throw new TypeError('양식 삭제의 응답 형식이 다릅니다.');
  return undefined;
}

export function formsApi(api: ApiClient) {
  return {
    list: (isCurrent: () => boolean, signal?: AbortSignal) =>
      api.request(path, { isCurrent, ...(signal ? { signal } : {}), parse: parseList }),
    register: (meta: FormMeta, file: File, current: Current) => {
      const upload = new FormData();
      upload.append('meta', JSON.stringify(meta));
      upload.append('file', file);
      return api.request(path, { method: 'POST', upload, ...current, parse: parseFormCreated });
    },
    suspend: (id: string, body: SuspendInput, current: Current) =>
      api.request(path + '/' + encodeURIComponent(id) + '/suspend', {
        method: 'POST',
        body,
        ...current,
        parse: parseFormState,
      }),
    resume: (id: string, body: ResumeInput, current: Current) =>
      api.request(path + '/' + encodeURIComponent(id) + '/resume', {
        method: 'POST',
        body,
        ...current,
        parse: parseFormState,
      }),
    remove: (id: string, current: Current) =>
      api.request(path + '/' + encodeURIComponent(id), {
        method: 'DELETE',
        ...current,
        parse: parseFormRemoved,
      }),
  };
}
