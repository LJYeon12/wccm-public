import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useRef } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { caseDetailPath, caseHeaderKey, casesApi } from '../../api/cases';
import { ApiError, record } from '../../api/client';
import { documentSelectionMessages as text, withInquiry } from '../../api/messages';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { Page } from '../../components/Page';
import { Steps } from '../../components/Steps';
import { caseListName } from '../../features/cases/CaseListDisplay';
import { DocumentSelection } from '../../features/documents/DocumentSelection';
import '../../features/documents/documents.css';

export function DocumentSelectionPage() {
  const runtime = useAppRuntime();
  const { caseId = '' } = useParams();
  const location = useLocation();
  const state = record(location.state);
  const detailPath = caseDetailPath(caseId, 'documents');
  const returnNotice = useRef<HTMLDivElement>(null);
  const header = useQuery({
    queryKey: caseHeaderKey(caseId),
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: ({ signal }) => casesApi(runtime.api).header(caseId, signal, false),
  });
  const error = header.error instanceof ApiError ? header.error : undefined;
  const deleted = error?.code === 'TARGET_DELETED' && error.details['target'] === 'case';
  const from = state['from'];
  const patientId = state['patientId'];
  const patientsOrigin =
    from !== '/me' && from !== '/cases' && typeof patientId === 'string' && patientId;
  const origin = patientsOrigin
    ? `/patients/${encodeURIComponent(patientId)}`
    : from === '/me'
      ? '/me'
      : '/cases';
  const originLabel = patientsOrigin
    ? '환자 상세로'
    : origin === '/me'
      ? '마이페이지'
      : '사건 검색';
  const listState = { caseListKey: state['caseListKey'] };
  const caseState = { ...listState, from: state['from'], patientId: state['patientId'] };
  useLayoutEffect(() => {
    if (deleted) returnNotice.current?.focus();
  }, [deleted]);

  return (
    <div className="document-selection">
      <header className="document-selection-header">
        <div className="document-selection-header-inner">
          <nav className="crumbs" aria-label="이동 경로">
            <Link to={origin} state={listState}>
              {originLabel}
            </Link>
            <span aria-hidden="true"> / </span>
            {!deleted && header.data && (
              <>
                <Link to={detailPath} state={caseState}>
                  {header.data.patient.name} · {caseListName(header.data)}
                </Link>
                <span aria-hidden="true"> / </span>
              </>
            )}
            <span>새 문서 작성</span>
          </nav>
          <div className="document-selection-heading">
            <div>
              <h1 className="t-card-title" data-page-title tabIndex={-1}>
                새 문서 작성
              </h1>
              <Steps
                label="작성 단계"
                items={[
                  { label: '양식 묶음 선택', state: 'current' },
                  { label: '값 확인·입력', state: 'todo' },
                  { label: '미리보기와 저장', state: 'todo' },
                ]}
              />
            </div>
            {!deleted && (
              <Link className="btn btn-ghost" to={detailPath} state={caseState}>
                취소
              </Link>
            )}
          </div>
        </div>
      </header>
      <Page>
        {deleted ? (
          <Notice
            ref={returnNotice}
            tone="error"
            actions={
              <Link className="btn btn-secondary btn-sm" to={origin} state={listState}>
                목록으로 돌아가기
              </Link>
            }
          >
            {text.caseDeleted}
          </Notice>
        ) : header.isError ? (
          <Notice
            tone="error"
            actions={
              <Button size="sm" onClick={() => void header.refetch()}>
                다시 불러오기
              </Button>
            }
          >
            {withInquiry(text.caseReadFailed, error?.traceId)}
          </Notice>
        ) : header.data ? (
          <DocumentSelection key={location.key} detailPath={detailPath} routeState={state} />
        ) : (
          <Notice tone="neutral">{text.caseLoading}</Notice>
        )}
      </Page>
    </div>
  );
}
