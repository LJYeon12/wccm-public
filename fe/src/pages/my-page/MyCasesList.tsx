import { useQuery } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import {
  caseDetailPath,
  casesApi,
  stageNames,
  type MyCasesInput,
  type MyCasesResult,
} from '../../api/cases';
import { ApiError } from '../../api/client';
import { caseListMessages, withInquiry } from '../../api/messages';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { DataTable, Pager, TableLink } from '../../components/DataTable';
import { Notice } from '../../components/Notice';
import { caseListName, CaseStatus } from '../../features/cases/CaseListDisplay';
import { useMyCasesReturn, useReturnFocus } from '../../features/cases/useCaseListReturn';

const initial: MyCasesInput = { status: 'in_progress', sort: 'created_desc', page: 1 };
const statuses = [
  ['all', '전체'],
  ['in_progress', '진행 중'],
  ['completed', '완료'],
] as const;
const sortLabels = {
  created_desc: '등록일 최신순',
  last_changed_desc: '마지막 변경 최신순',
  created_asc: '등록일 오래된순',
};
const stages = [
  ['서류', '서류 발급'],
  ['소견서', '소견서 발급'],
  ['기타', '청구예정 기타 진행사항'],
  ['특진', '특진 날짜'],
  ['질판위', '질판위 날짜'],
  ['기타', '청구함 기타 진행사항'],
  ['요양비', '요양비 청구'],
  ['휴업', '휴업급여 청구'],
  ['장해', '장해 청구'],
  ['기타', '승인 후 기타 진행사항'],
] as const;
const startsGroup = (index: number) => index === 0 || index === 3 || index === 6;
type Item = MyCasesResult['items'][number];

export function MyCasesList() {
  return <MyCases key={useLocation().key} />;
}

function MyCases() {
  const runtime = useAppRuntime();
  const returning = useMyCasesReturn();
  const title = useRef<HTMLHeadingElement>(null);
  const sortId = useId();
  const [input, setInput] = useState(() => returning.point?.input ?? initial);
  const query = useQuery({
    queryKey: ['my-cases', useLocation().key, input],
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const api = casesApi(runtime.api);
      const response = await api.mine(input, signal);
      const lastPage = Math.max(1, Math.ceil(response.total / response.pageSize));
      return input.page > lastPage ? api.mine({ ...input, page: lastPage }, signal) : response;
    },
  });
  useReturnFocus(returning, !query.isFetching && (query.isSuccess || query.isError), title);

  const response = !query.isError ? query.data : undefined;
  const busy = query.isFetching;
  const sortedByChange = input.sort === 'last_changed_desc';
  const statusLabel = statuses.find(([value]) => value === input.status)?.[1];
  async function retry() {
    const result = await query.refetch();
    if (result.isSuccess) title.current?.focus();
  }
  function filter(status: MyCasesInput['status']) {
    setInput((previous) => ({ ...previous, status, page: 1 }));
  }
  function pageTo(page: number) {
    setInput((previous) => ({ ...previous, page }));
    title.current?.focus();
  }

  return (
    <DataTable
      title="내 담당 사건"
      titleRef={title}
      className="my-cases"
      busy={busy}
      meta={
        response && response.assignedTotal > 0 ? `${statusLabel} ${response.total}건` : undefined
      }
      actions={
        <>
          <div className="my-cases-sort">
            <label htmlFor={sortId}>정렬</label>
            <select
              id={sortId}
              className="select"
              value={input.sort}
              onChange={(event) => {
                const sort = event.target.value as MyCasesInput['sort'];
                setInput((previous) => ({ ...previous, sort, page: 1 }));
              }}
            >
              {Object.entries(sortLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="my-cases-filter" role="group" aria-label="상태 필터">
            {statuses.map(([value, label]) => (
              <Button
                size="sm"
                key={value}
                aria-pressed={input.status === value}
                onClick={() => filter(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </>
      }
    >
      {busy && <Notice tone="neutral">담당 사건을 불러오는 중입니다…</Notice>}
      {!busy && query.isError && (
        <Notice
          tone="error"
          actions={
            <Button size="sm" onClick={() => void retry()}>
              다시 불러오기
            </Button>
          }
        >
          {withInquiry(
            caseListMessages.readFailed,
            query.error instanceof ApiError ? query.error.traceId : undefined,
          )}
        </Notice>
      )}
      {!busy && response?.assignedTotal === 0 && (
        <Notice tone="neutral">
          지금 담당 중인 사건이 없습니다. 다른 사건은 상단의 환자 또는 사건 검색에서 찾을 수
          있습니다.
        </Notice>
      )}
      {!busy && response && response.assignedTotal > 0 && response.total === 0 && (
        <Notice
          tone="neutral"
          actions={
            input.status === 'all' ? undefined : (
              <>
                <Button size="sm" onClick={() => filter('all')}>
                  전체 보기
                </Button>
                {input.status === 'in_progress' ? (
                  <Button size="sm" onClick={() => filter('completed')}>
                    완료 보기
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => filter('in_progress')}>
                    진행 중 보기
                  </Button>
                )}
              </>
            )
          }
        >
          {input.status === 'in_progress'
            ? '진행 중인 담당 사건이 없습니다.'
            : input.status === 'completed'
              ? '완료된 담당 사건이 없습니다.'
              : '담당 사건이 없습니다.'}
        </Notice>
      )}
      {!busy && response && response.total > 0 && (
        <>
          <div
            className="my-cases-grid"
            role="table"
            aria-label={`내 담당 사건 목록. ${sortLabels[input.sort]}.`}
          >
            <div className="my-cases-row grid-head" role="row">
              <span role="columnheader" className="my-cases-label">
                환자 이름
              </span>
              <span role="columnheader" className="my-cases-label">
                사건 이름
              </span>
              <span role="columnheader" className="my-cases-label">
                다음 할 일
              </span>
              <span
                role="columnheader"
                className="my-cases-label"
                aria-sort={
                  sortedByChange
                    ? undefined
                    : input.sort === 'created_asc'
                      ? 'ascending'
                      : 'descending'
                }
              >
                등록일
              </span>
              <span
                role="columnheader"
                className="my-cases-label"
                aria-sort={sortedByChange ? 'descending' : undefined}
              >
                마지막 변경
              </span>
              <span
                role="columnheader"
                className="my-cases-group my-cases-group-three"
                aria-colspan={3}
              >
                청구예정
              </span>
              <span
                role="columnheader"
                className="my-cases-group my-cases-group-three"
                aria-colspan={3}
              >
                청구함
              </span>
              <span
                role="columnheader"
                className="my-cases-group my-cases-group-four"
                aria-colspan={4}
              >
                승인 후
              </span>
              {stages.map(([short, full], index) => (
                <span
                  key={full}
                  className={
                    startsGroup(index) ? 'my-cases-stage my-cases-group' : 'my-cases-stage'
                  }
                  title={full}
                >
                  {short}
                </span>
              ))}
            </div>
            {response.items.map((item) => {
              const opened = returning.point?.openedId === item.id;
              const name = caseListName(item);
              return (
                <div className="my-cases-row" role="row" key={item.id}>
                  <span role="cell" className="my-cases-clip" title={item.patient.name}>
                    {item.patient.name}
                  </span>
                  <span role="cell" className="my-cases-clip" title={name}>
                    <TableLink
                      to={caseDetailPath(item.id)}
                      state={returning.detailState}
                      ref={opened ? returning.row : undefined}
                      onClick={(event) =>
                        returning.remember(event, { ...input, page: response.page }, item.id)
                      }
                    >
                      {name}
                    </TableLink>
                  </span>
                  <span role="cell" className="my-cases-next">
                    <NextTask item={item} />
                  </span>
                  <span role="cell" className="my-cases-date">
                    {item.createdDate}
                  </span>
                  <span role="cell" className="my-cases-date">
                    {item.lastChangedDate}
                  </span>
                  {stages.map(([, name], index) => (
                    <span
                      role="cell"
                      key={name}
                      className={
                        startsGroup(index) ? 'my-cases-stage my-cases-group' : 'my-cases-stage'
                      }
                    >
                      <StageMark done={item.stagesDone[index] === true} />
                      <span className="sr-only">
                        {name} {item.stagesDone[index] ? '완료' : '미완료'}
                      </span>
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
          <Pager
            {...response}
            legend={
              <span className="field-help">
                <StageMark done /> 완료 <StageMark done={false} /> 미완료
              </span>
            }
            onPrev={() => pageTo(response.page - 1)}
            onNext={() => pageTo(response.page + 1)}
          />
        </>
      )}
    </DataTable>
  );
}

function NextTask({ item }: { item: Item }) {
  if (item.status === 'completed') return <CaseStatus completed />;
  const { nextStage, doneCount } = item.progress;
  if (!nextStage)
    return (
      <>
        <span className="sr-only">진행 중, </span>
        <span>모두 완료</span>
        <span className="field-help">완료 처리 전</span>
      </>
    );
  return (
    <>
      <span className="sr-only">진행 중, 다음 할 일 </span>
      <strong>{stageNames[nextStage]}</strong>
      <span className="field-help">
        {doneCount}/10<span className="sr-only"> 구간 완료</span>
      </span>
    </>
  );
}

function StageMark({ done }: { done: boolean }) {
  return <span className={done ? 'my-cases-mark is-done' : 'my-cases-mark'} aria-hidden="true" />;
}
