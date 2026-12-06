import { useQuery } from '@tanstack/react-query';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { useAppRuntime, useAppSnapshot } from '../../app/AppContext';
import { ApiError, record } from '../../api/client';
import {
  caseDetailPath,
  caseHeaderKey,
  casesApi,
  patientCasesKey,
  parseCaseActionResult,
  type CaseAction,
  type CaseActionResult,
  type CaseHeader,
  stageNames,
  type CaseTab,
} from '../../api/cases';
import { caseActionMessages as messages } from '../../api/messages';
import { patientDetailQueryKey } from '../../api/patients';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { Page } from '../../components/Page';
import { ToastProvider } from '../../components/Toast';
import { areaNames } from '../../features/cases/CaseAreaForm';
import {
  BeforeCaseAction,
  CaseActionButtons,
  CaseActionDialog,
  CaseActionNotice,
  useCaseActions,
  type CaseActionAttempt,
} from '../../features/cases/CaseActions';
import { CaseAreas } from '../../features/cases/CaseAreas';
import { CaseDocuments } from '../../features/documents/CaseDocuments';
import { caseListName } from '../../features/cases/CaseListDisplay';
import '../../features/cases/cases.css';

const tabs: CaseTab[] = ['basic', 'progress', 'diary', 'documents'];
function isCaseTab(value: string | undefined): value is CaseTab {
  return tabs.some((tab) => tab === value);
}

export function CaseDetailEntry() {
  const { caseId = '', tab } = useParams();
  if (!isCaseTab(tab)) return <Navigate to={caseDetailPath(caseId)} replace />;
  return (
    <ToastProvider key={caseId}>
      <CaseDetail caseId={caseId} tab={tab} />
    </ToastProvider>
  );
}

function CaseDetail({ caseId, tab }: { caseId: string; tab: CaseTab }) {
  const runtime = useAppRuntime();
  const { account, notice } = useAppSnapshot();
  const location = useLocation();
  const routeState = record(location.state);
  const { caseCreated, ...tabState } = routeState;
  const [origin] = useState(() =>
    routeState['from'] === '/me' || routeState['from'] === '/cases'
      ? routeState['from']
      : undefined,
  );
  const created = caseCreated === true;
  const result = useRef<HTMLHeadingElement>(null);
  const deletedNotice = useRef<HTMLDivElement>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const [deleted, setDeleted] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const preparation = useRef<{ locationKey: string } | null>(null);
  const locationKey = useRef(location.key);
  const [preparationIssue, setPreparationIssue] = useState<'changed' | 'read' | null>(null);
  const [reopenedHere, setReopenedHere] = useState(false);
  const [observedStatus, setObservedStatus] = useState<CaseHeader['status']>();
  useLayoutEffect(() => {
    locationKey.current = location.key;
  }, [location.key]);
  const [beforeAction, setBeforeAction] = useState<CaseActionAttempt | null>(null);
  const [areaRevision, setAreaRevision] = useState(0);
  const key = caseHeaderKey(caseId);
  const api = casesApi(runtime.api);
  function markDeleted() {
    for (const unit of runtime.getUnits()) {
      if (unit.id.startsWith(`case-area:${caseId}:`) || unit.id === `case-action:${caseId}`)
        unit.leave();
    }
    setBeforeAction(null);
    setDeleted(true);
  }
  async function readHeader(signal: AbortSignal, automatic: boolean) {
    try {
      return await api.header(caseId, signal, automatic);
    } catch (error) {
      if (!signal.aborted && error instanceof ApiError && error.code === 'TARGET_DELETED')
        markDeleted();
      throw error;
    }
  }
  const query = useQuery({
    queryKey: key,
    enabled: !deleted,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 0,
    queryFn: ({ signal }) => readHeader(signal, false),
  });
  const { refetch } = query;
  const autoCheck = useEffectEvent(() => {
    if (deleted || document.visibilityState === 'hidden') return;
    void runtime.queryClient
      .fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => readHeader(signal, true),
        retry: false,
        gcTime: 0,
      })
      .catch(() => undefined);
  });
  useEffect(() => {
    if (deleted) return;
    const check = () => autoCheck();
    const interval = window.setInterval(check, 60_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [deleted]);
  useLayoutEffect(() => {
    if (created) result.current?.focus();
  }, [created]);
  useLayoutEffect(() => {
    if (deleted) queueMicrotask(() => deletedNotice.current?.focus());
  }, [deleted]);

  const actions = useCaseActions(caseId, actionChanged, actionRejected);
  const header = query.data;
  if (observedStatus !== header?.status) {
    setObservedStatus(header?.status);
    if (header?.status === 'completed') setReopenedHere(false);
  }
  const patientId = header?.patient.id ?? routeState['patientId'];
  const patientPath =
    typeof patientId === 'string' ? `/patients/${encodeURIComponent(patientId)}` : '/patients';
  const returnPath = origin ?? patientPath;
  const returnState = origin ? { caseListKey: routeState['caseListKey'] } : undefined;
  const returnLabel =
    returnPath === '/me'
      ? '마이페이지'
      : returnPath === '/cases'
        ? '사건 검색'
        : typeof patientId === 'string'
          ? '환자 상세로'
          : '환자 찾기';
  const nextStage = header?.progress.nextStage;
  const summary = header
    ? `진행 ${header.progress.doneCount}/10${nextStage ? ` · 다음: ${stageNames[nextStage]}` : ''}`
    : '';
  const areaId = `case-area:${caseId}:${tab}`;
  const area = runtime.getUnits().find((unit) => unit.id === areaId);
  const dirty = area?.dirty ?? false;
  const canManage =
    header?.canManage === true && (account?.role === 'admin' || account?.id === header.assignee.id);
  const areaPending = area !== undefined && area.phase !== 'idle';

  const roleRevoked = notice === messages.roleRevoked;
  function matchesAttempt(next: CaseActionAttempt, latest: CaseHeader | undefined) {
    if (!latest?.canManage) return false;
    const viewer = runtime.getSnapshot().account;
    return (
      (viewer?.role === 'admin' || viewer?.id === latest.assignee.id) &&
      latest.status === next.header.status &&
      latest.assignee.id === next.header.assignee.id
    );
  }

  if (beforeAction && !matchesAttempt(beforeAction, header)) {
    setBeforeAction(null);
    setPreparationIssue('changed');
  }

  function openAction(kind: CaseAction, opener: HTMLElement) {
    if (
      !header ||
      !canManage ||
      actions.dialog ||
      actions.actionPending ||
      beforeAction ||
      preparation.current
    )
      return;
    const next = { action: kind, opener, header, wasAdmin: account?.role === 'admin' };
    if (kind !== 'handover' && areaPending) return;
    setPreparationIssue(null);
    // 완료된 진행정보의 읽기 전용 입력은 재개 뒤 비교할 수 있게 보존합니다.
    if (kind !== 'handover' && dirty && !(tab === 'progress' && header.status === 'completed'))
      setBeforeAction(next);
    else actions.open(next);
  }

  function discardBeforeAction(next: CaseActionAttempt) {
    setBeforeAction(null);
    if (!matchesAttempt(next, runtime.queryClient.getQueryData<CaseHeader>(key))) {
      setPreparationIssue('changed');
      return;
    }
    area?.leave();
    setAreaRevision((revision) => revision + 1);
    actions.open(next);
  }

  async function saveBeforeAction(next: CaseActionAttempt) {
    if (!area?.canSave || preparation.current) return;
    setBeforeAction(null);
    if (!matchesAttempt(next, runtime.queryClient.getQueryData<CaseHeader>(key))) {
      setPreparationIssue('changed');
      return;
    }
    const attempt = { locationKey: location.key };
    preparation.current = attempt;
    setPreparing(true);
    try {
      if (
        (await area.save()) !== 'saved' ||
        !next.opener.isConnected ||
        locationKey.current !== attempt.locationKey
      )
        return;

      // 영역 저장이 시작한 B11 읽기가 있다면 함께 기다립니다. 그 응답으로 상태와 권한을 확인합니다.
      const latest = await refetch({ cancelRefetch: false });
      if (!next.opener.isConnected || locationKey.current !== attempt.locationKey) return;
      if (!latest.isSuccess) {
        setPreparationIssue('read');
        return;
      }
      if (!matchesAttempt(next, latest.data)) {
        setPreparationIssue('changed');
        return;
      }
      const currentInput = area.readInputState?.();
      if (currentInput && currentInput.phase !== 'idle') return;
      const refreshed = { ...next, header: latest.data };
      if (currentInput?.dirty) setBeforeAction(refreshed);
      else actions.open(refreshed);
    } finally {
      preparation.current = null;
      setPreparing(false);
    }
  }

  function applyActionFacts(facts: CaseActionResult) {
    void runtime.queryClient.cancelQueries({ queryKey: key, exact: true });
    const viewer = runtime.getSnapshot().account;
    runtime.queryClient.setQueryData<CaseHeader>(
      key,
      (previous) =>
        previous && {
          ...previous,
          ...facts,
          canManage: viewer?.role === 'admin' || viewer?.id === facts.assignee.id,
        },
    );
  }

  function actionChanged(action: CaseAction, facts: CaseActionResult, confirmedByCheck: boolean) {
    if (action === 'reopen') setReopenedHere(true);
    applyActionFacts(facts);
    if (confirmedByCheck) refreshHeader();
    else invalidateCaseLists();
  }

  function actionRejected(error: ApiError) {
    switch (error.code) {
      case 'TARGET_DELETED':
        markDeleted();
        break;
      case 'CASE_STATE_CHANGED':
        try {
          applyActionFacts(parseCaseActionResult(error.details['current']));
        } catch {
          // B11에서 현재 상태와 담당자를 다시 읽습니다.
        }
        refreshHeader();
        break;
      case 'NOT_CASE_OWNER':
        runtime.queryClient.setQueryData<CaseHeader>(
          key,
          (previous) => previous && { ...previous, canManage: false },
        );
        refreshHeader();
        break;
    }
  }

  function refreshHeader() {
    const observed = runtime.queryClient.getQueryCache().find({ queryKey: key, exact: true });
    if (observed?.isActive()) void refetch();
    invalidateCaseLists();
  }

  function invalidateCaseLists() {
    if (header) {
      void runtime.queryClient.invalidateQueries({
        queryKey: patientCasesKey(header.patient.id),
      });
      void runtime.queryClient.invalidateQueries({
        queryKey: patientDetailQueryKey(header.patient.id),
      });
    }
  }
  function moveTabFocus(event: KeyboardEvent<HTMLDivElement>) {
    const links = Array.from(
      tabList.current?.querySelectorAll<HTMLAnchorElement>('[role="tab"]') ?? [],
    );
    const index = links.indexOf(event.target as HTMLAnchorElement);
    if (index < 0) return;
    const destination =
      event.key === 'ArrowRight'
        ? (index + 1) % links.length
        : event.key === 'ArrowLeft'
          ? (index + links.length - 1) % links.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? links.length - 1
              : -1;
    if (destination < 0) return;
    event.preventDefault();
    links[destination]?.focus();
  }

  return (
    <div className="case-detail">
      <header className="page-header">
        <div className="page-header-inner">
          <nav className="crumbs" aria-label="이동 경로">
            <Link to={returnPath} state={returnState}>
              {returnLabel}
            </Link>
            <span aria-hidden="true"> / </span>
            <span>사건 상세</span>
          </nav>
          <div className="case-detail-heading">
            <div>
              <div className="case-detail-title">
                <h1 className="t-card-title" data-page-title tabIndex={-1}>
                  {header && !deleted ? caseListName(header) : '사건 상세'}
                </h1>
                {header && !deleted && (
                  <span
                    className={`status ${header.status === 'completed' ? 'status-done' : 'status-progress'}`}
                  >
                    {header.status === 'completed' ? '완료' : '진행 중'}
                  </span>
                )}
              </div>
              {header && !deleted && (
                <>
                  <dl className="meta-list">
                    <div>
                      <dt>환자</dt>
                      <dd>
                        <Link to={patientPath}>{header.patient.name}</Link>
                      </dd>
                    </div>
                    <div>
                      <dt>현재 담당자</dt>
                      <dd>
                        {header.assignee.name}
                        {header.assignee.suspended && ' (사용 중지)'}
                      </dd>
                    </div>
                    <div>
                      <dt>등록일</dt>
                      <dd>{header.createdDate}</dd>
                    </div>
                    <div>
                      <dt>진행</dt>
                      <dd>
                        <Link
                          to={caseDetailPath(caseId, 'progress')}
                          state={tabState}
                          aria-label={`${summary}, 진행정보 탭 열기`}
                        >
                          {summary}
                        </Link>
                      </dd>
                    </div>
                  </dl>
                </>
              )}
            </div>
            {header && !deleted && (
              <CaseActionButtons
                header={header}
                canManage={canManage}
                roleRevoked={roleRevoked}
                areaPending={areaPending}
                preparing={preparing}
                actionPending={actions.actionPending}
                onOpen={openAction}
              />
            )}
          </div>
          {header && !deleted && (
            <div
              className="case-detail-tabs"
              role="tablist"
              aria-label="사건 영역"
              ref={tabList}
              onKeyDown={moveTabFocus}
            >
              {tabs.map((item) => (
                <Link
                  key={item}
                  to={caseDetailPath(caseId, item)}
                  state={tabState}
                  className="case-detail-tab"
                  role="tab"
                  id={`case-tab-${item}`}
                  aria-controls="case-panel"
                  aria-selected={item === tab}
                  tabIndex={item === tab ? 0 : -1}
                  onKeyDown={(event) => {
                    if (event.key !== ' ') return;
                    event.preventDefault();
                    event.currentTarget.click();
                  }}
                >
                  {item === 'documents' ? '작성 문서' : areaNames[item]}
                  {item === tab && dirty && (
                    <span className="case-tab-dirty" aria-label="저장 안 함" />
                  )}
                </Link>
              ))}
            </div>
          )}
        </div>
      </header>
      <Page>
        {tab === 'documents' && routeState['workEnded'] === true && (
          <Notice tone="neutral">
            문서 작업이 끝났습니다. 저장한 문서는 작성 문서 목록에 있습니다.
          </Notice>
        )}
        {roleRevoked && !deleted && <Notice tone="error">{messages.roleRevoked}</Notice>}
        {preparationIssue && !deleted && (
          <Notice tone="warning">
            {preparationIssue === 'changed' ? messages.beforeChanged : messages.beforeReadFailed}
          </Notice>
        )}
        {!deleted && <CaseActionNotice controller={actions} />}
        {created && !deleted && (
          <div role="status" className="notice notice-success">
            <h2 ref={result} tabIndex={-1}>
              사건을 등록했습니다
            </h2>
          </div>
        )}
        {deleted ? (
          <Notice
            tone="error"
            ref={deletedNotice}
            actions={
              <Link className="btn btn-secondary btn-sm" to={returnPath} state={returnState}>
                목록으로 돌아가기
              </Link>
            }
          >
            이 사건은 다른 직원이 삭제했습니다. 더 이상 보거나 저장할 수 없으며, 저장하지 않은
            내용은 남지 않습니다.
          </Notice>
        ) : header ? (
          <div role="tabpanel" id="case-panel" aria-labelledby={`case-tab-${tab}`}>
            {tab === 'documents' ? (
              <CaseDocuments caseId={caseId} onCaseDeleted={markDeleted} origin={tabState} />
            ) : (
              <CaseAreas
                key={areaRevision}
                header={header}
                headerRevision={query.dataUpdatedAt}
                reopenedHere={reopenedHere}
                tab={tab}
                onDeleted={markDeleted}
                refreshHeader={refreshHeader}
              />
            )}
          </div>
        ) : query.isError ? (
          <Notice
            tone="error"
            actions={<Button onClick={() => void refetch()}>다시 불러오기</Button>}
          >
            사건을 불러오지 못했습니다.
            {query.error instanceof ApiError &&
              query.error.traceId &&
              ` 문의 번호: ${query.error.traceId}`}
          </Notice>
        ) : (
          <Notice tone="neutral">불러오는 중입니다…</Notice>
        )}
      </Page>
      {beforeAction && tab !== 'documents' && (
        <BeforeCaseAction
          attempt={beforeAction}
          tab={tab}
          canSave={area?.canSave === true}
          onCancel={() => setBeforeAction(null)}
          onSave={() => void saveBeforeAction(beforeAction)}
          onDiscard={() => discardBeforeAction(beforeAction)}
        />
      )}
      {actions.dialog && header && !deleted && (
        <CaseActionDialog
          attempt={actions.dialog}
          current={header}
          canManage={canManage}
          controller={actions}
        />
      )}
    </div>
  );
}
