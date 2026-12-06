import { birthDateFromRrn, countChars } from '@wccm/shared';
import { useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Button } from '../../components/Button';
import type { ChangedValue } from '../../editor/fill/changedValues';
import { formatDocumentRrn, type DocumentValues } from '../../editor/fill/formatForDocument';
import type { CommonItem, DateParts, DraftValues } from './documentValuesModel';

interface InputProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean | undefined;
  error?: string | undefined;
  required?: boolean;
  wide?: boolean;
  changed?: boolean;
  help?: ReactNode;
}
function ValueField({
  id,
  label,
  value,
  onChange,
  readOnly,
  error,
  required,
  wide,
  changed,
  help,
}: InputProps) {
  return (
    <div className={'field' + (wide ? ' document-values-full' : '')}>
      <label className="field-label" htmlFor={id}>
        {label}
        {required && <span className="field-req"> (필수)</span>}
        {changed && <ChangedTag />}
      </label>
      <input
        className="input"
        id={id}
        value={value}
        readOnly={readOnly}
        aria-required={required || undefined}
        aria-invalid={Boolean(error) || undefined}
        aria-describedby={
          [help ? id + '-help' : '', error ? id + '-error' : ''].filter(Boolean).join(' ') ||
          undefined
        }
        onChange={(event) => onChange(event.target.value)}
      />
      {help && (
        <span id={id + '-help'} className="field-help">
          {help}
        </span>
      )}
      {error && (
        <span id={id + '-error'} className="field-error">
          {error}
        </span>
      )}
    </div>
  );
}

function ChangedTag() {
  return <span className="status status-warning document-values-changed">바뀜</span>;
}

function ValueSection({
  title,
  children,
  help,
  side,
  wide,
}: {
  title: string;
  children: ReactNode;
  help?: string;
  side?: ReactNode;
  wide?: boolean;
}) {
  const id = useId();
  return (
    <section
      className={'document-values-section' + (wide ? ' document-values-section-wide' : '')}
      aria-labelledby={id}
    >
      <div className="document-values-section-head">
        <h2 id={id}>{title}</h2>
        {help && <p>{help}</p>}
        {side}
      </div>
      <div className="document-values-section-body">{children}</div>
    </section>
  );
}

type PatientKey = keyof DocumentValues['patient'];
const dateParts = [
  ['연', '년'],
  ['월', '월'],
  ['일', '일'],
] as const;
const patientFields = [
  ['name', '이름'],
  ['phone', '연락처'],
  ['address', '주소'],
  ['occupation', '직업'],
] as const;

function RrnField({
  value,
  change,
  canAccess,
  readOnly,
  error,
  changed,
  editingRrn,
  onEditRrn,
}: {
  value: string;
  change: (value: string) => void;
  canAccess: boolean;
  readOnly: boolean;
  error: string | undefined;
  changed: boolean;
  editingRrn: boolean;
  onEditRrn: (editing: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const focusChange = useRef(false);
  const editing = canAccess && editingRrn && !readOnly;
  const birthDate = birthDateFromRrn(value);
  useLayoutEffect(() => {
    if (!focusChange.current) return;
    focusChange.current = false;
    (editing ? input.current : edit.current)?.focus();
  }, [editing]);
  return (
    <>
      <div className="field">
        <label className="field-label" htmlFor="s42-rrn">
          주민번호 <span className="field-req">(필수)</span>
          {changed && <ChangedTag />}
        </label>
        <div className="document-values-rrn">
          <input
            ref={input}
            className="input"
            id="s42-rrn"
            value={editing ? value : formatDocumentRrn(value)}
            readOnly={!editing}
            inputMode={editing ? 'numeric' : undefined}
            aria-required="true"
            aria-describedby={
              error ? 's42-rrn-help s42-rrn-error s42-rrn-birth' : 's42-rrn-help s42-rrn-birth'
            }
            aria-invalid={Boolean(error) || undefined}
            onChange={(event) => {
              if (editing) change(event.target.value);
            }}
          />
          <Button
            ref={edit}
            size="sm"
            blocked={
              readOnly ||
              !canAccess ||
              (editing && !/^\d{6}-\d{7}$/u.test(formatDocumentRrn(value)))
            }
            aria-describedby="s42-rrn-help"
            onClick={() => {
              focusChange.current = true;
              if (editing) change(formatDocumentRrn(value));
              onEditRrn(!editing);
            }}
          >
            {editing ? '수정 완료' : '번호 수정'}
          </Button>
        </div>
        <span className="field-help" id="s42-rrn-help">
          {editing
            ? '이번 문서에만 씁니다.'
            : canAccess
              ? '이번 문서에 다른 번호를 써야 할 때만 "번호 수정"을 누르세요.'
              : '번호를 고치는 일은 이 환자 사건의 담당자와 관리자만 할 수 있습니다.'}
        </span>
        {error && (
          <span id="s42-rrn-error" className="field-error">
            {error}
          </span>
        )}
        {birthDate && (
          <span id="s42-rrn-birth" className="field-help">
            생년월일 {birthDate} · 문서의 생년월일 칸에 넣습니다
          </span>
        )}
      </div>
      {!birthDate && (
        <span id="s42-rrn-birth" className="field-error document-values-full">
          주민번호에서 생년월일을 구할 수 없습니다. 임의 날짜는 넣지 않습니다. "번호 수정"으로 이번
          문서용 번호를 고친 뒤 다시 채우거나, 원본은 환자 정보 수정에서 고치세요.
        </span>
      )}
    </>
  );
}

function DateFields({
  value,
  onChange,
  error,
  isNew,
  readOnly,
  changed,
}: {
  value: DateParts;
  onChange: (value: DateParts) => void;
  error: string | undefined;
  isNew: boolean;
  readOnly: boolean;
  changed: boolean;
}) {
  return (
    <fieldset className="document-values-date">
      <legend className="field-label">
        작성 날짜 <span className="field-req">(필수)</span>
        {changed && <ChangedTag />}
      </legend>
      <div className="document-values-date-row">
        {dateParts.map(([label, unit], index) => (
          <div key={label}>
            <label className="sr-only" htmlFor={'s42-date-' + index}>
              {label}
            </label>
            <input
              id={'s42-date-' + index}
              className="input"
              value={value[index]}
              inputMode="numeric"
              aria-required="true"
              readOnly={readOnly}
              aria-invalid={Boolean(error) || undefined}
              aria-describedby={error ? 's42-date-help s42-date-error' : 's42-date-help'}
              onChange={(event) => {
                const next: DateParts = [...value];
                next[index] = event.target.value;
                onChange(next);
              }}
            />
            <span aria-hidden="true">{unit}</span>
          </div>
        ))}
      </div>
      <span className="field-help" id="s42-date-help">
        예: 2026년 10월 11일 ·{' '}
        {isNew
          ? '오늘 날짜로 채웠습니다. 재해일, 진료일, 청구 기간에는 넣지 않습니다.'
          : '이 문서의 기존 작성 날짜입니다.'}
      </span>
      {error && (
        <span className="field-error" id="s42-date-error">
          {error}
        </span>
      )}
    </fieldset>
  );
}

export function DocumentValueFields({
  value,
  change,
  errors,
  canAccessRrn,
  readOnly,
  editingRrn,
  onEditRrn,
  isNew,
  commonItems,
  previous,
  changes,
  changedKeys,
  inputKeys,
  onSubmit,
  formRef,
}: {
  value: DraftValues;
  change: (field: string, update: (previous: DraftValues) => DraftValues) => void;
  errors: Record<string, string>;
  canAccessRrn: boolean;
  readOnly: boolean;
  editingRrn: boolean;
  onEditRrn: (editing: boolean) => void;
  isNew: boolean;
  commonItems: CommonItem[];
  previous?: { button: ReactNode; notice: ReactNode };
  changes?: readonly ChangedValue[];
  changedKeys?: ReadonlySet<string>;
  inputKeys?: ReadonlySet<string>;
  onSubmit: (() => void) | undefined;
  formRef: RefObject<HTMLFormElement | null>;
}) {
  function patientChange(key: PatientKey, next: string) {
    change(key, (draft) => ({ ...draft, patient: { ...draft.patient, [key]: next } }));
  }
  function field(
    key: 'caseName' | 'diagnosisText' | 'authorValue',
    label: string,
    wide: boolean,
    required = false,
    help?: string,
  ) {
    return (
      <ValueField
        id={'s42-' + key}
        label={label}
        value={value[key]}
        readOnly={readOnly}
        onChange={(next) => change(key, (draft) => ({ ...draft, [key]: next }))}
        error={errors[key]}
        wide={wide}
        required={required}
        help={help}
        changed={changedKeys?.has(key) ?? false}
      />
    );
  }
  function commonField(item: CommonItem) {
    const key = 'common-' + item.id;
    const current =
      value.commonValues.find(({ commonItemId }) => commonItemId === item.id)?.value ?? '';
    return (
      <ValueField
        key={item.id}
        id={'s42-' + key}
        label={item.name}
        value={current}
        readOnly={readOnly}
        onChange={(next) =>
          change(key, (draft) => ({
            ...draft,
            commonValues: draft.commonValues.map((row) =>
              row.commonItemId === item.id ? { ...row, value: next } : row,
            ),
          }))
        }
        error={errors[key]}
        changed={changedKeys?.has(key) ?? false}
        help={
          <>
            <span>
              {item.forms.length
                ? '넣을 양식: ' + item.forms.join(', ')
                : '이번 양식에는 쓰이지 않음'}
            </span>
            <span> · {Math.max(0, 100 - countChars(current.trim()))}자 남음</span>
          </>
        }
      />
    );
  }
  const used = commonItems.filter(({ forms }) => forms.length);
  const unused = commonItems.filter(({ forms }) => !forms.length);
  const deleted = commonItems.filter((item) => item.deleted);
  // 일부 브라우저는 텍스트 입력이 여러 개이면 제출 버튼 없이 Enter를 처리하지 않습니다.
  function handleEnter(event: React.KeyboardEvent<HTMLFormElement>) {
    if (
      event.key === 'Enter' &&
      !event.nativeEvent.isComposing &&
      event.target instanceof HTMLInputElement &&
      !event.target.readOnly
    ) {
      event.preventDefault();
      onSubmit?.();
    }
  }
  return (
    <form
      ref={formRef}
      className="document-values-form"
      autoComplete="off"
      onKeyDown={handleEnter}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      {!isNew && (
        <ValueSection
          title="바뀐 값"
          wide
          help={
            '문서에 들어 있는 값과 아래 칸의 지금 값이 다른 항목입니다. 아래 칸을 고치면 이 표도 바뀝니다. "반영"을 누르면 이 표의 칸만 바꾸고 문서의 다른 수기 편집은 그대로 둡니다.'
          }
        >
          {changes?.length ? (
            <table className="document-values-change-table" aria-label="바뀐 값">
              <thead>
                <tr>
                  <th scope="col">항목</th>
                  <th scope="col">문서의 값</th>
                  <th scope="col">반영할 값</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((row) => (
                  <tr key={row.fieldRef}>
                    <th scope="row">{row.label}</th>
                    {row.kind === 'missing' ? (
                      <td colSpan={2}>{row.message}</td>
                    ) : (
                      <>
                        <td>{row.before || '(빈칸)'}</td>
                        <td>
                          {row.after || '(빈칸)'}{' '}
                          <span className="field-help">
                            ({inputKeys?.has(row.fieldRef) ? '여기서 고침' : '최신 원본'})
                          </span>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="field-help">
              문서와 다른 값이 없습니다. 지금 반영해도 문서는 바뀌지 않습니다.
            </p>
          )}
          <span className="field-help">
            문서에서 이 칸을 직접 고쳤더라도 반영하면 새 값으로 바뀝니다. 환자와 사건 값은 최신
            원본에서 가져왔고, 공통값, 작성자, 작성 날짜는 이 문서의 기존 값입니다.
          </span>
          {deleted.length > 0 && (
            <span className="hint-inline">
              이 문서를 만든 뒤 삭제된 공통 항목{' '}
              {deleted.map(({ name }) => '"' + name + '"').join(', ')}도 이 문서에서는 당시 값
              그대로 씁니다.
            </span>
          )}
        </ValueSection>
      )}
      <ValueSection title="환자 정보" help="이번 문서에만 씁니다. 환자 원본은 바뀌지 않습니다.">
        <div className="document-values-grid">
          {patientFields.map(([key, label]) => (
            <ValueField
              key={key}
              id={'s42-' + key}
              label={label}
              value={value.patient[key]}
              onChange={(next) => patientChange(key, next)}
              readOnly={readOnly}
              error={errors[key]}
              required={key === 'name'}
              wide={key === 'address'}
              changed={changedKeys?.has(key) ?? false}
            />
          ))}
          <RrnField
            value={value.patient.rrn}
            change={(next) => patientChange('rrn', next)}
            error={errors['rrn']}
            canAccess={canAccessRrn}
            readOnly={readOnly}
            editingRrn={editingRrn}
            onEditRrn={onEditRrn}
            changed={changedKeys?.has('rrn') ?? false}
          />
        </div>
      </ValueSection>
      <ValueSection title="사건 정보" help="이번 문서에만 씁니다. 원본은 사건 상세에서 고칩니다.">
        <div className="document-values-grid">
          {field('caseName', '사건 이름', true, true)}
          {field('diagnosisText', '병명·부위', true)}
        </div>
      </ValueSection>
      <ValueSection title="작성 정보">
        <div className="document-values-grid">
          {field(
            'authorValue',
            '담당자',
            false,
            false,
            isNew
              ? '로그인한 사람으로 채웠습니다. 사건 담당자는 바뀌지 않습니다.'
              : '이 문서의 기존 작성자입니다.',
          )}
          <DateFields
            value={value.date}
            onChange={(date) => change('date', (draft) => ({ ...draft, date }))}
            error={errors['date']}
            isNew={isNew}
            readOnly={readOnly}
            changed={changedKeys?.has('date') ?? false}
          />
        </div>
      </ValueSection>
      <ValueSection
        title="공통 입력 항목"
        side={previous?.button}
        help="관리자가 정한 항목입니다. 고른 양식에 해당 칸이 없으면 넣지 않습니다. 비워 두어도 되고, 항목마다 100자까지입니다."
      >
        {previous?.notice}
        <div className="document-values-grid">{used.map(commonField)}</div>
        {unused.length > 0 && (
          <details
            className="document-values-unused"
            open={unused.some(({ id }) => errors['common-' + id]) || undefined}
          >
            <summary>이번 양식에는 쓰이지 않는 항목 {unused.length}개</summary>
            <p className="field-help">
              고른 양식에 이 칸이 없어 문서에 넣지 않습니다. 값을 적어 두면 다음에 이 칸이 있는
              양식을 채울 때 씁니다.
            </p>
            <div className="document-values-grid">{unused.map(commonField)}</div>
          </details>
        )}
      </ValueSection>
    </form>
  );
}
