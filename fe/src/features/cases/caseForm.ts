// S-31 양식의 입력 검사와 덜 입력한 병명·부위 행(FS-02-01, FS-02-04~05).
import { countChars, hasControlChars } from '@wccm/shared';
import type { DiagnosisRow } from '../../api/cases';

export type FormRow = DiagnosisRow & { key: number };
export type CaseFormValue = { name: string; rows: FormRow[] };
export const emptyCaseForm: CaseFormValue = { name: '', rows: [] };
export const rowField = (row: FormRow, field: keyof DiagnosisRow) => `${row.key}-${field}`;
export const diagnosisFields = ['major', 'sub', 'text'] as const;

export function serverRowField(index: number, field: keyof DiagnosisRow) {
  return `diagnoses[${index}].${field}`;
}

export function mapCaseFormErrors(
  fields: Record<string, string>,
  rows: FormRow[],
  submittedRows: FormRow[],
) {
  const shown: Record<string, string> = {};
  const mapped = new Set(['name']);
  const indices = new Map(submittedRows.map((row, index) => [row.key, index]));
  if (fields['name']) shown['name'] = fields['name'];
  for (const row of rows) {
    const index = indices.get(row.key);
    for (const field of diagnosisFields) {
      const key = rowField(row, field);
      const serverKey = index === undefined ? '' : serverRowField(index, field);
      mapped.add(key);
      if (serverKey) mapped.add(serverKey);
      const message = fields[key] ?? (serverKey ? fields[serverKey] : undefined);
      if (message) shown[key] = message;
    }
  }
  return { shown, unmapped: Object.keys(fields).some((key) => !mapped.has(key)) };
}

export function normalizeCaseForm({ name, rows }: CaseFormValue): CaseFormValue {
  return {
    name: name.trim(),
    rows: rows.map((row) => ({ ...row, text: row.text.replace(/\r\n/g, '\n').trim() })),
  };
}

export function textError(text: string, max: number, multiline = false) {
  const count = countChars(text);
  if (count > max) {
    const message = `${max}자를 넘었습니다. ${count - max}자를 줄이세요.`;
    return multiline ? message : message + ' 자동으로 자르지 않습니다.';
  }
  if (hasControlChars(multiline ? text.replace(/\r?\n/g, '') : text)) {
    return '입력할 수 없는 문자가 있습니다.';
  }
  return undefined;
}

export function validateCaseForm(value: CaseFormValue) {
  const fields: Record<string, string> = {};
  const nameError = textError(value.name, 100);
  if (nameError) fields['name'] = nameError;
  for (const row of value.rows) {
    const error = textError(row.text, 50, true);
    if (error) fields[rowField(row, 'text')] = error;
  }
  return fields;
}

const fieldLabels = { major: '큰 분류', sub: '하위 카테고리', text: '병명·부위 내용' };

export function incompleteRows({ rows }: CaseFormValue) {
  return rows.flatMap((row, index) => {
    const missing: (keyof DiagnosisRow)[] = [];
    if (!row.major) missing.push('major');
    else if (row.major !== 'other' && !row.sub) missing.push('sub');
    if (!row.text.trim()) missing.push('text');
    const first = missing[0];
    return first
      ? [
          {
            key: row.key,
            firstField: rowField(row, first),
            label: `${index + 1}번째 행: ${missing.map((field) => fieldLabels[field]).join(', ')}이(가) 비어 있습니다.`,
          },
        ]
      : [];
  });
}
