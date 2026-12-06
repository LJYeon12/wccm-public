// S-21 사건 표(FS-02-02, FS-08-04, B9, B21).
import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  caseCreatePath,
  caseDetailPath,
  casesApi,
  patientCasesKey,
  stageNames,
  type CaseItem,
} from '../../api/cases';
import { ApiError, ConnectionError } from '../../api/client';
import { caseMessages, withInquiry } from '../../api/messages';
import { patientDetailQueryKey } from '../../api/patients';
import { useAppRuntime, useAppSnapshot, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { DataTable, TableLink, TableState } from '../../components/DataTable';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { PAGE_TITLE_SELECTOR } from '../../components/Page';
import { ToastProvider, useToast } from '../../components/Toast';
import './cases.css';

function caseNames(items: CaseItem[]) {
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  // B9의 최신순 목록을 뒤에서부터 읽어 먼저 등록한 무명 사건부터 번호를 붙입니다.
  for (const item of [...items].reverse()) {
    if (item.name) {
      names.set(item.id, item.name);
      continue;
    }
    const number = counts.get(item.createdDate) ?? 0;
    counts.set(item.createdDate, number + 1);
    names.set(item.id, `이름 없는 사건${number ? `(${number})` : ''} · ${item.createdDate}`);
  }
  return names;
}

function owner(item: CaseItem) {
  return item.assignee.name + (item.assignee.suspended ? ' (사용 중지)' : '');
}

function nextStage(item: CaseItem) {
  return item.progress.nextStage ? `다음: ${stageNames[item.progress.nextStage]}` : '모두 완료';
}

type Selection = { item: CaseItem; name: string };

export function PatientCases({
  patientId,
  patientName,
}: {
  patientId: string;
  patientName?: string | undefined;
}) {
  return (
    <ToastProvider>
      <div className="case-list">
        <CaseList patientId={patientId} patientName={patientName} />
      </div>
    </ToastProvider>
  );
}

function CaseList({
  patientId,
  patientName,
}: {
  patientId: string;
  patientName?: string | undefined;
}) {
  const runtime = useAppRuntime();
  const { account, notice } = useAppSnapshot();
  const toast = useToast();
  const api = casesApi(runtime.api);
  const queryKey = patientCasesKey(patientId);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.list(patientId, signal),
  });
  const items = query.data ?? [];
  const names = caseNames(items);
  const selected = useRef<Selection | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [confirm, setConfirm] = useState<Selection | null>(null);
  const [target, setTarget] = useState<Selection | null>(null);
  const [denial, setDenial] = useState<{ caseId: string; listUpdatedAt: number } | null>(null);
  const [focusAfterDelete, setFocusAfterDelete] = useState(0);

  const flow = useSaveUnit(
    {
      id: `case-delete:${patientId}`,
      scope: 'business',
      action: '삭제',
      kicker: '사건 삭제',
      focusResult: () => noticeRef.current?.focus(),
    },
    {
      initial: { value: null, version: 0 },
      normalize: () => null,
      send: (options) => {
        if (!selected.current) throw new Error('삭제할 사건이 없습니다.');
        return api.remove(selected.current.item.id, options);
      },
      accept: (result) => {
        const id = selected.current?.item.id;
        if (!id) throw new Error('삭제 결과에 해당하는 사건이 없습니다.');
        if (result === 'permission-changed') {
          setDenial({ caseId: id, listUpdatedAt: query.dataUpdatedAt });
          void runtime.queryClient.invalidateQueries({
            queryKey: patientDetailQueryKey(patientId),
          });
        } else if (result === 'removed' || result === 'confirmed') {
          void runtime.queryClient.cancelQueries({ queryKey });
          runtime.queryClient.setQueryData<CaseItem[]>(queryKey, (current) =>
            current?.filter((item) => item.id !== id),
          );
          void runtime.queryClient.invalidateQueries({
            queryKey: patientDetailQueryKey(patientId),
          });
          setDenial(null);
          setFocusAfterDelete((count) => count + 1);
          toast.show(
            result === 'confirmed' ? caseMessages.deleteConfirmed : caseMessages.deleteDone,
          );
        } else {
          throw new TypeError('사건 삭제 응답이 올바르지 않습니다.');
        }
        return { value: null, version: 0 };
      },
      check: (requestId, isCurrent) => api.checkDeletion({ requestId, isCurrent }),
      readLatest: () => Promise.reject(new ConnectionError()),
      invalidate: () => void runtime.queryClient.invalidateQueries({ queryKey }),
    },
  );

  const { kind } = flow.state;
  const communicating = kind === 'saving' || kind === 'checking';
  const deleting = communicating || kind === 'unknown';
  const targetId = target?.item.id;
  const denied = denial !== null && denial.caseId === targetId;
  const failed = target !== null && (kind === 'failed' || kind === 'invalid');
  const deleteError = failed && 'error' in flow.state ? flow.state.error : undefined;
  const canManage = (item: CaseItem) =>
    !(item.id === denial?.caseId && query.dataUpdatedAt <= denial.listUpdatedAt) &&
    (account?.role === 'admin' || (item.canManage && account?.id === item.assignee.id));
  const canConfirm =
    confirm && patientName && items.some((item) => item.id === confirm.item.id && canManage(item));
  const confirmReason = patientName
    ? caseMessages.deleteConfirmBlocked
    : caseMessages.deletePatientRequired;

  useLayoutEffect(() => {
    if (focusAfterDelete) document.querySelector<HTMLElement>(PAGE_TITLE_SELECTOR)?.focus();
  }, [focusAfterDelete]);

  useLayoutEffect(() => {
    if (denied || failed || kind === 'checking' || kind === 'unknown') noticeRef.current?.focus();
  }, [denied, failed, kind, flow.focusKey]);

  function deleteCase(selection: Selection) {
    if (deleting || !canConfirm) return;
    if (selection.item.id !== targetId) flow.change(null);
    selected.current = selection;
    setTarget(selection);
    setDenial(null);
    setConfirm(null);
    void flow.save();
  }

  const registerTo = caseCreatePath(patientId);
  const showTable = query.isSuccess && items.length > 0;
  const someLocked = items.some((item) => !canManage(item));
  const listError = query.error instanceof ApiError ? query.error : undefined;

  return (
    <DataTable
      title="사건"
      meta={query.isSuccess ? `${items.length}건 · 최근 등록순` : undefined}
      actions={
        <Link className="btn btn-primary" to={registerTo}>
          사건 등록
        </Link>
      }
      footer={
        showTable && (
          <>
            {someLocked && (
              <p className="table-note" id="case-delete-reason">
                {caseMessages.deleteBlocked}
              </p>
            )}
            {!patientName && (
              <p className="table-note" id="case-delete-patient">
                {caseMessages.deletePatientRequired}
              </p>
            )}
            {deleting && (
              <p className="table-note" id="case-delete-pending">
                {caseMessages.deleteWait}
              </p>
            )}
            <p className="table-note">{caseMessages.wrongPatient}</p>
          </>
        )
      }
    >
      {(denied || notice === caseMessages.roleRevoked) && (
        <Notice tone="error" ref={noticeRef}>
          {denied ? caseMessages.deletePermissionChanged : caseMessages.roleRevoked}
        </Notice>
      )}
      {failed && (
        <Notice tone="error" ref={noticeRef}>
          {deleteError?.code === 'NOT_DONE'
            ? caseMessages.deleteNotDone(target?.name ?? '')
            : withInquiry(caseMessages.deleteFailed, flow.inquiryId)}
        </Notice>
      )}
      {kind === 'checking' && (
        <Notice tone="neutral" ref={noticeRef}>
          {caseMessages.deleteChecking(target?.name ?? '')}
        </Notice>
      )}
      {kind === 'unknown' && (
        <Notice
          tone="warning"
          ref={noticeRef}
          actions={
            <Button size="sm" onClick={() => void flow.checkNow()}>
              다시 확인
            </Button>
          }
        >
          {withInquiry(caseMessages.deleteUnknown(target?.name ?? ''), flow.inquiryId)}
        </Notice>
      )}
      {query.isPending && (
        <TableState>
          <span className="progress-text">사건 목록을 불러오는 중입니다…</span>
        </TableState>
      )}
      {query.isError && (
        <Notice
          tone="error"
          actions={
            <Button size="sm" onClick={() => void query.refetch()}>
              다시 불러오기
            </Button>
          }
        >
          {withInquiry(caseMessages.listError, listError?.traceId ?? '')}
        </Notice>
      )}
      {query.isSuccess && items.length === 0 && (
        <TableState>
          등록된 사건이 없습니다
          <Link className="btn btn-secondary btn-sm" to={registerTo}>
            사건 등록
          </Link>
        </TableState>
      )}
      {showTable && (
        <div className="grid-body patient-cases-grid" role="table" aria-label="이 환자의 사건 목록">
          <div className="grid-row grid-head" role="row">
            <span role="columnheader">사건 이름</span>
            <span role="columnheader">진행</span>
            <span role="columnheader" className="is-num">
              등록일
            </span>
            <span role="columnheader" className="is-num">
              마지막 변경
            </span>
            <span role="columnheader">현재 담당자</span>
            <span role="columnheader">
              <span className="sr-only">삭제</span>
            </span>
          </div>
          {items.map((item) => {
            const name = names.get(item.id) ?? item.name;
            const locked = !canManage(item);
            const busy = communicating && targetId === item.id;
            const unknown = kind === 'unknown' && targetId === item.id;
            const reason = locked
              ? 'case-delete-reason'
              : !patientName
                ? 'case-delete-patient'
                : deleting
                  ? 'case-delete-pending'
                  : undefined;
            return (
              <div className="grid-row" role="row" key={item.id}>
                <span role="cell" className="cell-wrap">
                  <TableLink to={caseDetailPath(item.id)} state={{ patientId }}>
                    {name}
                  </TableLink>
                </span>
                <span role="cell" className="case-progress">
                  {item.status === 'completed' ? (
                    <span className="status status-done">완료</span>
                  ) : (
                    <>
                      <span>{nextStage(item)}</span>
                      <span className="field-help">
                        진행 중 · {item.progress.doneCount}/10 완료
                      </span>
                    </>
                  )}
                </span>
                <span role="cell" className="is-num">
                  {item.createdDate}
                </span>
                <span role="cell" className="is-num">
                  {item.lastChangedDate}
                </span>
                <span role="cell">{owner(item)}</span>
                <span role="cell">
                  <Button
                    size="sm"
                    variant="quiet"
                    blocked={Boolean(reason)}
                    disabled={unknown}
                    busy={busy}
                    busyLabel={kind === 'saving' ? '삭제 중…' : '삭제 확인 중'}
                    aria-label={busy ? undefined : `사건 삭제: ${name}`}
                    aria-describedby={reason}
                    onClick={() => setConfirm({ item, name })}
                  >
                    {locked && <LockIcon />}
                    {unknown ? '삭제 확인 중' : '사건 삭제'}
                  </Button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {confirm && (
        <Dialog
          title={confirm.name}
          kicker={`사건 삭제 · 환자 ${patientName ?? ''}`}
          initialFocusRef={cancelRef}
          onCancel={() => setConfirm(null)}
          actions={
            <>
              <Button ref={cancelRef} onClick={() => setConfirm(null)}>
                취소
              </Button>
              <Button
                variant="danger"
                blocked={!canConfirm}
                aria-describedby={canConfirm ? undefined : 'case-delete-dialog-reason'}
                onClick={() => deleteCase(confirm)}
              >
                사건 삭제
              </Button>
            </>
          }
        >
          <dl className="case-facts">
            <dt>현재 담당자</dt>
            <dd>{owner(confirm.item)}</dd>
            <dt>진행</dt>
            <dd>
              {confirm.item.status === 'completed'
                ? `완료 · ${confirm.item.progress.doneCount}/10`
                : `${confirm.item.progress.doneCount}/10 · ${nextStage(confirm.item)}`}
            </dd>
            <dt>마지막 변경</dt>
            <dd>{confirm.item.lastChangedDate}</dd>
            <dt>등록일</dt>
            <dd>{confirm.item.createdDate}</dd>
          </dl>
          <p>이 사건과 함께 아래 자료가 모두 삭제됩니다.</p>
          <ul>
            <li>작성 문서 {confirm.item.documentCount}건</li>
            <li>재해일지 (작성된 내용 {confirm.item.hasDisasterLog ? '있음' : '없음'})</li>
            <li>진행정보 10개 구간과 기타 진행사항</li>
          </ul>
          <p>
            환자 {patientName}와 다른 사건 {Math.max(0, items.length - 1)}건은 그대로입니다.
          </p>
          <p>
            <strong>삭제하면 복구할 수 없습니다.</strong>
          </p>
          {!canConfirm && (
            <p className="reason" id="case-delete-dialog-reason">
              {confirmReason}
            </p>
          )}
        </Dialog>
      )}
    </DataTable>
  );
}

function LockIcon() {
  return (
    <svg className="case-lock" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M5 7V5a3 3 0 0 1 6 0v2h1v7H4V7h1zm1.5 0h3V5a1.5 1.5 0 0 0-3 0v2z"
      />
    </svg>
  );
}
