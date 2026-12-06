import { countChars, hasControlChars } from '@wccm/shared';
import type { FormField, FormSettings } from '../../api/formSetup';
import { formSetupMessages as text } from '../../api/messages';
import { orderFieldMarks, type DocumentEngine } from '../../editor/engine/document-engine';
import { fillDocumentFields, type FieldInput } from '../../editor/fill/fill-fields';

export const modes = [
  { key: 'value', label: '값 넣기' },
  { key: 'fixed', label: '고정 내용' },
  { key: 'check', label: '기본 체크' },
  { key: 'manual', label: '사람이 작성' },
] as const;

const sampleDate = { year: '2026', month: '10', day: '11' };
const sampleBirthDate = '1990-01-01';
const numberCellSamples = {
  ...sampleDate,
  hour: '09',
  minute: '30',
  rrn: '000101-1000003',
  'birth-date': sampleBirthDate,
};

export const sourceGroups = [
  {
    label: '환자',
    sources: [
      [
        'p.name',
        '환자: 이름',
        '홍길동(가상)',
        '응우옌 티 투 흐엉 마리아 크리스티나 (가상 긴 이름)',
      ],
      ['p.birth', '환자: 생년월일 (주민번호에서)', sampleBirthDate],
      ['p.rrn', '환자: 주민번호', '900101-1******'],
      [
        'p.addr',
        '환자: 주소',
        '서울특별시 [가상 주소]',
        '서울특별시 [가상 주소] 긴 도로 이름 120번길 102동 1234호',
      ],
      ['p.phone', '환자: 연락처', '010-0000-0000'],
      ['p.job', '환자: 직업', '가상 직업', '가상 물류 자동화 설비 정비 및 운영 담당자'],
    ],
  },
  {
    label: '사건',
    sources: [
      ['c.name', '사건: 사건 이름', '가상 사건', '가상 사업장 시설물 유지보수 중 발생한 업무 사건'],
      ['c.dx', '사건: 병명·부위', '가상 병명', '가상 병명 첫째 부위, 둘째 부위, 셋째 부위'],
    ],
  },
  {
    label: '작성 정보',
    sources: [
      ['w.by', '작성: 담당자', '가상 담당자', '가상 문서 작성 담당자 홍길동'],
      ['w.y', '작성 날짜: 연', sampleDate.year],
      ['w.m', '작성 날짜: 월', sampleDate.month],
      ['w.d', '작성 날짜: 일', sampleDate.day],
    ],
  },
] as const;
const sources = sourceGroups.flatMap(({ sources }) => [...sources]);
type CommonItems = FormSettings['commonItems'];
export type SampleLength = 'normal' | 'long';

export function isUndecided(field: FormField) {
  return (
    field.mode === null ||
    (field.mode === 'value' && !field.sourceKey) ||
    (field.mode === 'fixed' && !field.fixedText?.trim())
  );
}

export function emptyFieldMode(mode: FormField['mode']) {
  return {
    mode,
    sourceKey: null,
    commonItemId: null,
    fixedText: mode === 'fixed' ? '' : null,
    defaultChecked: mode === 'check' ? false : null,
  };
}

type SetupControl = 'mode' | 'source' | 'fixed' | 'check';

export function setupControlId(fieldRef: string, control: SetupControl): string {
  return 'setup-' + fieldRef + ':' + control;
}

export function formFieldControl(field: FormField, property: string | undefined): SetupControl {
  if (field.mode === 'fixed' && property === 'fixedText') return 'fixed';
  if (field.mode === 'value' && (property === 'sourceKey' || property === 'commonItemId'))
    return 'source';
  if (field.mode === 'check' && property === 'defaultChecked') return 'check';
  return 'mode';
}

export function fieldNameError(name: string) {
  const length = countChars(name.trim());
  if (!length) return text.fieldNameRequired;
  if (length > 50) return text.fieldNameTooLong(length - 50);
  return hasControlChars(name) ? text.fieldNameInvalid : '';
}

export function normalizeSettings(settings: FormSettings): FormSettings {
  return {
    ...settings,
    fields: settings.fields.map((field) => ({
      ...field,
      label: field.label.trim(),
      fixedText: field.fixedText?.replace(/\r\n/g, '\n').trim() ?? null,
    })),
  };
}

export function sortFields(fields: FormField[], document: DocumentEngine): FormField[] {
  const marks = fields.flatMap((field) => {
    const mark = document.getFieldMark(field.pageNo, field.fieldRef);
    return mark ? [{ ...mark, fieldRef: field.fieldRef }] : [];
  });
  const positions = new Map(orderFieldMarks(marks).map((mark) => [mark.fieldRef, mark.sortOrder]));
  return fields
    .map((field) => ({ ...field, sortOrder: positions.get(field.fieldRef) ?? field.sortOrder }))
    .sort((left, right) => left.pageNo - right.pageNo || left.sortOrder - right.sortOrder);
}

export function fieldDescription(field: FormField, items: CommonItems): string {
  switch (field.mode) {
    case 'value': {
      const name =
        field.sourceKey === 'common'
          ? items.find(({ id }) => id === field.commonItemId)?.name
          : sources.find(([key]) => key === field.sourceKey)?.[1];
      return name ? '값 넣기 · ' + name : '값 넣기 · 출처 없음';
    }
    case 'fixed':
      return '고정 내용 · ' + (field.fixedText || '내용 없음');
    case 'check':
      return field.defaultChecked ? '기본 체크 · 체크함' : '기본 체크 · 체크하지 않음';
    case 'manual':
      return '사람이 작성';
    default:
      return '처리 정하지 않음';
  }
}

export function fillSample(
  document: DocumentEngine,
  settings: Pick<FormSettings, 'fields' | 'commonItems'>,
  sample: SampleLength,
) {
  const inputs: FieldInput[] = [];
  for (const field of settings.fields) {
    const fieldRef = field.fieldRef;
    if (field.mode === 'value') {
      const item = settings.commonItems.find(({ id }) => id === field.commonItemId);
      const source = sources.find(([key]) => key === field.sourceKey);
      const text =
        field.sourceKey === 'common' && item
          ? sample === 'long'
            ? item.name + ' (가상 긴 값) 문서의 줄바꿈과 칸 넘침을 확인하는 가상 입력입니다.'
            : item.name + ' (가상)'
          : ((sample === 'long' ? source?.[3] : undefined) ?? source?.[2]);
      if (text === undefined) throw new Error('칸의 값 출처를 찾을 수 없습니다.');
      const numberKind = document.numberCellValueKind(fieldRef);
      inputs.push({
        fieldRef,
        input: { mode: 'value', text: numberKind ? numberCellSamples[numberKind] : text },
      });
    } else if (field.mode === 'fixed') {
      inputs.push({ fieldRef, input: { mode: 'fixed', text: field.fixedText ?? '' } });
    } else if (field.mode === 'check') {
      inputs.push({ fieldRef, input: { mode: 'check', checked: Boolean(field.defaultChecked) } });
    }
  }
  fillDocumentFields(document, inputs);
}
