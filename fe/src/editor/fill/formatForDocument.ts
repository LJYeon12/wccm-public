import { birthDateFromRrn, formatPhoneForDisplay } from '@wccm/shared';
import type { DocumentField, DocumentJobValues, DocumentSaveValues } from '../../api/documents';
import type { FillValue } from '../engine/document-engine';

export interface DocumentValues extends DocumentSaveValues {
  patient: Pick<DocumentJobValues['patient'], 'name' | 'phone' | 'address' | 'occupation' | 'rrn'>;
  preservePhoneFormat?: true;
  caseName: string;
  diagnosisText: string;
}

const datePart = { 'w.y': 1, 'w.m': 2, 'w.d': 3 } as const;

export function formatDocumentRrn(value: string): string {
  const digits = value.replace(/[\s-]/gu, '');
  return /^\d{13}$/u.test(digits) ? digits.slice(0, 6) + '-' + digits.slice(6) : value;
}

function formatSource(field: DocumentField, values: DocumentValues, now: Date): string | undefined {
  const { patient, writeDate } = values;
  switch (field.sourceKey) {
    case 'p.name':
      return patient.name;
    case 'p.phone':
      return values.preservePhoneFormat ? patient.phone : formatPhoneForDisplay(patient.phone);
    case 'p.addr':
      return patient.address;
    case 'p.job':
      return patient.occupation;
    case 'p.rrn':
      return formatDocumentRrn(patient.rrn);
    case 'p.birth':
      return birthDateFromRrn(patient.rrn, now) ?? '';
    case 'c.name':
      return values.caseName;
    case 'c.dx':
      return values.diagnosisText;
    case 'w.by':
      return values.authorValue;
    case 'w.y':
    case 'w.m':
    case 'w.d':
      return /^(\d{4})-(\d{2})-(\d{2})$/u.exec(writeDate.trim())?.[datePart[field.sourceKey]] ?? '';
    case 'common':
      return values.commonValues.find(({ commonItemId }) => commonItemId === field.commonItemId)
        ?.value;
    default:
      return undefined;
  }
}

/** 공통값의 빈 문자열과 잘못된 칸 연결(undefined)을 구분합니다. */
export function formatForDocument(
  field: DocumentField,
  values: DocumentValues,
  now = new Date(),
): FillValue | undefined {
  switch (field.mode) {
    case 'value': {
      const text = formatSource(field, values, now);
      return text === undefined ? undefined : { mode: 'value', text };
    }
    case 'fixed':
      return field.fixedText === null ? undefined : { mode: 'fixed', text: field.fixedText };
    case 'check':
      return field.defaultChecked === null
        ? undefined
        : { mode: 'check', checked: field.defaultChecked };
    case 'manual':
      return { mode: 'manual' };
    default:
      return undefined;
  }
}
