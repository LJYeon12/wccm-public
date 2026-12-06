import type { paths } from '@wccm/shared';
import { record, type ApiClient } from './client';

const path = '/api/v1/common-items';
type ItemsApi = paths[typeof path];
export type CommonItemsList = ItemsApi['get']['responses'][200]['content']['application/json'];
export type CommonItem = CommonItemsList['items'][number];
export type LinkedForm = CommonItem['linkedForms'][number];
type SaveInput = ItemsApi['put']['requestBody']['content']['application/json'];
type SaveResult = ItemsApi['put']['responses'][200]['content']['application/json'];
export type DeleteResult =
  paths['/api/v1/common-items/{itemId}']['delete']['responses'][200]['content']['application/json'];
type Current = { requestId: string; isCurrent: () => boolean };
export const commonItemsKey = ['common-items'] as const;

function readString(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('공통 항목의 응답 형식이 다릅니다.');
  return value;
}

function readInteger(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new TypeError('공통 항목의 응답 형식이 다릅니다.');
  return value;
}

function readNamedId(raw: unknown): LinkedForm {
  const value = record(raw);
  return { id: readString(value['id']), name: readString(value['name']) };
}

export function readLinkedForms(raw: unknown): LinkedForm[] {
  if (!Array.isArray(raw)) throw new TypeError('연결 양식의 응답 형식이 다릅니다.');
  return raw.map(readNamedId);
}

export function parseCommonItemsSaved(raw: unknown): SaveResult {
  const value = record(raw);
  return {
    version: readInteger(value['version']),
    savedAt: readString(value['savedAt']),
    savedByName: readString(value['savedByName']),
  };
}

function parseList(raw: unknown): CommonItemsList {
  const value = record(raw);
  const items = value['items'];
  if (!Array.isArray(items)) throw new TypeError('공통 항목 목록의 응답 형식이 다릅니다.');
  return {
    ...parseCommonItemsSaved(value),
    dateItem: readNamedId(value['dateItem']),
    items: items.map((item: unknown) => {
      const row = record(item);
      return {
        ...readNamedId(row),
        sortOrder: readInteger(row['sortOrder']),
        linkedForms: readLinkedForms(row['linkedForms']),
      };
    }),
  };
}

export function parseCommonItemDeleted(raw: unknown): DeleteResult {
  const value = record(raw);
  return {
    listVersion: readInteger(value['listVersion']),
    previousListVersion: readInteger(value['previousListVersion']),
  };
}

export function commonItemsApi(api: ApiClient) {
  return {
    list: (isCurrent: () => boolean, signal?: AbortSignal) =>
      api.request(path, { isCurrent, ...(signal ? { signal } : {}), parse: parseList }),
    save: (body: SaveInput, current: Current) =>
      api.request(path, { method: 'PUT', body, ...current, parse: parseCommonItemsSaved }),
    remove: (id: string, current: Current) =>
      api.request(`${path}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        ...current,
        parse: parseCommonItemDeleted,
      }),
  };
}
