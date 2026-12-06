import { isFieldRef, type paths } from '@wccm/shared';
import { record, type ApiClient } from './client';
import { parseFormGroup, parseFormState } from './forms';

type SettingsApi = paths['/api/v1/forms/{formId}/settings'];
type ChecksApi = paths['/api/v1/forms/{formId}/settings/checks']['post'];
type PdfApi = paths['/api/v1/forms/{formId}/settings/check-pdf']['post'];
type ApplyApi = paths['/api/v1/forms/{formId}/settings/apply']['post'];
export type FormSettings = SettingsApi['get']['responses'][200]['content']['application/json'];
export type SettingsInput = SettingsApi['put']['requestBody']['content']['application/json'];
export type FormField = SettingsInput['fields'][number];
export type Basis = SettingsInput['basis'];
type CheckInput = ChecksApi['requestBody']['content']['application/json'];
export type CheckKind = CheckInput['kinds'][number];
export type FormChecks = NonNullable<FormSettings['draft']>['checks'];
type PdfMeta = PdfApi['requestBody']['content']['multipart/form-data']['meta'];
type Current = { requestId: string; isCurrent: () => boolean };
export const emptyChecks: FormChecks = { preview: null, hwp: null, pdf: null, print: null };

function invalid(): never {
  throw new TypeError('공용 폼 설정의 응답 형식이 다릅니다.');
}
function string(value: unknown): string {
  return typeof value === 'string' ? value : invalid();
}
function integer(value: unknown, min = 0): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min
    ? value
    : invalid();
}
function nullable<T>(value: unknown, parse: (raw: unknown) => T): T | null {
  return value === null ? null : parse(value);
}
function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : invalid();
}

function parseChecks(raw: unknown): FormChecks {
  const value = record(raw);
  return {
    preview: nullable(value['preview'], string),
    hwp: nullable(value['hwp'], string),
    pdf: nullable(value['pdf'], string),
    print: nullable(value['print'], string),
  };
}

export function parseFormField(raw: unknown): FormField {
  const value = record(raw);
  const ref = string(value['fieldRef']);
  const mode = value['mode'];
  const checked = value['defaultChecked'];
  if (
    !isFieldRef(ref) ||
    (mode !== null && mode !== 'value' && mode !== 'fixed' && mode !== 'check' && mode !== 'manual')
  )
    invalid();
  if (checked !== null && typeof checked !== 'boolean') invalid();
  return {
    fieldRef: ref,
    label: string(value['label']),
    pageNo: integer(value['pageNo'], 1),
    sortOrder: integer(value['sortOrder']),
    mode,
    sourceKey: nullable(value['sourceKey'], string),
    commonItemId: nullable(value['commonItemId'], string),
    fixedText: nullable(value['fixedText'], string),
    defaultChecked: checked,
  };
}

function parseSettings(raw: unknown): FormSettings {
  const value = record(raw);
  const form = record(value['form']);
  const basis = record(value['basis']);
  const fileFormat = form['fileFormat'];
  if (fileFormat !== 'hwp' && fileFormat !== 'hwpx') invalid();
  return {
    form: {
      id: string(form['id']),
      name: string(form['name']),
      editionLabel: string(form['editionLabel']),
      group: parseFormGroup(form['group'] ?? null),
      fileFormat,
      pageCount: integer(form['pageCount'], 1),
      ...parseFormState(form),
    },
    applied: nullable(value['applied'], (rawApplied) => {
      const applied = record(rawApplied);
      return {
        revisionNo: integer(applied['revisionNo'], 1),
        appliedAt: string(applied['appliedAt']),
        appliedByName: string(applied['appliedByName']),
      };
    }),
    draft: nullable(value['draft'], (rawDraft) => {
      const draft = record(rawDraft);
      return {
        revisionId: string(draft['revisionId']),
        revisionNo: integer(draft['revisionNo'], 1),
        version: integer(draft['version'], 1),
        savedAt: string(draft['savedAt']),
        savedByName: string(draft['savedByName']),
        checks: parseChecks(draft['checks']),
        undecidedCount: integer(draft['undecidedCount']),
      };
    }),
    basis: {
      appliedRevisionId: nullable(basis['appliedRevisionId'], string),
      draftRevisionId: nullable(basis['draftRevisionId'], string),
      draftVersion: nullable(basis['draftVersion'], (version) => integer(version, 1)),
    },
    fields: array(value['fields']).map(parseFormField),
    commonItems: array(value['commonItems']).map((rawItem) => {
      const item = record(rawItem);
      return {
        id: string(item['id']),
        name: string(item['name']),
        sortOrder: integer(item['sortOrder']),
      };
    }),
  };
}

function confirmation(value: Record<string, unknown>) {
  return {
    id: string(value['id']),
    version: integer(value['version'], 1),
    savedAt: string(value['savedAt']),
    savedByName: string(value['savedByName']),
  };
}
export function parseSettingsSaved(
  raw: unknown,
): SettingsApi['put']['responses'][200]['content']['application/json'] {
  const value = record(raw);
  return {
    ...confirmation(value),
    revisionNo: integer(value['revisionNo'], 1),
    undecidedCount: integer(value['undecidedCount']),
  };
}
export function parseChecksSaved(
  raw: unknown,
): ChecksApi['responses'][200]['content']['application/json'] {
  const value = record(raw);
  return { ...confirmation(value), checks: parseChecks(value['checks']) };
}
export function parseApplied(
  raw: unknown,
): ApplyApi['responses'][200]['content']['application/json'] {
  const value = record(raw);
  return {
    revisionNo: integer(value['revisionNo'], 1),
    appliedAt: string(value['appliedAt']),
    appliedByName: string(value['appliedByName']),
    ...parseFormState(value),
  };
}
function file(raw: unknown, header: (name: string) => string | null) {
  const length = header('content-length');
  if (
    !(raw instanceof Uint8Array) ||
    !raw.byteLength ||
    (length !== null && raw.byteLength !== Number(length))
  )
    invalid();
  return raw;
}

export function formSetupApi(api: ApiClient, formId: string) {
  const base = '/api/v1/forms/' + encodeURIComponent(formId);
  const settings = base + '/settings';
  return {
    read: (isCurrent: () => boolean, signal?: AbortSignal) =>
      api.request(settings, { isCurrent, ...(signal ? { signal } : {}), parse: parseSettings }),
    file: (signal: AbortSignal) =>
      api.request(base + '/file', {
        signal,
        isCurrent: () => !signal.aborted,
        binary: true,
        parse: (raw, header) => file(raw, header),
      }),
    save: (body: SettingsInput, current: Current) =>
      api.request(settings, { method: 'PUT', body, ...current, parse: parseSettingsSaved }),
    checks: (body: CheckInput, current: Current) =>
      api.request(settings + '/checks', {
        method: 'POST',
        body,
        ...current,
        parse: parseChecksSaved,
      }),
    pdf: (meta: PdfMeta, doc: File, signal: AbortSignal) => {
      const upload = new FormData();
      upload.append('meta', JSON.stringify(meta));
      upload.append('file', doc);
      return api.request(settings + '/check-pdf', {
        method: 'POST',
        upload,
        signal,
        binary: true,
        isCurrent: () => !signal.aborted,
        parse: (raw, header) => {
          if (header('content-type')?.split(';')[0] !== 'application/pdf') invalid();
          return {
            blob: new Blob([new Uint8Array(file(raw, header))], { type: 'application/pdf' }),
            disposition: header('content-disposition'),
          };
        },
      });
    },
    apply: (body: { basis: Basis }, current: Current) =>
      api.request(settings + '/apply', { method: 'POST', body, ...current, parse: parseApplied }),
  };
}
