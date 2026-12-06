import { countChars, formatPhoneForDisplay } from '@wccm/shared';
import type { DocumentEditValues, DocumentJobValues, JobForm } from '../../api/documents';
import { formatDocumentRrn, type DocumentValues } from '../../editor/fill/formatForDocument';

export type DateParts = [string, string, string];
export type DraftValues = Omit<DocumentValues, 'writeDate' | 'preservePhoneFormat'> & {
  date: DateParts;
};
export type CommonItem = {
  id: string;
  name: string;
  forms: string[];
  deleted: boolean;
};

type SourceValues = Pick<DocumentJobValues, 'patient' | 'case'>;

function initialDiagnosisText(rows: SourceValues['case']['diagnoses']): string {
  return rows
    .map(({ text }) => text.trim())
    .filter(Boolean)
    .join(', ');
}

export function initialValues(
  source: SourceValues,
  authorValue: string,
  writeDate: string,
  commonValues: DocumentValues['commonValues'],
): DraftValues {
  const { name, phone, address, occupation, rrn } = source.patient;
  const [year = '', month = '', day = ''] = writeDate.split('-');
  return {
    patient: {
      name,
      phone: formatPhoneForDisplay(phone),
      address,
      occupation,
      rrn: formatDocumentRrn(rrn),
    },
    caseName: source.case.name,
    diagnosisText: initialDiagnosisText(source.case.diagnoses),
    authorValue,
    date: [year, month, day],
    commonValues,
  };
}

export function documentValues(
  draft: DraftValues,
  initialPhone = draft.patient.phone,
): DocumentValues {
  const { date, ...values } = draft;
  const [year, month, day] = date.map((part) => part.trim());
  return {
    ...values,
    ...(values.patient.phone !== initialPhone && { preservePhoneFormat: true }),
    writeDate: [year, month?.padStart(2, '0'), day?.padStart(2, '0')].join('-'),
    authorValue: values.authorValue.trim(),
    caseName: values.caseName.trim(),
    diagnosisText: values.diagnosisText.trim(),
    patient: {
      name: values.patient.name.trim(),
      phone: values.patient.phone,
      address: values.patient.address.trim(),
      occupation: values.patient.occupation.trim(),
      rrn: formatDocumentRrn(values.patient.rrn),
    },
    commonValues: values.commonValues.map(({ commonItemId, value }) => ({
      commonItemId,
      value: value.trim(),
    })),
  };
}

export function restoreDocumentValues(baseline: DraftValues, values: DocumentValues): DraftValues {
  const { writeDate, patient, caseName, diagnosisText, authorValue, commonValues } = values;
  const [year = '', month = '', day = ''] = writeDate.split('-');
  const commonById = new Map(commonValues.map(({ commonItemId, value }) => [commonItemId, value]));
  return {
    patient,
    caseName,
    diagnosisText,
    authorValue,
    date: [year, month, day],
    commonValues: baseline.commonValues.map((item) => ({
      ...item,
      value: commonById.get(item.commonItemId) ?? item.value,
    })),
  };
}

export function newCommonItems(source: DocumentJobValues): CommonItem[] {
  return source.commonItems.map(({ id, name }) => ({
    id,
    name,
    forms: useInForms(source.forms, id),
    deleted: false,
  }));
}

function useInForms(forms: readonly Pick<JobForm, 'fields' | 'name'>[], id: string): string[] {
  return forms
    .filter(({ fields }) =>
      fields.some(
        (field) =>
          field.mode === 'value' && field.sourceKey === 'common' && field.commonItemId === id,
      ),
    )
    .map(({ name }) => name);
}

export function editCommonItems(source: DocumentEditValues): CommonItem[] {
  const form = { name: source.document.form.name, fields: source.fields };
  return source.commonValues.map(({ commonItemId: id, name, deleted }) => ({
    id,
    name,
    deleted,
    forms: useInForms([form], id),
  }));
}

function dateError(date: DateParts): string | undefined {
  const [year, month, day] = date.map((part) => part.trim());
  if (!year || !month || !day)
    return '작성 날짜는 꼭 입력해야 합니다. 연, 월, 일을 모두 입력하세요.';
  const parsed = new Date(0);
  parsed.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  if (
    !/^\d{4}$/u.test(year) ||
    !/^\d{1,2}$/u.test(month) ||
    !/^\d{1,2}$/u.test(day) ||
    parsed.getUTCFullYear() !== Number(year) ||
    parsed.getUTCMonth() !== Number(month) - 1 ||
    parsed.getUTCDate() !== Number(day)
  )
    return '없는 날짜입니다. 다시 확인하세요.';
  return undefined;
}

export function validateDocumentValues(draft: DraftValues, canAccessRrn: boolean) {
  const values = documentValues(draft);
  const errors: Record<string, string> = {};
  if (!values.patient.name) errors['name'] = '이름을 입력하세요. 문서의 성명 칸에 들어갑니다.';
  if (canAccessRrn && !/^\d{6}-\d{7}$/u.test(values.patient.rrn))
    errors['rrn'] = '주민번호 13자리를 입력하세요.';
  if (!values.caseName) errors['caseName'] = '사건 이름을 입력하세요.';
  const date = dateError(draft.date);
  if (date) errors['date'] = date;
  for (const { commonItemId, value } of values.commonValues) {
    const extra = countChars(value) - 100;
    if (extra > 0)
      errors['common-' + commonItemId] = '100자를 넘었습니다. ' + extra + '자를 줄이세요.';
  }
  return errors;
}

export function documentValueErrorSummary(
  errors: Readonly<Record<string, string>>,
  items: readonly CommonItem[],
) {
  const fields = [
    { id: 'name', name: '이름' },
    { id: 'rrn', name: '주민번호' },
    { id: 'caseName', name: '사건 이름' },
    { id: 'date', name: '작성 날짜' },
    ...items.map(({ id, name }) => ({ id: 'common-' + id, name })),
  ];
  const labels = fields.filter(({ id }) => errors[id]).map(({ name }) => name);
  return labels.length
    ? '고칠 칸 ' +
        labels.length +
        '개: ' +
        labels.join(', ') +
        '. 표시한 칸을 고친 뒤 다시 채우세요.'
    : '';
}
