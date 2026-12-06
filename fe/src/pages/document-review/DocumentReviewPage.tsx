import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { caseDetailPath } from '../../api/cases';
import { record } from '../../api/client';
import { documentsApi } from '../../api/documents';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { DisabledReason } from '../../components/DisabledReason';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { Steps } from '../../components/Steps';
import { ToastProvider } from '../../components/Toast';
import {
  canSaveDocument,
  saveAllDocuments,
  summarizeSaveResults,
} from '../../editor/fill/saveAllDocuments';
import { caseListName } from '../../features/cases/CaseListDisplay';
import { documentRefillPath } from '../../features/documents/documentPaths';
import {
  ReviewDocumentRow,
  type ReviewCandidate,
  type RowView,
} from '../../features/documents/review/ReviewDocumentRow';
import {
  readReviewZoom,
  writeReviewZoom,
  type ReviewZoom,
} from '../../features/documents/review/ReviewPreview';
import {
  ReviewOutputNotice,
  ReviewPartialDialog,
  ReviewZipDialog,
} from '../../features/documents/review/ReviewOutput';
import { useReviewOutput } from '../../features/documents/review/useReviewOutput';
import { outputMessages } from '../../features/documents/review/reviewOutputModel';
import { isPending, reviewDocuments } from '../../features/documents/review/reviewModel';
import { useReviewCase } from '../../features/documents/review/useReviewCase';
import '../../features/documents/review/document-review.css';

type Batch = Awaited<ReturnType<typeof saveAllDocuments>>;
const resultNames = {
  saved: '저장됨',
  unchanged: '바뀐 것 없음',
  failed: '저장 안 됨',
  unknown: '결과 모름',
  skipped: '건너뜀',
};
const waitingForSave = '저장 중인 문서가 있습니다. 처리가 끝날 때까지 기다리세요.';
function updateBatch(previous: Batch | undefined, next: Batch): Batch {
  if (!previous) return next;
  const rows = new Map(previous.documents.map((row) => [row.id, row]));
  for (const row of next.documents) rows.set(row.id, row);
  return summarizeSaveResults([...rows.values()]);
}

const steps = [
  { label: '양식 묶음 선택', state: 'done' },
  { label: '값 확인·입력', state: 'done' },
  { label: '미리보기와 저장', state: 'current' },
] satisfies Parameters<typeof Steps>[0]['items'];

export function DocumentReviewPage() {
  const { caseId = '', workId = '' } = useParams();
  return (
    <ToastProvider key={caseId + ':' + workId}>
      <ReviewWork caseId={caseId} workId={workId} />
    </ToastProvider>
  );
}

function ReviewWork({ caseId, workId }: { caseId: string; workId: string }) {
  const runtime = useAppRuntime();
  const stored = runtime.workSession.get(workId);
  const work = stored?.caseId === caseId ? stored : undefined;
  const detail = caseDetailPath(caseId, 'documents');
  const { header, deleted, signal, onTargetError } = useReviewCase(caseId, workId, Boolean(work));
  const deletedNotice = useRef<HTMLDivElement>(null);
  const [title] = useState(() => (work?.kind === 'new' ? '새 문서 작성' : '작성 문서 보기'));
  useEffect(() => {
    if (deleted) deletedNotice.current?.focus();
  }, [deleted]);
  if (deleted)
    return (
      <div className="document-review">
        <header className="review-header">
          <h1 className="t-card-title" data-page-title tabIndex={-1}>
            {title}
          </h1>
        </header>
        <div className="review-notices">
          <Notice
            ref={deletedNotice}
            tone="error"
            actions={
              <Link className="btn btn-secondary btn-sm" to="/patients">
                환자 찾기로
              </Link>
            }
          >
            이 사건은 다른 직원이 삭제했습니다. 문서 작업을 끝냈고, 저장하지 않은 문서와 수정은 남지
            않습니다.
          </Notice>
        </div>
      </div>
    );
  if (!work) return <Navigate replace to={detail} state={{ workEnded: true }} />;
  return (
    <ReviewWorkspace
      caseId={caseId}
      workId={workId}
      fresh={work.kind === 'new'}
      header={header.data}
      signal={signal}
      onTargetError={onTargetError}
    />
  );
}

function ReviewWorkspace({
  caseId,
  workId,
  fresh,
  header: caseHeader,
  signal,
  onTargetError,
}: {
  caseId: string;
  workId: string;
  fresh: boolean;
  header: ReturnType<typeof useReviewCase>['header']['data'];
  signal: AbortSignal;
  onTargetError: ReturnType<typeof useReviewCase>['onTargetError'];
}) {
  const runtime = useAppRuntime();
  const detail = caseDetailPath(caseId, 'documents');
  const state: unknown = useLocation().state;
  const [selectedId, setSelectedId] = useState(() => {
    const documentId = record(state)['documentId'];
    return typeof documentId === 'string' ? documentId : '';
  });
  const [views, setViews] = useState<Record<string, RowView>>({});
  const [batch, setBatch] = useState<Batch>();
  const [bulkBusy, setBulkBusy] = useState(false);
  const [finishOpen, setFinishOpen] = useState(false);
  const [previousOpen, setPreviousOpen] = useState(false);
  const [finishFailed, setFinishFailed] = useState(false);
  const [zoom, setZoom] = useState<ReviewZoom>(readReviewZoom);
  const [retrying, setRetrying] = useState<string>();
  const candidates = useRef(new Map<string, ReviewCandidate>());
  const running = useRef(false);
  const screen = useRef<AbortController>(null);
  const summaryNotice = useRef<HTMLDivElement>(null);
  const [zipButton, setZipButton] = useState<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const controller = new AbortController();
    screen.current = controller;
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (batch) summaryNotice.current?.focus();
  }, [batch]);

  const active = runtime.workSession.get(workId);
  const hasUnstoredDocument =
    active?.kind !== 'new' ||
    active.documents.some(({ baseline, result }) => !baseline && result.kind !== 'closed');
  const previous =
    active &&
    active.kind !== 'closed' &&
    hasUnstoredDocument &&
    runtime.workSession.readValueStep(workId)
      ? active.kind === 'new'
        ? {
            path: detail + '/new/values',
            state: {
              resumeWorkId: workId,
              formIds: active.documents.map(({ form }) => form.formId),
            },
          }
        : {
            path: documentRefillPath(
              caseId,
              active.kind === 'saved' ? active.baseline.id : active.documentId,
            ),
            state: { resumeWorkId: workId, reviewWorkId: workId },
          }
      : undefined;
  const documents = active ? reviewDocuments(active) : [];
  const selected = documents.some(({ id }) => id === selectedId) ? selectedId : documents[0]?.id;
  const currentViews = Object.values(views);
  const output = useReviewOutput({
    caseId,
    workId,
    workSignal: signal,
    screen,
    getTarget: (id) => candidates.current.get(id)?.outputTarget(),
    refreshVersion: async (id, isCurrent, signal) =>
      candidates.current.get(id)?.refreshOutputVersion(isCurrent, signal),
    onTargetError,
  });
  const outputTargets = () =>
    documents.flatMap(({ id }) => {
      const target = candidates.current.get(id)?.outputTarget();
      return target ? [target] : [];
    });
  const outputCount = currentViews.filter(
    ({ outputVersion }) => outputVersion !== undefined,
  ).length;
  const pending = currentViews.some(({ kind }) => isPending(kind));
  const conflicts = documents.flatMap(({ id }) => {
    const view = views[id];
    return view?.kind === 'conflict' ? [{ id, name: view.name }] : [];
  });
  const conflict = conflicts.length > 0;
  const bodyCompareHint = conflicts.some(({ id }) => views[id]?.bodyChanged)
    ? " (본문을 고친 문서는 '편집기에서 비교하기')"
    : '';
  const showBatch =
    batch &&
    !batch.documents.every(({ id }) => {
      const view = views[id];
      return view?.kind === 'clean' && view.saved && !view.unsaved;
    });
  const unsaved = documents.filter(
    ({ id }) => views[id]?.unsaved || isPending(views[id]?.kind ?? 'clean'),
  );
  const title = fresh ? '새 문서 작성' : '작성 문서 보기';

  function syncRow(id: string, view: RowView, candidate: ReviewCandidate) {
    candidates.current.set(id, candidate);
    setViews((previous) => {
      const old = previous[id];
      if (
        old?.name === view.name &&
        old.label === view.label &&
        old.kind === view.kind &&
        old.unsaved === view.unsaved &&
        old.saved === view.saved &&
        old.hasMine === view.hasMine &&
        old.bodyChanged === view.bodyChanged &&
        old.outputVersion === view.outputVersion &&
        old.canSave === view.canSave &&
        old.reason === view.reason
      )
        return previous;
      return { ...previous, [id]: view };
    });
  }

  function leave() {
    runtime.workSession.end(workId);
    void runtime.forceNavigate(detail);
  }

  function returnToValues() {
    if (!previous) return;
    for (const unit of runtime.getUnits()) unit.leave();
    runtime.workSession.discardPreviews(workId);
    if (runtime.getSnapshot().verificationRequested) {
      void runtime.forceNavigate('/recovery-email');
    } else {
      void runtime.forceNavigate(previous.path, { replace: false, state: previous.state });
    }
  }

  async function saveBatch(mode: 'all' | 'finish' | 'retry', afterFinish = leave) {
    const visible = screen.current?.signal;
    if (running.current || !visible || visible.aborted || signal.aborted) return;
    const checked = (mode === 'finish' ? unsaved : documents).flatMap(({ id }) => {
      const row = candidates.current.get(id);
      if (!row || (mode === 'retry' && !['failed', 'invalid'].includes(row.state()))) return [];
      return [row];
    });
    if (!checked.some((row) => row.canSave && canSaveDocument(row))) return;
    const stop = AbortSignal.any([signal, visible]);
    running.current = true;
    setBulkBusy(true);
    setFinishOpen(false);
    setFinishFailed(false);
    try {
      const result = await saveAllDocuments(caseId, checked, stop);
      if (stop.aborted || !runtime.workSession.get(workId)) return;
      if (mode === 'finish') {
        if (
          result.documents.every(({ result }) => result === 'saved' || result === 'unchanged') &&
          [...candidates.current.values()].every((row) => !row.needsSave())
        ) {
          afterFinish();
          return;
        }
        setFinishFailed(true);
      }
      setBatch((previous) => (mode === 'retry' ? updateBatch(previous, result) : result));
    } finally {
      running.current = false;
      if (!stop.aborted) setBulkBusy(false);
    }
  }

  async function retryFill(id: string) {
    if (retrying || running.current || !active) return;
    const visible = screen.current?.signal;
    if (!visible) return;
    setRetrying(id);
    const api = documentsApi(runtime.api);
    try {
      await runtime.workSession.retry(workId, id, (jobId, formId, signal) =>
        api.readJobFile(jobId, formId, { signal }),
      );
      const latest = runtime.workSession
        .getNew(workId)
        ?.documents.find((row) => row.id === id)?.result;
      if (latest?.kind === 'failed' && latest.code === 'file-request-failed')
        await onTargetError(latest.error, () => !visible.aborted && !signal.aborted);
    } finally {
      if (!visible.aborted) setRetrying(undefined);
    }
  }

  const hasSaveable = currentViews.some(
    ({ canSave, unsaved, kind }) =>
      canSave && (unsaved || kind === 'loaded' || kind === 'failed' || kind === 'invalid'),
  );
  const waiting = bulkBusy || currentViews.some(({ kind }) => kind === 'saving');
  const previousBlocked = waiting
    ? waitingForSave
    : pending
      ? '저장 결과를 먼저 확인하세요.'
      : null;
  const finishBlocked = waiting || pending || conflict || !hasSaveable;
  const names = unsaved.map((row) => ({ id: row.id, name: views[row.id]?.name ?? row.name }));
  const hasMine = unsaved.some(({ id }) => views[id]?.hasMine);
  useLayoutEffect(() => {
    runtime.setWorkLeaveDialog(({ cancel, discard, closeThen, afterSave }) => (
      <FinishDialog
        names={names}
        hasMine={hasMine}
        blocked={finishBlocked}
        waiting={waiting}
        onCancel={cancel}
        onDiscard={discard}
        onSave={() => closeThen(() => void saveBatch('finish', afterSave))}
      />
    ));
  });
  useLayoutEffect(() => () => runtime.setWorkLeaveDialog(undefined), [runtime]);
  function changeZoom(next: ReviewZoom) {
    setZoom(next);
    writeReviewZoom(next);
  }
  const anyFailed = currentViews.some(({ kind }) => kind === 'failed' || kind === 'invalid');
  return (
    <div className="document-review">
      <header className="review-header">
        <nav className="crumbs" aria-label="위치">
          <Link to="/cases">사건 검색</Link>
          <span aria-hidden="true">/</span>
          {caseHeader && (
            <>
              <Link to={detail}>
                {caseHeader.patient.name} · {caseListName(caseHeader)}
              </Link>
              <span aria-hidden="true">/</span>
            </>
          )}
          <span>{title}</span>
        </nav>
        <div className="review-header-row">
          <div>
            <h1 className="t-card-title" data-page-title tabIndex={-1}>
              {title}
            </h1>
            {fresh && <Steps label="작성 단계" items={steps} />}
          </div>
          <div className="btn-row">
            {documents.length > 1 && (
              <Button
                variant="primary"
                busy={bulkBusy}
                busyLabel="저장 중…"
                disabled={!bulkBusy && !hasSaveable}
                aria-describedby={pending || conflict ? 'batch-why' : undefined}
                onClick={() => void saveBatch('all')}
              >
                전체 저장
              </Button>
            )}
            {documents.length > 1 && (
              <DisabledReason
                reason={
                  outputCount === 0
                    ? outputMessages.notSaved
                    : output.busy
                      ? outputMessages.waiting
                      : null
                }
              >
                {(blocked) => (
                  <Button
                    ref={setZipButton}
                    {...blocked}
                    busy={Boolean(output.busy && !output.busy.documentId)}
                    busyLabel={outputMessages.processing}
                    onClick={output.openDialog}
                  >
                    모두 내려받기 (ZIP)
                  </Button>
                )}
              </DisabledReason>
            )}
            <Button
              onClick={() => {
                if (unsaved.length || bulkBusy) setFinishOpen(true);
                else leave();
              }}
            >
              문서 작업 끝내기
            </Button>
          </div>
        </div>
        {documents.length > 1 && (pending || conflict) && (
          <p id="batch-why" className="field-help" role="status">
            {`전체 저장은 저장할 수 있는 문서만 처리합니다. 충돌 문서는 ‘최신 내용 불러오기’${bodyCompareHint}, 결과 확인 중인 문서는 ‘다시 확인’을 먼저 하세요.`}
          </p>
        )}
      </header>
      {showBatch && (
        <div className="review-notices">
          <Notice
            ref={summaryNotice}
            tone={
              batch.totals.failed || finishFailed || conflict
                ? 'error'
                : batch.totals.unknown
                  ? 'warning'
                  : 'success'
            }
            title={
              finishFailed
                ? '모든 문서의 저장이 확인되지 않아 작업을 끝내지 않았습니다. 저장한 문서는 그대로입니다.'
                : undefined
            }
            details={
              <>
                <ul>
                  {batch.documents.map(({ id, result }) => (
                    <li key={id}>
                      {views[id]?.name ?? documents.find((row) => row.id === id)?.name}:{' '}
                      {resultNames[result]}
                      {views[id]?.reason && (result === 'failed' || result === 'skipped') && (
                        <>. {views[id]?.reason}</>
                      )}
                    </li>
                  ))}
                </ul>
                {conflict && (
                  <p>
                    {`충돌 ${conflicts.length}건(${conflicts.map(({ name }) => name).join(', ')})은 다른 직원의 저장을 덮어쓰지 않도록 다시 저장하지 않습니다. 문서를 열어 '최신 내용 불러오기'${bodyCompareHint}로 최신 저장본을 확인하고 필요한 부분을 옮긴 뒤 저장하세요.`}
                  </p>
                )}
              </>
            }
            actions={
              <>
                {anyFailed && (
                  <Button size="sm" disabled={bulkBusy} onClick={() => void saveBatch('retry')}>
                    실패한 문서 다시 저장
                  </Button>
                )}
                {conflicts[0] && (
                  <Button size="sm" onClick={() => setSelectedId(conflicts[0]?.id ?? '')}>
                    충돌 문서 열기
                  </Button>
                )}
              </>
            }
          >
            {Object.entries(batch.totals)
              .filter(([, count]) => count > 0)
              .map(
                ([result, count]) =>
                  resultNames[result as keyof typeof resultNames] + ' ' + count + '건',
              )
              .join(' · ')}
          </Notice>
        </div>
      )}
      {output.notice && !output.notice.documentId && (
        <div className="review-notices">
          <ReviewOutputNotice
            result={output.notice}
            blockedReason={outputCount === 0 ? outputMessages.notSaved : null}
          />
        </div>
      )}
      <div className="review-work">
        <nav className="review-list" aria-label="이번 작업의 문서">
          <div className="review-list-head">이번 작업의 문서 {documents.length}개</div>
          {documents.map((row) => (
            <button
              type="button"
              key={row.id}
              className="review-list-item"
              aria-current={row.id === selected}
              onClick={() => {
                if (selected !== row.id) output.clearSingleNotice();
                setSelectedId(row.id);
              }}
            >
              <span className="review-list-name">{views[row.id]?.name || row.name}</span>
              <span className="field-help">{row.form.name}</span>
              {views[row.id] && (
                <span className={'status status-' + views[row.id]?.tone}>
                  {views[row.id]?.label}
                </span>
              )}
            </button>
          ))}
        </nav>
        {documents.map((row) => (
          <ReviewDocumentRow
            key={row.id}
            row={row}
            caseId={caseId}
            workId={workId}
            workSignal={signal}
            selected={row.id === selected}
            bulkBusy={bulkBusy}
            waiting={waiting}
            pending={pending}
            outputBusy={Boolean(output.busy)}
            activeOutput={output.busy?.documentId === row.id ? output.busy.action : undefined}
            outputNotice={output.notice?.documentId === row.id ? output.notice : undefined}
            onOutput={output.outputSingle}
            zoom={zoom}
            onZoom={changeZoom}
            syncRow={syncRow}
            onTargetError={onTargetError}
            onRetry={() => void retryFill(row.id)}
          />
        ))}
      </div>
      {previous && (
        <footer className="review-stage-actions">
          <DisabledReason reason={previousBlocked}>
            {(blocked) => (
              <Button
                {...blocked}
                onClick={() => {
                  if (unsaved.length) setPreviousOpen(true);
                  else returnToValues();
                }}
              >
                이전
              </Button>
            )}
          </DisabledReason>
        </footer>
      )}
      {output.dialog?.kind === 'format' && (
        <ReviewZipDialog
          format={output.format}
          count={outputCount}
          onFormat={output.setFormat}
          onCancel={output.closeDialog}
          onDownload={() => output.outputAll(outputTargets())}
        />
      )}
      {output.dialog?.kind === 'partial' && (
        <ReviewPartialDialog
          failures={output.dialog.failures}
          opener={zipButton}
          onCancel={output.closeDialog}
          onDownload={output.outputPartial}
        />
      )}
      {finishOpen && (
        <FinishDialog
          names={names}
          hasMine={hasMine}
          blocked={finishBlocked}
          waiting={waiting}
          onCancel={() => setFinishOpen(false)}
          onDiscard={leave}
          onSave={() => void saveBatch('finish')}
        />
      )}
      {previousOpen && previous && (
        <FinishDialog
          names={names}
          hasMine={hasMine}
          blocked={waiting || pending || conflict}
          waiting={waiting}
          onCancel={() => setPreviousOpen(false)}
          onDiscard={returnToValues}
        />
      )}
    </div>
  );
}

function FinishDialog({
  names,
  hasMine,
  blocked,
  waiting,
  onCancel,
  onDiscard,
  onSave,
}: {
  names: readonly { id: string; name: string }[];
  hasMine: boolean;
  blocked: boolean;
  waiting: boolean;
  onCancel: () => void;
  onDiscard: () => void;
  onSave?: () => void;
}) {
  const keepEditing = useRef<HTMLButtonElement>(null);
  const why = useId();
  return (
    <Dialog
      title={`저장하지 않은 문서가 ${names.length}개 있습니다`}
      initialFocusRef={keepEditing}
      onCancel={onCancel}
      actions={
        <>
          <Button ref={keepEditing} onClick={onCancel}>
            계속 편집
          </Button>
          <Button onClick={onDiscard}>변경 버리기</Button>
          {onSave && (
            <Button
              variant="primary"
              disabled={blocked}
              aria-describedby={blocked ? why : undefined}
              onClick={onSave}
            >
              미저장 {names.length}개 저장하고 끝내기
            </Button>
          )}
        </>
      }
    >
      <ul>
        {names.map(({ id, name }) => (
          <li key={id}>{name}</li>
        ))}
      </ul>
      {hasMine && (
        <p>
          최신 내용을 불러온 뒤 아직 저장하지 않은 문서가 있습니다. 나가면 옆에 남겨 둔 "내 입력"도
          남지 않습니다.
        </p>
      )}
      <p className="field-help">
        변경을 버리면 저장하지 않은 수정과 생성 결과만 지웁니다. 이미 저장한 문서는 그대로입니다.
      </p>
      {blocked && (
        <p id={why} className="field-help">
          {waiting ? waitingForSave : '계속 편집을 눌러 충돌이나 저장 결과를 먼저 확인하세요.'}
        </p>
      )}
    </Dialog>
  );
}
