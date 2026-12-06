// 사건 입력 검사(환자·사건 API 2절 "글자 수", 6절 "병명과 부위 행"). 오류에는 칸 이름과 이유 코드만 넣습니다(API 9절).
import { hasControlChars } from '@wccm/shared';
import { AppError } from '../../lib/errors.js';
import type {
  CreateCaseInput,
  DiagnosisRowInput,
  SaveBasicInput,
  SaveDisasterLogInput,
  SaveProgressInput,
  SearchCasesInput,
} from './schemas.js';

interface FieldError {
  field: string;
  reason: string;
}
/** 분류 표의 (큰 분류, 하위 분류) 쌍. 예: "injury/neck" */
export type CategoryKeys = ReadonlySet<string>;

const NAME_MAX = 100;
const DIAGNOSIS_TEXT_MAX = 50;
const DISASTER_LOG_MAX = 1000;
/** 기타 내용의 최대 글자 수(2026-11-05 사용자 결정). 여기 없는 구간은 기타 내용을 받지 않습니다. */
const NOTE_MAX: Readonly<Record<string, number>> = {
  planned_other: 50,
  claimed_other: 50,
  approved_other: 200,
};

function length(value: string): number {
  return Array.from(value).length;
}
/** 한 줄 글(사건 이름). 탭을 뺀 제어 문자와 줄바꿈을 받지 않습니다. */
function line(raw: string, field: string, max: number, errors: FieldError[]): string {
  if (hasControlChars(raw)) {
    errors.push({ field, reason: 'invalid_char' });
    return '';
  }
  const value = raw.trim();
  if (length(value) > max) errors.push({ field, reason: 'too_long' });
  return value;
}
/** 여러 줄 글(병명 자유 입력). \r\n을 \n으로 바꾼 뒤 줄바꿈과 탭만 받습니다. */
export function multiline(raw: string, field: string, max: number, errors: FieldError[]): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (hasControlChars(normalized.replace(/\n/g, ''))) {
    errors.push({ field, reason: 'invalid_char' });
    return '';
  }
  const value = normalized.trim();
  if (length(value) > max) errors.push({ field, reason: 'too_long' });
  return value;
}

export function normalizeDiagnoses(
  rows: readonly DiagnosisRowInput[],
  categories: CategoryKeys,
  errors: FieldError[],
) {
  return rows.map((row, index) => {
    const at = `diagnoses[${index}]`;
    if (row.sub !== null) {
      if (row.major === null || row.major === 'other')
        errors.push({ field: `${at}.sub`, reason: 'category_mismatch' });
      else if (!categories.has(`${row.major}/${row.sub}`))
        errors.push({ field: `${at}.sub`, reason: 'category_invalid' });
    }
    return {
      majorCode: row.major,
      subCode: row.sub,
      freeText: multiline(row.text, `${at}.text`, DIAGNOSIS_TEXT_MAX, errors),
    };
  });
}

function fail(errors: FieldError[]): void {
  if (errors.length > 0) throw new AppError('VALIDATION_FAILED', { fields: errors });
}

export function normalizeCase(raw: CreateCaseInput, categories: CategoryKeys) {
  const errors: FieldError[] = [];
  const name = line(raw.name ?? '', 'name', NAME_MAX, errors);
  const diagnoses = normalizeDiagnoses(raw.diagnoses ?? [], categories, errors);
  fail(errors);
  return { id: raw.id.toLowerCase(), patientId: raw.patientId.toLowerCase(), name, diagnoses };
}

/** B13. 사건 등록과 같은 검사입니다(API 03 6절, 7절). */
export function normalizeBasic(raw: SaveBasicInput, categories: CategoryKeys) {
  const errors: FieldError[] = [];
  const name = line(raw.name, 'name', NAME_MAX, errors);
  const diagnoses = normalizeDiagnoses(raw.diagnoses, categories, errors);
  fail(errors);
  return { name, diagnoses };
}

/** 실제 있는 날짜(YYYY-MM-DD)인지. 미래 날짜는 받습니다(FS-02-06). */
function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * B15(API 03 B15 "검사"). 이유 코드 `duplicate_stage`, `not_done`, `not_allowed`, `date`는 명세에 이름이 없어 둔 제안입니다.
 * 기타 내용은 줄바꿈을 받는 글이고(API 2절), 세 기타 구간에만 들어갑니다(사람과 사건 데이터 9절).
 */
export function normalizeProgress(raw: SaveProgressInput) {
  const errors: FieldError[] = [];
  const seen = new Set<string>();
  const stages = raw.stages.map((stage, index) => {
    const at = `stages[${index}]`;
    if (seen.has(stage.code)) errors.push({ field: `${at}.code`, reason: 'duplicate_stage' });
    seen.add(stage.code);
    // 미완료이면 날짜는 비어 있어야 합니다. 완료인데 날짜가 빈 것은 받습니다(API 03 B15, FS-02-06).
    if (stage.doneDate !== null) {
      if (!stage.isDone) errors.push({ field: `${at}.doneDate`, reason: 'not_done' });
      else if (!isRealDate(stage.doneDate))
        errors.push({ field: `${at}.doneDate`, reason: 'date' });
    }
    let note: string | null = null;
    if (stage.note !== null) {
      const max = NOTE_MAX[stage.code];
      if (max === undefined) errors.push({ field: `${at}.note`, reason: 'not_allowed' });
      else note = multiline(stage.note, `${at}.note`, max, errors);
    }
    return {
      code: stage.code,
      isDone: stage.isDone,
      doneDate: stage.doneDate,
      assigneeId: stage.assigneeId?.toLowerCase() ?? null,
      note,
    };
  });
  fail(errors);
  return { stages };
}

/**
 * B22 검색어. 한 줄 글이라 줄바꿈과 제어 문자를 받지 않고, 앞뒤 공백을 지운 뒤 셉니다(API 03 2절 "글자 수").
 * 찾을 때는 공백을 모두 뺀 값을 씁니다. 여러 단어로 나누지 않습니다(API 03 B22, FS-03-02).
 */
function searchWord(raw: string, field: string, max: number, errors: FieldError[]): string {
  if (hasControlChars(raw)) {
    errors.push({ field, reason: 'invalid_char' });
    return '';
  }
  const value = raw.trim();
  if (length(value) > max) errors.push({ field, reason: 'too_long' });
  return value.replace(/\s/gu, '');
}

/**
 * B22. 하위 분류는 고른 큰 분류에 속해야 합니다. 기타(other)에는 하위 분류가 없습니다(API 03 B22 오류
 * `category_invalid`). 담당자 번호가 있는 계정인지는 서비스가 DB로 봅니다.
 */
export function normalizeCaseSearch(raw: SearchCasesInput, categories: CategoryKeys) {
  const errors: FieldError[] = [];
  const patientName = searchWord(raw.patientName, 'patientName', NAME_MAX, errors);
  const diagnosisText = searchWord(raw.diagnosisText, 'diagnosisText', DIAGNOSIS_TEXT_MAX, errors);
  const category = raw.category;
  if (category?.sub != null && !categories.has(`${category.major}/${category.sub}`))
    errors.push({ field: 'category.sub', reason: 'category_invalid' });
  fail(errors);
  return {
    patientName,
    diagnosisText,
    category,
    assignee:
      raw.assignee === 'all' || raw.assignee === 'me' ? raw.assignee : raw.assignee.toLowerCase(),
    status: raw.status,
    sort: raw.sort,
    page: raw.page,
  };
}

/** B17. 줄바꿈과 탭을 받고 1,000자까지입니다(FS-02-08). */
export function normalizeDisasterLog(raw: SaveDisasterLogInput) {
  const errors: FieldError[] = [];
  const body = multiline(raw.body, 'body', DISASTER_LOG_MAX, errors);
  fail(errors);
  return { body };
}
