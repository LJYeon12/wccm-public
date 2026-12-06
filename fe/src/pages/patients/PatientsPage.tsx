// S-20 환자 찾기(IA S-20, FS-03-01, API B3, S20 시안).
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import { formatPhoneForDisplay } from '@wccm/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { ApiError, record } from '../../api/client';
import { errorMessage, patientMessages, withInquiry } from '../../api/messages';
import {
  patientsApi,
  patientSearchQueryKey,
  type PatientSearchMatchKind,
  type PatientSearchResponse,
} from '../../api/patients';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { DataTable, Pager, TableLink, TableState } from '../../components/DataTable';
import { Highlight } from '../../components/Highlight';
import { Page } from '../../components/Page';
import { Field } from '../../components/TextInput';
import {
  getPatientSearchStore,
  parsePatientSearchQuery,
  type PatientSearchStore,
} from '../../features/patients/searchState';
import './patients.css';

interface SubmittedSearch {
  query: string;
  page: number;
  seq: number;
}

interface PatientSearchResult {
  response: PatientSearchResponse;
  executedQuery: string;
}

function extractServerQueryError(error: unknown): string {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return '';
  const fields = error.details['fields'];
  if (!Array.isArray(fields)) return '';
  for (const item of fields) {
    const entry = record(item);
    if (entry['field'] !== 'query') continue;
    switch (entry['reason']) {
      case 'required':
        return patientMessages.queryRequired;
      case 'digits_length':
        return patientMessages.queryDigitsLength;
      case 'too_long':
        return patientMessages.queryTooLong;
      case 'invalid_char':
        return patientMessages.queryInvalidChar;
      default:
        return errorMessage('VALIDATION_FAILED');
    }
  }
  return '';
}

function emptyResultMessage(query: string, matchKind: PatientSearchMatchKind): string {
  const key = query.replace(/[\s-]/gu, '');
  if (matchKind === 'phone_last4') return `연락처가 ${key}(으)로 끝나는 환자가 없습니다.`;
  if (matchKind === 'birth6') return `생년월일이 ${key}인 환자가 없습니다.`;
  return `"${query}"이(가) 이름에 들어간 환자가 없습니다.`;
}

export function PatientsPage() {
  const runtime = useAppRuntime();
  const location = useLocation();
  const store = getPatientSearchStore(runtime);
  const resetEpoch = useSyncExternalStore(store.subscribe, store.getEpoch);
  const needsReset = store.shouldReset(location.key, location.state as unknown);

  useEffect(() => {
    store.applyResetIfNeeded(location.key, location.state as unknown);
  }, [location.key, location.state, store]);

  if (needsReset) return null;

  return <PatientsContent key={resetEpoch} store={store} />;
}

function PatientsContent({ store }: { store: PatientSearchStore }) {
  const runtime = useAppRuntime();

  const [initialState] = useState(() => store.get());

  const [input, setInput] = useState(() => initialState?.query ?? '');
  const [clientErr, setClientErr] = useState('');
  const [hideServerErr, setHideServerErr] = useState(false);
  const [submitted, setSubmitted] = useState<SubmittedSearch | null>(() =>
    initialState ? { query: initialState.query, page: initialState.page, seq: 1 } : null,
  );
  const [seenId, setSeenId] = useState(() => initialState?.openedId ?? '');

  const inputRef = useRef<HTMLInputElement>(null);
  const seenLinkRef = useRef<HTMLAnchorElement>(null);
  const pendingFocusSeenRef = useRef(Boolean(initialState?.openedId));

  const query = useQuery<PatientSearchResult>({
    queryKey: submitted
      ? patientSearchQueryKey(submitted.query, submitted.page, submitted.seq)
      : (['patient-search', 'idle'] as const),
    enabled: submitted !== null,
    gcTime: 0,
    refetchOnMount: 'always',
    placeholderData: (prev) => (submitted !== null ? prev : undefined),
    queryFn: async ({ signal }) => {
      const req = submitted!;
      const api = patientsApi(runtime.api);
      const res = await api.search({ query: req.query, page: req.page }, signal);
      // API 03 2절: 상세에서 돌아온 사이 자료가 줄어 빈 페이지를 받으면 실제 마지막 페이지를 다시 부릅니다.
      const lastPage = Math.max(1, Math.ceil(res.total / res.pageSize));
      if (res.total > 0 && res.items.length === 0 && req.page > lastPage) {
        store.save({ query: req.query, page: lastPage, openedId: '' });
        const clamped = await api.search({ query: req.query, page: lastPage }, signal);
        return { response: clamped, executedQuery: req.query };
      }
      return { response: res, executedQuery: req.query };
    },
  });

  const activeResult = submitted !== null ? query.data : undefined;
  const activeData = activeResult?.response;
  const serverFieldError =
    submitted !== null && query.isError && !query.isFetching && !hideServerErr
      ? extractServerQueryError(query.error)
      : '';
  const fieldError = clientErr || serverFieldError;
  const showTableError =
    submitted !== null &&
    query.isError &&
    !query.isFetching &&
    !extractServerQueryError(query.error);

  // I-4: 처음 들어오면 검색 입력 칸에 초점을 둡니다.
  useLayoutEffect(() => {
    if (!pendingFocusSeenRef.current) {
      inputRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (serverFieldError) {
      inputRef.current?.focus();
    }
  }, [serverFieldError]);

  // I-4: 상세에서 돌아왔으면 방금 연 환자 행으로 초점을 옮깁니다(목록에서 사라졌으면 검색 칸으로).
  useLayoutEffect(() => {
    if (!pendingFocusSeenRef.current || query.isFetching) return;
    if (query.isError) {
      pendingFocusSeenRef.current = false;
      return;
    }
    if (!activeData) return;
    if (seenLinkRef.current) {
      seenLinkRef.current.focus();
      seenLinkRef.current.scrollIntoView?.({ block: 'center' });
    } else {
      inputRef.current?.focus();
    }
    pendingFocusSeenRef.current = false;
  }, [query.isFetching, query.isError, activeData]);

  const busy = submitted !== null && query.isFetching;
  const ranOk = Boolean(activeData) && !showTableError && !serverFieldError;
  const hasPrevResults = Boolean(activeData);

  // R2: 재검색 중에도 표 제목과 강조는 마지막으로 성공한 검색어(activeResult.executedQuery)로 계산합니다.
  const runQuery = activeResult?.executedQuery ?? '';
  const displayPage = activeData ? activeData.page : (submitted?.page ?? 1);
  const total = activeData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));
  const emptyText = activeData ? emptyResultMessage(runQuery, activeData.matchKind) : '';

  const statusText = busy
    ? hasPrevResults
      ? patientMessages.searchLoadingStale
      : patientMessages.searchLoading
    : !ranOk
      ? ''
      : total > 0
        ? `검색 결과 ${total}명${totalPages > 1 ? `, ${displayPage} / ${totalPages} 페이지` : ''}`
        : `검색 결과 없음. ${emptyText}`;

  const tableTitle = ranOk ? `"${runQuery}" 검색 결과 ${total}명` : '검색 결과';
  const showGrid = !showTableError;
  const showBefore = !hasPrevResults && !showTableError;
  const showHead = hasPrevResults || showTableError;
  const showEmpty = ranOk && !busy && total === 0;
  const showPager = ranOk && total > 0;

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const parsed = parsePatientSearchQuery(input);
    if (!parsed.ok) {
      setClientErr(parsed.message);
      inputRef.current?.focus();
      return;
    }
    setClientErr('');
    setHideServerErr(false);
    setSeenId('');
    pendingFocusSeenRef.current = false;
    store.save({ query: parsed.query, page: 1, openedId: '' });
    setSubmitted((prev) => ({
      query: parsed.query,
      page: 1,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }

  function changePage(nextPage: number) {
    if (!submitted || busy) return;
    setSeenId('');
    pendingFocusSeenRef.current = false;
    store.save({ query: submitted.query, page: nextPage, openedId: '' });
    setSubmitted((prev) => (prev ? { ...prev, page: nextPage } : prev));
  }

  const numericKey = runQuery ? runQuery.replace(/[\s-]/gu, '') : '';

  return (
    <div className="patient-page-root">
      <header className="page-header find-header">
        <div className="page-header-inner">
          <div className="page-header-main">
            <h1 className="t-card-title" tabIndex={-1} data-page-title="">
              환자 찾기
            </h1>
          </div>
          <div className="find-row">
            <form role="search" className="search-single" noValidate onSubmit={submitSearch}>
              <Field
                label="이름·연락처·생년월일"
                help={patientMessages.searchHelp}
                error={fieldError || undefined}
              >
                {(control) => (
                  <div className="input-group">
                    <input
                      {...control}
                      ref={inputRef}
                      type="text"
                      className="input"
                      value={input}
                      onChange={(event) => {
                        setInput(event.target.value);
                        setClientErr('');
                        setHideServerErr(true);
                      }}
                      placeholder="이름 일부, 연락처 뒤 4자리, 생년월일 6자리"
                    />
                    <Button variant="primary" type="submit" busy={busy} busyLabel="검색 중…">
                      검색
                    </Button>
                  </div>
                )}
              </Field>
            </form>
            <Link className="btn btn-secondary find-new" to="/patients/new">
              + 새 환자 등록
            </Link>
          </div>
        </div>
      </header>

      <Page>
        <div className="find-page">
          <DataTable
            title={tableTitle}
            meta="이름순"
            status={statusText}
            busy={busy}
            footer={
              showPager && (
                <Pager
                  page={displayPage}
                  pageSize={20}
                  total={total}
                  busy={busy}
                  onPrev={() => changePage(Math.max(1, displayPage - 1))}
                  onNext={() => changePage(Math.min(totalPages, displayPage + 1))}
                />
              )
            }
          >
            {showTableError && (
              <TableState role="alert">
                <span className="field-error">
                  {withInquiry(
                    patientMessages.searchError,
                    query.error instanceof ApiError ? query.error.traceId : '',
                  )}
                </span>
                <Button size="sm" onClick={() => void query.refetch()}>
                  다시 불러오기
                </Button>
              </TableState>
            )}
            {showGrid && (
              <div
                className={busy && hasPrevResults ? 'grid-body is-stale' : 'grid-body'}
                role="table"
                aria-label="환자 검색 결과. 이름순."
              >
                {showHead && (
                  <div className="grid-row grid-head find-cols" role="row">
                    <span role="columnheader">이름</span>
                    <span role="columnheader">연락처</span>
                    <span role="columnheader">주민번호</span>
                    <span role="columnheader" className="is-num">
                      진행 중 사건
                    </span>
                    <span role="columnheader" className="is-num">
                      최근 사건
                    </span>
                  </div>
                )}
                {showBefore && (
                  <div role="row" className="before-state">
                    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                      <path d="M6.5 1a5.5 5.5 0 0 1 4.38 8.82l3.65 3.65-1.06 1.06-3.65-3.65A5.5 5.5 0 1 1 6.5 1zm0 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />
                    </svg>
                    <span role="cell">{patientMessages.searchBefore}</span>
                  </div>
                )}
                {showEmpty && (
                  <div role="row">
                    <div role="cell" className="table-state">
                      <span className="t-body">{emptyText}</span>
                      <span>{patientMessages.searchEmptyHelp}</span>
                      <Link className="btn btn-secondary btn-sm" to="/patients/new">
                        새 환자 등록
                      </Link>
                    </div>
                  </div>
                )}
                {activeData?.items.map((row) => {
                  const isSeen = !busy && Boolean(seenId) && row.id === seenId;
                  const displayPhone = formatPhoneForDisplay(row.phone);
                  const caseAria = row.latestCaseDate
                    ? `, 최근 사건 ${row.latestCaseDate}`
                    : ', 사건 없음';
                  const aria =
                    (isSeen ? '방금 연 환자. ' : '') +
                    `${row.name}, ${displayPhone}, 진행 중 사건 ${row.inProgressCaseCount}건${caseAria} 환자 상세 열기`;

                  return (
                    <div
                      key={row.id}
                      className={isSeen ? 'grid-row find-cols is-selected' : 'grid-row find-cols'}
                      role="row"
                    >
                      <span role="cell" className="cell-wrap">
                        <TableLink
                          ref={isSeen ? seenLinkRef : undefined}
                          to={`/patients/${row.id}`}
                          aria-label={aria}
                          disabled={busy}
                          onClick={() => {
                            if (submitted) {
                              store.save({
                                query: runQuery || submitted.query,
                                page: displayPage,
                                openedId: row.id,
                              });
                            }
                          }}
                        >
                          <Highlight
                            text={row.name}
                            query={activeData.matchKind === 'name' ? runQuery : ''}
                          />
                        </TableLink>
                        {isSeen && (
                          <span className="field-help" aria-hidden="true">
                            {' '}
                            · 방금 연 환자
                          </span>
                        )}
                      </span>
                      <span role="cell" className="t-num">
                        {activeData.matchKind === 'phone_last4' ? (
                          <Highlight mode="phone_last4" text={displayPhone} query={numericKey} />
                        ) : (
                          displayPhone
                        )}
                      </span>
                      <span role="cell" className="t-num cell-muted">
                        {activeData.matchKind === 'birth6' ? (
                          <Highlight mode="birth6" text={row.rrnMasked} query={numericKey} />
                        ) : (
                          row.rrnMasked
                        )}
                      </span>
                      <span
                        role="cell"
                        className={
                          row.inProgressCaseCount > 0 ? 'is-num t-num' : 'is-num t-num cell-none'
                        }
                      >
                        {row.inProgressCaseCount > 0 ? `${row.inProgressCaseCount}건` : '없음'}
                      </span>
                      <span
                        role="cell"
                        className={row.latestCaseDate ? 'is-num t-num' : 'is-num t-num cell-none'}
                      >
                        {row.latestCaseDate ?? '사건 없음'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </DataTable>
        </div>
      </Page>
    </div>
  );
}
