import { countChars } from '@wccm/shared';
import type { DiagnosisCategory, DiagnosisRow } from '../../api/cases';
import { Button } from '../../components/Button';
import { TableState } from '../../components/DataTable';
import { Field } from '../../components/TextInput';
import { rowField, type FormRow } from './caseForm';

export function DiagnosisFields({
  rows,
  categories,
  errors,
  locked,
  onChange,
  onRemove,
}: {
  rows: FormRow[];
  categories: DiagnosisCategory[];
  errors: Record<string, string>;
  locked: boolean;
  onChange: (row: FormRow, field: keyof DiagnosisRow) => void;
  onRemove: (index: number) => void;
}) {
  if (rows.length === 0) {
    return <TableState>아직 추가한 병명·부위가 없습니다. 없이도 등록할 수 있습니다.</TableState>;
  }
  return (
    <div className="grid-body diagnosis-grid" role="table" aria-label="병명·부위 행">
      <div className="grid-row grid-head" role="row">
        <span role="columnheader">#</span>
        <span role="columnheader">큰 분류</span>
        <span role="columnheader">하위 카테고리</span>
        <span role="columnheader">병명·부위 (최대 50자)</span>
        <span role="columnheader">
          <span className="sr-only">행</span>
        </span>
      </div>
      {rows.map((row, index) => {
        const major = categories.find((category) => category.code === row.major);
        const canSelectSub = Boolean(major && major.code !== 'other');
        const label = `${index + 1}번째 행`;
        return (
          <div className="grid-row" role="row" key={row.key}>
            <span role="cell">{index + 1}</span>
            <div role="cell">
              <Field label={`${label} 큰 분류`} hideLabel error={errors[rowField(row, 'major')]}>
                {(control) => (
                  <select
                    {...control}
                    data-case-field={rowField(row, 'major')}
                    className="select"
                    value={row.major ?? ''}
                    disabled={locked}
                    onChange={(event) => {
                      const selected = categories.find(
                        (category) => category.code === event.target.value,
                      );
                      onChange({ ...row, major: selected?.code ?? null, sub: null }, 'major');
                    }}
                  >
                    <option value="">선택하세요</option>
                    {categories.map((category) => (
                      <option key={category.code} value={category.code}>
                        {category.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <div role="cell">
              <Field
                label={`${label} 하위 카테고리`}
                hideLabel
                error={errors[rowField(row, 'sub')]}
              >
                {(control) => (
                  <select
                    {...control}
                    data-case-field={rowField(row, 'sub')}
                    className="select"
                    value={row.sub ?? ''}
                    disabled={locked || !canSelectSub}
                    onChange={(event) =>
                      onChange({ ...row, sub: event.target.value || null }, 'sub')
                    }
                  >
                    <option value="">
                      {major?.code === 'other'
                        ? '해당 없음'
                        : major
                          ? '선택하세요'
                          : '큰 분류 먼저'}
                    </option>
                    {canSelectSub &&
                      major?.subs.map((sub) => (
                        <option key={sub.code} value={sub.code}>
                          {sub.label}
                        </option>
                      ))}
                  </select>
                )}
              </Field>
            </div>
            <div role="cell">
              <Field
                label={`${label} 병명·부위`}
                hideLabel
                error={errors[rowField(row, 'text')]}
                count={`${countChars(row.text)} / 50자`}
              >
                {(control) => (
                  <textarea
                    {...control}
                    data-case-field={rowField(row, 'text')}
                    rows={1}
                    className="textarea"
                    value={row.text}
                    readOnly={locked}
                    onChange={(event) => onChange({ ...row, text: event.target.value }, 'text')}
                  />
                )}
              </Field>
            </div>
            <span role="cell">
              <Button
                variant="quiet"
                size="sm"
                disabled={locked}
                aria-label={`${label} 삭제`}
                onClick={() => onRemove(index)}
              >
                행 삭제
              </Button>
            </span>
          </div>
        );
      })}
    </div>
  );
}
