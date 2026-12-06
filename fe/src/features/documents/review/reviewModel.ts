import { countChars } from '@wccm/shared';
import { ApiError } from '../../../api/client';
import type { DocumentSaveValues, WrittenDocument } from '../../../api/documents';
import type { SaveState } from '../../../api/useSaveFlow';
import type { FillFailure } from '../../../editor/fill/fillFormDocument';
import type { Work } from '../../../editor/fill/workSession';

export function documentNameError(name: string): string {
  const value = name.trim();
  if (countChars(value) < 1 || countChars(value) > 30) return '문서 이름을 1~30자로 입력하세요.';
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(name))
    return '문서 이름에 줄바꿈이나 제어 문자를 넣을 수 없습니다.';
  return '';
}

export function isDeleted(error: unknown, target: 'case' | 'document'): boolean {
  return (
    error instanceof ApiError &&
    error.code === 'TARGET_DELETED' &&
    error.details['target'] === target
  );
}

export function reviewDocuments(work: Work): ReviewDocument[] {
  if (work.kind === 'new')
    return work.documents.map((row) => ({
      id: row.id,
      name: row.baseline?.name ?? row.name,
      form: row.form,
      baseline: row.baseline,
      jobId: work.jobId,
      formId: row.form.formId,
      saveValues: row.baseline ? row.baseline.saveValues : row.saveValues,
      format: row.savedFile?.format ?? row.form.fileFormat,
      bytes: row.savedFile?.bytes ?? (row.result.kind === 'filled' ? row.result.bytes : undefined),
      hasBodyChange: false,
      closedReason: row.result.kind === 'closed' ? row.result.reason : undefined,
      fillFailure: row.result.kind === 'failed' ? row.result : undefined,
      filling: row.result.kind === 'filling' || row.result.kind === 'pending',
      pageCountChanged:
        row.result.kind === 'filled' &&
        (!row.savedFile || row.savedFile.bytes === row.result.bytes) &&
        row.result.templatePageCount !== row.result.filledPageCount,
    }));
  if (work.kind === 'closed')
    return [
      {
        id: work.documentId,
        name: '',
        form: work.form,
        closedReason: work.reason,
        baseline: undefined,
        jobId: undefined,
        formId: undefined,
        saveValues: undefined,
        format: 'hwp',
        bytes: undefined,
        hasBodyChange: false,
        fillFailure: undefined,
        filling: false,
        pageCountChanged: false,
      },
    ];
  const saved = work.kind === 'saved';
  return [
    {
      id: saved ? work.baseline.id : work.documentId,
      name: work.baseline.name,
      form: saved ? work.baseline.form : work.form,
      baseline: work.baseline,
      jobId: undefined,
      formId: undefined,
      saveValues: saved ? work.baseline.saveValues : work.saveValues,
      format: saved ? work.baseline.fileFormat : work.format,
      bytes: work.bytes,
      hasBodyChange: !saved && work.valuesApplied,
      fillFailure: undefined as FillFailure | undefined,
      filling: false,
      pageCountChanged: false,
      closedReason: undefined,
    },
  ];
}
export type ReviewDocument = {
  id: string;
  name: string;
  form: { name: string };
  baseline: Pick<WrittenDocument, 'name' | 'version' | 'savedAt' | 'savedByName'> | undefined;
  jobId: string | undefined;
  formId: string | undefined;
  saveValues: DocumentSaveValues | undefined;
  bytes: Uint8Array | undefined;
  format: WrittenDocument['fileFormat'];
  hasBodyChange: boolean;
  fillFailure: FillFailure | undefined;
  filling: boolean;
  pageCountChanged: boolean;
  closedReason: 'TARGET_DELETED' | 'JOB_ENDED' | undefined;
};

export function verifyDocument(info: WrittenDocument, caseId: string, documentId: string) {
  if (info.id !== documentId || info.caseId !== caseId)
    throw new ApiError(404, 'TARGET_DELETED', '', { target: 'document' });
}

export function isPending(kind: SaveState['kind']) {
  return kind === 'saving' || kind === 'checking' || kind === 'unknown';
}

export function reviewStatus(kind: SaveState['kind'], dirty: boolean, saved: boolean) {
  switch (kind) {
    case 'closed':
      return { label: '삭제됨', tone: 'error' };
    case 'saving':
      return { label: '저장 중', tone: 'progress' };
    case 'checking':
      return { label: '결과 확인 중', tone: 'progress' };
    case 'unknown':
      return { label: '아직 확인하지 못함', tone: 'warning' };
    case 'conflict':
      return { label: '충돌', tone: 'error' };
    case 'failed':
      return { label: '저장 실패', tone: 'error' };
    case 'invalid':
      return { label: '입력 오류', tone: 'error' };
    default:
      return dirty
        ? { label: '수정 후 저장 안 함', tone: 'warning' }
        : saved
          ? { label: '저장됨', tone: 'success' }
          : { label: '확인 가능 (저장 전)', tone: 'neutral' };
  }
}
