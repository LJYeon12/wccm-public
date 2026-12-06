import { useQuery } from '@tanstack/react-query';
import { countChars } from '@wccm/shared';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useAppRuntime } from '../../app/AppContext';
import { ApiError } from '../../api/client';
import {
  casesApi,
  caseStaffKey,
  diagnosisCategoriesKey,
  stageNames,
  type CaseHeader,
  type CaseStage,
  type CaseAreaTab,
  type CaseStaff,
  type DiagnosisCategory,
} from '../../api/cases';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { Field, TextInput } from '../../components/TextInput';
import { CaseAreaForm, type CaseAreaSnapshot } from './CaseAreaForm';
import { DiagnosisFields } from './DiagnosisFields';
import {
  incompleteRows,
  mapCaseFormErrors,
  normalizeCaseForm,
  rowField,
  textError,
  validateCaseForm,
  type CaseFormValue,
} from './caseForm';

type AreaProps = {
  header: CaseHeader;
  headerRevision: number;
  reopenedHere: boolean;
  tab: CaseAreaTab;
  onDeleted: () => void;
  refreshHeader: () => void;
};

export function CaseAreas({ tab, ...props }: AreaProps) {
  if (tab === 'basic') return <BasicArea {...props} />;
  if (tab === 'progress') return <ProgressArea {...props} />;
  return <DiaryArea {...props} />;
}

type Read<T> = (request: {
  signal?: AbortSignal;
  isCurrent?: () => boolean;
}) => Promise<CaseAreaSnapshot<T>>;
type SectionProps = Omit<AreaProps, 'tab'>;

function AreaLoader<T>({
  caseId,
  tab,
  read,
  onDeleted,
  children,
}: {
  caseId: string;
  tab: CaseAreaTab;
  read: Read<T>;
  onDeleted: () => void;
  children: (initial: CaseAreaSnapshot<T>) => ReactNode;
}) {
  const query = useQuery({
    queryKey: ['case-area', caseId, tab],
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      try {
        return await read({ signal });
      } catch (error) {
        if (!signal.aborted && error instanceof ApiError && error.code === 'TARGET_DELETED') {
          onDeleted();
        }
        throw error;
      }
    },
  });
  if (query.data) return children(query.data);
  if (query.isError) {
    return (
      <Notice
        tone="error"
        actions={
          <Button size="sm" onClick={() => void query.refetch()}>
            다시 불러오기
          </Button>
        }
      >
        내용을 불러오지 못했습니다. 다른 영역은 그대로 쓸 수 있습니다.
        {query.error instanceof ApiError &&
          query.error.traceId &&
          ` 문의 번호: ${query.error.traceId}`}
      </Notice>
    );
  }
  return <Notice tone="neutral">불러오는 중입니다…</Notice>;
}

function BasicArea({ header, onDeleted, refreshHeader }: SectionProps) {
  const runtime = useAppRuntime();
  const api = casesApi(runtime.api);
  const categories = useQuery({
    queryKey: diagnosisCategoriesKey,
    queryFn: ({ signal }) => api.categories(signal),
    staleTime: Infinity,
  });
  const read: Read<CaseFormValue> = async (request) => {
    const loaded = await api.basic(header.id, request);
    return {
      version: loaded.version,
      value: {
        data: { name: loaded.name, rows: loaded.diagnoses.map((row, key) => ({ ...row, key })) },
        audit: loaded,
      },
    };
  };
  function describe(value: CaseFormValue) {
    return [
      `사건 이름: ${value.name || '이름 없는 사건'}`,
      ...value.rows.map((row) => {
        const major = categories.data?.find((option) => option.code === row.major);
        const sub = major?.subs.find((option) => option.code === row.sub);
        return [major?.label ?? row.major, sub?.label ?? row.sub, row.text]
          .filter(Boolean)
          .join(' · ');
      }),
    ].join('\n');
  }
  return (
    <AreaLoader caseId={header.id} tab="basic" read={read} onDeleted={onDeleted}>
      {(initial) => (
        <CaseAreaForm
          caseId={header.id}
          tab="basic"
          initial={initial}
          read={read}
          normalize={normalizeCaseForm}
          validate={validateCaseForm}
          save={({ input, version, ...attempt }) =>
            api.saveBasic(
              header.id,
              {
                version,
                name: input.name,
                diagnoses: input.rows.map(({ major, sub, text }) => ({ major, sub, text })),
              },
              attempt,
            )
          }
          describe={describe}
          confirm={(value) => {
            const missing = incompleteRows(value);
            if (!missing.length) return undefined;
            return {
              title: '덜 입력한 병명·부위 행이 있습니다',
              items: missing.map((row) => row.label),
              button: '그대로 저장',
              ...(missing[0] ? { firstField: missing[0].firstField } : {}),
            };
          }}
          onDeleted={onDeleted}
          onSaved={refreshHeader}
        >
          {({ data, fields, locked, change }) => (
            <>
              <BasicFields
                data={data}
                fields={fields}
                locked={locked}
                change={change}
                categories={categories.data ?? []}
              />
              {categories.isError && (
                <Notice
                  tone="error"
                  actions={
                    <Button size="sm" onClick={() => void categories.refetch()}>
                      다시 불러오기
                    </Button>
                  }
                >
                  병명 분류를 불러오지 못했습니다.
                </Notice>
              )}
            </>
          )}
        </CaseAreaForm>
      )}
    </AreaLoader>
  );
}

function BasicFields({
  data,
  fields,
  locked,
  change,
  categories,
}: {
  data: CaseFormValue;
  fields: Record<string, string>;
  locked: boolean;
  change: (data: CaseFormValue, field?: string) => void;
  categories: DiagnosisCategory[];
}) {
  const region = useRef<HTMLElement>(null);
  const focusAfterRemove = useRef<string | null>(null);
  const { shown } = mapCaseFormErrors(fields, data.rows, data.rows);
  useLayoutEffect(() => {
    const field = focusAfterRemove.current;
    if (!field) return;
    focusAfterRemove.current = null;
    region.current?.querySelector<HTMLElement>(`[data-case-field="${field}"]`)?.focus();
  }, [data.rows]);
  return (
    <>
      <div className="case-detail-name">
        <TextInput
          label="사건 이름"
          readOnly={locked}
          value={data.name}
          help={'비워 두면 목록에 "이름 없는 사건 · 등록일"로 보입니다.'}
          count={`${countChars(data.name)} / 100자`}
          error={shown['name']}
          onChange={(event) => change({ ...data, name: event.target.value }, 'name')}
        />
      </div>
      <section ref={region} aria-label="병명·부위">
        <div className="case-detail-section-head">
          <h2>병명·부위</h2>
          <span className="field-help">선택 항목입니다. 추가한 순서대로 둡니다.</span>
          <Button
            variant="quiet"
            size="sm"
            data-case-field="add"
            disabled={locked}
            onClick={() => {
              const key = Math.max(-1, ...data.rows.map((row) => row.key)) + 1;
              change({ ...data, rows: [...data.rows, { key, text: '', major: null, sub: null }] });
            }}
          >
            + 행 추가
          </Button>
        </div>
        {data.rows.length > 0 ? (
          <DiagnosisFields
            rows={data.rows}
            categories={categories}
            errors={shown}
            locked={locked}
            onChange={(row, field) => {
              const index = data.rows.findIndex((other) => other.key === row.key);
              const serverField = `diagnoses[${index}].${field}`;
              change(
                { ...data, rows: data.rows.map((other) => (other.key === row.key ? row : other)) },
                fields[serverField] ? serverField : rowField(row, field),
              );
            }}
            onRemove={(index) => {
              const neighbor = data.rows[index + 1] ?? data.rows[index - 1];
              focusAfterRemove.current = neighbor ? rowField(neighbor, 'major') : 'add';
              change({ ...data, rows: data.rows.filter((_, i) => i !== index) });
            }}
          />
        ) : (
          <Notice tone="neutral">등록한 병명·부위가 없습니다. 필요하면 행 추가를 누르세요.</Notice>
        )}
      </section>
    </>
  );
}

function DiaryArea({ header, onDeleted, refreshHeader }: SectionProps) {
  const api = casesApi(useAppRuntime().api);
  const read: Read<string> = async (request) => {
    const { body, version } = await api.diary(header.id, request);
    return { value: { data: body }, version };
  };
  return (
    <AreaLoader caseId={header.id} tab="diary" read={read} onDeleted={onDeleted}>
      {(initial) => (
        <CaseAreaForm
          caseId={header.id}
          tab="diary"
          initial={initial}
          read={read}
          save={({ input, version, ...attempt }) =>
            api.saveDiary(header.id, { version, body: input }, attempt)
          }
          validate={(body) => {
            const error = textError(body, 1000, true);
            return error ? { body: error } : {};
          }}
          normalize={(body) => body.replaceAll('\r\n', '\n').trim()}
          describe={(body) => body}
          onDeleted={onDeleted}
          onSaved={refreshHeader}
        >
          {({ data, locked, change, fields }) => (
            <Field
              label="재해일지"
              error={fields['body']}
              count={`${countChars(data)} / 1000자`}
              help={
                data
                  ? '재해 경위, 날짜, 시간 등을 자유롭게 적습니다.'
                  : '아직 작성한 재해일지가 없습니다. 재해 경위, 날짜, 시간 등을 자유롭게 적습니다.'
              }
            >
              {(control) => (
                <textarea
                  {...control}
                  className="textarea case-diary"
                  rows={8}
                  value={data}
                  readOnly={locked}
                  onChange={(event) => change(event.target.value, 'body')}
                />
              )}
            </Field>
          )}
        </CaseAreaForm>
      )}
    </AreaLoader>
  );
}

const groupNames = ['청구예정', '청구함', '승인 후'] as const;
const noteLimits: Partial<Record<CaseStage['code'], number>> = {
  planned_other: 50,
  claimed_other: 50,
  approved_other: 200,
};
function progressGroup(code: CaseStage['code']) {
  if (code.startsWith('planned_')) return groupNames[0];
  if (code.startsWith('claimed_')) return groupNames[1];
  return groupNames[2];
}
function stageLabel(code: CaseStage['code']) {
  return noteLimits[code] ? stageNames[code] : `${progressGroup(code)} ${stageNames[code]}`;
}
function normalizeProgress(stages: CaseStage[]) {
  return stages.map((stage) => ({
    ...stage,
    doneDate: stage.isDone ? stage.doneDate : null,
    note: stage.note?.replaceAll('\r\n', '\n').trim() || null,
  }));
}
function isProgressDate(value: string) {
  const date = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value;
}
function validateProgress(stages: CaseStage[]) {
  const fields: Record<string, string> = {};
  stages.forEach((stage, index) => {
    const max = noteLimits[stage.code];
    const error = max && stage.note ? textError(stage.note, max, true) : undefined;
    if (error) fields[`stages[${index}].note`] = error;
    if (stage.doneDate && !isProgressDate(stage.doneDate)) {
      fields[`stages[${index}].doneDate`] = '없는 날짜입니다. YYYY-MM-DD로 입력하세요.';
    }
  });
  return fields;
}
function staffLabel(person: CaseStaff) {
  return person.name + (person.suspended ? ' (사용 중지)' : '');
}

function ProgressArea({
  header,
  headerRevision,
  reopenedHere,
  onDeleted,
  refreshHeader,
}: SectionProps) {
  const api = casesApi(useAppRuntime().api);
  const people = useQuery({
    queryKey: caseStaffKey,
    queryFn: ({ signal }) => api.staff(signal),
    gcTime: 0,
    enabled: header.status !== 'completed',
  });
  const read: Read<CaseStage[]> = async (request) => {
    const view = await api.progress(header.id, request);
    return { version: view.version, value: { data: view.stages, caseStatus: view.caseStatus } };
  };
  return (
    <AreaLoader caseId={header.id} tab="progress" read={read} onDeleted={onDeleted}>
      {(initial) => (
        <CaseAreaForm
          caseId={header.id}
          tab="progress"
          initial={initial}
          read={read}
          normalize={normalizeProgress}
          validate={validateProgress}
          reject={progressError}
          save={({ input, version, ...attempt }) =>
            api.saveProgress(
              header.id,
              {
                version,
                stages: input.map(({ code, isDone, doneDate, assignee, note }) => ({
                  code,
                  isDone,
                  doneDate,
                  assigneeId: assignee?.id ?? null,
                  note,
                })),
              },
              attempt,
            )
          }
          describe={(stages) =>
            stages
              .map((stage) =>
                [
                  stageLabel(stage.code),
                  stage.isDone ? '완료' : '미완료',
                  stage.doneDate,
                  stage.assignee ? staffLabel(stage.assignee) : '담당 없음',
                  stage.note,
                ]
                  .filter(Boolean)
                  .join(' · '),
              )
              .join('\n')
          }
          confirm={(stages) => {
            const items = stages
              .filter((stage) => stage.isDone && !stage.doneDate)
              .map((stage) => stageLabel(stage.code));
            return items.length
              ? { items, title: '완료 날짜가 비어 있습니다', button: '빈칸으로 저장' }
              : undefined;
          }}
          onDeleted={onDeleted}
          onSaved={refreshHeader}
          onCompleted={refreshHeader}
          completed={header.status === 'completed'}
          canManage={header.canManage}
          headerRevision={headerRevision}
          reopenedHere={reopenedHere}
        >
          {({ data, locked, readOnly, change, fields }) => (
            <>
              {!readOnly && (
                <p className="field-help">
                  완료를 체크하면 오늘 날짜와 사건 담당자가 들어갑니다. 바꿀 수 있습니다.
                </p>
              )}
              {!readOnly && people.isError && (
                <Notice
                  tone="error"
                  actions={<Button onClick={() => void people.refetch()}>다시 불러오기</Button>}
                >
                  구간 담당자 목록을 불러오지 못했습니다.
                </Notice>
              )}
              <ProgressFields
                stages={data}
                fields={fields}
                locked={locked}
                readOnly={readOnly}
                people={people.data ?? []}
                assignee={header.assignee}
                change={change}
              />
            </>
          )}
        </CaseAreaForm>
      )}
    </AreaLoader>
  );
}

function progressError(error: ApiError, stages: CaseStage[]) {
  const codes = error.details['stageCodes'];
  if (error.code !== 'ASSIGNEE_UNAVAILABLE' || !Array.isArray(codes)) return error;
  const fields = stages.flatMap((stage, index) =>
    codes.includes(stage.code) ? [{ field: `stages[${index}].assigneeId` }] : [],
  );
  return new ApiError(error.status, error.code, error.traceId, { ...error.details, fields });
}

function ProgressFields({
  stages,
  fields,
  locked,
  readOnly,
  people,
  assignee,
  change,
}: {
  stages: CaseStage[];
  fields: Record<string, string>;
  locked: boolean;
  readOnly: boolean;
  people: CaseStaff[];
  assignee: CaseStaff;
  change: (stages: CaseStage[], field?: string) => void;
}) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(new Date());
  const firstNotDone = stages.findIndex((stage) => !stage.isDone);
  const active = people.filter((entry) => !entry.suspended);
  function patch(index: number, updates: Partial<CaseStage>, field?: string) {
    change(
      stages.map((stage, i) => (i === index ? { ...stage, ...updates } : stage)),
      field,
    );
  }
  return (
    <div className="table-wrap">
      <table className="table case-progress-table">
        <caption className="sr-only">진행정보</caption>
        <thead>
          <tr>
            {['완료', '구간', '완료 날짜', '구간 담당자', '진행 내용·안내'].map((label) => (
              <th scope="col" key={label}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        {groupNames.map((group) => (
          <tbody key={group}>
            <tr className="case-progress-group">
              <th scope="rowgroup" colSpan={5}>
                {group}
              </th>
            </tr>
            {stages.map((stage, index) => {
              if (progressGroup(stage.code) !== group) return null;
              const label = stageLabel(stage.code);
              const name = noteLimits[stage.code] ? '기타 진행사항' : stageNames[stage.code];
              const who =
                people.find((person) => person.id === stage.assignee?.id) ?? stage.assignee;
              const dateField = `stages[${index}].doneDate`;
              const staffField = `stages[${index}].assigneeId`;
              const noteField = `stages[${index}].note`;
              const currentOnly = who && !active.some((person) => person.id === who.id);
              return (
                <tr key={stage.code}>
                  <td>
                    {readOnly ? (
                      stage.isDone ? (
                        '완료'
                      ) : (
                        '미완료'
                      )
                    ) : (
                      <input
                        type="checkbox"
                        aria-label={`${label} 완료`}
                        checked={stage.isDone}
                        disabled={locked}
                        onChange={(event) =>
                          patch(
                            index,
                            event.target.checked
                              ? {
                                  isDone: true,
                                  doneDate: today,
                                  assignee:
                                    stage.assignee ?? (assignee.suspended ? null : assignee),
                                }
                              : { isDone: false, doneDate: null },
                            dateField,
                          )
                        }
                      />
                    )}
                  </td>
                  <th scope="row">{name}</th>
                  <td>
                    {readOnly ? (
                      (stage.doneDate ?? '—')
                    ) : (
                      <Field label={`${label} 완료 날짜`} hideLabel error={fields[dateField]}>
                        {(control) => (
                          <span className="case-progress-date">
                            <input
                              {...control}
                              type="text"
                              placeholder={stage.isDone ? 'YYYY-MM-DD' : undefined}
                              className="input"
                              value={stage.doneDate ?? ''}
                              disabled={!stage.isDone}
                              readOnly={locked}
                              onChange={(event) =>
                                patch(index, { doneDate: event.target.value || null }, dateField)
                              }
                            />
                            <input
                              type="date"
                              className="case-date-picker"
                              aria-label={`${label} 달력에서 날짜 선택`}
                              value={stage.doneDate ?? ''}
                              disabled={!stage.isDone || locked}
                              onChange={(event) =>
                                patch(index, { doneDate: event.target.value || null }, dateField)
                              }
                            />
                          </span>
                        )}
                      </Field>
                    )}
                  </td>
                  <td>
                    {readOnly ? (
                      who ? (
                        staffLabel(who)
                      ) : (
                        '—'
                      )
                    ) : (
                      <Field label={`${label} 구간 담당자`} hideLabel error={fields[staffField]}>
                        {(control) => (
                          <select
                            {...control}
                            className="select"
                            value={stage.assignee?.id ?? ''}
                            disabled={locked || !people.length}
                            onChange={(event) =>
                              patch(
                                index,
                                {
                                  assignee:
                                    active.find((person) => person.id === event.target.value) ??
                                    null,
                                },
                                staffField,
                              )
                            }
                          >
                            <option value="">선택하세요</option>
                            {currentOnly && (
                              <option value={who.id} disabled>
                                {staffLabel(who)}
                              </option>
                            )}
                            {active.map((person) => (
                              <option value={person.id} key={person.id}>
                                {staffLabel(person)}
                              </option>
                            ))}
                          </select>
                        )}
                      </Field>
                    )}
                  </td>
                  <td>
                    {noteLimits[stage.code] &&
                      (readOnly ? (
                        <div>{stage.note}</div>
                      ) : (
                        <Field label={`${label} 진행 내용`} hideLabel error={fields[noteField]}>
                          {(control) => (
                            <textarea
                              {...control}
                              className="textarea"
                              rows={2}
                              value={stage.note ?? ''}
                              readOnly={locked}
                              onChange={(event) =>
                                patch(index, { note: event.target.value }, noteField)
                              }
                            />
                          )}
                        </Field>
                      ))}
                    {who?.suspended && (
                      <span className="hint-inline">
                        {who.name}은 사용 중지된 직원입니다. 기존 값은 그대로 둡니다.
                      </span>
                    )}
                    {stage.isDone && firstNotDone >= 0 && firstNotDone < index && (
                      <span className="hint-inline">앞 구간에 미완료가 있습니다.</span>
                    )}
                    {!readOnly && stage.isDone && !stage.doneDate && (
                      <span className="hint-inline">
                        완료 날짜가 비어 있습니다. 저장할 때 한 번 더 확인합니다.
                      </span>
                    )}
                    {stage.doneDate && isProgressDate(stage.doneDate) && stage.doneDate > today && (
                      <span className="hint-inline">
                        미래 날짜입니다. 이대로 저장할 수 있습니다.
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
