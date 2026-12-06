import type { JobForm } from '../../api/documents';
import { ApiError } from '../../api/client';
import { DocumentEngineError, openDocument, type DocumentEngine } from '../engine/document-engine';
import { fillDocumentFields, type FieldInput } from './fill-fields';
import { formatForDocument, type DocumentValues } from './formatForDocument';

export type FillFailure =
  | { kind: 'failed'; code: 'file-request-failed'; error?: ApiError }
  | {
      kind: 'failed';
      code: 'template-read-failed' | 'field-link-failed' | 'unsupported-element' | 'export-failed';
    };
export interface FilledForm {
  kind: 'filled';
  bytes: Uint8Array;
  templatePageCount: number;
  filledPageCount: number;
}
export type FillResult = FillFailure | FilledForm;

function fieldFailure(error: unknown): FillFailure {
  if (error instanceof DocumentEngineError && error.code === 'field-not-found')
    return { kind: 'failed', code: 'field-link-failed' };
  return { kind: 'failed', code: 'unsupported-element' };
}

/** 실패한 문서의 일부 결과는 내보내지 않습니다(FS-06-02). */
export async function fillFormDocument(
  form: JobForm,
  values: DocumentValues,
  loadFile: () => Promise<Uint8Array>,
): Promise<FillResult> {
  let bytes: Uint8Array;
  try {
    bytes = await loadFile();
  } catch (error) {
    return error instanceof ApiError
      ? { kind: 'failed', code: 'file-request-failed', error }
      : { kind: 'failed', code: 'file-request-failed' };
  }

  let document: DocumentEngine | undefined;
  try {
    let templatePageCount: number;
    try {
      document = await openDocument(bytes);
      templatePageCount = document.pageCount;
      if (templatePageCount <= 0) return { kind: 'failed', code: 'template-read-failed' };
    } catch {
      return { kind: 'failed', code: 'template-read-failed' };
    }
    const now = new Date();
    try {
      const fields: FieldInput[] = [];
      for (const field of form.fields) {
        const input = formatForDocument(field, values, now);
        if (!input) return { kind: 'failed', code: 'field-link-failed' };
        fields.push({ fieldRef: field.fieldRef, input });
      }
      fillDocumentFields(document, fields);
    } catch (error) {
      return fieldFailure(error);
    }
    try {
      const filledPageCount = document.pageCount;
      const output = document.export(form.fileFormat);
      if (output.byteLength > 0 && filledPageCount > 0)
        return { kind: 'filled', bytes: output, templatePageCount, filledPageCount };
    } catch {
      return { kind: 'failed', code: 'export-failed' };
    }
    return { kind: 'failed', code: 'export-failed' };
  } finally {
    document?.close();
  }
}
