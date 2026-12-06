// 입력 칸(부품과 화면 나누기 3절 Field, TextInput, PasswordInput. 디자인 시스템 "입력 칸", UI 시안 S-22).
// - 보이는 라벨을 htmlFor/id로 연결합니다. 오류가 있으면 aria-invalid이고, 오류 문구와 도움말을 설명으로 연결합니다(FR-UI-13).
// - HTML maxlength를 쓰지 않습니다. 글자 수는 화면이 세어 count로 넘깁니다(FR-UI-15, I-6).
// - 오류를 언제 보일지(저장을 누를 때만, I-6)는 저장 흐름이 정하고 이 부품은 받은 대로 그립니다.
import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from 'react';

export interface FieldControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
  'aria-required'?: true;
}

export interface FieldProps {
  label: string;
  labelEnd?: ReactNode;
  /** 라벨을 화면에서 숨기고 이름만 남깁니다(S-22 국가번호처럼 옆 칸과 묶일 때). */
  hideLabel?: boolean | undefined;
  required?: boolean | undefined;
  /** 라벨 옆에 "필수"를 보입니다(디자인 시스템 견본). 시안마다 달라 켤 때만 보입니다. */
  requiredMark?: boolean | undefined;
  help?: ReactNode;
  error?: string | null | undefined;
  /** 글자 수 표시. 예: "3 / 100" */
  count?: ReactNode;
  /** 로그아웃 이유처럼 칸 밖에 있는 안내의 ID입니다. 내부 설명과 합칩니다(I-5, FR-UI-12). */
  'aria-describedby'?: string | undefined;
  /** 칸이 받을 속성을 받아 칸을 그립니다. */
  children: (control: FieldControlProps) => ReactNode;
}

export function Field({
  label,
  labelEnd,
  hideLabel = false,
  required = false,
  requiredMark = false,
  help,
  error,
  count,
  'aria-describedby': externalDescription,
  children,
}: FieldProps) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy = [externalDescription, error ? errorId : null, help ? helpId : null]
    .filter(Boolean)
    .join(' ');

  const control: FieldControlProps = {
    id,
    ...(error ? { 'aria-invalid': true } : {}),
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(required ? { 'aria-required': true } : {}),
  };

  return (
    <div className="field">
      <label className={hideLabel ? 'field-label sr-only' : 'field-label'} htmlFor={id}>
        {label}
        {labelEnd}
        {requiredMark && (
          <span className="field-req" aria-hidden="true">
            필수
          </span>
        )}
      </label>
      {children(control)}
      {(help || count) && (
        <span className="field-foot">
          {help && (
            <span id={helpId} className="field-help">
              {help}
            </span>
          )}
          {count && <span className="field-count">{count}</span>}
        </span>
      )}
      {error && (
        <span id={errorId} className="field-error">
          {error}
        </span>
      )}
    </div>
  );
}

type NativeInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'className' | 'type' | 'maxLength' | 'required' | 'aria-invalid' | 'aria-describedby'
>;

export interface TextInputProps extends Omit<FieldProps, 'children'>, NativeInputProps {
  ref?: Ref<HTMLInputElement>;
}

function InputField({
  type,
  label,
  labelEnd,
  hideLabel,
  required,
  requiredMark,
  help,
  error,
  count,
  'aria-describedby': externalDescription,
  ref,
  ...input
}: TextInputProps & { type: 'text' | 'password' }) {
  return (
    <Field
      label={label}
      labelEnd={labelEnd}
      hideLabel={hideLabel}
      required={required}
      requiredMark={requiredMark}
      help={help}
      error={error}
      count={count}
      aria-describedby={externalDescription}
    >
      {(control) => <input {...input} {...control} ref={ref} type={type} className="input" />}
    </Field>
  );
}

export function TextInput(props: TextInputProps) {
  return <InputField {...props} type="text" />;
}

export function PasswordInput(props: TextInputProps) {
  return <InputField {...props} type="password" />;
}
