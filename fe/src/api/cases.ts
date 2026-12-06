// B1, B2, B9~B23. 응답은 공용 계약에 맞는 필드만 읽습니다.
import type { paths } from '@wccm/shared';
import { ApiError, ConnectionError, record, type ApiClient, type CheckResult } from './client';

type CategoryResponse =
  paths['/api/v1/diagnosis-categories']['get']['responses'][200]['content']['application/json'];
type CaseSearch = paths['/api/v1/cases/search']['post'];
export type CaseSearchInput = CaseSearch['requestBody']['content']['application/json'];
export type CaseSearchResult = CaseSearch['responses'][200]['content']['application/json'];
type MyCases = paths['/api/v1/me/cases']['get'];
export type MyCasesInput = Required<NonNullable<MyCases['parameters']['query']>>;
export type MyCasesResult = MyCases['responses'][200]['content']['application/json'];
type CaseList =
  paths['/api/v1/patients/{patientId}/cases']['get']['responses'][200]['content']['application/json'];
export type CaseItem = CaseList['items'][number];
export type CaseCreateInput =
  paths['/api/v1/cases']['post']['requestBody']['content']['application/json'];
type CaseCreated = paths['/api/v1/cases']['post']['responses'][201]['content']['application/json'];
type StaffDirectory =
  paths['/api/v1/staff-directory']['get']['responses'][200]['content']['application/json'];
type CasePath = '/api/v1/cases/{caseId}';
export type CaseHeader = paths[CasePath]['get']['responses'][200]['content']['application/json'];
export type CaseBasic =
  paths[`${CasePath}/basic`]['get']['responses'][200]['content']['application/json'];
export type CaseProgress =
  paths[`${CasePath}/progress`]['get']['responses'][200]['content']['application/json'];
export type CaseDiary =
  paths[`${CasePath}/disaster-log`]['get']['responses'][200]['content']['application/json'];
export type CaseStaff = StaffDirectory['items'][number];
export type CaseStage = CaseProgress['stages'][number];
export type CaseAction = 'handover' | 'complete' | 'reopen';
type ActionPath = `${CasePath}/${CaseAction}`;
type ActionBody<Path extends ActionPath> =
  paths[Path]['post']['requestBody']['content']['application/json'];
export type CaseActionResult =
  paths[ActionPath]['post']['responses'][200]['content']['application/json'];
type CaseExpected = ActionBody<`${CasePath}/handover`>['expected'];

export function parseCaseActionResult(raw: unknown): CaseActionResult {
  const value = record(raw);
  return { status: parseStatus(value['status']), assignee: parseStaff(value['assignee']) };
}

export const caseStaffKey = ['case-staff-directory'] as const;

export type CaseAreaTab = 'basic' | 'progress' | 'diary';
export type CaseTab = CaseAreaTab | 'documents';

type AreaPaths = `${CasePath}/${'basic' | 'progress' | 'disaster-log'}`;
type AreaInput<Path extends AreaPaths> =
  paths[Path]['put']['requestBody']['content']['application/json'];
export type DiagnosisCategory = CategoryResponse['majors'][number];
export type DiagnosisRow = NonNullable<CaseCreateInput['diagnoses']>[number];

export const patientCasesKey = (patientId: string) => ['patient-cases', patientId] as const;
export const diagnosisCategoriesKey = ['diagnosis-categories'] as const;
export const caseDetailPath = (caseId: string, tab: CaseTab = 'basic') =>
  `/cases/${encodeURIComponent(caseId)}/${tab}`;
export const caseHeaderKey = (caseId: string) => ['case-header', caseId] as const;
export const caseCreatePath = (patientId: string) =>
  `/patients/${encodeURIComponent(patientId)}/cases/new`;

export const stageNames: Record<NonNullable<CaseItem['progress']['nextStage']>, string> = {
  planned_documents: '서류 발급',
  planned_opinion: '소견서 발급',
  planned_other: '청구예정 기타',
  claimed_special_exam: '특진',
  claimed_committee: '질판위',
  claimed_other: '청구함 기타',
  approved_medical_fee: '요양비 청구',
  approved_leave: '휴업급여 청구',
  approved_disability: '장해 청구',
  approved_other: '승인 후 기타',
};

function stringField(value: unknown): string {
  if (typeof value === 'string') return value;
  throw new TypeError('사건 응답의 글자 필드가 올바르지 않습니다.');
}

function booleanField(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  throw new TypeError('사건 응답의 참·거짓 필드가 올바르지 않습니다.');
}

function countField(value: unknown): number {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  throw new TypeError('사건 응답의 개수가 올바르지 않습니다.');
}

function listField(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  throw new TypeError('사건 응답의 목록이 올바르지 않습니다.');
}

function isStage(value: unknown): value is keyof typeof stageNames {
  return typeof value === 'string' && Object.hasOwn(stageNames, value);
}

function parseStatus(status: unknown): CaseHeader['status'] {
  if (status !== 'in_progress' && status !== 'completed') {
    throw new TypeError('사건 상태가 올바르지 않습니다.');
  }
  return status;
}

function parseStaff(raw: unknown): CaseStaff {
  const v = record(raw);
  return {
    id: stringField(v['id']),
    name: stringField(v['name']),
    suspended: booleanField(v['suspended']),
  };
}

function parseSummary(raw: unknown): CaseHeader['progress'] {
  const progress = record(raw);
  const nextStage = progress['nextStage'];
  const doneCount = countField(progress['doneCount']);
  if ((nextStage !== null && !isStage(nextStage)) || doneCount > 10) {
    throw new TypeError('사건 진행 상태가 올바르지 않습니다.');
  }
  return { doneCount, nextStage };
}

function parseCaseFacts(v: Record<string, unknown>): Omit<CaseHeader, 'patient'> {
  return {
    id: stringField(v['id']),
    name: stringField(v['name']),
    createdDate: stringField(v['createdDate']),
    lastChangedDate: stringField(v['lastChangedDate']),
    status: parseStatus(v['status']),
    assignee: parseStaff(v['assignee']),
    progress: parseSummary(v['progress']),
    canManage: booleanField(v['canManage']),
  };
}

function parseCaseItem(raw: unknown): CaseItem {
  const v = record(raw);
  return {
    ...parseCaseFacts(v),
    documentCount: countField(v['documentCount']),
    hasDisasterLog: booleanField(v['hasDisasterLog']),
  };
}

function parseHeader(raw: unknown): CaseHeader {
  const v = record(raw);
  const patient = record(v['patient']);
  return {
    ...parseCaseFacts(v),
    patient: { id: stringField(patient['id']), name: stringField(patient['name']) },
  };
}

function nullableString(value: unknown): string | null {
  return value === null ? null : stringField(value);
}

function parseDiagnosis(raw: unknown): DiagnosisRow {
  const v = record(raw);
  const major = v['major'];
  if (major !== null && major !== 'injury' && major !== 'disease' && major !== 'other') {
    throw new TypeError('병명 큰 분류가 올바르지 않습니다.');
  }
  return { major, sub: nullableString(v['sub']), text: stringField(v['text']) };
}

function parseSaveInfo(v: Record<string, unknown>) {
  const savedAt = stringField(v['savedAt']);
  const version = countField(v['version']);
  if (!Number.isFinite(Date.parse(savedAt))) throw new TypeError('저장 시각이 올바르지 않습니다.');
  return { version, savedAt, savedByName: stringField(v['savedByName']) };
}

function parseCaseListItem(v: Record<string, unknown>) {
  const patient = record(v['patient']);
  return {
    id: stringField(v['id']),
    name: stringField(v['name']),
    createdDate: stringField(v['createdDate']),
    status: parseStatus(v['status']),
    patient: { id: stringField(patient['id']), name: stringField(patient['name']) },
  };
}

function parsePage(v: Record<string, unknown>) {
  const page = countField(v['page']);
  const pageSize = v['pageSize'];
  if (page < 1 || pageSize !== 20) throw new TypeError('사건 목록의 페이지가 올바르지 않습니다.');
  return { page, pageSize, total: countField(v['total']) } as const;
}

function parseSearchResult(raw: unknown): CaseSearchResult {
  const v = record(raw);
  return {
    ...parsePage(v),
    items: listField(v['items']).map((rawItem) => {
      const item = record(rawItem);
      return {
        ...parseCaseListItem(item),
        assignee: parseStaff(item['assignee']),
        diagnoses: listField(item['diagnoses']).map((rawDiagnosis) => ({
          ...parseDiagnosis(rawDiagnosis),
          matched: booleanField(record(rawDiagnosis)['matched']),
        })),
      };
    }),
  };
}

function parseMyCases(raw: unknown): MyCasesResult {
  const v = record(raw);
  return {
    ...parsePage(v),
    assignedTotal: countField(v['assignedTotal']),
    items: listField(v['items']).map((rawItem) => {
      const item = record(rawItem);
      const stagesDone = listField(item['stagesDone']).map(booleanField);
      if (stagesDone.length !== 10) throw new TypeError('사건 구간의 수가 올바르지 않습니다.');
      return {
        ...parseCaseListItem(item),
        lastChangedDate: stringField(item['lastChangedDate']),
        stagesDone,
        progress: parseSummary(item['progress']),
      };
    }),
  };
}

function parseBasic(raw: unknown): CaseBasic {
  const v = record(raw);
  return {
    ...parseSaveInfo(v),
    name: stringField(v['name']),
    diagnoses: listField(v['diagnoses']).map(parseDiagnosis),
  };
}

function parseProgress(raw: unknown): CaseProgress {
  const v = record(raw);
  const stages = listField(v['stages']).map((item): CaseStage => {
    const row = record(item);
    const code = row['code'];
    if (!isStage(code)) throw new TypeError('구간 코드가 올바르지 않습니다.');
    return {
      code,
      isDone: booleanField(row['isDone']),
      doneDate: nullableString(row['doneDate']),
      assignee: row['assignee'] === null ? null : parseStaff(row['assignee']),
      note: nullableString(row['note']),
    };
  });
  const codes = new Set(stages.map((stage) => stage.code));
  if (stages.length !== 10 || codes.size !== 10)
    throw new TypeError('구간 목록이 올바르지 않습니다.');
  return { ...parseSaveInfo(v), stages, caseStatus: parseStatus(v['caseStatus']) };
}

function parseDiary(raw: unknown): CaseDiary {
  const v = record(raw);
  return { body: stringField(v['body']), version: countField(v['version']) };
}

function parseCategories(raw: unknown): DiagnosisCategory[] {
  return listField(record(raw)['majors']).map((value) => {
    const v = record(value);
    const code = v['code'];
    if (code !== 'injury' && code !== 'disease' && code !== 'other') {
      throw new TypeError('병명 큰 분류가 올바르지 않습니다.');
    }
    return {
      code,
      label: stringField(v['label']),
      subs: listField(v['subs']).map((sub) => {
        const s = record(sub);
        return { code: stringField(s['code']), label: stringField(s['label']) };
      }),
    };
  });
}

// B10 첫 응답과 API 01 결과 확인은 같은 저장 확인 정보 네 필드를 보냅니다.
export function parseCreatedCase(raw: unknown): CaseCreated {
  const v = record(raw);
  return { id: stringField(v['id']), ...parseSaveInfo(v) };
}

export type CaseDeletionResult = 'removed' | 'confirmed' | 'permission-changed';
type SaveRequest = { requestId: string; isCurrent: () => boolean };
type ReadRequest = { signal?: AbortSignal; isCurrent?: () => boolean };
const caseResource = (id: string) => `/api/v1/cases/${encodeURIComponent(id)}`;

function deletionError(error: ApiError): CaseDeletionResult | undefined {
  if (error.code === 'TARGET_DELETED') return 'confirmed';
  if (error.code === 'NOT_CASE_OWNER') return 'permission-changed';
  return undefined;
}

export function casesApi(api: ApiClient) {
  function put(path: string, body: unknown, options: SaveRequest) {
    return api.request(path, { method: 'PUT', body, ...options, parse: (raw) => raw });
  }
  return {
    search: (body: CaseSearchInput, signal: AbortSignal) =>
      api.request('/api/v1/cases/search', {
        method: 'POST',
        body,
        signal,
        parse: parseSearchResult,
      }),
    mine: ({ status, sort, page }: MyCasesInput, signal: AbortSignal) => {
      const query = new URLSearchParams({ status, sort, page: String(page) });
      return api.request(`/api/v1/me/cases?${query}`, { signal, parse: parseMyCases });
    },
    staff: (signal: AbortSignal) =>
      api.request('/api/v1/staff-directory', {
        signal,
        parse: (raw) => listField(record(raw)['items']).map(parseStaff),
      }),
    header: (
      id: string,
      signal: AbortSignal | undefined,
      autoCheck: boolean,
      isCurrent?: () => boolean,
    ) =>
      api.request(caseResource(id), {
        ...(signal && { signal }),
        ...(isCurrent && { isCurrent }),
        autoCheck,
        parse: parseHeader,
      }),
    basic: (id: string, options: ReadRequest) =>
      api.request(`${caseResource(id)}/basic`, { ...options, parse: parseBasic }),
    progress: (id: string, options: ReadRequest) =>
      api.request(`${caseResource(id)}/progress`, { ...options, parse: parseProgress }),
    diary: (id: string, options: ReadRequest) =>
      api.request(`${caseResource(id)}/disaster-log`, { ...options, parse: parseDiary }),
    saveBasic: (id: string, body: AreaInput<`${CasePath}/basic`>, options: SaveRequest) =>
      put(`${caseResource(id)}/basic`, body, options),
    saveProgress: (id: string, body: AreaInput<`${CasePath}/progress`>, options: SaveRequest) =>
      put(`${caseResource(id)}/progress`, body, options),
    saveDiary: (id: string, body: AreaInput<`${CasePath}/disaster-log`>, options: SaveRequest) =>
      put(`${caseResource(id)}/disaster-log`, body, options),
    act: (
      id: string,
      action: CaseAction,
      expected: CaseExpected,
      newAssigneeId: string,
      options: SaveRequest,
    ) => {
      const path = `${caseResource(id)}/${action}`;
      if (action === 'handover') {
        const body: ActionBody<`${CasePath}/handover`> = { newAssigneeId, expected };
        return api.request(path, { method: 'POST', body, ...options, parse: (raw) => raw });
      }
      const status = action === 'complete' ? 'in_progress' : 'completed';
      if (expected.status !== status) throw new TypeError('행동과 사건 상태가 맞지 않습니다.');
      const { assigneeId } = expected;
      const body = (
        status === 'in_progress'
          ? { expected: { assigneeId, status } }
          : { expected: { assigneeId, status } }
      ) satisfies ActionBody<`${CasePath}/complete`> | ActionBody<`${CasePath}/reopen`>;
      return api.request(path, { method: 'POST', body, ...options, parse: (raw) => raw });
    },
    categories: (signal: AbortSignal) =>
      api.request('/api/v1/diagnosis-categories', { signal, parse: parseCategories }),
    list: (patientId: string, signal: AbortSignal) =>
      api.request(`/api/v1/patients/${encodeURIComponent(patientId)}/cases`, {
        signal,
        parse: (raw) => listField(record(raw)['items']).map(parseCaseItem),
      }),
    create: (body: CaseCreateInput, options: SaveRequest) =>
      api.request('/api/v1/cases', { method: 'POST', body, ...options, parse: (raw) => raw }),
    async checkCreation({ requestId, isCurrent }: SaveRequest): Promise<CheckResult> {
      const check = await api.checkRequest(requestId, isCurrent);
      if (check.status === 'done' && check.resultStatus !== 201) throw new ConnectionError();
      return check;
    },
    async remove(caseId: string, options: SaveRequest): Promise<CaseDeletionResult> {
      try {
        return await api.request(`/api/v1/cases/${encodeURIComponent(caseId)}`, {
          method: 'DELETE',
          ...options,
          parse: (raw): CaseDeletionResult => {
            if (raw !== undefined) throw new ConnectionError();
            return 'removed';
          },
        });
      } catch (error) {
        const result = error instanceof ApiError ? deletionError(error) : undefined;
        if (result) return result;
        throw error;
      }
    },
    async checkDeletion({ requestId, isCurrent }: SaveRequest): Promise<CheckResult> {
      const check = await api.checkRequest(requestId, isCurrent);
      if (check.status === 'not_done') return check;
      // B21의 오류는 롤백됩니다. 이미 삭제된 사건의 404는 직접 DELETE에서만 처리합니다.
      if (check.resultStatus !== 204 || check.result !== null) throw new ConnectionError();
      return {
        status: 'done',
        resultStatus: 204,
        result: 'confirmed' satisfies CaseDeletionResult,
      };
    },
  };
}
