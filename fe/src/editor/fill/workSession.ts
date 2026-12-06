import { ConnectionError } from '../../api/client';
import type {
  DocumentCreated,
  DocumentEditValues,
  DocumentSaved,
  DocumentSaveValues,
  JobForm,
  WrittenDocument,
  documentsApi,
} from '../../api/documents';
import { fillFormDocument, type FillResult } from './fillFormDocument';
import type { DocumentValues } from './formatForDocument';

interface NewDocument {
  readonly id: string;
  readonly name: string;
  readonly form: JobForm;
  readonly result:
    { kind: 'pending' | 'filling' } | FillResult | { kind: 'closed'; reason: ClosedReason };
  readonly saveValues?: DocumentSaveValues;
  readonly baseline?: DocumentSaveBaseline;
  readonly savedFile?: SavedFile;
}

interface SavedFile {
  readonly bytes: Uint8Array;
  readonly format: WrittenDocument['fileFormat'];
}

interface DocumentSaveBaseline extends Pick<
  WrittenDocument,
  'name' | 'version' | 'savedAt' | 'savedByName' | 'createdDate'
> {
  readonly saveValues?: DocumentSaveValues;
}

interface NewWork {
  readonly kind: 'new';
  readonly id: string;
  readonly caseId: string;
  readonly jobId: string;
  readonly documents: readonly NewDocument[];
}

interface EditWork {
  readonly kind: 'edit';
  readonly id: string;
  readonly caseId: string;
  readonly documentId: string;
  readonly form: WrittenDocument['form'];
  readonly version: number;
  readonly valuesApplied: boolean;
  readonly original: Pick<SavedWork, 'bytes' | 'baseline'> | undefined;
  readonly format: WrittenDocument['fileFormat'];
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly saveValues: DocumentSaveValues;
  readonly baseline: DocumentSaveBaseline;
}

interface SavedWork {
  readonly kind: 'saved';
  readonly id: string;
  readonly caseId: string;
  readonly bytes: Uint8Array;
  readonly baseline: WrittenDocument & { readonly saveValues?: DocumentSaveValues };
}

type ClosedReason = 'TARGET_DELETED' | 'JOB_ENDED';
interface ClosedWork {
  readonly kind: 'closed';
  readonly id: string;
  readonly caseId: string;
  readonly documentId: string;
  readonly form: WrittenDocument['form'];
  readonly reason: ClosedReason;
}
export type Work = NewWork | EditWork | SavedWork | ClosedWork;
export type ReviewDraft = { name: string; mine?: string; compare?: boolean };
type SavedDocumentApi = Pick<ReturnType<typeof documentsApi>, 'read' | 'readOriginalFile'>;
type LoadTemplate = (jobId: string, formId: string, signal: AbortSignal) => Promise<Uint8Array>;

interface NewEntry {
  work: NewWork;
  controller: AbortController;
  attempts: Map<string, DocumentValues>;
  templates: Map<string, Uint8Array>;
}
interface ExistingEntry {
  work: EditWork | SavedWork | ClosedWork;
}

function defaultDocumentName(formName: string, writeDate: string): string {
  return formName + ' ' + writeDate.trim().replaceAll('-', '');
}

function saveValuesOf({
  authorValue,
  writeDate,
  commonValues,
}: DocumentSaveValues): DocumentSaveValues {
  return {
    authorValue,
    writeDate,
    commonValues: commonValues.map(({ commonItemId, value }) => ({ commonItemId, value })),
  };
}

/** 앱 인스턴스의 메모리만 씁니다. 작업 화면과 로그아웃이 같은 저장소를 비웁니다(FR-SE-05). */
export function createWorkSession() {
  const entries = new Map<string, NewEntry | ExistingEntry>();
  const drafts = new Map<string, Map<string, ReviewDraft>>();
  const valueSteps = new Map<string, DocumentValues>();
  let opening = new AbortController();

  function startNew(
    caseId: string,
    jobId: string,
    forms: readonly JobForm[],
    writeDate: string,
  ): NewWork {
    const existing = entries.get(jobId);
    if (existing && 'controller' in existing && existing.work.caseId === caseId)
      return existing.work;
    if (existing) end(jobId);
    const work: NewWork = {
      kind: 'new',
      id: jobId,
      caseId,
      jobId,
      documents: forms.map((form) => ({
        id: crypto.randomUUID(),
        name: defaultDocumentName(form.name, writeDate),
        form,
        result: { kind: 'pending' },
      })),
    };
    entries.set(work.id, {
      work,
      controller: new AbortController(),
      attempts: new Map(),
      templates: new Map(),
    });
    return work;
  }

  function startEdit(
    edit: DocumentEditValues,
    bytes: Uint8Array,
    options?: {
      name?: string;
      saveValues?: DocumentSaveValues;
      valuesApplied?: boolean;
      originalBytes?: Uint8Array;
    },
  ): EditWork {
    const { id: documentId, caseId, version, name, fileFormat: format } = edit.document;
    const savedValues = saveValuesOf({ ...edit.writer, commonValues: edit.commonValues });
    // C23의 버전이 C22 파일 읽기와 C25 저장에 공통으로 쓰이는 기준입니다(U2).
    const work: EditWork = {
      kind: 'edit',
      id: crypto.randomUUID(),
      caseId,
      documentId,
      form: edit.document.form,
      version,
      valuesApplied: options?.valuesApplied ?? false,
      original: options?.originalBytes && {
        bytes: options.originalBytes,
        baseline: { ...edit.document, saveValues: savedValues },
      },
      format,
      name: options?.name ?? name,
      bytes,
      saveValues: options?.saveValues ? saveValuesOf(options.saveValues) : savedValues,
      baseline: {
        name,
        version,
        savedAt: edit.document.savedAt,
        savedByName: edit.document.savedByName,
        createdDate: edit.document.createdDate,
        saveValues: savedValues,
      },
    };
    entries.set(work.id, { work });
    if (work.name !== name) keepReviewDraft(work.id, documentId, { name: work.name });
    return work;
  }

  async function openSaved(
    caseId: string,
    documentId: string,
    api: SavedDocumentApi,
    options?: Parameters<SavedDocumentApi['read']>[1],
  ): Promise<SavedWork | undefined> {
    const signal = options?.signal
      ? AbortSignal.any([opening.signal, options.signal])
      : opening.signal;
    const isCurrent = () => !signal.aborted && (options?.isCurrent?.() ?? true);
    if (!isCurrent()) return;
    const readOptions = { signal, isCurrent };
    try {
      const baseline = await api.read(documentId, readOptions);
      if (!isCurrent()) return;
      if (baseline.caseId !== caseId || baseline.id !== documentId) throw new ConnectionError();
      const bytes = await api.readOriginalFile(documentId, baseline.version, readOptions);
      if (!isCurrent()) return;
      const work: SavedWork = { kind: 'saved', id: crypto.randomUUID(), caseId, bytes, baseline };
      entries.set(work.id, { work });
      return work;
    } catch (error) {
      if (isCurrent()) throw error;
    }
  }

  function get(id: string): Work | undefined {
    return entries.get(id)?.work;
  }

  function getNew(id: string): NewWork | undefined {
    const work = get(id);
    return work?.kind === 'new' ? work : undefined;
  }

  function end(id: string): void {
    const entry = entries.get(id);
    if (!entry) return;
    entries.delete(id);
    drafts.delete(id);
    valueSteps.delete(id);
    if ('controller' in entry) {
      entry.controller.abort();
      entry.attempts.clear();
      entry.templates.clear();
    }
  }

  function clear(): void {
    opening.abort();
    opening = new AbortController();
    for (const id of entries.keys()) end(id);
    valueSteps.clear();
  }

  function keepForPath(path: string): void {
    for (const [id, { work }] of entries) {
      const base = '/cases/' + encodeURIComponent(work.caseId);
      const workPath = base + '/work/' + encodeURIComponent(id);
      if (path === workPath) continue;
      const editorBase = workPath + '/documents/';
      if (work.kind === 'new') {
        const inEditor = work.documents.some(
          ({ id }) => path === editorBase + encodeURIComponent(id),
        );
        if (path === base + '/documents/new/values' || inEditor) continue;
      } else {
        const documentId = encodeURIComponent(
          work.kind === 'saved' ? work.baseline.id : work.documentId,
        );
        if (
          path === editorBase + documentId ||
          path === base + '/documents/' + documentId + '/refill'
        )
          continue;
      }
      end(id);
    }
  }

  function replaceDocument(entry: NewEntry, row: NewDocument): void {
    entry.work = {
      ...entry.work,
      documents: entry.work.documents.map((existing) => (existing.id === row.id ? row : existing)),
    };
  }

  /** 응답 확인 중에도 화면의 새 입력을 보존하도록 보낸 값으로 기준만 바꿉니다(FR-SV-06). */
  function acceptSave(
    workId: string,
    documentId: string,
    expectedVersion: number | undefined,
    receipt: DocumentCreated | DocumentSaved,
    sent: { name: string; saveValues: DocumentSaveValues; file?: SavedFile },
  ): void {
    const entry = entries.get(workId);
    if (!entry || receipt.id !== documentId || (expectedVersion ?? 0) > receipt.version) return;
    const { authorValue, writeDate, commonValues } = sent.saveValues;
    const baseline = {
      name: sent.name.trim(),
      version: receipt.version,
      savedAt: receipt.savedAt,
      savedByName: receipt.savedByName,
      saveValues: {
        authorValue: authorValue.trim(),
        writeDate: writeDate.trim(),
        commonValues: commonValues.map(({ commonItemId, value }) => ({
          commonItemId: commonItemId.toLowerCase(),
          value: value.trim(),
        })),
      },
    };
    if ('controller' in entry) {
      const row = entry.work.documents.find(({ id }) => id === documentId);
      if (!row || row.result.kind !== 'filled' || row.baseline?.version !== expectedVersion) return;
      const createdDate =
        row.baseline?.createdDate ?? ('createdDate' in receipt ? receipt.createdDate : undefined);
      if (createdDate) {
        replaceDocument(entry, {
          ...row,
          baseline: { ...baseline, createdDate },
          ...(sent.file && { savedFile: sent.file }),
        });
      }
      return;
    }
    const work = entry.work;
    if (work.kind === 'closed' || work.baseline.version !== expectedVersion) return;
    if (work.kind === 'saved' && work.baseline.id === documentId) {
      const file = sent.file;
      entry.work = {
        ...work,
        bytes: file?.bytes ?? work.bytes,
        baseline: {
          ...work.baseline,
          ...baseline,
          ...(file && { fileFormat: file.format, fileSize: file.bytes.byteLength }),
        },
      };
    }
    if (work.kind === 'edit' && work.documentId === documentId) {
      if (sent.file && work.valuesApplied) valueSteps.delete(workId);
      entry.work = {
        ...work,
        version: baseline.version,
        ...(sent.file && {
          bytes: sent.file.bytes,
          format: sent.file.format,
          valuesApplied: false,
          original: undefined,
        }),
        baseline: { ...work.baseline, ...baseline },
      };
    }
  }

  function reviewDraft(id: string, documentId: string): ReviewDraft | undefined {
    return drafts.get(id)?.get(documentId);
  }

  function keepReviewDraft(id: string, documentId: string, draft: ReviewDraft | undefined): void {
    if (!entries.has(id)) return;
    if (!draft) {
      drafts.get(id)?.delete(documentId);
      return;
    }
    const byDocument = drafts.get(id) ?? new Map<string, ReviewDraft>();
    byDocument.set(documentId, draft);
    drafts.set(id, byDocument);
  }

  function replaceSavedVersion(id: string, info: WrittenDocument, bytes: Uint8Array): void {
    const entry = entries.get(id);
    if (!entry || entry.work.caseId !== info.caseId) return;
    if ('controller' in entry) {
      const row = entry.work.documents.find((row) => row.id === info.id);
      if (!row || row.result.kind !== 'filled' || (row.baseline?.version ?? 0) > info.version)
        return;
      replaceDocument(entry, {
        ...row,
        baseline: info,
        savedFile: { bytes, format: info.fileFormat },
      });
    } else if (
      entry.work.kind !== 'closed' &&
      entry.work.baseline.version <= info.version &&
      (entry.work.kind === 'saved' ? entry.work.baseline.id : entry.work.documentId) === info.id
    ) {
      entries.set(id, { work: { kind: 'saved', id, caseId: info.caseId, bytes, baseline: info } });
    }
  }

  /** FS-07-04: S-42에서 반영한 값도 편집기에서 저장하기 전에 버릴 수 있습니다. */
  function discardEditorDraft(id: string, documentId: string): void {
    keepReviewDraft(id, documentId, undefined);
    const work = get(id);
    if (
      work?.kind === 'edit' &&
      work.documentId === documentId &&
      work.valuesApplied &&
      work.original
    )
      replaceSavedVersion(id, work.original.baseline, work.original.bytes);
  }

  function rememberValueStep(id: string, values: DocumentValues): void {
    if (entries.has(id)) valueSteps.set(id, values);
  }

  function readValueStep(id: string): DocumentValues | undefined {
    return valueSteps.get(id);
  }

  function forgetValueStep(id: string): void {
    valueSteps.delete(id);
  }

  function discardPreviews(id: string): void {
    const entry = entries.get(id);
    if (!entry) return;
    const { work } = entry;
    drafts.delete(id);
    if ('controller' in entry) {
      // 이미 끝난 미리보기 요청의 응답이 버린 결과를 다시 넣지 않도록 합니다.
      entry.controller.abort();
      entries.set(id, {
        ...entry,
        controller: new AbortController(),
        attempts: new Map(),
        work: {
          ...entry.work,
          documents: entry.work.documents.map((row) =>
            row.baseline || row.result.kind === 'closed'
              ? row
              : { id: row.id, name: row.name, form: row.form, result: { kind: 'pending' } },
          ),
        },
      });
    } else if (work.kind === 'edit') {
      discardEditorDraft(id, work.documentId);
    }
  }

  function closeDocument(id: string, documentId: string, reason: ClosedReason): void {
    const entry = entries.get(id);
    if (!entry) return;
    keepReviewDraft(id, documentId, undefined);
    if ('controller' in entry) {
      const row = entry.work.documents.find((row) => row.id === documentId);
      if (!row) return;
      entry.attempts.delete(documentId);
      entry.templates.delete(row.form.formId);
      replaceDocument(entry, {
        id: documentId,
        name: '',
        form: row.form,
        result: { kind: 'closed', reason },
      });
      return;
    }
    const work = entry.work;
    if (
      work.kind === 'closed' ||
      (work.kind === 'saved' ? work.baseline.id : work.documentId) !== documentId
    )
      return;
    const form = work.kind === 'saved' ? work.baseline.form : work.form;
    entries.set(id, {
      work: { kind: 'closed', id, caseId: work.caseId, documentId, form, reason },
    });
    valueSteps.delete(id);
  }

  async function fill(
    id: string,
    documentId: string,
    values: DocumentValues,
    load: LoadTemplate,
  ): Promise<void> {
    const entry = entries.get(id);
    if (!entry || !('controller' in entry)) return;
    const row = entry.work.documents.find((document) => document.id === documentId);
    if (!row || row.baseline || row.result.kind === 'filling' || row.result.kind === 'closed')
      return;
    const saveValues = saveValuesOf(values);
    const input = { ...values, ...saveValues, patient: { ...values.patient } };
    const { jobId } = entry.work;
    const { signal } = entry.controller;
    const { formId } = row.form;
    replaceDocument(entry, { ...row, result: { kind: 'filling' } });
    const result = await fillFormDocument(row.form, input, async () => {
      const cached = entry.templates.get(formId);
      if (cached) return cached;
      const bytes = await load(jobId, formId, signal);
      if (signal.aborted) throw new Error('aborted');
      entry.templates.set(formId, bytes);
      return bytes;
    });
    if (signal.aborted) return;
    const document = {
      id: documentId,
      name: defaultDocumentName(row.form.name, saveValues.writeDate),
      form: row.form,
      result,
    };
    if (result.kind === 'failed') {
      entry.attempts.set(documentId, input);
      replaceDocument(entry, document);
    } else {
      entry.attempts.delete(documentId);
      replaceDocument(entry, { ...document, saveValues });
    }
  }

  async function retry(id: string, documentId: string, load: LoadTemplate): Promise<void> {
    const entry = entries.get(id);
    if (!entry || !('controller' in entry)) return;
    const values = entry.attempts.get(documentId);
    if (values) await fill(id, documentId, values, load);
  }

  return {
    startNew,
    startEdit,
    openSaved,
    acceptSave,
    reviewDraft,
    keepReviewDraft,
    discardEditorDraft,
    rememberValueStep,
    readValueStep,
    forgetValueStep,
    discardPreviews,
    replaceSavedVersion,
    closeDocument,
    get,
    getNew,
    end,
    clear,
    keepForPath,
    fill,
    retry,
  };
}
