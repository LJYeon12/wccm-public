import { useQuery } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { documentWorkPath } from './documentPaths';
import { caseDetailPath } from '../../api/cases';
import { ApiError } from '../../api/client';
import { documentsApi, type DocumentJobValues, type LastCommonValues } from '../../api/documents';
import { documentValuesMessages as text, withInquiry } from '../../api/messages';
import { formatKstDateTime } from '../../api/patients';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { DocumentValueFields } from './DocumentValueFields';
import {
  documentValueErrorSummary,
  documentValues,
  initialValues,
  restoreDocumentValues,
  newCommonItems,
} from './documentValuesModel';
import { useDocumentDraft, useDocumentDraftGuard } from './useDocumentDraft';

export type ValuesReadFailure = (error: unknown, signal?: AbortSignal) => Promise<void>;
type PreviousValues = Extract<LastCommonValues, { items: unknown[] }>;
type Confirmation =
  { kind: 'previous'; values: PreviousValues } | { kind: 'empty' } | { kind: 'preview' };

function savedBy(value: PreviousValues): string {
  return value.savedByName + ' · ' + formatKstDateTime(value.savedAt);
}

function withParticle(name: string, withFinal: string, withoutFinal: string): string {
  const label = name.trimEnd();
  const normalized = label.normalize('NFC');
  const last = normalized.charCodeAt(normalized.length - 1);
  // Each group of 28 Hangul syllables starts with the syllable without a final consonant.
  const hasFinal = last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 !== 0;
  return label + (hasFinal ? withFinal : withoutFinal);
}

export function NewValues({
  caseId,
  jobId,
  source,
  onFailure,
  resume = false,
}: {
  caseId: string;
  jobId: string;
  source: DocumentJobValues;
  onFailure: ValuesReadFailure;
  resume?: boolean;
}) {
  const runtime = useAppRuntime();
  const navigate = useNavigate();
  const workSession = runtime.workSession;
  const api = documentsApi(runtime.api);
  const commonItems = newCommonItems(source);
  const [baseline] = useState(() =>
    initialValues(
      source,
      source.writer.authorDefault,
      source.writer.writeDateDefault,
      source.commonItems.map(({ id }) => ({ commonItemId: id, value: '' })),
    ),
  );
  const [restored] = useState(() => {
    const values = resume ? workSession.readValueStep(jobId) : undefined;
    return values ? restoreDocumentValues(baseline, values) : baseline;
  });
  const form = useDocumentDraft(baseline, source.patient.canAccessRrn, restored);
  useLayoutEffect(() => {
    if (resume) workSession.forgetValueStep(jobId);
  }, [jobId, resume, workSession]);
  const latestDraft = useRef(form.draft);
  useLayoutEffect(() => {
    latestDraft.current = form.draft;
  }, [form.draft]);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [previousMessage, setPreviousMessage] = useState('');
  const [lastAttempt, setLastAttempt] = useState('');
  const [busyMessage, setBusyMessage] = useState('');
  const busy = Boolean(busyMessage);
  const [workEnded, setWorkEnded] = useState(false);
  const [entered, setEntered] = useState(
    () =>
      new Set(
        restored.commonValues
          .filter(({ value }) => value.trim())
          .map(({ commonItemId }) => commonItemId),
      ),
  );
  const [fileRevision, advanceFileRevision] = useState(0);
  const view = useRef({
    active: false,
    inFlight: false,
    handedOff: false,
    reads: new AbortController(),
  });
  const confirmCancel = useRef<HTMLButtonElement>(null);
  const errorNotice = useRef<HTMLDivElement>(null);
  const work = workSession.getNew(jobId);
  const failed = work?.documents.filter((row) => row.result.kind === 'failed') ?? [];
  const filled = work?.documents.filter((row) => row.result.kind === 'filled') ?? [];
  const unsavedFilled = filled.filter(({ baseline }) => !baseline);
  const needsFill = work?.documents.some(({ result }) => result.kind === 'pending');
  const canPreview = filled.length > 0 && (!needsFill || unsavedFilled.length > 0);
  const values = form.normalize;
  const signature = JSON.stringify(values);
  const stale = Boolean(lastAttempt && lastAttempt !== signature);
  const previewReady = canPreview && !busy && !stale && !needsFill && failed.length === 0;
  const refillLabel = '양식 ' + source.forms.length + '개 모두 고친 값으로 다시 채우기';
  const failedNames = failed.map(({ form }) => form.name).join(', ');
  const filledFormNames = filled.map(({ form }) => form.name).join(', ');
  const errorSummary = documentValueErrorSummary(form.errors, commonItems);
  const cleared = commonItems.filter(
    (item) =>
      item.forms.length &&
      entered.has(item.id) &&
      !values.commonValues.find(({ commonItemId }) => commonItemId === item.id)?.value,
  );
  const previous = useQuery({
    queryKey: ['last-document-common-values', caseId, jobId],
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      try {
        return await api.readLastCommonValues(caseId, { signal });
      } catch (error) {
        await onFailure(error, signal);
        throw error;
      }
    },
  });
  function cancel() {
    view.current.active = false;
    view.current.reads.abort();
    if (!view.current.handedOff) workSession.end(jobId);
  }
  useEffect(() => {
    const lease = view.current;
    lease.active = true;
    lease.reads = new AbortController();
    return () => {
      lease.active = false;
      lease.reads.abort();
      // 개발 모드에서는 실제로 화면을 나가기 전에도 효과를 다시 설치합니다.
      queueMicrotask(() => {
        if (!lease.active && !lease.handedOff) workSession.end(jobId);
      });
    };
  }, [jobId, workSession]);
  useDocumentDraftGuard(
    'document-values:' + jobId,
    true,
    !workEnded &&
      (busy || unsavedFilled.length > 0 || signature !== JSON.stringify(documentValues(baseline))),
    cancel,
    {
      names: unsavedFilled.map(({ name }) => name),
      next: stale
        ? '고친 값까지 넣으려면 "' + refillLabel + '"를 누른 뒤 미리보기에서 저장하세요.'
        : failed.length
          ? '저장하려면 "채운 문서 미리보기"를 누르세요.'
          : '저장하려면 "미리보기로 이동"을 누르세요.',
    },
  );
  useEffect(() => {
    if (fileRevision && errorNotice.current) errorNotice.current.focus();
  }, [fileRevision]);

  function change(field: string, update: Parameters<typeof form.change>[1]) {
    if (view.current.inFlight) return;
    form.change(field, update);
  }
  function replacePrevious(payload: PreviousValues) {
    const previousById = new Map(
      payload.items.map(({ commonItemId, value }) => [commonItemId, value]),
    );
    form.change('previous', (draft) => ({
      ...draft,
      commonValues: draft.commonValues.map(({ commonItemId }) => ({
        commonItemId,
        value: previousById.get(commonItemId) ?? '',
      })),
    }));
    setEntered(
      (current) =>
        new Set([
          ...current,
          ...payload.items
            .filter(({ value }) => value.trim())
            .map(({ commonItemId }) => commonItemId),
        ]),
    );
    setPreviousMessage('');
    setConfirmation(null);
  }
  async function loadPrevious() {
    if (view.current.inFlight || previous.isFetching) return;
    setPreviousMessage('');
    const result = await previous.refetch();
    if (!view.current.active || view.current.inFlight) return;
    if (result.isError) {
      setPreviousMessage(
        withInquiry(
          text.previousFailed,
          result.error instanceof ApiError ? result.error.traceId : undefined,
        ),
      );
      return;
    }
    const latest = result.data;
    if (!latest || latest.items === null) {
      setPreviousMessage(text.noPrevious);
      return;
    }
    // 값 입력은 C19를 읽는 중에도 열어 둡니다. 확인 여부는 현재 입력을 기준으로 합니다.
    if (latestDraft.current.commonValues.some(({ value }) => value.trim())) {
      setConfirmation({ kind: 'previous', values: latest });
    } else {
      replacePrevious(latest);
    }
  }
  function preview() {
    view.current.handedOff = true;
    void runtime.forceNavigate(documentWorkPath(caseId, jobId));
  }
  function previousStage() {
    void navigate(caseDetailPath(caseId, 'documents') + '/new', {
      state: { formIds: source.forms.map(({ formId }) => formId) },
    });
  }
  async function fill(retryOnly: boolean) {
    const lease = view.current;
    if (!lease.active || lease.inFlight) return;
    lease.inFlight = true;
    const [singleRetry] = failed;
    setBusyMessage(
      retryOnly && failed.length === 1 && singleRetry
        ? withParticle(singleRetry.form.name, '을', '를') + ' 다시 채우는 중입니다…'
        : '문서를 채우는 중입니다…',
    );
    setConfirmation(null);
    form.setEditingRrn(false);
    const start = workSession.startNew(caseId, jobId, source.forms, values.writeDate);
    if (!retryOnly) workSession.rememberValueStep(jobId, values);
    const rows = retryOnly
      ? failed
      : start.documents.filter(({ baseline, result }) => !baseline && result.kind !== 'closed');
    const load = (job: string, formId: string, signal: AbortSignal) =>
      api.readJobFile(job, formId, { signal });
    try {
      for (const row of rows) {
        if (!lease.active) return;
        if (retryOnly) await workSession.retry(jobId, row.id, load);
        else await workSession.fill(jobId, row.id, values, load);
        if (!lease.active) return;
        const result = workSession
          .getNew(jobId)
          ?.documents.find((doc) => doc.id === row.id)?.result;
        if (
          result?.kind === 'failed' &&
          result.code === 'file-request-failed' &&
          result.error &&
          (result.error.code === 'JOB_ENDED' ||
            (result.error.code === 'TARGET_DELETED' && result.error.details['target'] === 'case'))
        ) {
          await onFailure(result.error, lease.reads.signal);
          if (lease.active) {
            workSession.end(jobId);
            setWorkEnded(true);
          }
          return;
        }
        advanceFileRevision((revision) => revision + 1);
      }
      if (workSession.getNew(jobId)?.documents.every(({ result }) => result.kind === 'filled')) {
        preview();
      }
    } finally {
      if (lease.active) {
        lease.inFlight = false;
        setLastAttempt(signature);
        setBusyMessage('');
      }
    }
  }
  function submit() {
    if (view.current.inFlight || !form.validate()) return;
    if (failed.length && !stale) void fill(true);
    else if (cleared.length) setConfirmation({ kind: 'empty' });
    else void fill(false);
  }

  if (workEnded)
    return (
      <Notice
        tone="error"
        actions={
          <Link className="btn btn-secondary btn-sm" to={caseDetailPath(caseId, 'documents')}>
            작성 문서 목록으로
          </Link>
        }
      >
        {text.jobEnded}
      </Notice>
    );
  const metadata = previous.data?.items === null ? undefined : previous.data;
  return (
    <div className="page-split document-values-split">
      <DocumentValueFields
        value={form.draft}
        change={(field, update) => {
          if (field.startsWith('common-')) {
            const id = field.slice('common-'.length);
            const next = update(form.draft).commonValues.find(
              ({ commonItemId }) => commonItemId === id,
            );
            if (next?.value.trim()) setEntered((current) => new Set([...current, id]));
          }
          change(field, update);
        }}
        errors={form.errors}
        canAccessRrn={source.patient.canAccessRrn}
        readOnly={busy}
        editingRrn={form.editingRrn}
        onEditRrn={form.setEditingRrn}
        isNew
        commonItems={commonItems}
        formRef={form.formRef}
        onSubmit={submit}
        previous={{
          button: (
            <>
              <Button
                size="sm"
                busy={previous.isFetching}
                busyLabel="지난 입력값을 불러오는 중…"
                blocked={busy}
                onClick={() => void loadPrevious()}
              >
                지난 입력값 불러오기
              </Button>
              {metadata && <span className="field-help">지난 값: {savedBy(metadata)}</span>}
            </>
          ),
          notice: previousMessage ? (
            <Notice tone={previousMessage === text.noPrevious ? 'neutral' : 'error'}>
              {previousMessage}
            </Notice>
          ) : (
            previous.isError && <Notice tone="error">{text.previousFailed}</Notice>
          ),
        }}
      />
      <aside className="section section-pad document-values-summary" aria-labelledby="s42-summary">
        <h2 id="s42-summary">{work ? '양식별 결과' : '채울 양식'}</h2>
        <ul className="document-values-results" aria-label="양식별 결과">
          {source.forms.map((sourceForm) => {
            const result = work?.documents.find(
              ({ form }) => form.formId === sourceForm.formId,
            )?.result;
            return (
              <li key={sourceForm.formId}>
                <span>{sourceForm.name}</span>
                {result?.kind === 'filling' ? (
                  <span className="status status-progress">채우는 중</span>
                ) : result?.kind === 'failed' ? (
                  <span className="status status-error">실패</span>
                ) : result?.kind === 'filled' ? (
                  <span className={'status ' + (stale ? 'status-warning' : 'status-done')}>
                    {stale ? '값 바뀜' : '채움'}
                  </span>
                ) : (
                  <span className="t-num">{sourceForm.pageCount}쪽</span>
                )}
              </li>
            );
          })}
        </ul>
        {busy && <Notice tone="info">{busyMessage} 버튼을 다시 누르지 않아도 됩니다.</Notice>}
        {!busy && failed.length > 0 && (
          <Notice tone="error" ref={errorNotice}>
            <span className="document-values-failure">
              {stale && filled.length > 0 ? (
                <>
                  <strong>
                    {withParticle(failedNames, '은', '는')} 채우지 못했고,{' '}
                    {withParticle(filledFormNames, '은', '는')} 고치기 전 값으로 채워져 있습니다.
                  </strong>
                  <span>
                    아래 버튼은{' '}
                    {source.forms.length === 2
                      ? '두 양식을'
                      : '양식 ' + source.forms.length + '개를'}{' '}
                    모두 지금 값으로 다시 채웁니다. 이미 채운 문서는 새로 만들지 않고 같은 문서를
                    고친 값으로 바꿉니다.
                  </span>
                </>
              ) : (
                <span>
                  <strong>
                    {source.forms.length}개 중 {failed.length}개를 채우지 못했습니다.
                  </strong>{' '}
                  입력한 값은 그대로 있고, 채운 양식은 그대로 둡니다.
                </span>
              )}
              {failed.map(
                (row) =>
                  row.result.kind === 'failed' && (
                    <span key={row.id}>
                      {row.form.name}:{' '}
                      {row.result.code === 'file-request-failed'
                        ? withInquiry(text.fillFailures[row.result.code], row.result.error?.traceId)
                        : text.fillFailures[row.result.code]}
                    </span>
                  ),
              )}
            </span>
          </Notice>
        )}
        {!busy && stale && failed.length === 0 && (
          <Notice tone="warning" title="문서와 다른 값이 있습니다">
            채운 뒤에 고친 값은 아직 문서에 없습니다. "값 바뀜" 양식은 다시 채워야 고친 값이
            들어갑니다.
          </Notice>
        )}
        <div className="document-values-step-actions">
          <Button onClick={previousStage}>이전</Button>
          <div className="document-values-summary-actions">
            {!previewReady && (
              <Button variant="primary" busy={busy} busyLabel="채우는 중…" onClick={submit}>
                {stale
                  ? refillLabel
                  : failed.length
                    ? '실패한 ' + failedNames + '만 다시 채우기'
                    : '문서 채우기'}{' '}
                <span aria-hidden="true">→</span>
              </Button>
            )}
            {canPreview && !busy && (
              <Button
                variant={previewReady ? 'primary' : 'secondary'}
                onClick={() => (stale ? setConfirmation({ kind: 'preview' }) : preview())}
              >
                {stale || failed.length
                  ? (stale ? '고치기 전 값으로 채운 문서 미리보기' : '채운 문서 미리보기') +
                    ' (' +
                    filled.length +
                    '건)'
                  : '미리보기로 이동'}
              </Button>
            )}
            <Link className="btn btn-ghost" to={caseDetailPath(caseId, 'documents')}>
              작성 그만두기
            </Link>
          </div>
        </div>
        {errorSummary && <Notice tone="error">{errorSummary}</Notice>}
        <p className="field-help">
          여기서 고친 값은 이번 문서에만 씁니다. 이 화면에는 따로 저장이 없고, 채워야 문서에
          남습니다.
        </p>
      </aside>
      {confirmation && (
        <Dialog
          title={
            confirmation.kind === 'previous'
              ? '지난 입력값으로 바꿀까요?'
              : confirmation.kind === 'empty'
                ? '입력했다가 지운 항목이 있습니다'
                : '입력한 값이 저장되지 않습니다'
          }
          onCancel={() => setConfirmation(null)}
          initialFocusRef={confirmCancel}
          actions={
            <>
              <Button ref={confirmCancel} onClick={() => setConfirmation(null)}>
                {confirmation.kind === 'previous'
                  ? '취소'
                  : confirmation.kind === 'empty'
                    ? '돌아가서 입력'
                    : '계속 입력'}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  if (confirmation.kind === 'previous') replacePrevious(confirmation.values);
                  else if (confirmation.kind === 'empty') void fill(false);
                  else preview();
                }}
              >
                {confirmation.kind === 'previous'
                  ? '불러오기'
                  : confirmation.kind === 'empty'
                    ? '빈칸으로 채우기'
                    : '그냥 나가기'}
              </Button>
            </>
          }
        >
          {confirmation.kind === 'previous' ? (
            <p>
              현재 입력한 공통값을 이 사건의 지난 입력값({savedBy(confirmation.values)})으로
              바꿉니다. 담당자와 작성 날짜는 바꾸지 않습니다.
            </p>
          ) : confirmation.kind === 'empty' ? (
            <>
              <p>
                다음 항목이 비어 있습니다:{' '}
                <strong>{cleared.map(({ name }) => name).join(', ')}</strong>
              </p>
              <p>빈칸으로 채울까요?</p>
            </>
          ) : (
            <p>"그냥 나가기"를 고르면 이번에 입력하거나 고친 값은 남지 않습니다.</p>
          )}
        </Dialog>
      )}
    </div>
  );
}
