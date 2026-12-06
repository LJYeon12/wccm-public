import { checkPhone, formatPhoneForDisplay } from '@wccm/shared';
import type { DocumentField } from '../../api/documents';
import { DocumentEngineError, type DocumentEngine } from '../engine/document-engine';
import { formatDocumentRrn, formatForDocument, type DocumentValues } from './formatForDocument';

const missingFieldMessage = '이 칸을 찾지 못해 반영할 수 없습니다';
type Field = Pick<DocumentField, 'fieldRef' | 'label'>;
type MissingField = Field & { kind: 'missing'; message: typeof missingFieldMessage };
export type ChangedValue =
  MissingField | (Field & { kind: 'changed'; before: string; after: string });

function missing({ fieldRef, label }: Field): MissingField {
  return { kind: 'missing', fieldRef, label, message: missingFieldMessage };
}

function phoneForComparison(value: string): string {
  const trimmed = value.trim();
  if (/^\+[\d ()-]+$/u.test(trimmed)) return formatPhoneForDisplay(trimmed);
  if (!trimmed.startsWith('0')) return value;
  const checked = checkPhone('+82', trimmed);
  return checked.ok ? formatPhoneForDisplay(checked.phone) : value;
}

export function sameValue(
  sourceKey: DocumentField['sourceKey'],
  before: string,
  after: string,
): boolean {
  if (sourceKey === 'p.phone') return phoneForComparison(before) === phoneForComparison(after);
  if (sourceKey === 'p.rrn') return formatDocumentRrn(before) === formatDocumentRrn(after);
  return before === after;
}

/** C23의 칸 설정과 같은 버전의 C22에서 연 문서를 비교합니다(FS-07-03, U2). */
export function computeChangedValues(
  document: Pick<DocumentEngine, 'readField'>,
  fields: readonly DocumentField[],
  values: DocumentValues,
): ChangedValue[] {
  const result: ChangedValue[] = [];
  const now = new Date();
  for (const field of fields) {
    if (field.mode !== 'value') continue;
    const { fieldRef, label } = field;
    const before = document.readField(fieldRef);
    if (before === null) {
      result.push(missing(field));
      continue;
    }
    const input = formatForDocument(field, values, now);
    if (input?.mode !== 'value') throw new DocumentEngineError('fill-failed');
    if (!sameValue(field.sourceKey, before, input.text))
      result.push({ kind: 'changed', fieldRef, label, before, after: input.text });
  }
  return result;
}

/** 현재 문서에서 찾은 입력칸이나 숫자 칸 줄의 값만 바꿉니다. */
export function applyChangedValues(document: DocumentEngine, changes: readonly ChangedValue[]) {
  const applied: string[] = [];
  const skipped: MissingField[] = [];
  for (const change of changes) {
    if (change.kind === 'missing') skipped.push(change);
    else if (document.writeField(change.fieldRef, change.after)) applied.push(change.fieldRef);
    else skipped.push(missing(change));
  }
  return { applied, missing: skipped };
}
