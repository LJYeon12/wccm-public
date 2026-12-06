import { countChars } from '@wccm/shared';
import { useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Link } from 'react-router';
import { formatKstDateTime } from '../../../api/patients';
import { documentValuesMessages, errorMessage, withInquiry } from '../../../api/messages';
import type { SaveState } from '../../../api/useSaveFlow';
import { useAppRuntime } from '../../../app/AppContext';
import { Button } from '../../../components/Button';
import { CompareView } from '../../../components/CompareView';
import { DisabledReason } from '../../../components/DisabledReason';
import { Notice } from '../../../components/Notice';
import type { SaveAllDocument } from '../../../editor/fill/saveAllDocuments';
import { documentEditorPath, documentRefillPath } from '../documentPaths';
import {
  documentNameError,
  isPending,
  reviewDocuments,
  reviewStatus,
  type ReviewDocument,
} from './reviewModel';
import { ReviewOutputButtons } from './ReviewOutput';
import {
  outputMessages,
  type OutputAction,
  type OutputNotice,
  type OutputTarget,
} from './reviewOutputModel';
import { ReviewPreview, type ReviewZoom } from './ReviewPreview';
import { useReviewSave } from './useReviewSave';

export type ReviewCandidate = SaveAllDocument & {
  canSave: boolean;
  needsSave: () => boolean;
  outputTarget: () => OutputTarget | undefined;
  refreshOutputVersion: (isCurrent: () => boolean, signal: AbortSignal) => Promise<boolean>;
};
export type RowView = {
  name: string;
  label: string;
  tone: string;
  kind: SaveState['kind'];
  unsaved: boolean;
  saved: boolean;
  hasMine: boolean;
  bodyChanged: boolean;
  outputVersion: number | undefined;
  canSave: boolean;
  reason?: string;
};

export function ReviewDocumentRow({
  row,
  caseId,
  workId,
  workSignal,
  selected,
  bulkBusy,
  waiting,
  pending,
  outputBusy,
  activeOutput,
  outputNotice,
  onOutput,
  zoom,
  onZoom,
  syncRow,
  onTargetError,
  onRetry,
}: {
  row: ReviewDocument;
  caseId: string;
  workId: string;
  workSignal: AbortSignal;
  selected: boolean;
  bulkBusy: boolean;
  waiting: boolean;
  pending: boolean;
  outputBusy: boolean;
  activeOutput: OutputAction | undefined;
  outputNotice: OutputNotice | undefined;
  onOutput: (id: string, action: OutputAction) => void;
  zoom: ReviewZoom;
  onZoom: (zoom: ReviewZoom) => void;
  syncRow: (id: string, view: RowView, candidate: ReviewCandidate) => void;
  onTargetError: (error: unknown, isCurrent: () => boolean) => Promise<void>;
  onRetry: () => void;
}) {
  const runtime = useAppRuntime();
  const notice = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const id = useId();
  const {
    flow,
    mine,
    bodyChanged,
    closedReason,
    refreshOutputVersion,
    change,
    loadLatest,
    latestError,
    loadingLatest,
    keepDraft,
  } = useReviewSave({
    row,
    caseId,
    workId,
    workSignal,
    onTargetError,
    focusResult: () => notice.current?.focus(),
  });
  const [checked, setChecked] = useState(false);
  const kind = flow.state.kind;
  const closed = kind === 'closed' || Boolean(row.closedReason);
  const reason = closedReason || row.closedReason;
  const name = flow.input ?? row.name;
  const saved = Boolean(flow.baseline?.version);
  const changedBody = bodyChanged || row.hasBodyChange;
  const dirty = flow.inputDirty || changedBody || mine !== undefined;
  const outputVersion =
    !closed && kind === 'clean' && !dirty && row.bytes
      ? flow.baseline?.version || undefined
      : undefined;
  const canSave = !closed && Boolean(row.bytes) && flow.canSave;
  const status = row.fillFailure
    ? { label: '채우기 실패', tone: 'error' }
    : row.filling
      ? { label: '생성 중', tone: 'progress' }
      : reason === 'JOB_ENDED'
        ? { label: '작업 끝남', tone: 'error' }
        : reviewStatus(closed ? 'closed' : kind, dirty, saved);
  const nameError = flow.fields['name'] || (checked ? documentNameError(name) : '');
  const reasonText =
    nameError ||
    (row.fillFailure && documentValuesMessages.fillFailures[row.fillFailure.code]) ||
    (kind === 'failed' ? flow.notice?.message : undefined);
  useLayoutEffect(() => {
    syncRow(
      row.id,
      {
        name: closed ? status.label : name,
        kind: closed ? 'closed' : kind,
        ...status,
        unsaved: !closed && Boolean(row.bytes) && (!saved || dirty),
        saved,
        hasMine: !closed && mine !== undefined,
        bodyChanged: changedBody,
        outputVersion,
        canSave,
        ...(reasonText && { reason: reasonText }),
      },
      {
        id: row.id,
        caseId,
        canSave,
        state: () => {
          if (closed) return 'closed';
          const next = flow.readInputState();
          if (next.kind === 'clean' && next.dirty) return 'dirty';
          if (next.kind === 'clean' && (bodyChanged || mine !== undefined)) return 'dirty';
          return next.kind;
        },
        saved: () => {
          const work = runtime.workSession.get(workId);
          return Boolean(work && reviewDocuments(work).find(({ id }) => id === row.id)?.baseline);
        },
        needsSave: () => {
          const current = flow.readInputState();
          if (!row.bytes || current.kind === 'closed') return false;
          const work = runtime.workSession.get(workId);
          const document = work && reviewDocuments(work).find(({ id }) => id === row.id);
          return (
            current.dirty ||
            !document?.baseline ||
            document.hasBodyChange ||
            runtime.workSession.reviewDraft(workId, row.id)?.mine !== undefined
          );
        },
        validate: () => {
          if (!documentNameError(name)) return true;
          setChecked(true);
          if (selected) requestAnimationFrame(() => nameInput.current?.focus());
          return false;
        },
        save: flow.save,
        outputTarget: () => {
          if (!outputVersion) return;
          const current = flow.readInputState();
          if (current.kind !== 'clean' || current.dirty) return;
          const work = runtime.workSession.get(workId);
          const document = work && reviewDocuments(work).find(({ id }) => id === row.id);
          if (document?.baseline?.version !== outputVersion || document.hasBodyChange) return;
          return { id: row.id, name: document.baseline.name, version: outputVersion };
        },
        refreshOutputVersion,
      },
    );
  });
  useLayoutEffect(() => {
    if (!selected) return;
    if (flow.focus === 'first-error' && flow.fields['name']) nameInput.current?.focus();
    else if (flow.focus || closed) notice.current?.focus();
  }, [closed, flow.fields, flow.focus, flow.focusKey, selected]);
  if (!selected) return null;

  const editing = kind !== 'saving' && kind !== 'conflict' && kind !== 'readonly' && !loadingLatest;
  const canOpenEditor =
    Boolean(row.bytes) && !closed && !pending && !bulkBusy && !loadingLatest && kind !== 'readonly';
  const compareBlocked = waiting
    ? '저장 중인 문서가 있습니다. 처리가 끝날 때까지 기다리세요.'
    : '저장 결과를 먼저 확인하세요.';
  const outputReason = outputVersion
    ? null
    : closed
      ? '삭제된 문서는 내려받거나 인쇄할 수 없습니다.'
      : row.filling
        ? '문서를 다 만든 뒤 저장하면 내려받거나 인쇄할 수 있습니다.'
        : row.fillFailure
          ? '값을 채우지 못한 문서는 저장하거나 내보낼 수 없습니다. 다시 채운 뒤 저장하세요.'
          : outputMessages.notSaved;
  const normalSave = canSave && (!saved || dirty);
  const editorPath = documentEditorPath(caseId, workId, row.id);
  const passToEditor = (event: MouseEvent<HTMLAnchorElement>, path: string, compare = false) => {
    event.preventDefault();
    if (!canOpenEditor) return;
    if (dirty || compare)
      keepDraft({ name, ...(mine !== undefined && { mine }), ...(compare && { compare }) });
    void runtime.forceNavigate(path, {
      replace: false,
      ...(path !== editorPath && { state: { reviewWorkId: workId } }),
    });
  };

  return (
    <>
      <ReviewPreview bytes={closed ? undefined : row.bytes} zoom={zoom} onZoom={onZoom}>
        {row.filling && (
          <Notice tone="neutral">
            이 문서를 만드는 중입니다. 다 만들면 미리보기가 나타납니다. 다른 문서는 지금 확인할 수
            있습니다.
          </Notice>
        )}
        {row.fillFailure && (
          <Notice
            tone="error"
            actions={
              <Button size="sm" onClick={onRetry}>
                이 문서만 다시 채우기
              </Button>
            }
          >
            이 문서는 값을 채우지 못해 미리보기가 없습니다. 이유:{' '}
            {withInquiry(
              documentValuesMessages.fillFailures[row.fillFailure.code],
              row.fillFailure.code === 'file-request-failed'
                ? row.fillFailure.error?.traceId
                : undefined,
            )}
          </Notice>
        )}
      </ReviewPreview>
      <aside className="review-side" aria-labelledby={id + '-title'}>
        <h2 id={id + '-title'} tabIndex={-1}>
          {closed ? status.label : name.trim() || '문서 정보'}
        </h2>
        {closed ? (
          <Notice ref={notice} tone="error">
            {reason === 'JOB_ENDED'
              ? errorMessage('JOB_ENDED')
              : '삭제된 문서입니다. 저장, 다운로드, 인쇄를 할 수 없고, 저장하지 않은 수정으로 되살리지 않습니다.'}
          </Notice>
        ) : (
          row.bytes && (
            <>
              {row.pageCountChanged && (
                <Notice tone="info">쪽 수가 양식과 다릅니다. 미리보기에서 확인하세요.</Notice>
              )}
              {kind === 'conflict' ? (
                <Notice
                  ref={notice}
                  tone="error"
                  details={
                    flow.latest && (
                      <CompareView
                        mineLabel="내 입력 (저장 안 됨)"
                        rows={[{ label: '문서 이름', mine: name, latest: flow.latest.value }]}
                      />
                    )
                  }
                  actions={
                    flow.latest ? (
                      <>
                        {canOpenEditor && (
                          <Link
                            className="btn btn-secondary btn-sm"
                            to={editorPath}
                            onClick={(event) => passToEditor(event, editorPath, true)}
                          >
                            편집기에서 비교하기
                          </Link>
                        )}
                        {!canOpenEditor && changedBody && (
                          <DisabledReason reason={compareBlocked}>
                            {(blocked) => (
                              <Button size="sm" {...blocked}>
                                편집기에서 비교하기
                              </Button>
                            )}
                          </DisabledReason>
                        )}
                        {!changedBody && (
                          <Button
                            size="sm"
                            busy={loadingLatest}
                            busyLabel="불러오는 중…"
                            onClick={() => void loadLatest()}
                          >
                            최신 내용 불러오기
                          </Button>
                        )}
                      </>
                    ) : (
                      <Button size="sm" onClick={() => void flow.retryLatest()}>
                        다시 불러오기
                      </Button>
                    )
                  }
                >
                  다른 직원이 이 문서를 먼저 저장했습니다. 내 수정은 이 화면에 그대로 있습니다.
                  편집기에서 최신 저장본을 옆에 띄워 비교하고 필요한 부분을 옮긴 뒤 저장하세요.
                  덮어쓰거나 자동으로 합치지 않습니다.
                  {latestError && <span>{latestError}</span>}
                </Notice>
              ) : mine !== undefined && kind === 'loaded' ? (
                <Notice ref={notice} tone="warning">
                  최신 내용을 불러왔습니다. 아직 저장하지 않았습니다. 아래 "내 입력"을 보고 필요한
                  부분을 직접 옮긴 뒤 "이 문서 저장"을 누르세요.
                </Notice>
              ) : (
                flow.notice && (
                  <Notice
                    ref={notice}
                    tone={flow.notice.tone}
                    actions={
                      kind === 'unknown' && (
                        <Button size="sm" onClick={() => void flow.checkNow()}>
                          다시 확인
                        </Button>
                      )
                    }
                  >
                    {withInquiry(flow.notice.message, flow.inquiryId)}
                  </Notice>
                )
              )}
              <form
                className="review-name-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (normalSave && !bulkBusy) void flow.save();
                }}
              >
                <div className="field">
                  <label className="field-label" htmlFor={id + '-name'}>
                    문서 이름
                  </label>
                  <input
                    id={id + '-name'}
                    ref={nameInput}
                    className="input"
                    value={name}
                    readOnly={!editing}
                    aria-invalid={nameError ? true : undefined}
                    aria-describedby={id + '-help' + (nameError ? ' ' + id + '-error' : '')}
                    onChange={(event) => {
                      setChecked(false);
                      change(event.currentTarget.value);
                    }}
                  />
                  <span className="field-foot">
                    <span id={id + '-help'} className="field-help">
                      같은 사건 안에서 겹치지 않게 짓습니다.
                    </span>
                    <span className="field-count">{countChars(name.trim())} / 30</span>
                  </span>
                  {nameError && (
                    <span id={id + '-error'} className="field-error">
                      {nameError}
                    </span>
                  )}
                </div>
                {mine !== undefined && (
                  <div className="field">
                    <label className="field-label" htmlFor={id + '-mine'}>
                      내 입력 (옮길 내용, 읽기 전용)
                    </label>
                    <input
                      id={id + '-mine'}
                      className="input"
                      readOnly
                      value={mine}
                      aria-describedby={id + '-mine-help'}
                    />
                    <span id={id + '-mine-help'} className="field-help">
                      충돌 전 내가 입력한 문서 이름입니다. 필요한 부분을 복사해 위 칸에 옮기세요.
                      저장하면 이 칸은 사라집니다. 본문 수정은 편집기에서 최신 저장본과 나란히
                      비교합니다.
                    </span>
                  </div>
                )}
                <dl className="kv kv-compact">
                  <dt>양식</dt>
                  <dd>{row.form.name}</dd>
                  <dt>마지막 저장</dt>
                  <dd>
                    {row.baseline
                      ? row.baseline.savedByName + ' · ' + formatKstDateTime(row.baseline.savedAt)
                      : '아직 저장하지 않음'}
                  </dd>
                </dl>
                <div className="review-row-actions">
                  <Button
                    variant="primary"
                    type="submit"
                    busy={kind === 'saving'}
                    busyLabel="저장 중…"
                    disabled={kind !== 'saving' && (!normalSave || bulkBusy)}
                  >
                    {kind === 'failed' ? '다시 저장' : '이 문서 저장'}
                  </Button>
                  {!isPending(kind) &&
                    kind !== 'conflict' &&
                    canOpenEditor &&
                    (row.jobId || row.hasBodyChange ? (
                      <Link
                        className="btn btn-secondary"
                        to={editorPath}
                        onClick={(event) => passToEditor(event, editorPath)}
                      >
                        편집기로 열기
                      </Link>
                    ) : (
                      <Link
                        className="btn btn-secondary"
                        to={documentRefillPath(caseId, row.id)}
                        onClick={(event) => passToEditor(event, documentRefillPath(caseId, row.id))}
                      >
                        수정하기 (값 확인 후 편집기)
                      </Link>
                    ))}
                </div>
              </form>
            </>
          )
        )}
        <ReviewOutputButtons
          reason={outputReason}
          busy={outputBusy}
          active={activeOutput}
          notice={outputNotice}
          onOutput={(action) => onOutput(row.id, action)}
        />
      </aside>
    </>
  );
}
