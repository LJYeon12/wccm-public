import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSaveUnit, useAppRuntime } from '../../app/AppContext';
import { ApiError, parseApiError } from '../../api/client';
import { parseCreatedCase, type CaseHeader, type CaseAreaTab } from '../../api/cases';
import type { SaveAttempt, SaveOutcome, Snapshot } from '../../api/useSaveFlow';
import { formatKstDateTime } from '../../api/patients';
import { Button } from '../../components/Button';
import { CompareView } from '../../components/CompareView';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';

export const areaNames: Record<CaseAreaTab, string> = {
  basic: '기본정보',
  progress: '진행정보',
  diary: '재해일지',
};

type Audit = { savedByName: string; savedAt: string };
type AreaValue<T> = { data: T; audit?: Audit; caseStatus?: CaseHeader['status'] };
export type CaseAreaSnapshot<T> = Snapshot<AreaValue<T>>;
type Confirm = { title: string; items: string[]; button: string; firstField?: string };
type AreaSave = () => Promise<SaveOutcome>;
type AreaRender<T> = {
  data: T;
  change: (data: T, field?: string) => void;
  fields: Record<string, string>;
  locked: boolean;
  readOnly: boolean;
};

export function CaseAreaForm<T>({
  caseId,
  tab,
  initial,
  read,
  save,
  validate,
  normalize,
  reject,
  describe,
  confirm,
  onDeleted,
  onSaved,
  onCompleted,
  completed = false,
  canManage = true,
  headerRevision = 0,
  reopenedHere = false,
  children,
}: {
  caseId: string;
  tab: CaseAreaTab;
  initial: CaseAreaSnapshot<T>;
  read: (request: {
    signal?: AbortSignal;
    isCurrent?: () => boolean;
  }) => Promise<CaseAreaSnapshot<T>>;
  save: (attempt: SaveAttempt<T>) => Promise<unknown>;
  validate: (data: T) => Record<string, string>;
  normalize: (data: T) => T;
  reject?: (error: ApiError, input: T) => ApiError;
  describe: (data: T) => string;
  confirm?: (data: T) => Confirm | undefined;
  onDeleted: () => void;
  onSaved: () => void;
  onCompleted?: () => void;
  completed?: boolean;
  canManage?: boolean;
  headerRevision?: number;
  reopenedHere?: boolean;
  children: (controls: AreaRender<T>) => ReactNode;
}) {
  const runtime = useAppRuntime();
  const label = areaNames[tab];
  const [drafts, setDrafts] = useState<string[]>([]);
  const [compare, setCompare] = useState(true);
  const [readingLatest, setReadingLatest] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirm | null>(null);
  const [reopen, setReopen] = useState<'ready' | 'closed' | 'failed' | 'waiting'>(
    completed || initial.value.caseStatus === 'completed' ? 'closed' : 'ready',
  );
  const [reopened, setReopened] = useState(false);
  if (completed && reopen !== 'closed') {
    setReopen('closed');
    setReopened(false);
  }
  const resuming = !completed && reopen !== 'ready';
  const pendingConfirm = useRef<((accepted: boolean) => void) | null>(null);
  const lastReopenCheck = useRef<number | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const compareHeading = useRef<HTMLHeadingElement>(null);
  const success = useRef<HTMLDivElement>(null);
  const [saved, setSaved] = useState(false);
  const flow = useSaveUnit<AreaValue<T>>(
    {
      id: `case-area:${caseId}:${tab}`,
      action: '저장',
      scope: 'business',
      unsavedMessage: `${label} 영역에 저장하지 않은 수정이 있습니다. 저장하고 나갈까요?`,
      alsoUnsaved: drafts.length > 0,
      saveBlocked: completed || resuming,
      saveForLeave: submit,
      focusResult: () => (success.current ?? notice.current)?.focus(),
    },
    {
      initial,
      normalize: (value) => ({ data: normalize(value.data) }),
      validate: (value) => validate(value.data),
      send: async ({ input, ...attempt }) => {
        try {
          return await save({ input: input.data, ...attempt });
        } catch (error) {
          if (attempt.isCurrent()) applyReadError(error);
          if (error instanceof ApiError && reject) throw reject(error, input.data);
          throw error;
        }
      },
      accept: (raw, sent) => {
        const result = parseCreatedCase(raw);
        if (result.id !== caseId) throw new TypeError('다른 사건의 저장 결과입니다.');
        setDrafts([]);
        setSaved(true);
        return { value: { data: sent.data, audit: result }, version: result.version };
      },
      check: async (requestId, isCurrent) => {
        const result = await runtime.api.checkRequest(requestId, isCurrent);
        if (result.status === 'done' && result.resultStatus >= 400 && isCurrent()) {
          const error = parseApiError(result.result, result.resultStatus);
          applyReadError(error);
          if (reject && input) {
            const mapped = reject(error, input.data);
            if (mapped !== error) {
              return {
                ...result,
                result: {
                  error: { code: mapped.code, traceId: mapped.traceId, details: mapped.details },
                },
              };
            }
          }
        }
        return result;
      },
      readLatest: async (isCurrent) => {
        if (isCurrent()) setReadingLatest(true);
        try {
          return await read({ isCurrent });
        } catch (error) {
          if (isCurrent()) applyReadError(error);
          throw error;
        } finally {
          if (isCurrent()) setReadingLatest(false);
        }
      },
      invalidate: onSaved,
    },
  );

  const kind = flow.state.kind;
  const input = flow.input;
  const saving = kind === 'saving';
  const checking = kind === 'checking';
  const unknown = kind === 'unknown';
  const caseReadonly =
    completed ||
    reopen === 'waiting' ||
    (flow.state.kind === 'readonly' && flow.state.error.code === 'CASE_COMPLETED');
  const readonly = caseReadonly || resuming || kind === 'readonly';
  const locked = saving || readonly;
  if (readonly && confirmation) setConfirmation(null);

  function keepDraft(data: T) {
    const draft = describe(data);
    setDrafts((previous) => (previous.includes(draft) ? previous : [...previous, draft]));
  }

  function applyReadError(error: unknown) {
    if (!(error instanceof ApiError)) return;
    if (error.code === 'TARGET_DELETED') onDeleted();
    if (error.code === 'CASE_COMPLETED') {
      setReopen('closed');
      onCompleted?.();
    }
  }

  const restoreAfterReopen = useEffectEvent(async (signal: AbortSignal) => {
    try {
      const latest = await read({ signal });
      if (signal.aborted) return;
      if (latest.value.caseStatus === 'completed') {
        setReopen('waiting');
        if (reopen === 'closed') onCompleted?.();
        return;
      }
      if (flow.inputDirty && flow.input) keepDraft(flow.input.data);
      flow.replaceBaseline(latest, {
        notify: !reopenedHere || flow.inputDirty || drafts.length > 0,
      });
      setReopen('ready');
      setReopened(!reopenedHere);
    } catch (error) {
      if (signal.aborted) return;
      applyReadError(error);
      setReopen('failed');
    }
  });
  useEffect(() => {
    if (completed || saving || checking || unknown) return;
    if (reopen !== 'closed' && (reopen !== 'waiting' || lastReopenCheck.current === headerRevision))
      return;
    lastReopenCheck.current = headerRevision;
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return restoreAfterReopen(controller.signal);
    });
    return () => controller.abort();
  }, [completed, reopen, saving, checking, unknown, headerRevision]);
  useEffect(() => () => pendingConfirm.current?.(false), []);
  useLayoutEffect(() => {
    if (!readonly || !pendingConfirm.current) return;
    const cancel = pendingConfirm.current;
    pendingConfirm.current = null;
    cancel(false);
  }, [readonly]);

  useLayoutEffect(() => {
    if (flow.focus === 'first-error') {
      (
        form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? notice.current
      )?.focus();
    } else if (flow.focus === 'conflict') compareHeading.current?.focus();
    else if (flow.focus || kind === 'checking') notice.current?.focus();
    else if (saved) success.current?.focus();
  }, [flow.focus, flow.focusKey, kind, saved]);

  async function submit(send: AreaSave): Promise<SaveOutcome> {
    if (locked || !flow.canSave || pendingConfirm.current || !input) return 'ignored';
    setSaved(false);
    setCompare(true);
    const detail = Object.keys(validate(normalize(input.data))).length
      ? undefined
      : confirm?.(input.data);
    if (detail) {
      const accepted = await new Promise<boolean>((resolve) => {
        pendingConfirm.current = resolve;
        setConfirmation(detail);
      });
      if (!accepted) return 'ignored';
    }
    return send();
  }

  function closeConfirm(accepted: boolean) {
    const resolve = pendingConfirm.current;
    const firstField = confirmation?.firstField;
    pendingConfirm.current = null;
    setConfirmation(null);
    resolve?.(accepted);
    if (!accepted && firstField) {
      setTimeout(
        () =>
          form.current?.querySelector<HTMLElement>(`[data-case-field="${firstField}"]`)?.focus(),
        0,
      );
    }
  }

  if (!input) return null;
  const latest = flow.latest;
  const reopenNotice = reopened && !completed;
  return (
    <form
      ref={form}
      className="case-form"
      aria-label={`${label} 편집`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit(flow.save);
      }}
    >
      <div className={drafts.length > 0 ? 'case-area-split' : undefined}>
        <div className="case-form-section">
          {saved && (
            <Notice tone="success" ref={success}>
              {label}를 저장했습니다.
            </Notice>
          )}
          {reopenNotice && (
            <Notice tone="warning">
              다른 직원이 이 사건을 완료했다가 다시 재개했습니다. 진행정보 칸은 최신 저장값으로
              바꿨습니다.
            </Notice>
          )}
          {(caseReadonly || resuming) && tab === 'progress' && (
            <Notice
              tone="warning"
              actions={
                (reopen === 'failed' || reopen === 'waiting') && (
                  <Button size="sm" onClick={() => setReopen('closed')}>
                    다시 불러오기
                  </Button>
                )
              }
            >
              {caseReadonly
                ? '완료된 사건은 진행정보를 수정할 수 없습니다. 수정하려면 사건을 재개하세요.' +
                  (canManage ? '' : ' 재개는 현재 담당자와 관리자만 할 수 있습니다.')
                : reopen === 'failed'
                  ? '최신 진행정보를 불러오지 못했습니다.'
                  : '최신 진행정보를 불러오는 중입니다…'}
              {flow.dirty && ' 저장하지 않은 내용은 읽기 전용입니다.'}
            </Notice>
          )}
          {kind === 'conflict' ? (
            <div className="case-area-conflict" role="alert">
              <h2 ref={compareHeading} tabIndex={-1} className="t-section-title">
                다른 직원이 먼저 저장했습니다.
              </h2>
              {compare && (
                <>
                  <p>최신 내용과 비교해 필요한 부분을 옮기세요. 내 입력은 이 화면에만 있습니다.</p>
                  <CompareView
                    mine={<pre>{describe(input.data)}</pre>}
                    latest={
                      <pre>
                        {latest
                          ? describe(latest.value.data)
                          : readingLatest
                            ? '최신 저장값을 불러오는 중입니다…'
                            : '최신 저장값을 불러오지 못했습니다.'}
                      </pre>
                    }
                  />
                </>
              )}
              {!compare && (
                <p>지금 입력으로는 저장할 수 없습니다. 최신 내용을 불러온 뒤 저장하세요.</p>
              )}
              <div className="btn-row">
                {compare && latest && (
                  <Button
                    variant="primary"
                    onClick={() => {
                      if (flow.inputDirty) keepDraft(input.data);
                      flow.loadLatest();
                    }}
                  >
                    최신 내용 불러오기
                  </Button>
                )}
                {compare && !latest && !readingLatest && (
                  <Button onClick={() => void flow.retryLatest()}>최신 저장값 다시 읽기</Button>
                )}
                <Button onClick={() => setCompare(!compare)}>
                  {compare ? '불러오기 취소' : '비교 다시 보기'}
                </Button>
              </div>
            </div>
          ) : (
            flow.notice &&
            kind !== 'readonly' && (
              <Notice
                tone={flow.notice.tone}
                ref={notice}
                actions={
                  unknown && (
                    <Button size="sm" onClick={() => void flow.checkNow()}>
                      다시 확인
                    </Button>
                  )
                }
              >
                {flow.notice.message}
                {flow.inquiryId &&
                  (kind === 'failed' || unknown) &&
                  ` 문의 번호: ${flow.inquiryId}`}
              </Notice>
            )
          )}
          {children({
            data: input.data,
            change: (data, field) => {
              setSaved(false);
              flow.change({ ...input, data }, field);
            },
            fields: flow.fields,
            locked,
            readOnly: readonly,
          })}
        </div>
        {drafts.length > 0 && (
          <aside className="case-area-mine" aria-label="내 입력 (옮길 내용)">
            <h3 className="t-section-title">내 입력 (옮길 내용)</h3>
            <p>최신 내용을 불러왔습니다. 필요한 부분을 직접 옮긴 뒤 저장하세요.</p>
            {drafts.map((draft, index) => (
              <pre
                key={draft}
                tabIndex={0}
                aria-label={
                  drafts.length === 1 ? '내 입력, 읽기 전용' : `${index + 1}번째 내 입력, 읽기 전용`
                }
              >
                {draft}
              </pre>
            ))}
          </aside>
        )}
      </div>
      {(!readonly || tab !== 'progress') && (
        <div className="case-area-save">
          <div>
            {tab === 'basic' && input.audit && (
              <span>
                마지막 저장 {input.audit.savedByName} · {formatKstDateTime(input.audit.savedAt)}
              </span>
            )}
            {flow.dirty && <span className="hint-inline"> 저장하지 않은 수정이 있습니다.</span>}
          </div>
          <Button
            type="submit"
            variant="primary"
            disabled={!saving && !checking && (!flow.canSave || unknown)}
            busy={saving || checking}
            busyLabel="저장하는 중…"
          >
            {`${label} 저장`}
          </Button>
        </div>
      )}
      {confirmation && (
        <Dialog
          title={confirmation.title}
          onCancel={() => closeConfirm(false)}
          actions={
            <>
              <Button onClick={() => closeConfirm(false)}>돌아가서 수정</Button>
              <Button variant="primary" onClick={() => closeConfirm(true)}>
                {confirmation.button}
              </Button>
            </>
          }
        >
          <ul>
            {confirmation.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Dialog>
      )}
    </form>
  );
}
