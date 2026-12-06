import { countChars, hasControlChars } from '@wccm/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router';
import {
  caseDetailPath,
  casesApi,
  caseStaffKey,
  diagnosisCategoriesKey,
  type CaseSearchInput,
  type CaseSearchResult,
} from '../../api/cases';
import { ApiError, record } from '../../api/client';
import { caseListMessages as text, withInquiry } from '../../api/messages';
import { useAppRuntime, useAppSnapshot } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { DataTable, Pager, TableLink, TableState } from '../../components/DataTable';
import { Highlight } from '../../components/Highlight';
import { Notice } from '../../components/Notice';
import { Page } from '../../components/Page';
import { Field, TextInput } from '../../components/TextInput';
import { caseListName, casePageText, CaseStatus } from '../../features/cases/CaseListDisplay';
import { useCaseSearchReturn, useReturnFocus } from '../../features/cases/useCaseListReturn';
import './case-search.css';

const initial: CaseSearchInput = {
  patientName: '',
  diagnosisText: '',
  category: null,
  assignee: 'all',
  status: 'all',
  sort: 'created_desc',
  page: 1,
};
const labels = {
  patientName: '환자 이름',
  diagnosisText: '병명·부위',
  category: '분류',
  assignee: '담당자',
  status: '상태',
  sort: '정렬',
} as const;
const sortLabels = {
  created_desc: '등록일 최신순',
  created_asc: '등록일 오래된순',
  patient_name: '환자 이름순',
};
const statusLabels = { all: '전체 상태', in_progress: '진행 중', completed: '완료' };
const categoryKey = (category: CaseSearchInput['category']) =>
  category ? [category.major, category.sub].filter(Boolean).join('/') : '';

type Filter = keyof typeof labels;
type FieldErrors = Partial<Record<Filter, string>>;
const filters = Object.keys(labels) as Filter[];

function traceOf(error: unknown) {
  return error instanceof ApiError ? error.traceId : undefined;
}

function fieldErrors(error: unknown): FieldErrors {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return {};
  const fields = error.details['fields'];
  if (!Array.isArray(fields)) return {};
  const result: FieldErrors = {};
  for (const item of fields) {
    const { field, reason } = record(item);
    if (field === 'patientName' || field === 'diagnosisText') {
      result[field] =
        reason === 'too_long'
          ? field === 'patientName'
            ? text.patientNameTooLong
            : text.diagnosisTextTooLong
          : text.invalidChar;
    } else if (field === 'category' || field === 'category.major' || field === 'category.sub') {
      result.category = text.categoryInvalid;
    } else if (field === 'assignee') {
      result.assignee = text.assigneeInvalid;
    }
  }
  return result;
}

export function CaseSearchPage() {
  return <CaseSearch key={useLocation().key} />;
}

function CaseSearch() {
  const location = useLocation();
  const runtime = useAppRuntime();
  const { account } = useAppSnapshot();
  const returning = useCaseSearchReturn();
  const [draft, setDraft] = useState(() => returning.point?.input ?? initial);
  const [request, setRequest] = useState(() => ({ input: draft, sequence: 0 }));
  const [errors, setErrors] = useState<FieldErrors>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const resultFocus = useRef(false);
  const changedId = useId();
  const api = casesApi(runtime.api);
  const staff = useQuery({
    queryKey: caseStaffKey,
    queryFn: ({ signal }) => api.staff(signal),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const categories = useQuery({
    queryKey: diagnosisCategoriesKey,
    queryFn: ({ signal }) => api.categories(signal),
    staleTime: Infinity,
  });
  const search = useQuery({
    queryKey: ['case-search', location.key, request.sequence],
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const input = request.input;
      const response = await api.search(input, signal);
      const lastPage = Math.max(1, Math.ceil(response.total / response.pageSize));
      if (input.page > lastPage) {
        const clamped = { ...input, page: lastPage };
        return { response: await api.search(clamped, signal), input: clamped };
      }
      return { response, input };
    },
  });
  const { isFetching: busy, data } = search;
  const response = !search.isError ? data?.response : undefined;
  const applied = data?.input ?? request.input;
  const serverErrors = search.isError && !busy ? fieldErrors(search.error) : {};
  const failedField = filters.find((key) => serverErrors[key]);
  const changed = filters.filter((key) => {
    if (key === 'category') return categoryKey(draft.category) !== categoryKey(applied.category);
    return draft[key].trim() !== applied[key];
  });
  const options = (categories.data ?? []).flatMap(({ code, label, subs }) => [
    { category: { major: code, sub: null }, label: subs.length ? label + ' 전체' : label },
    ...subs.map((sub) => ({
      category: { major: code, sub: sub.code },
      label: label + ' › ' + sub.label,
    })),
  ]);
  const me = account?.loginName ?? account?.name ?? '';
  const assignees = (staff.data ?? []).filter((person) => person.id !== account?.id);
  const assigneeLabel = (id: string) => {
    const person = assignees.find((entry) => entry.id === id);
    return person ? person.name + (person.suspended ? ' (사용 중지)' : '') : '';
  };
  const appliedCategoryLabel = options.find(
    (option) => categoryKey(option.category) === categoryKey(applied.category),
  )?.label;
  const conditions = [
    applied.patientName && `이름 ‘${applied.patientName}’`,
    applied.diagnosisText && `병명·부위 ‘${applied.diagnosisText}’`,
    applied.category && appliedCategoryLabel && '분류 ' + appliedCategoryLabel,
    applied.assignee === 'me' && `담당자 나(${me})`,
    assigneeLabel(applied.assignee) && `담당자 ${assigneeLabel(applied.assignee)}`,
    applied.status !== 'all' && `상태 ${statusLabels[applied.status]}`,
  ].filter(Boolean);
  const filtered = !!(
    applied.patientName ||
    applied.diagnosisText ||
    applied.category ||
    applied.assignee !== 'all' ||
    applied.status !== 'all'
  );
  const showEmpty = !busy && response?.total === 0;
  const showClear =
    !showEmpty &&
    filters.some((key) => draft[key] !== initial[key] || applied[key] !== initial[key]);

  useLayoutEffect(() => {
    if (!returning.point) inputRef.current?.focus();
  }, [returning.point]);
  useReturnFocus(returning, !busy && (search.isSuccess || search.isError), inputRef);
  useLayoutEffect(() => {
    if (busy) return;
    if (failedField)
      formRef.current?.querySelector<HTMLElement>(`[name="${failedField}"]`)?.focus();
    else if (resultFocus.current) titleRef.current?.focus();
    resultFocus.current = false;
  }, [busy, failedField]);

  function edit<Key extends Filter>(key: Key, value: CaseSearchInput[Key]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: '' }));
  }
  function run(input: CaseSearchInput) {
    resultFocus.current = true;
    setRequest(({ sequence }) => ({ input, sequence: sequence + 1 }));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const next: FieldErrors = {};
    for (const key of ['patientName', 'diagnosisText'] as const) {
      const value = draft[key];
      if (hasControlChars(value)) next[key] = text.invalidChar;
      else if (countChars(value) > (key === 'patientName' ? 100 : 50)) {
        next[key] = key === 'patientName' ? text.patientNameTooLong : text.diagnosisTextTooLong;
      }
    }
    setErrors(next);
    const bad = filters.find((key) => next[key]);
    if (bad) {
      formRef.current?.querySelector<HTMLElement>(`[name="${bad}"]`)?.focus();
      return;
    }
    run({
      ...draft,
      patientName: draft.patientName.trim(),
      diagnosisText: draft.diagnosisText.trim(),
      page: 1,
    });
  }
  function clear() {
    setDraft(initial);
    setErrors({});
    run(initial);
  }
  async function retrySearch() {
    const result = await search.refetch();
    if (result.isSuccess) titleRef.current?.focus();
  }
  async function retryOptions() {
    const results = await Promise.all([
      staff.isError && staff.refetch(),
      categories.isError && categories.refetch(),
    ]);
    if (results.every((result) => !result || result.isSuccess)) titleRef.current?.focus();
  }
  const changedText = changed.map((key) => labels[key]).join(', ');
  const chip = (key: Filter) =>
    !busy && changed.includes(key) ? (
      <span className="status status-warning case-search-changed" aria-hidden="true">
        바뀜
      </span>
    ) : null;
  const errorFor = (key: Filter) => errors[key] ?? serverErrors[key];
  const searchError = search.isError && !busy && !failedField;
  const optionError = staff.isError || categories.isError;
  const current = response?.page ?? 1;

  return (
    <div className="case-search-page">
      <header className="page-header case-search-head">
        <div className="page-header-inner">
          <h1 className="t-card-title" data-page-title tabIndex={-1}>
            사건 검색
          </h1>
          <form
            className="case-search-form"
            role="search"
            ref={formRef}
            onSubmit={submit}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && event.target instanceof HTMLSelectElement) submit(event);
            }}
          >
            <TextInput
              ref={inputRef}
              name="patientName"
              label={labels.patientName}
              labelEnd={chip('patientName')}
              value={draft.patientName}
              placeholder="이름 일부"
              error={errorFor('patientName')}
              onChange={(event) => edit('patientName', event.target.value)}
            />
            <TextInput
              name="diagnosisText"
              label={labels.diagnosisText}
              labelEnd={chip('diagnosisText')}
              value={draft.diagnosisText}
              placeholder="글자 일부, 띄어쓰기 무시"
              error={errorFor('diagnosisText')}
              onChange={(event) => edit('diagnosisText', event.target.value)}
            />
            <Field label={labels.category} labelEnd={chip('category')} error={errorFor('category')}>
              {(control) => (
                <select
                  {...control}
                  className="select"
                  name="category"
                  value={categoryKey(draft.category)}
                  onChange={(event) =>
                    edit(
                      'category',
                      options.find((option) => categoryKey(option.category) === event.target.value)
                        ?.category ?? null,
                    )
                  }
                >
                  <option value="">전체 분류</option>
                  {draft.category &&
                    !options.some(
                      (option) => categoryKey(option.category) === categoryKey(draft.category),
                    ) && (
                      <option value={categoryKey(draft.category)}>
                        {categoryKey(draft.category)}
                      </option>
                    )}
                  {options.map((option) => (
                    <option key={categoryKey(option.category)} value={categoryKey(option.category)}>
                      {option.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={labels.assignee} labelEnd={chip('assignee')} error={errorFor('assignee')}>
              {(control) => (
                <select
                  {...control}
                  className="select"
                  name="assignee"
                  value={draft.assignee}
                  onChange={(event) => edit('assignee', event.target.value)}
                >
                  <option value="all">전체 담당자</option>
                  <option value="me">나 ({me})</option>
                  {draft.assignee !== 'all' &&
                    draft.assignee !== 'me' &&
                    !assigneeLabel(draft.assignee) && <option value={draft.assignee} hidden />}
                  {assignees.map((person) => (
                    <option key={person.id} value={person.id}>
                      {assigneeLabel(person.id)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={labels.status} labelEnd={chip('status')}>
              {(control) => (
                <select
                  {...control}
                  className="select"
                  name="status"
                  value={draft.status}
                  onChange={(event) =>
                    edit('status', event.target.value as CaseSearchInput['status'])
                  }
                >
                  {Object.entries(statusLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label={labels.sort} labelEnd={chip('sort')}>
              {(control) => (
                <select
                  {...control}
                  className="select"
                  name="sort"
                  value={draft.sort}
                  onChange={(event) => edit('sort', event.target.value as CaseSearchInput['sort'])}
                >
                  {Object.entries(sortLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <div className="case-search-actions">
              <Button type="submit" variant="primary" busy={busy} busyLabel="검색 중…">
                검색
              </Button>
              {showClear && (
                <Button variant="ghost" onClick={clear}>
                  조건 초기화
                </Button>
              )}
            </div>
          </form>
          {optionError && (
            <Notice
              tone="error"
              actions={
                <Button
                  size="sm"
                  blocked={staff.isFetching || categories.isFetching}
                  onClick={() => void retryOptions()}
                >
                  다시 불러오기
                </Button>
              }
            >
              {withInquiry(text.readFailed, traceOf(staff.error ?? categories.error))}
            </Notice>
          )}
        </div>
      </header>
      <Page>
        <DataTable
          title={
            response ? `${filtered ? '검색 결과' : '전체 사건'} ${response.total}건` : '검색 결과'
          }
          titleRef={titleRef}
          className="case-search-results"
          busy={busy}
          status={
            busy
              ? response
                ? '검색 중입니다… 아래는 이전 결과입니다.'
                : '검색 중…'
              : response
                ? `${response.total}건`
                : ''
          }
          meta={
            <>
              {conditions.length ? '적용한 조건: ' + conditions.join(', ') : '조건 없음'} ·{' '}
              {sortLabels[applied.sort]}
              {!busy && changed.length > 0 && (
                <span id={changedId} className="case-search-pending" role="status">
                  <span className="status status-warning">반영 전</span> 바꾼 조건: {changedText} —
                  검색이나 Enter로 반영
                </span>
              )}
            </>
          }
        >
          {searchError && (
            <TableState role="alert">
              <span className="field-error">
                {withInquiry(text.searchFailed, traceOf(search.error))}
              </span>
              <Button size="sm" onClick={() => void retrySearch()}>
                다시 불러오기
              </Button>
            </TableState>
          )}
          {showEmpty && (
            <TableState>
              <span className="t-body">조건에 맞는 사건이 없습니다</span>
              <span>이름이나 병명을 줄여 다시 찾거나 조건을 초기화하세요.</span>
              <Button size="sm" onClick={clear}>
                조건 초기화
              </Button>
            </TableState>
          )}
          {response && response.total > 0 && (
            <>
              <div
                role="table"
                className={busy ? 'case-search-grid is-stale' : 'case-search-grid'}
                aria-label={`사건 검색 결과. ${sortLabels[applied.sort]}.`}
                aria-describedby={!busy && changed.length ? changedId : undefined}
              >
                <div className="case-search-row grid-head" role="row">
                  <span
                    role="columnheader"
                    aria-sort={applied.sort === 'patient_name' ? 'ascending' : undefined}
                  >
                    환자 이름
                  </span>
                  <span role="columnheader">사건 이름</span>
                  <span role="columnheader">병명·부위</span>
                  <span role="columnheader">현재 담당자</span>
                  <span role="columnheader">상태</span>
                  <span
                    role="columnheader"
                    className="is-num"
                    aria-sort={
                      applied.sort === 'patient_name'
                        ? undefined
                        : applied.sort === 'created_asc'
                          ? 'ascending'
                          : 'descending'
                    }
                  >
                    등록일
                  </span>
                </div>
                {response.items.map((row) => {
                  const opened = request.sequence === 0 && returning.point?.openedId === row.id;
                  return (
                    <div
                      className={opened ? 'case-search-row is-selected' : 'case-search-row'}
                      role="row"
                      key={row.id}
                    >
                      <span role="cell" className="cell-strong">
                        <Highlight text={row.patient.name} query={applied.patientName} />
                      </span>
                      <span role="cell">
                        <TableLink
                          to={caseDetailPath(row.id)}
                          state={returning.detailState}
                          disabled={busy}
                          ref={opened ? returning.row : undefined}
                          onClick={(event) => returning.remember(event, applied, row.id)}
                          aria-label={opened ? `${caseListName(row)}, 방금 연 사건` : undefined}
                        >
                          {caseListName(row)}
                        </TableLink>
                      </span>
                      <div role="cell" className="cell-muted">
                        <Diagnoses
                          rows={row.diagnoses}
                          query={applied.diagnosisText}
                          caseName={caseListName(row)}
                        />
                      </div>
                      <span role="cell">
                        {row.assignee.name}
                        {row.assignee.suspended && ' (사용 중지)'}
                      </span>
                      <span role="cell">
                        <CaseStatus completed={row.status === 'completed'} />
                      </span>
                      <span role="cell" className="is-num">
                        {row.createdDate}
                      </span>
                    </div>
                  );
                })}
              </div>
              <Pager
                {...response}
                busy={busy}
                info={casePageText(response)}
                onPrev={() => run({ ...applied, page: current - 1 })}
                onNext={() => run({ ...applied, page: current + 1 })}
              />
            </>
          )}
        </DataTable>
      </Page>
    </div>
  );
}

function Diagnoses({
  rows,
  query,
  caseName,
}: {
  rows: CaseSearchResult['items'][number]['diagnoses'];
  query: string;
  caseName: string;
}) {
  const [first, ...extra] = rows;
  if (!first) return <>—</>;
  return (
    <>
      <Highlight text={first.text || '—'} query={first.matched ? query : ''} />
      {extra.length > 0 && (
        <details className="case-search-diagnoses">
          <summary aria-label={`외 ${extra.length}개 보기: ${caseName}의 다른 병명·부위`}>
            외 {extra.length}개 보기
          </summary>
          <ul>
            {extra.map((row, index) => (
              <li key={index}>
                <Highlight text={row.text || '—'} query={row.matched ? query : ''} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
