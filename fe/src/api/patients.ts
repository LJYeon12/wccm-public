// 환자 API(B3 검색, B4 주민번호 미리 확인, B5 등록, B6 상세)와 한국 시각 표시(FR-ST-07, FR-SY-10).
import type { paths } from '@wccm/shared';
import { record, type ApiClient } from './client';

export type PatientSearchInput =
  paths['/api/v1/patients/search']['post']['requestBody']['content']['application/json'];
export type PatientSearchResponse =
  paths['/api/v1/patients/search']['post']['responses'][200]['content']['application/json'];
export type PatientSearchItem = PatientSearchResponse['items'][number];
export type PatientSearchMatchKind = PatientSearchResponse['matchKind'];

export type PatientRrnCheckInput =
  paths['/api/v1/patients/rrn-check']['post']['requestBody']['content']['application/json'];
export type PatientRrnCheckResponse =
  paths['/api/v1/patients/rrn-check']['post']['responses'][200]['content']['application/json'];

export type PatientCreateInput =
  paths['/api/v1/patients']['post']['requestBody']['content']['application/json'];
export type PatientCreated =
  paths['/api/v1/patients']['post']['responses'][201]['content']['application/json'];

export type PatientDetail =
  paths['/api/v1/patients/{patientId}']['get']['responses'][200]['content']['application/json'];
export type PatientUpdateInput =
  paths['/api/v1/patients/{patientId}']['put']['requestBody']['content']['application/json'];
type PatientUpdated =
  paths['/api/v1/patients/{patientId}']['put']['responses'][200]['content']['application/json'];
type PatientSaveConfirmation = Pick<PatientUpdated, 'id' | 'version' | 'savedAt' | 'savedByName'>;

interface SaveRequest {
  requestId: string;
  isCurrent: () => boolean;
}

export const patientDetailQueryKey = (patientId: string) => ['patient', patientId] as const;
export const patientSearchQueryKey = (query: string, page: number, seq: number) =>
  ['patient-search', query, page, seq] as const;

function parseSearchItem(raw: unknown): PatientSearchItem {
  const v = record(raw);
  if (
    typeof v['id'] !== 'string' ||
    typeof v['name'] !== 'string' ||
    typeof v['phone'] !== 'string' ||
    typeof v['rrnMasked'] !== 'string' ||
    typeof v['inProgressCaseCount'] !== 'number' ||
    !(v['latestCaseDate'] === null || typeof v['latestCaseDate'] === 'string')
  ) {
    throw new TypeError('환자 검색 결과 항목의 모양이 다릅니다.');
  }
  return {
    id: v['id'],
    name: v['name'],
    phone: v['phone'],
    rrnMasked: v['rrnMasked'],
    inProgressCaseCount: v['inProgressCaseCount'],
    latestCaseDate: v['latestCaseDate'],
  };
}

export function parsePatientSearch(raw: unknown): PatientSearchResponse {
  const v = record(raw);
  const items = v['items'];
  const matchKind = v['matchKind'];
  if (
    !Array.isArray(items) ||
    typeof v['page'] !== 'number' ||
    v['pageSize'] !== 20 ||
    typeof v['total'] !== 'number' ||
    (matchKind !== 'name' && matchKind !== 'phone_last4' && matchKind !== 'birth6')
  ) {
    throw new TypeError('환자 검색 응답의 모양이 다릅니다.');
  }
  return {
    items: items.map(parseSearchItem),
    page: v['page'],
    pageSize: 20,
    total: v['total'],
    matchKind,
  };
}

export function parsePatientDetail(raw: unknown): PatientDetail {
  const v = record(raw);
  if (
    typeof v['id'] !== 'string' ||
    typeof v['version'] !== 'number' ||
    typeof v['savedAt'] !== 'string' ||
    !Number.isFinite(Date.parse(v['savedAt'])) ||
    typeof v['savedByName'] !== 'string' ||
    typeof v['name'] !== 'string' ||
    typeof v['phone'] !== 'string' ||
    typeof v['phoneCountry'] !== 'string' ||
    typeof v['address'] !== 'string' ||
    typeof v['occupation'] !== 'string' ||
    typeof v['rrnMasked'] !== 'string' ||
    typeof v['canAccessRrn'] !== 'boolean'
  ) {
    throw new TypeError('환자 상세 응답의 모양이 다릅니다.');
  }
  return {
    id: v['id'],
    version: v['version'],
    savedAt: v['savedAt'],
    savedByName: v['savedByName'],
    name: v['name'],
    phone: v['phone'],
    phoneCountry: v['phoneCountry'],
    address: v['address'],
    occupation: v['occupation'],
    rrnMasked: v['rrnMasked'],
    canAccessRrn: v['canAccessRrn'],
  };
}

export function parseRrnCheck(raw: unknown): PatientRrnCheckResponse {
  const v = record(raw);
  if (v['duplicate'] === false) {
    return { duplicate: false };
  }
  const existing = record(v['existingPatient']);
  if (
    v['duplicate'] === true &&
    typeof existing['id'] === 'string' &&
    typeof existing['name'] === 'string'
  ) {
    return {
      duplicate: true,
      existingPatient: {
        id: existing['id'],
        name: existing['name'],
      },
    };
  }
  throw new TypeError('주민번호 중복 확인 응답의 모양이 다릅니다.');
}

/** U3의 저장 결과에는 공통 확인 정보만 들어 있습니다(API 공통 규칙 4·7절). */
export function parsePatientSaveConfirmation(raw: unknown): PatientSaveConfirmation {
  const v = record(raw);
  if (
    typeof v['id'] !== 'string' ||
    typeof v['version'] !== 'number' ||
    typeof v['savedAt'] !== 'string' ||
    !Number.isFinite(Date.parse(v['savedAt'])) ||
    typeof v['savedByName'] !== 'string'
  ) {
    throw new TypeError('환자 저장 응답의 모양이 다릅니다.');
  }
  return {
    id: v['id'],
    version: v['version'],
    savedAt: v['savedAt'],
    savedByName: v['savedByName'],
  };
}

export function parseUpdatedPatient(raw: unknown): PatientUpdated {
  const v = record(raw);
  if (typeof v['phone'] !== 'string' || typeof v['phoneCountry'] !== 'string') {
    throw new TypeError('환자 저장 응답의 모양이 다릅니다.');
  }
  return {
    ...parsePatientSaveConfirmation(raw),
    phone: v['phone'],
    phoneCountry: v['phoneCountry'],
  };
}

export function parsePatientUpdateResult(raw: unknown): PatientUpdated | PatientSaveConfirmation {
  const result = record(raw);
  return 'phone' in result || 'phoneCountry' in result
    ? parseUpdatedPatient(raw)
    : parsePatientSaveConfirmation(raw);
}

export function parseCreatedPatient(raw: unknown): PatientCreated {
  const rrnMasked = record(raw)['rrnMasked'];
  if (typeof rrnMasked !== 'string') throw new TypeError('가린 주민번호가 없습니다.');
  return { ...parseUpdatedPatient(raw), rrnMasked };
}

function parseRevealedRrn(raw: unknown): string {
  const rrn = record(raw)['rrn'];
  if (typeof rrn !== 'string' || !/^\d{13}$/.test(rrn)) {
    throw new TypeError('주민번호 열람 응답의 모양이 다릅니다.');
  }
  return rrn;
}

/** B3(POST 검색)과 B4(POST 주민번호 미리 확인)는 자료를 바꾸지 않으므로 요청 번호를 붙이지 않습니다(FR-SV-08, API 03 1절). */
export function patientsApi(api: ApiClient) {
  return {
    search: (body: PatientSearchInput, signal?: AbortSignal) =>
      api.request('/api/v1/patients/search', {
        method: 'POST',
        body,
        ...(signal ? { signal } : {}),
        isCurrent: () => !signal?.aborted,
        parse: parsePatientSearch,
      }),
    checkRrn: (body: PatientRrnCheckInput, signal?: AbortSignal) =>
      api.request('/api/v1/patients/rrn-check', {
        method: 'POST',
        body,
        ...(signal ? { signal } : {}),
        isCurrent: () => !signal?.aborted,
        parse: parseRrnCheck,
      }),
    create: (body: PatientCreateInput, options: SaveRequest) =>
      api.request('/api/v1/patients', {
        method: 'POST',
        body,
        requestId: options.requestId,
        isCurrent: options.isCurrent,
        parse: parseCreatedPatient,
      }),
    detail: (patientId: string, signal?: AbortSignal, isCurrent = () => !signal?.aborted) =>
      api.request(`/api/v1/patients/${encodeURIComponent(patientId)}`, {
        ...(signal ? { signal } : {}),
        isCurrent,
        parse: parsePatientDetail,
      }),
    revealRrn: (patientId: string, signal: AbortSignal) =>
      api.request(`/api/v1/patients/${encodeURIComponent(patientId)}/rrn/reveal`, {
        method: 'POST',
        signal,
        isCurrent: () => !signal.aborted,
        parse: parseRevealedRrn,
      }),
    update: (patientId: string, body: PatientUpdateInput, options: SaveRequest) =>
      api.request(`/api/v1/patients/${encodeURIComponent(patientId)}`, {
        method: 'PUT',
        body,
        ...options,
        parse: parseUpdatedPatient,
      }),
  };
}

const kstDateTimeFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** 저장 시각을 한국 시간 `YYYY-MM-DD HH:mm:ss`로 바꿉니다(FR-SY-10, S21 시안). */
export function formatKstDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return kstDateTimeFormatter.format(date);
}
