import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { caseDetailPath } from '../../api/cases';
import { ApiError } from '../../api/client';
import { documentsApi, type DocumentEditValues, type DocumentField } from '../../api/documents';
import {
  documentListMessages,
  documentValuesMessages as text,
  withInquiry,
} from '../../api/messages';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { openDocument } from '../../editor/engine/document-engine';
import {
  applyChangedValues,
  computeChangedValues,
  sameValue,
} from '../../editor/fill/changedValues';
import { formatDocumentRrn, formatForDocument } from '../../editor/fill/formatForDocument';
import { DocumentValueFields } from './DocumentValueFields';
import type { ValuesReadFailure } from './DocumentValues';
import { documentEditorPath } from './documentPaths';
import {
  documentValues,
  documentValueErrorSummary,
  editCommonItems,
  initialValues,
  restoreDocumentValues,
} from './documentValuesModel';
import { useDocumentDraft, useDocumentDraftGuard } from './useDocumentDraft';

type EditInput = {
  source: DocumentEditValues;
  bytes: Uint8Array;
  original: ReadonlyMap<string, string | null>;
};

export function RefillValues({
  caseId,
  documentId,
  onFailure,
  onName,
  review,
  reviewWorkId,
  resume = false,
}: {
  caseId: string;
  documentId: string;
  onFailure: ValuesReadFailure;
  onName: (name: string) => void;
  review?: string | undefined;
  reviewWorkId?: string | undefined;
  resume?: boolean;
}) {
  const runtime = useAppRuntime();
  const api = documentsApi(runtime.api);
  const query = useQuery({
    queryKey: ['document-edit-values', caseId, documentId],
    gcTime: 0,
    retry: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }): Promise<EditInput> => {
      try {
        async function load() {
          const source = await api.readEditValues(documentId, { signal });
          if (source.document.id !== documentId || source.document.caseId !== caseId)
            throw new ApiError(404, 'TARGET_DELETED', '', { target: 'document' });
          return {
            source,
            bytes: await api.readOriginalFile(documentId, source.document.version, { signal }),
          };
        }
        const { source, bytes } = await load().catch((error: unknown) => {
          if (error instanceof ApiError && error.code === 'VERSION_CONFLICT' && !signal.aborted)
            return load();
          throw error;
        });
        signal.throwIfAborted();
        const engine = await openDocument(bytes);
        try {
          const original = new Map(
            source.fields
              .filter(({ mode }) => mode === 'value')
              .map(({ fieldRef }) => [fieldRef, engine.readField(fieldRef)]),
          );
          return { source, bytes, original };
        } finally {
          engine.close();
        }
      } catch (error) {
        await onFailure(error, signal);
        throw error;
      }
    },
  });
  const name = query.data?.source.document.name ?? '';
  useLayoutEffect(() => {
    onName(name);
  }, [name, onName]);
  const alert = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (query.isError) alert.current?.focus();
  }, [query.isError]);
  if (query.data)
    return (
      <RefillForm
        key={query.data.source.document.version}
        data={query.data}
        review={review}
        reviewWorkId={reviewWorkId}
        resume={resume}
      />
    );
  if (query.isError) {
    const error = query.error instanceof ApiError ? query.error : undefined;
    const deleted = error?.code === 'TARGET_DELETED';
    return (
      <Notice
        ref={alert}
        tone="error"
        actions={
          deleted ? (
            <Link className="btn btn-secondary btn-sm" to={caseDetailPath(caseId, 'documents')}>
              작성 문서 목록으로
            </Link>
          ) : (
            <Button
              size="sm"
              busy={query.isFetching}
              busyLabel="불러오는 중…"
              onClick={() => void query.refetch()}
            >
              다시 불러오기
            </Button>
          )
        }
      >
        {withInquiry(
          deleted ? documentListMessages.alreadyDeleted : text.loadFailed,
          error?.traceId,
        )}
      </Notice>
    );
  }
  return <Notice tone="neutral">{text.loading}</Notice>;
}

function sourceInputKey(field: DocumentField): string {
  switch (field.sourceKey) {
    case 'p.name':
      return 'name';
    case 'p.phone':
      return 'phone';
    case 'p.addr':
      return 'address';
    case 'p.job':
      return 'occupation';
    case 'p.rrn':
    case 'p.birth':
      return 'rrn';
    case 'c.name':
      return 'caseName';
    case 'c.dx':
      return 'diagnosisText';
    case 'w.by':
      return 'authorValue';
    case 'w.y':
    case 'w.m':
    case 'w.d':
      return 'date';
    case 'common':
      return 'common-' + field.commonItemId;
    default:
      return '';
  }
}

function RefillForm({
  data,
  review,
  reviewWorkId,
  resume,
}: {
  data: EditInput;
  review?: string | undefined;
  reviewWorkId?: string | undefined;
  resume: boolean;
}) {
  const runtime = useAppRuntime();
  const navigate = useNavigate();
  const { source, bytes, original } = data;
  const { document } = source;
  const [baseline] = useState(() =>
    initialValues(source, source.writer.authorValue, source.writer.writeDate, source.commonValues),
  );
  const [restored] = useState(() => {
    const values =
      resume && reviewWorkId ? runtime.workSession.readValueStep(reviewWorkId) : undefined;
    return values ? restoreDocumentValues(baseline, values) : baseline;
  });
  const form = useDocumentDraft(baseline, source.patient.canAccessRrn, restored);
  useLayoutEffect(() => {
    if (resume && reviewWorkId) runtime.workSession.forgetValueStep(reviewWorkId);
  }, [resume, reviewWorkId, runtime]);
  const commonItems = editCommonItems(source);
  const errors = documentValueErrorSummary(form.errors, commonItems);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const lease = useRef({ active: false, applying: false });
  const failure = useRef<HTMLDivElement>(null);
  const values = form.normalize;
  const initial = documentValues(baseline);
  const changes = computeChangedValues(
    { readField: (key) => original.get(key) ?? null },
    source.fields,
    values,
  );
  const fieldsByRef = new Map(source.fields.map((field) => [field.fieldRef, field]));
  const changedKeys = new Set<string>();
  const inputKeys = new Set<string>();
  let count = 0;
  for (const row of changes) {
    if (row.kind !== 'changed') continue;
    count++;
    const field = fieldsByRef.get(row.fieldRef);
    if (!field) continue;
    changedKeys.add(sourceInputKey(field));
    const previous = formatForDocument(field, initial);
    const originalSource = field.sourceKey?.startsWith('p.') || field.sourceKey?.startsWith('c.');
    if (
      !originalSource ||
      (previous?.mode === 'value' && !sameValue(field.sourceKey, previous.text, row.after))
    )
      inputKeys.add(row.fieldRef);
  }
  const displayChanges = changes.map((row) =>
    row.kind === 'changed' && fieldsByRef.get(row.fieldRef)?.sourceKey === 'p.rrn'
      ? { ...row, before: formatDocumentRrn(row.before) }
      : row,
  );
  useEffect(() => {
    const current = lease.current;
    current.active = true;
    return () => {
      current.active = false;
    };
  }, []);
  useLayoutEffect(() => {
    if (failed) failure.current?.focus();
  }, [failed]);
  useDocumentDraftGuard(
    'refill-document:' + document.id,
    false,
    busy || JSON.stringify(initial) !== JSON.stringify(values),
    () => {
      lease.current.active = false;
    },
  );

  async function apply() {
    const current = lease.current;
    if (!current.active || current.applying || !count || !form.validate()) return;
    const generation = runtime.getGeneration();
    current.applying = true;
    setBusy(true);
    setFailed(false);
    form.setEditingRrn(false);
    try {
      const engine = await openDocument(bytes);
      let applied;
      let output;
      try {
        if (!current.active || runtime.getGeneration() !== generation) return;
        applied = applyChangedValues(engine, changes);
        if (!applied.applied.length) throw new Error('반영한 입력칸이 없습니다.');
        output = engine.export(document.fileFormat);
      } finally {
        engine.close();
      }
      if (!output.byteLength) throw new Error('반영한 문서가 비었습니다.');
      const name = reviewWorkId
        ? runtime.workSession.reviewDraft(reviewWorkId, document.id)?.name
        : undefined;
      const work = runtime.workSession.startEdit(source, output, {
        saveValues: values,
        valuesApplied: true,
        originalBytes: bytes,
        ...(name !== undefined && { name }),
      });
      runtime.workSession.rememberValueStep(work.id, values);
      await runtime.forceNavigate(documentEditorPath(work.caseId, work.id, work.documentId), {
        replace: false,
      });
    } catch {
      if (current.active) setFailed(true);
    } finally {
      if (current.active) {
        setBusy(false);
        current.applying = false;
      }
    }
  }

  return (
    <div className="page-split document-values-split">
      <DocumentValueFields
        value={form.draft}
        change={form.change}
        errors={form.errors}
        canAccessRrn={source.patient.canAccessRrn}
        readOnly={busy}
        editingRrn={form.editingRrn}
        onEditRrn={form.setEditingRrn}
        isNew={false}
        commonItems={commonItems}
        formRef={form.formRef}
        changes={displayChanges}
        changedKeys={changedKeys}
        inputKeys={inputKeys}
        onSubmit={() => void apply()}
      />
      <aside
        className="section section-pad document-values-summary"
        aria-labelledby="s42-refill-summary"
      >
        <h2 id="s42-refill-summary">바뀐 값 반영</h2>
        <p className="field-help" role="status">
          {count
            ? '바뀐 값 ' +
              count +
              '개를 문서에 반영합니다. 표에 없는 내용과 수기 편집은 그대로 둡니다.'
            : '문서와 다른 값이 없어 반영할 것이 없습니다.'}
        </p>
        {failed && (
          <Notice ref={failure} tone="error">
            {text.applyFailed}
          </Notice>
        )}
        <div className="document-values-step-actions">
          {review && <Button onClick={() => void navigate(review)}>이전</Button>}
          <div className="document-values-summary-actions">
            <Button
              variant="primary"
              disabled={!count}
              busy={busy}
              busyLabel="반영하는 중…"
              onClick={() => void apply()}
            >
              바뀐 값 반영
            </Button>
            <Link
              className="btn btn-ghost"
              to={review ?? caseDetailPath(document.caseId, 'documents')}
            >
              취소
            </Link>
          </div>
        </div>
        {errors && <Notice tone="error">{errors}</Notice>}
        <p className="field-help">
          여기서 고친 값은 이 문서에만 씁니다. 이 화면에는 따로 저장이 없고, "반영"한 뒤 편집기에서
          저장해야 문서에 남습니다.
        </p>
      </aside>
    </div>
  );
}
