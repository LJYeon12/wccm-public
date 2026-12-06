import { formatFieldRef, parseFieldRef, type FieldRefParts } from '@wccm/shared';
import {
  DocumentEngineError,
  type DocumentEngine,
  type FillValue,
} from '../engine/document-engine';

export type FieldInput = { fieldRef: string; input: FillValue };

/** 원본 문단의 위치를 쓰므로 뒤쪽부터 넣어 앞의 위치가 밀리지 않게 합니다. */
export function fillDocumentFields(
  document: Pick<DocumentEngine, 'fillField' | 'numberCellRowRef'>,
  fields: readonly FieldInput[],
): void {
  const paragraphs = new Map<string, (FieldInput & { offset: number | undefined })[]>();
  for (const field of fields) {
    if (field.input.mode === 'manual') continue;
    let parts: FieldRefParts;
    try {
      parts = parseFieldRef(document.numberCellRowRef(field.fieldRef) ?? field.fieldRef);
    } catch {
      throw new DocumentEngineError('field-not-found');
    }
    const { charOffset, ...paragraph } = parts;
    const key = formatFieldRef(paragraph);
    const entries = paragraphs.get(key) ?? [];
    entries.push({ ...field, offset: charOffset });
    paragraphs.set(key, entries);
  }
  for (const entries of paragraphs.values()) {
    if (entries.length > 1 && entries.some(({ offset }) => offset === undefined))
      throw new DocumentEngineError('field-not-found');
  }
  for (const entries of paragraphs.values()) {
    entries.sort((left, right) => (right.offset ?? 0) - (left.offset ?? 0));
    if (entries.length === 1) {
      const { fieldRef, input } = entries[0]!;
      document.fillField(fieldRef, input);
      continue;
    }
    for (const [index, { fieldRef, input }] of entries.entries()) {
      // 바로 앞에 채운 값의 공백은 원본의 공백이 아닙니다.
      const end = entries[index - 1]?.offset;
      document.fillField(fieldRef, input, end === undefined ? undefined : { end });
    }
  }
}
