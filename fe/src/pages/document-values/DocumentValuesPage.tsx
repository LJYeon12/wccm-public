import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router';
import { caseDetailPath, caseHeaderKey, casesApi } from '../../api/cases';
import { ApiError, parseApiError, record } from '../../api/client';
import { documentsApi, parseDocumentJobStarted } from '../../api/documents';
import { documentValuesMessages as text, withInquiry } from '../../api/messages';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { Page } from '../../components/Page';
import { Steps } from '../../components/Steps';
import { caseListName } from '../../features/cases/CaseListDisplay';
import { NewValues } from '../../features/documents/DocumentValues';
import { documentWorkPath } from '../../features/documents/documentPaths';
import { RefillValues } from '../../features/documents/RefillValues';
import '../../features/documents/documents.css';
import '../../features/documents/document-values.css';

function ids(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
}

function isCaseDeleted(error: unknown) {
  return (
    error instanceof ApiError &&
    error.code === 'TARGET_DELETED' &&
    error.details['target'] === 'case'
  );
}

type ReadFailure = (error: unknown, signal?: AbortSignal) => Promise<void>;
type Target =
  | { kind: 'new'; formIds: string[]; resumeWorkId?: string }
  | { kind: 'refill'; documentId: string; workId?: string; resumeWorkId?: string };

export function DocumentValuesPage() {
  const location = useLocation();
  const { caseId = '', documentId } = useParams();
  const state = record(location.state);
  const formIds = ids(state['formIds']);
  if (documentId === undefined && !formIds.length)
    return <Navigate replace to={caseDetailPath(caseId, 'documents') + '/new'} />;
  const workId = state['reviewWorkId'];
  const resumeWorkId = state['resumeWorkId'];
  const resume = typeof resumeWorkId === 'string' ? { resumeWorkId } : {};
  const target: Target =
    documentId === undefined
      ? { kind: 'new', formIds, ...resume }
      : { kind: 'refill', documentId, ...resume, ...(typeof workId === 'string' && { workId }) };
  return <DocumentValuesEntry key={location.key} caseId={caseId} target={target} />;
}

function DocumentValuesEntry({ caseId, target }: { caseId: string; target: Target }) {
  const runtime = useAppRuntime();
  const notice = useRef<HTMLDivElement>(null);
  const [deleted, setDeleted] = useState(false);
  const key = caseHeaderKey(caseId);
  const caseApi = casesApi(runtime.api);
  const detail = caseDetailPath(caseId, 'documents');
  const sourceWork =
    target.kind === 'refill' && target.workId ? runtime.workSession.get(target.workId) : undefined;
  const review =
    target.kind === 'refill' &&
    sourceWork?.kind === 'saved' &&
    sourceWork.caseId === caseId &&
    sourceWork.baseline.id === target.documentId
      ? documentWorkPath(caseId, sourceWork.id)
      : undefined;
  const [documentName, setDocumentName] = useState('');
  function markDeleted() {
    setDeleted(true);
  }
  async function readHeader(signal: AbortSignal | undefined, automatic: boolean) {
    try {
      return await caseApi.header(caseId, signal, automatic);
    } catch (error) {
      if (!signal?.aborted && isCaseDeleted(error)) markDeleted();
      throw error;
    }
  }
  const header = useQuery({
    queryKey: key,
    enabled: !deleted,
    gcTime: 0,
    retry: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: ({ signal }) => readHeader(signal, false),
  });
  const caseHeader = header.data;

  const autoCheck = useEffectEvent(() => {
    if (deleted || document.visibilityState === 'hidden') return;
    void runtime.queryClient
      .fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => readHeader(signal, true),
        retry: 0,
        gcTime: 0,
      })
      .catch(() => undefined);
  });
  useEffect(() => {
    if (deleted) return;
    const check = () => autoCheck();
    const timer = window.setInterval(check, 60_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [deleted]);
  useLayoutEffect(() => {
    if (deleted) queueMicrotask(() => notice.current?.focus());
  }, [deleted]);
  async function handleReadFailure(error: unknown, signal?: AbortSignal) {
    if (signal?.aborted) return;
    if (isCaseDeleted(error)) markDeleted();
    else if (
      error instanceof ApiError &&
      (error.code === 'JOB_ENDED' ||
        (error.code === 'TARGET_DELETED' && error.details['target'] === 'document'))
    ) {
      // R2: 이 응답만으로 사건 삭제인지 알 수 없습니다.
      await readHeader(signal, false).catch(() => undefined);
    }
  }
  return (
    <div className="document-selection document-values">
      <header className="document-selection-header">
        <div className="document-selection-header-inner">
          <nav className="crumbs" aria-label="위치">
            {!deleted && (
              <>
                {target.kind === 'new' && (
                  <>
                    <Link to="/cases">사건 검색</Link>
                    <span aria-hidden="true">/</span>
                  </>
                )}
                {caseHeader && (
                  <>
                    <Link to={detail}>
                      {caseHeader.patient.name} · {caseListName(caseHeader)}
                    </Link>
                    <span aria-hidden="true">/</span>
                  </>
                )}
              </>
            )}
            {review && (documentName || sourceWork?.kind === 'saved') && (
              <>
                <Link to={review}>
                  {documentName || (sourceWork?.kind === 'saved' && sourceWork.baseline.name)}
                </Link>
                <span aria-hidden="true">/</span>
              </>
            )}
            <span>{target.kind === 'new' ? '새 문서 작성' : '값 다시 반영'}</span>
          </nav>
          <h1 className="t-card-title" data-page-title tabIndex={-1}>
            {target.kind === 'new' ? '새 문서 작성' : '보관 문서 수정'}
          </h1>
          {!deleted &&
            (target.kind === 'new' ? (
              <Steps
                label="작성 단계"
                items={[
                  {
                    label: '양식 묶음 선택',
                    state: 'done',
                    link: (
                      <Link to={detail + '/new'} state={{ formIds: target.formIds }}>
                        양식 묶음 선택
                      </Link>
                    ),
                  },
                  { label: '값 확인·입력', state: 'current' },
                  { label: '미리보기와 저장', state: 'todo' },
                ]}
              />
            ) : (
              documentName && (
                <span className="field-help">
                  {documentName} · 만들 때의 항목과 칸 연결을 그대로 씁니다.
                </span>
              )
            ))}
        </div>
      </header>
      <Page>
        {deleted ? (
          <Notice
            ref={notice}
            tone="error"
            actions={
              <Link className="btn btn-secondary btn-sm" to="/patients">
                환자 찾기로
              </Link>
            }
          >
            {text.caseDeleted}
          </Notice>
        ) : caseHeader ? (
          target.kind === 'new' ? (
            <StartDocumentJob
              caseId={caseId}
              formIds={target.formIds}
              onFailure={handleReadFailure}
              resumeWorkId={target.resumeWorkId}
            />
          ) : (
            <RefillValues
              caseId={caseId}
              documentId={target.documentId}
              onFailure={handleReadFailure}
              onName={setDocumentName}
              review={review}
              reviewWorkId={review && sourceWork ? sourceWork.id : undefined}
              resume={Boolean(review && target.resumeWorkId === sourceWork?.id)}
            />
          )
        ) : header.isError ? (
          <LoadFailure error={header.error} retry={() => void header.refetch()} />
        ) : (
          <Notice tone="neutral">{text.loading}</Notice>
        )}
      </Page>
    </div>
  );
}

function LoadFailure({ error, retry }: { error: unknown; retry?: (() => void) | undefined }) {
  const notice = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => notice.current?.focus(), [error]);
  const apiError = error instanceof ApiError ? error : undefined;
  const message = apiError?.code === 'JOB_ENDED' ? text.jobEnded : text.loadFailed;
  return (
    <Notice
      ref={notice}
      tone="error"
      actions={
        retry && (
          <Button size="sm" onClick={retry}>
            다시 불러오기
          </Button>
        )
      }
    >
      {withInquiry(message, apiError?.traceId)}
    </Notice>
  );
}

function StartDocumentJob({
  caseId,
  formIds,
  onFailure,
  resumeWorkId,
}: {
  caseId: string;
  formIds: string[];
  onFailure: ReadFailure;
  resumeWorkId?: string | undefined;
}) {
  const runtime = useAppRuntime();
  const [resumedJob] = useState(() => {
    const work = resumeWorkId && runtime.workSession.getNew(resumeWorkId);
    if (work && work.caseId === caseId && runtime.workSession.readValueStep(work.id))
      return work.id;
    return '';
  });
  const [jobId, setJobId] = useState(resumedJob);
  const [input] = useState(() => ({ id: crypto.randomUUID(), formIds }));
  const api = documentsApi(runtime.api);
  async function handleFailure(error: unknown, isCurrent: () => boolean) {
    if (!isCurrent()) return;
    if (error instanceof ApiError && error.code === 'FORM_UNAVAILABLE') return;
    await onFailure(error);
  }
  const flow = useSaveUnit(
    {
      id: 'start-document-job:' + caseId,
      scope: 'business',
      action: '등록',
      kicker: '문서 작업 시작',
      guardDraft: false,
    },
    {
      initial: { value: input, version: 0 },
      normalize: (value) => value,
      send: async ({ input: body, requestId, isCurrent }) => {
        try {
          return await api.startJob(caseId, body, { requestId, isCurrent });
        } catch (error) {
          await handleFailure(error, isCurrent);
          throw error;
        }
      },
      accept: (raw, value) => {
        setJobId(parseDocumentJobStarted(raw).id);
        return { value, version: 0 };
      },
      check: async (requestId, isCurrent) => {
        const result = await runtime.api.checkRequest(requestId, isCurrent);
        if (result.status === 'done' && result.resultStatus >= 400)
          await handleFailure(parseApiError(result.result, result.resultStatus), isCurrent);
        return result;
      },
      readLatest: () => Promise.reject(new Error('C16에는 버전이 없습니다.')),
      invalidate: () => undefined,
    },
  );
  const start = useEffectEvent(() => void flow.save());
  useEffect(() => {
    if (resumedJob) return;
    // 개발 모드의 첫 번째 설치와 정리가 끝난 뒤 한 번 시작합니다.
    const timer = window.setTimeout(() => start(), 0);
    return () => window.clearTimeout(timer);
  }, [resumedJob]);
  const job = useQuery({
    queryKey: ['document-job', jobId],
    enabled: Boolean(jobId),
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      try {
        return await api.readJob(jobId, { signal });
      } catch (error) {
        await onFailure(error, signal);
        throw error;
      }
    },
  });
  if (job.data)
    return (
      <NewValues
        caseId={caseId}
        jobId={jobId}
        source={job.data}
        onFailure={onFailure}
        resume={Boolean(resumedJob)}
      />
    );
  if (job.isError)
    return (
      <LoadFailure
        error={job.error}
        retry={
          job.error instanceof ApiError && job.error.code === 'JOB_ENDED'
            ? undefined
            : () => void job.refetch()
        }
      />
    );
  // 저장 등록이 실패로 바뀐 뒤 이동해야 미저장 이동 가드가 이 복귀를 막지 않습니다.
  if (flow.state.kind === 'failed' && flow.state.error.code === 'FORM_UNAVAILABLE') {
    return (
      <Navigate
        replace
        to={caseDetailPath(caseId, 'documents') + '/new'}
        state={{ formIds, unavailableFormIds: ids(flow.state.error.details['formIds']) }}
      />
    );
  }
  if (flow.state.kind === 'failed' || flow.state.kind === 'invalid')
    return <LoadFailure error={flow.state.error} retry={() => void flow.save()} />;
  if (flow.state.kind === 'unknown')
    return (
      <Notice
        tone="warning"
        actions={
          <Button size="sm" onClick={() => void flow.checkNow()}>
            다시 확인
          </Button>
        }
      >
        {withInquiry(text.startUnknown, flow.inquiryId)}
      </Notice>
    );
  return (
    <Notice tone="neutral">
      {flow.state.kind === 'checking' ? text.startChecking : text.loading}
    </Notice>
  );
}
