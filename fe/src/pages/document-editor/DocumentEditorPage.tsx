import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { caseDetailPath } from '../../api/cases';
import { errorMessage } from '../../api/messages';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { ToastProvider, useToast } from '../../components/Toast';
import { documentWorkPath } from '../../features/documents/documentPaths';
import { EditorComparison } from '../../features/documents/editor/EditorComparison';
import { useDocumentEditorSave } from '../../features/documents/editor/useDocumentEditorSave';
import { reviewDocuments, type ReviewDocument } from '../../features/documents/review/reviewModel';
import { useReviewCase } from '../../features/documents/review/useReviewCase';
import './document-editor.css';

const closingTitle = '저장하지 않은 수정이 있습니다';
const savingReason = '저장 중이라 지금 다시 저장할 수 없습니다. 결과가 나오면 알려 드립니다.';
const checkingReason =
  '저장 결과를 확인 중이라 지금 저장할 수 없습니다. 확인이 끝난 뒤 저장하세요.';
const cleanReason = '바뀐 내용이 없어 저장할 것이 없습니다.';
const loadedReason = '편집 칸이 아직 최신 저장본과 같아 저장할 내용이 없습니다.';
const conflictReason =
  '다른 직원이 먼저 저장해 지금 내용으로는 저장할 수 없습니다. 계속 편집을 눌러 최신 저장본을 불러온 뒤 직접 옮겨 저장하세요.';

const conflictShortcutReason =
  '다른 직원이 먼저 저장해 지금 내용으로는 저장할 수 없습니다. 최신 저장본을 불러온 뒤 직접 옮겨 저장하세요.';
const caseDeletedShortcutReason = '이 사건은 다른 직원이 삭제했습니다. 저장할 수 없습니다.';
const documentDeletedShortcutReason =
  '삭제된 문서입니다. 저장할 수 없고, 저장하지 않은 수정으로 되살리지 않습니다.';
const openingText = '문서를 편집기로 여는 중입니다…';
const openingError = '편집기로 문서를 열지 못했습니다.';
const loadingText = '불러오는 중입니다…';

function useEditorSaveShortcut(onShortcut: () => void) {
  const saveFromKey = useEffectEvent(onShortcut);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== 's'
      )
        return;
      event.preventDefault();
      if (!event.repeat && !document.querySelector('[aria-modal="true"]')) saveFromKey();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

function focusNoticeAction(banner: HTMLElement | null) {
  const action = banner?.querySelector<HTMLElement>(
    'button:not([disabled]):not([aria-disabled="true"]), a[href]',
  );
  (action ?? banner)?.focus();
}

export function DocumentEditorPage() {
  const { caseId = '', workId = '', documentId = '' } = useParams();
  return (
    <ToastProvider key={workId + ':' + documentId}>
      <EditorEntry caseId={caseId} workId={workId} documentId={documentId} />
    </ToastProvider>
  );
}

function EditorEntry({
  caseId,
  workId,
  documentId,
}: {
  caseId: string;
  workId: string;
  documentId: string;
}) {
  const runtime = useAppRuntime();
  const work = runtime.workSession.get(workId);
  const row =
    work?.caseId === caseId ? reviewDocuments(work).find(({ id }) => id === documentId) : undefined;
  const caseInfo = useReviewCase(caseId, workId, Boolean(row));
  if (caseInfo.deleted) return <DeletedCase />;
  if (!row || (!row.bytes && !row.closedReason))
    return (
      <Navigate replace to={caseDetailPath(caseId, 'documents')} state={{ workEnded: true }} />
    );
  return (
    <EditorWorkspace
      caseId={caseId}
      workId={workId}
      row={row}
      savedWork={work?.kind === 'saved'}
      caseInfo={caseInfo}
    />
  );
}

function DeletedCase() {
  const toast = useToast();
  useEditorSaveShortcut(() => toast.show(caseDeletedShortcutReason));
  const notice = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => focusNoticeAction(notice.current), []);
  return (
    <div className="document-editor">
      <header className="document-editor-bar">
        <h1 data-page-title tabIndex={-1}>
          문서 편집
        </h1>
        <Button variant="primary" disabled>
          저장
        </Button>
      </header>
      <div className="document-editor-notices">
        <Notice
          ref={notice}
          tone="error"
          actions={
            <Link className="btn btn-secondary btn-sm" to="/patients">
              환자 찾기로
            </Link>
          }
        >
          이 사건은 다른 직원이 삭제했습니다. 문서 작업을 끝냈고, 저장하지 않은 수정은 남지
          않습니다.
        </Notice>
      </div>
    </div>
  );
}

function EditorWorkspace({
  caseId,
  workId,
  row,
  savedWork,
  caseInfo,
}: {
  caseId: string;
  workId: string;
  row: ReviewDocument;
  savedWork: boolean;
  caseInfo: ReturnType<typeof useReviewCase>;
}) {
  const runtime = useAppRuntime();
  const navigate = useNavigate();
  const toast = useToast();
  const host = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const conflictTitle = useRef<HTMLSpanElement>(null);
  const focusRecheckNotice = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const nameId = useId();
  const helpId = nameId + '-error';
  const preview = documentWorkPath(caseId, workId);
  const previewState = { documentId: row.id };
  const model = useDocumentEditorSave({
    caseId,
    workId,
    row,
    savedWork,
    host,
    caseSignal: caseInfo.signal,
    onTargetError: caseInfo.onTargetError,
    focusResult,
    onShortcut: () => void shortcut(),
  });
  const { flow, studio, latest, mine, closed, replacing } = model;
  const kind = flow.state.kind;
  const saving = kind === 'saving';
  const pending = kind === 'checking' || kind === 'unknown';
  const conflict = kind === 'conflict';
  const failed = kind === 'failed' || kind === 'invalid';
  const readOnly = kind === 'readonly';
  const nameError = flow.fields['name'];
  const nameCorrection = failed && model.nameCorrection;
  const name = closed ? '문서 편집' : flow.input?.name || row.name;
  const hasChanges = flow.inputDirty || flow.baseline?.version === 0;
  let lockedReason = '';
  if (saving) lockedReason = savingReason;
  else if (pending) lockedReason = checkingReason;
  else if (replacing) lockedReason = loadingText;
  else if (conflict) lockedReason = conflictReason;
  else if (readOnly) lockedReason = flow.notice?.message ?? '';
  else if (studio.kind === 'loading') lockedReason = openingText;
  else if (studio.kind === 'failed') lockedReason = openingError;
  else if (mine && !hasChanges && !failed)
    lockedReason = loadedReason + ' 옮길 내용이 있으면 계속 편집을 누르세요.';
  const saveDisabled = !saving && (!flow.canSave || (!hasChanges && !failed));
  const canCloseWithSave = flow.canSave && (hasChanges || failed);
  const header = caseInfo.header.data;

  function focusResult() {
    const rechecked = focusRecheckNotice.current;
    focusRecheckNotice.current = false;
    const input = nameInput.current;
    if (input?.getAttribute('aria-invalid') === 'true') {
      input.focus();
      return;
    }
    if (conflict) {
      conflictTitle.current?.focus();
      return;
    }
    if (kind === 'unknown' || (rechecked && kind === 'failed')) {
      notice.current?.focus();
      return;
    }
    focusNoticeAction(notice.current);
  }

  const focusOnSaveResult = useEffectEvent(() => {
    if (kind !== 'loaded' && flow.focusKey) focusResult();
  });
  const focusOnNotice = useEffectEvent(() => focusResult());
  useLayoutEffect(() => {
    focusOnSaveResult();
  }, [flow.focusKey]);
  useLayoutEffect(() => {
    if (closed || readOnly) focusOnNotice();
  }, [closed, readOnly]);
  useLayoutEffect(() => {
    if (kind === 'clean' && model.savedMessage) focusOnNotice();
  }, [kind, model.savedMessage]);
  useLayoutEffect(() => {
    if (studio.kind === 'failed') focusOnNotice();
  }, [studio.kind]);
  async function save() {
    if (!flow.canSave) return 'ignored';
    try {
      await model.synchronize();
    } catch {
      return 'failed';
    }
    if (!flow.readInputState().dirty && flow.baseline?.version !== 0 && !failed) return 'ignored';
    focusRecheckNotice.current = false;
    saveButton.current?.focus();
    return flow.save();
  }

  async function shortcut() {
    if (document.querySelector('[aria-modal="true"]')) return;
    if (!flow.canSave || closed || replacing) {
      const blocked =
        closed === 'TARGET_DELETED'
          ? documentDeletedShortcutReason
          : closed === 'JOB_ENDED'
            ? errorMessage('JOB_ENDED')
            : conflict && !replacing
              ? conflictShortcutReason
              : lockedReason || cleanReason;
      toast.show(blocked);
      return;
    }
    if ((await save()) === 'ignored') toast.show(mine ? loadedReason : cleanReason);
  }

  useEditorSaveShortcut(() => void shortcut());
  useLayoutEffect(() => {
    runtime.setWorkLeaveDialog(({ cancel, discard, closeThen, afterSave }) => (
      <EditorCloseDialog
        name={name}
        mine={Boolean(mine)}
        reason={canCloseWithSave ? '' : lockedReason || cleanReason}
        cancel={cancel}
        discard={() => {
          model.discardDraft();
          discard();
        }}
        save={() =>
          closeThen(() => {
            void save().then((outcome) => {
              if (outcome === 'saved' || outcome === 'unchanged') afterSave();
            });
          })
        }
      />
    ));
  });
  useLayoutEffect(() => () => runtime.setWorkLeaveDialog(undefined), [runtime]);

  async function close() {
    try {
      // 라우터 가드보다 먼저 최신 편집기 상태를 저장 단위에 반영합니다.
      await model.synchronize(true);
    } catch {
      // FR-ED-05: 상태를 잠시 못 읽으면 마지막으로 확인한 수정 표시를 지킵니다.
    }
    void navigate(preview, { state: previewState });
  }

  const back = (
    <Link className="btn btn-secondary btn-sm" to={preview} state={previewState}>
      미리보기로 돌아가기
    </Link>
  );
  return (
    <div className="document-editor">
      <header className="document-editor-bar">
        <Link
          className="btn btn-ghost btn-sm"
          to={preview}
          state={previewState}
          onClick={(event) => {
            if (
              event.button !== 0 ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey ||
              event.shiftKey
            )
              return;
            event.preventDefault();
            void close();
          }}
        >
          <span aria-hidden="true">←</span> 미리보기로 돌아가기
        </Link>
        <div className="document-editor-title">
          <h1 ref={title} data-page-title tabIndex={-1}>
            {name}
          </h1>
          {!closed && (
            <span className="field-help">
              {[row.form.name, header?.patient.name, header?.name].filter(Boolean).join(' · ')}
            </span>
          )}
        </div>
        <div className="document-editor-actions">
          {!closed && (hasChanges || mine) && (
            <span className="field-help">
              {hasChanges
                ? '저장하지 않은 수정이 있습니다'
                : '옮길 내 수정이 아직 저장되지 않았습니다'}
            </span>
          )}
          <Button onClick={() => void close()}>닫기</Button>
          <Button
            ref={saveButton}
            variant="primary"
            busy={saving}
            busyLabel="저장 중…"
            disabled={saveDisabled || Boolean(closed)}
            aria-keyshortcuts="Control+S Meta+S"
            title="저장 (Ctrl+S, Mac은 Cmd+S)"
            onClick={() => void save()}
          >
            {failed ? '다시 저장' : '저장'}
          </Button>
        </div>
      </header>

      <div className="document-editor-notices">
        <div className="sr-only" role="status">
          {saving ? '저장하는 중…' : ''}
        </div>
        {closed && (
          <Notice ref={notice} tone="error" actions={back}>
            {closed === 'TARGET_DELETED'
              ? '삭제된 문서입니다. 문서 작업을 끝냈고, 저장하지 않은 수정은 남지 않습니다.'
              : errorMessage('JOB_ENDED') + ' 저장하지 않은 수정은 남지 않습니다.'}
          </Notice>
        )}
        {!closed && failed && (
          <Notice
            ref={notice}
            tone="error"
            actions={
              <Button size="sm" disabled={saveDisabled} onClick={() => void save()}>
                다시 저장
              </Button>
            }
            details={
              nameCorrection && (
                <div className="document-editor-name-field">
                  <label className="field-label" htmlFor={nameId}>
                    문서 이름
                  </label>
                  <input
                    className="input"
                    id={nameId}
                    ref={nameInput}
                    value={flow.input?.name ?? ''}
                    aria-invalid={Boolean(nameError)}
                    aria-describedby={nameError ? helpId : undefined}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      flow.change((previous) => ({ ...previous, name: value }), 'name');
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        void save();
                      }
                    }}
                  />
                  {nameError && (
                    <span className="field-error" id={helpId}>
                      {nameError}
                    </span>
                  )}
                </div>
              )
            }
          >
            저장하지 못했습니다. 편집 내용은 그대로 있습니다. {flow.notice?.message}{' '}
            {flow.inquiryId && '문의 번호: ' + flow.inquiryId}
          </Notice>
        )}
        {!closed && pending && (
          <Notice
            ref={notice}
            tone={kind === 'checking' ? 'neutral' : 'warning'}
            actions={
              kind === 'unknown' ? (
                <Button
                  size="sm"
                  onClick={() => {
                    focusRecheckNotice.current = true;
                    title.current?.focus();
                    void flow.checkNow();
                  }}
                >
                  다시 확인
                </Button>
              ) : null
            }
          >
            {kind === 'checking'
              ? '응답이 끊겨 저장 결과를 확인 중입니다… 확인이 끝날 때까지 다시 저장하지 마세요.'
              : '저장됐는지 아직 확인하지 못했습니다. 편집 내용은 그대로 있습니다. 다시 저장하지 말고 잠시 뒤 다시 확인하세요.'}
            {kind === 'unknown' && flow.inquiryId && ' 문의 번호: ' + flow.inquiryId}
          </Notice>
        )}
        {!closed && conflict && (
          <Notice
            ref={notice}
            tone="error"
            actions={
              <Button
                size="sm"
                busy={replacing}
                busyLabel={loadingText}
                disabled={!latest && !model.latestFailed}
                onClick={() => (latest ? void model.loadLatest() : void flow.retryLatest())}
              >
                최신 저장본 불러오기
              </Button>
            }
            details={
              <>
                <span>
                  “최신 저장본 불러오기”를 누르면 편집 칸이 최신 저장본으로 바뀌고, 내 수정은
                  오른쪽에 읽기 전용으로 남습니다. 필요한 부분을 직접 옮긴 뒤 저장하세요.
                </span>
                <span className="field-help">
                  자동으로 합치지 않고, 내 내용으로 덮어쓰지 않습니다.
                </span>
                {model.latestFailed && (
                  <span>최신 내용을 불러오지 못했습니다. 다시 시도하세요.</span>
                )}
              </>
            }
          >
            <span ref={conflictTitle} role="heading" aria-level={2} tabIndex={-1}>
              다른 직원이 먼저 저장해 지금 수정은 저장할 수 없습니다.
            </span>{' '}
            먼저 “최신 저장본 불러오기”를 누르세요. 내 수정은 왼쪽에, 최신 저장본은 오른쪽에
            있습니다.
          </Notice>
        )}
        {!closed && mine && !conflict && (
          <Notice ref={notice} tone="warning">
            최신 저장본을 불러왔습니다. 오른쪽 내 수정에서 필요한 부분을 편집 칸에 직접 옮긴 뒤
            저장하세요. 저장하지 않고 닫으면 내 수정은 남지 않습니다.
          </Notice>
        )}
        {!closed && kind === 'clean' && model.savedMessage && (
          <Notice ref={notice} tone="success" actions={back}>
            {model.savedMessage}
          </Notice>
        )}
        {!closed && readOnly && (
          <Notice ref={notice} tone="neutral">
            {flow.notice?.message}
          </Notice>
        )}
      </div>

      {!closed && (
        <section
          className="document-editor-workspace"
          aria-label="rhwp 편집기 영역"
          aria-busy={saving || replacing ? true : undefined}
        >
          <div className="document-editor-canvas">
            <div
              className="document-editor-frame"
              ref={host}
              tabIndex={-1}
              data-opening={studio.kind !== 'ready' ? '' : undefined}
            />
            {studio.kind === 'loading' && <Notice tone="neutral">{openingText}</Notice>}
            {studio.kind === 'failed' && (
              <Notice
                ref={notice}
                tone="error"
                actions={
                  <>
                    <Button size="sm" onClick={studio.retry}>
                      다시 열기
                    </Button>
                    {back}
                  </>
                }
              >
                편집기로 문서를 열지 못했습니다. 문서는 그대로입니다.
              </Notice>
            )}
          </div>
          {conflict && latest && (
            <EditorComparison
              key={'latest-' + latest.info.version}
              title="최신 저장본 (읽기 전용)"
              name={latest.info.name}
              bytes={latest.bytes}
              help="지금은 비교만 하세요. 먼저 “최신 저장본 불러오기”를 눌러 편집 칸을 최신 내용으로 바꾸세요."
            />
          )}
          {!conflict && mine && (
            <EditorComparison
              key="mine"
              title="내 수정 (옮길 내용, 읽기 전용)"
              name={mine.name}
              bytes={mine.bytes}
              help="여기 내용은 저장되지 않았습니다. 필요한 부분을 왼쪽 편집 칸에 직접 옮기세요."
            />
          )}
        </section>
      )}
    </div>
  );
}

function EditorCloseDialog({
  name,
  mine,
  reason,
  cancel,
  discard,
  save,
}: {
  name: string;
  mine: boolean;
  reason: string;
  cancel: () => void;
  discard: () => void;
  save: () => void;
}) {
  const continueButton = useRef<HTMLButtonElement>(null);
  const reasonId = useId();
  return (
    <Dialog
      title={closingTitle}
      kicker={name}
      initialFocusRef={continueButton}
      onCancel={cancel}
      actions={
        <>
          <Button ref={continueButton} onClick={cancel}>
            계속 편집
          </Button>
          <Button onClick={discard}>변경 버리기</Button>
          <Button
            variant="primary"
            disabled={Boolean(reason)}
            aria-describedby={reason ? reasonId : undefined}
            onClick={save}
          >
            저장
          </Button>
        </>
      }
    >
      <p>닫기 전에 어떻게 할까요?</p>
      <p className="field-help">
        변경 버리기는 이번 수정만 버리고, 이미 저장한 문서는 그대로 둡니다.
      </p>
      {mine && (
        <p className="field-help">
          오른쪽 내 수정(옮길 내용)은 아직 저장되지 않았습니다. 닫으면 편집 칸 옆의 내 수정은 남지
          않습니다.
        </p>
      )}
      {reason && (
        <p className="field-help" id={reasonId}>
          {reason}
        </p>
      )}
    </Dialog>
  );
}
