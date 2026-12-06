import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, ConnectionError, parseApiError } from '../../api/client';
import { caseDetailPath, casesApi } from '../../api/cases';
import { documentsApi, parseDocumentRemoved, type DocumentRow } from '../../api/documents';
import {
  caseActionMessages,
  documentListMessages as text,
  documentValuesMessages,
  withInquiry,
} from '../../api/messages';
import { useAppRuntime, useAppSnapshot, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { documentWorkPath } from './documentPaths';
import './documents.css';

type DeleteTarget = { row: DocumentRow; opener: HTMLButtonElement };

export function CaseDocuments({
  caseId,
  origin,
  onCaseDeleted,
}: {
  caseId: string;
  origin: unknown;
  onCaseDeleted: () => void;
}) {
  const runtime = useAppRuntime();
  useAppSnapshot();
  const api = documentsApi(runtime.api);
  const toast = useToast();
  const key = ['case-documents', caseId] as const;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const noticeId = useId();
  const openReasonId = useId();
  const noticeRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement>(null);
  const deleteButtons = useRef(new Map<string, HTMLButtonElement>());
  const opening = useRef<AbortController>(null);
  const [openId, setOpenId] = useState<string>();
  const [openError, setOpenError] = useState<{ row: DocumentRow; error: unknown }>();
  useEffect(() => () => opening.current?.abort(), []);
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [alreadyDeleted, setAlreadyDeleted] = useState(false);
  const query = useQuery({
    queryKey: key,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      try {
        return await api.list(caseId, { signal });
      } catch (error) {
        if (!signal.aborted && isDeleted(error, 'case')) onCaseDeleted();
        throw error;
      }
    },
  });
  const rows = query.data?.items ?? [];

  function removeRow(id: string) {
    void runtime.queryClient.cancelQueries({ queryKey: key, exact: true });
    runtime.queryClient.setQueryData<typeof query.data>(
      key,
      (current) => current && { items: current.items.filter((row) => row.id !== id) },
    );
  }

  function openBlocked() {
    return Boolean(openId) || runtime.hasPendingWork();
  }

  async function openSaved(row: DocumentRow) {
    if (opening.current || openBlocked()) return;
    const { signal } = (opening.current = new AbortController());
    const isCurrent = () => !signal.aborted;
    setOpenId(row.id);
    setOpenError(undefined);
    try {
      const read = () => runtime.workSession.openSaved(caseId, row.id, api, { signal });
      const work = await read().catch((error: unknown) => {
        if (isCurrent() && error instanceof ApiError && error.code === 'VERSION_CONFLICT')
          return read();
        throw error;
      });
      if (work && isCurrent()) {
        await runtime.forceNavigate(documentWorkPath(caseId, work.id), { replace: false });
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (isDeleted(error, 'case') || isDeleted(error, 'document'))
        await handleDeleted(error, row.id, isCurrent);
      else setOpenError({ row, error });
    } finally {
      if (isCurrent()) {
        opening.current = null;
        setOpenId(undefined);
      }
    }
  }

  async function handleDeleted(error: unknown, id: string, isCurrent: () => boolean) {
    if (!isCurrent()) return;
    if (isDeleted(error, 'case')) {
      onCaseDeleted();
      return;
    }
    if (!isDeleted(error, 'document')) return;

    // C26은 사건과 문서가 함께 지워졌어도 문서 삭제로 답합니다(R2).
    let caseDeleted = false;
    try {
      await casesApi(runtime.api).header(caseId, undefined, false, isCurrent);
    } catch (headerError) {
      caseDeleted = isDeleted(headerError, 'case');
    }
    if (!isCurrent()) return;
    if (caseDeleted) {
      onCaseDeleted();
      return;
    }

    removeRow(id);
    setAlreadyDeleted(true);
    setConfirmOpen(false);
    setTarget(null);
    void runtime.queryClient.invalidateQueries({ queryKey: key, exact: true });
  }

  const flow = useSaveUnit(
    {
      id: `case-area:${caseId}:documents`,
      action: '삭제',
      kicker: '문서 삭제',
      scope: 'business',
      guardDraft: false,
      focusResult: () => noticeRef.current?.focus(),
    },
    {
      initial: { value: '', version: 0 },
      normalize: (id) => id,
      send: async ({ input, requestId, isCurrent }) => {
        try {
          return await api.remove(input, { requestId, isCurrent });
        } catch (error) {
          await handleDeleted(error, input, isCurrent);
          throw error;
        }
      },
      check: async (requestId, isCurrent) => {
        const result = await runtime.api.checkRequest(requestId, isCurrent);
        if (result.status === 'done') {
          if (result.resultStatus >= 400 && target) {
            await handleDeleted(
              parseApiError(result.result, result.resultStatus),
              target.row.id,
              isCurrent,
            );
          } else if (result.resultStatus !== 204) {
            throw new ConnectionError();
          }
        }
        return result;
      },
      accept: (raw, id) => {
        parseDocumentRemoved(raw);
        const index = rows.findIndex((row) => row.id === id);
        const neighbor = rows[index + 1] ?? rows[index - 1];
        returnFocusRef.current =
          (neighbor && deleteButtons.current.get(neighbor.id)) ?? headingRef.current;
        removeRow(id);
        setConfirmOpen(false);
        setTarget(null);
        return { value: id, version: 0 };
      },
      onSaved: ({ confirmed }) => {
        toast.show(confirmed ? text.confirmed : text.deleted);
      },
      readLatest: () => Promise.reject(new Error('C26는 버전을 비교하지 않습니다.')),
      invalidate: () => void runtime.queryClient.invalidateQueries({ queryKey: key, exact: true }),
    },
  );
  const { state, focusKey, inquiryId } = flow;
  const saving = state.kind === 'saving';
  const checking = state.kind === 'checking';
  const unknown = state.kind === 'unknown';
  const pending = saving || checking || unknown;
  const isOpenBlocked = openBlocked();
  const openReason = openId
    ? documentValuesMessages.loading
    : !pending && isOpenBlocked
      ? runtime.getUnits().some(({ phase }) => phase !== 'idle')
        ? caseActionMessages.beforePending
        : caseActionMessages.beforeSaving
      : undefined;
  const openDescription = openReason ? openReasonId : pending ? noticeId : undefined;
  const error = state.kind !== 'readonly' && 'error' in state ? state.error : undefined;
  const message = alreadyDeleted
    ? text.alreadyDeleted
    : saving
      ? text.saving
      : checking
        ? text.checking
        : unknown
          ? withInquiry(text.unknown, inquiryId)
          : error
            ? withInquiry(error.code === 'NOT_DONE' ? text.notDone : text.failed, inquiryId)
            : undefined;
  useLayoutEffect(() => {
    if (message) queueMicrotask(() => noticeRef.current?.focus());
  }, [focusKey, message]);

  useLayoutEffect(() => {
    const element = returnFocusRef.current;
    if (!target && element)
      queueMicrotask(() => (element.isConnected ? element : headingRef.current)?.focus());
  }, [target]);

  function open(row: DocumentRow, opener: HTMLButtonElement) {
    if (pending || opening.current) return;
    if (target?.row.id !== row.id || state.kind === 'readonly' || state.kind === 'closed')
      flow.replaceBaseline({ value: row.id, version: 0 }, { notify: false, reopenClosed: true });
    returnFocusRef.current = null;
    setAlreadyDeleted(false);
    setTarget({ row, opener });
    setConfirmOpen(true);
  }

  return (
    <section className="section case-documents" aria-labelledby="case-documents-title">
      <div className="case-documents-head">
        <h2 className="t-section-title" id="case-documents-title" tabIndex={-1} ref={headingRef}>
          작성 문서
        </h2>
        {query.data && (
          <span className="field-help">{rows.length}건 · 처음 저장한 날이 최근인 순서</span>
        )}
        <Link
          className="btn btn-primary"
          to={`${caseDetailPath(caseId, 'documents')}/new`}
          state={origin}
        >
          문서 만들기
        </Link>
      </div>
      {message && (
        <Notice
          ref={noticeRef}
          tone={saving || checking ? 'neutral' : unknown ? 'warning' : 'error'}
          actions={
            unknown && (
              <Button size="sm" onClick={() => void flow.checkNow()}>
                다시 확인
              </Button>
            )
          }
        >
          <span id={noticeId}>{message}</span>
        </Notice>
      )}
      {openReason && (
        <span id={openReasonId} className="field-help" role="status">
          {openReason}
        </span>
      )}
      {openError && (
        <Notice
          tone="error"
          actions={
            <Button
              size="sm"
              blocked={isOpenBlocked}
              aria-describedby={openDescription}
              onClick={() => void openSaved(openError.row)}
            >
              다시 열기
            </Button>
          }
        >
          {withInquiry(
            '문서를 열지 못했습니다.',
            openError.error instanceof ApiError ? openError.error.traceId : undefined,
          )}
        </Notice>
      )}
      {!query.data ? (
        query.isError ? (
          <Notice
            tone="error"
            actions={
              <Button size="sm" onClick={() => void query.refetch()}>
                다시 불러오기
              </Button>
            }
          >
            {withInquiry(
              text.readFailed,
              query.error instanceof ApiError ? query.error.traceId : undefined,
            )}
          </Notice>
        ) : (
          <Notice tone="neutral">{text.loading}</Notice>
        )
      ) : rows.length === 0 ? (
        <Notice tone="neutral">
          작성한 문서가 없습니다. 문서 만들기를 눌러 양식 묶음을 고르세요.
        </Notice>
      ) : (
        <div className="data-table case-documents-grid" role="table" aria-label="작성 문서 목록">
          <div className="grid-row grid-head" role="row">
            <span role="columnheader">문서 이름</span>
            <span role="columnheader">양식명</span>
            <span role="columnheader">최초 저장일</span>
            <span role="columnheader">작업</span>
          </div>
          {rows.map((row) => (
            <div className="grid-row" role="row" key={row.id}>
              <span role="cell">
                <button
                  type="button"
                  className="case-document-open"
                  aria-disabled={isOpenBlocked ? true : undefined}
                  aria-describedby={openDescription}
                  aria-busy={openId === row.id ? true : undefined}
                  onClick={() => void openSaved(row)}
                >
                  {row.name}
                </button>
              </span>
              <span role="cell">
                {row.form.name} ({row.form.editionLabel})
              </span>
              <span role="cell" className="t-num">
                {row.createdDate}
              </span>
              <span role="cell">
                <Button
                  variant="quiet"
                  size="sm"
                  blocked={saving || checking}
                  disabled={unknown}
                  aria-describedby={pending ? noticeId : undefined}
                  ref={(element) => {
                    if (element) deleteButtons.current.set(row.id, element);
                    else deleteButtons.current.delete(row.id);
                  }}
                  aria-label={`${row.name} 삭제`}
                  onClick={(event) => open(row, event.currentTarget)}
                >
                  삭제
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}
      <span className="field-help">
        문서 저장·다운로드·인쇄·삭제는 모든 직원이 할 수 있습니다. 다른 직원이 만든 문서도
        포함합니다.
      </span>
      {target && confirmOpen && (
        <Dialog
          title={`문서 삭제 — ${target.row.name}`}
          opener={target.opener}
          initialFocusRef={cancelRef}
          returnFocusRef={returnFocusRef}
          onCancel={() => setConfirmOpen(false)}
          actions={
            <>
              <Button ref={cancelRef} onClick={() => setConfirmOpen(false)}>
                취소
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmOpen(false);
                  void flow.save();
                }}
              >
                문서 삭제
              </Button>
            </>
          }
        >
          <p>
            이 문서만 삭제합니다. 환자, 사건, 다른 문서는 그대로입니다. 삭제하면 복구할 수 없습니다.
          </p>
        </Dialog>
      )}
    </section>
  );
}

function isDeleted(error: unknown, target: 'case' | 'document') {
  return (
    error instanceof ApiError &&
    error.code === 'TARGET_DELETED' &&
    error.details['target'] === target
  );
}
