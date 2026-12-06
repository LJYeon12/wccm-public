import type { FormField, FormSettings } from '../../api/formSetup';
import { Button } from '../../components/Button';
import {
  fieldDescription,
  isUndecided,
  modes,
  emptyFieldMode,
  sourceGroups,
  setupControlId,
} from './setupFieldValues';

type Props = {
  data: FormSettings;
  mine: FormSettings | undefined;
  onlyOpen: boolean;
  setOnlyOpen: (value: boolean) => void;
  selected: string | undefined;
  locked: boolean;
  errors: Record<string, string>;
  onSelect: (field: FormField) => void;
  onPage: (pageNo: number) => void;
  onEdit: (field: FormField, patch: Partial<FormField>) => void;
  onRemove: (field: FormField) => void;
};

export function FieldSummaries({ data }: { data: FormSettings }) {
  if (!data.fields.length) return <p className="field-help">설정한 칸이 없습니다.</p>;
  return (
    <ol className="setup-field-summaries">
      {data.fields.map((field) => (
        <li key={field.fieldRef}>
          {field.label} · {fieldDescription(field, data.commonItems)}
        </li>
      ))}
    </ol>
  );
}

export function SetupFields({
  data,
  mine,
  onlyOpen,
  setOnlyOpen,
  selected,
  locked,
  errors,
  onSelect,
  onPage,
  onEdit,
  onRemove,
}: Props) {
  const { fields, commonItems } = data;
  const undecided = fields.filter(isUndecided);
  const visible = onlyOpen ? undecided : fields;
  const pages = new Map<number, FormField[]>();
  for (const field of visible) {
    const group = pages.get(field.pageNo);
    if (group) group.push(field);
    else pages.set(field.pageNo, [field]);
  }
  const previous = new Map(mine?.fields.map((field) => [field.fieldRef, field]));
  const numbers = new Map(fields.map(({ fieldRef }, index) => [fieldRef, index + 1]));
  return (
    <section className="setup-fields" aria-labelledby="setup-fields-title">
      <header className="setup-panel-head">
        <h2 id="setup-fields-title">칸 설정 ({fields.length}개)</h2>
        <p className="field-help">
          "값 넣기"는 환자, 사건, 공통 항목, 작성 정보에서 값을 가져옵니다. "사람이 작성"은 비워
          두고 직원이나 신청인이 씁니다.
        </p>
        {mine && (
          <aside className="setup-mine">
            <h3>내 입력 (옮길 내용, 읽기 전용)</h3>
            <p className="field-help">
              각 칸 아래 "내 입력" 줄이 충돌 전에 내가 고른 설정입니다. 필요한 칸은 직접 다시 고른
              뒤 저장하세요. 저장하지 않으면 이 내용은 남지 않습니다.
            </p>
            <details>
              <summary>내 입력 전체 목록 ({mine.fields.length}칸)</summary>
              <FieldSummaries data={mine} />
            </details>
          </aside>
        )}
      </header>
      <div className="setup-filter">
        <label className="check">
          <input
            id="setup-only-open"
            type="checkbox"
            checked={onlyOpen}
            onChange={(e) => setOnlyOpen(e.currentTarget.checked)}
          />{' '}
          아직 정하지 않은 칸만 보기
        </label>
        <span className="field-help">아직 정하지 않은 칸 {undecided.length}개</span>
      </div>
      <div className="setup-fields-scroll">
        <div className="setup-field setup-field-columns" aria-hidden="true">
          <span>칸</span>
          <span>처리</span>
          <span>값의 출처</span>
        </div>
        {!visible.length && (
          <p className="setup-empty" role="status">
            {onlyOpen
              ? '정하지 않은 칸이 없습니다. 모든 칸의 처리와 출처가 정해져 있습니다.'
              : '설정한 칸이 없습니다.'}
          </p>
        )}
        {[...pages].map(([page, rows]) => (
          <div key={page}>
            <div className="setup-page-group">
              <h3>{page}쪽</h3>
              <span className="field-help">{rows.length}개</span>
              <Button
                variant="ghost"
                size="sm"
                aria-label={page + '쪽 미리보기'}
                onClick={() => onPage(page)}
              >
                이 쪽 미리보기
              </Button>
            </div>
            {rows.map((field) => {
              const ref = field.fieldRef;
              const label = (numbers.get(ref) ?? '') + ' ' + field.label;
              const old = previous.get(ref);
              const rowErrors = Object.entries(errors).filter(([id]) =>
                id.startsWith('setup-' + ref + ':'),
              );
              function control(kind: Parameters<typeof setupControlId>[1]) {
                const id = setupControlId(ref, kind);
                return {
                  id,
                  'aria-invalid': Boolean(errors[id]) || undefined,
                  'aria-describedby': errors[id] ? id + '-error' : undefined,
                };
              }
              return (
                <div key={ref} className={'setup-field' + (selected === ref ? ' is-selected' : '')}>
                  <div className="setup-field-name">
                    <strong>{label}</strong>
                    <span className="field-help">{field.pageNo}쪽</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={'쪽에서 보기: ' + label}
                      onClick={() => onSelect(field)}
                    >
                      쪽에서 보기
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={locked}
                      aria-label={'이 칸 빼기: ' + label}
                      onClick={() => onRemove(field)}
                    >
                      이 칸 빼기
                    </Button>
                  </div>
                  <label className="setup-control">
                    <span className="sr-only">처리</span>
                    <select
                      {...control('mode')}
                      className="select"
                      value={field.mode ?? ''}
                      disabled={locked}
                      aria-label={label + ' 처리'}
                      onChange={(event) =>
                        onEdit(
                          field,
                          emptyFieldMode((event.currentTarget.value || null) as FormField['mode']),
                        )
                      }
                    >
                      <option value="">정하지 않음</option>
                      {modes.map(({ key, label: text }) => (
                        <option key={key} value={key}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="setup-field-value">
                    {field.mode === 'value' && (
                      <>
                        <label className="setup-control">
                          <span>값의 출처</span>
                          <select
                            {...control('source')}
                            className="select"
                            aria-label={label + ' 값의 출처'}
                            disabled={locked}
                            value={
                              field.sourceKey === 'common'
                                ? 'common:' + field.commonItemId
                                : (field.sourceKey ?? '')
                            }
                            onChange={(event) => {
                              const key = event.currentTarget.value;
                              onEdit(
                                field,
                                key.startsWith('common:')
                                  ? { sourceKey: 'common', commonItemId: key.slice(7) }
                                  : { sourceKey: key || null, commonItemId: null },
                              );
                            }}
                          >
                            <option value="">고르세요</option>
                            {sourceGroups.slice(0, 2).map(({ label, sources }) => (
                              <optgroup key={label} label={label}>
                                {sources.map(([key, text]) => (
                                  <option key={key} value={key}>
                                    {text}
                                  </option>
                                ))}
                              </optgroup>
                            ))}
                            <optgroup label="공통 항목">
                              {commonItems.map(({ id, name }) => (
                                <option key={id} value={'common:' + id}>
                                  공통: {name}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="작성 정보">
                              {sourceGroups[2].sources.map(([key, text]) => (
                                <option key={key} value={key}>
                                  {text}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        </label>
                        {field.sourceKey === 'common' && (
                          <div className="cell-actions">
                            <span className="field-help">공통 항목에 연결됨</span>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={locked}
                              aria-label={'연결 끊기(사람이 작성으로): ' + label}
                              onClick={() => {
                                onEdit(field, emptyFieldMode('manual'));
                                document.getElementById(setupControlId(ref, 'mode'))?.focus();
                              }}
                            >
                              연결 끊기(사람이 작성으로)
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                    {field.mode === 'fixed' && (
                      <label className="setup-control">
                        <span>고정 내용</span>
                        <textarea
                          className="textarea"
                          rows={2}
                          aria-label={label + ' 고정 내용'}
                          {...control('fixed')}
                          value={field.fixedText ?? ''}
                          readOnly={locked}
                          onChange={(event) =>
                            onEdit(field, { fixedText: event.currentTarget.value })
                          }
                        />
                      </label>
                    )}
                    {field.mode === 'check' && (
                      <>
                        <label className="check">
                          <input
                            {...control('check')}
                            type="checkbox"
                            checked={Boolean(field.defaultChecked)}
                            disabled={locked}
                            onChange={(event) =>
                              onEdit(field, { defaultChecked: event.currentTarget.checked })
                            }
                          />{' '}
                          새 문서에서 체크한 상태로 시작
                        </label>
                        <span className="field-help">직원이 문서에서 바꿀 수 있습니다.</span>
                      </>
                    )}
                    {field.mode === 'manual' && <span className="field-help">비워 둡니다.</span>}
                    {field.mode === null && (
                      <span className="field-help">
                        처리를 정하지 않았습니다. 값 넣기, 고정 내용, 기본 체크, 사람이 작성 중에서
                        고르세요.
                      </span>
                    )}
                    {/서명|날인/.test(field.label) && (
                      <span className="field-help">
                        서명·날인과 의학적 판단 칸은 대신 작성하지 않습니다.
                      </span>
                    )}
                    {rowErrors.map(([id, error]) => (
                      <span id={id + '-error'} key={id} className="field-error">
                        {error}
                      </span>
                    ))}
                  </div>
                  {old && (
                    <p className="setup-mine-row">
                      <b>내 입력</b> {fieldDescription(old, mine?.commonItems ?? [])}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
