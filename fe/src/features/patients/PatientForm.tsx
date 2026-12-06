// S-22 환자 등록과 S-23 환자 정보 수정이 함께 쓰는 환자 입력 폼과 입력 검사(FR-ST-02, FR-ST-08~10).
// 근거: IA S-22·S-23, FS-01-01~03, API 03 4절(B4·B5·B8), S22·S23 시안, 2026-11-19 사용자 결정 1·4.
import {
  useId,
  useLayoutEffect,
  useRef,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { checkPhone, checkRrn, countChars, hasControlChars } from '@wccm/shared';
import { Link } from 'react-router';
import { record, type ApiError } from '../../api/client';
import {
  patientMessages,
  patientRrnBirthDayMessage,
  patientRrnBirthMonthMessage,
  patientTooLongMessage,
} from '../../api/messages';
import { Button } from '../../components/Button';

export interface PatientFormValue {
  name: string;
  rrn: string;
  phoneCountry: string;
  phoneNumber: string;
  occupation: string;
  address: string;
}

export type PatientFormField = keyof PatientFormValue;

export const emptyPatientFormValue: PatientFormValue = {
  name: '',
  rrn: '',
  phoneCountry: '+82',
  phoneNumber: '',
  occupation: '',
  address: '',
};

/** FR-SV-03: 서버와 같은 방식으로 앞뒤 공백과 주민번호 구분자를 정리합니다. */
export function normalizePatientFormValue(value: PatientFormValue): PatientFormValue {
  return {
    name: value.name.trim(),
    rrn: value.rrn.replace(/[\s-]/gu, ''),
    phoneCountry: value.phoneCountry.trim(),
    phoneNumber: value.phoneNumber.trim(),
    occupation: value.occupation.trim(),
    address: value.address.trim(),
  };
}

/** S22 시안 231행: 주민번호 숫자 입력에 6자리 뒤 하이픈을 자동으로 넣습니다(제어문자는 검사를 위해 유지). */
export function formatRrnInput(raw: string): string {
  if (hasControlChars(raw)) return raw;
  const digits = raw.replace(/\D/g, '').slice(0, 13);
  return digits.length > 6 ? `${digits.slice(0, 6)}-${digits.slice(6)}` : digits;
}

/**
 * S22 시안 358~366행: 하이픈을 넣거나 뺀 뒤에도 커서를 고친 자리에 둡니다(검토 R7).
 * `pos`는 고친 직후 원래 글자에서의 커서 위치입니다. 앞쪽 숫자 개수로 새 위치를 셉니다.
 */
export function rrnCaretAfterFormat(raw: string, pos: number, formatted: string): number {
  const before = raw.slice(0, pos).replace(/\D/g, '').length;
  return Math.min(before > 6 ? before + 1 : before, formatted.length);
}

/** S22 시안 235~243행: 정상 주민번호 13자리에서 읽은 생년월일·성별·내외국인을 돌려줍니다. */
export function formatRrnReadback(raw: string, now = new Date()): string {
  const checked = checkRrn(raw.trim(), now);
  if (!checked.ok) return '';
  const digits = checked.value;
  const marker = digits[6]!;
  const century = '1256'.includes(marker) ? '19' : '3478'.includes(marker) ? '20' : '18';
  const sex = Number(marker) % 2 === 1 ? '남' : '여';
  const origin = '5678'.includes(marker) ? '외국인' : '내국인';
  return `${century}${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4, 6)} · ${sex} · ${origin}`;
}

/**
 * 주민번호 오류 문구. 판단은 `@wccm/shared` `checkRrn`을 따르고, 생년월일(`birth`·`future`)은
 * 2026-11-19 사용자 결정 4에 따라 S23 시안(322~331행)의 월·일별 문구로 안내합니다.
 */
export function validateRrnMessage(raw: string, now = new Date()): string {
  const checked = checkRrn(raw, now);
  if (checked.ok) return '';
  switch (checked.reason) {
    case 'invalid_char':
      return patientMessages.invalidChar;
    case 'required':
      return patientMessages.rrnRequired;
    case 'length':
      return patientMessages.rrnLength;
    case 'future':
      return patientMessages.rrnFuture;
    case 'birth': {
      const digits = raw.replace(/[\s-]/gu, '');
      const yy = Number(digits.slice(0, 2));
      const mm = Number(digits.slice(2, 4));
      const dd = Number(digits.slice(4, 6));
      const marker = digits[6] ?? '';
      if (mm < 1 || mm > 12) return patientRrnBirthMonthMessage(mm);
      const century = '1256'.includes(marker) ? 1900 : '3478'.includes(marker) ? 2000 : 0;
      if (!century) return patientMessages.rrnBirthFallback;
      const lastDay = new Date(Date.UTC(century + yy, mm, 0)).getUTCDate();
      if (dd < 1 || dd > lastDay) return patientRrnBirthDayMessage(mm, dd);
      return patientMessages.rrnBirthFallback;
    }
  }
}

/**
 * 다섯 필수 항목 화면 검사(FR-ST-08). `@wccm/shared`의 `checkRrn`, `checkPhone`, `hasControlChars`,
 * `countChars`를 써서 서버(B5, B8)와 같은 기준으로 검사합니다.
 */
export function validatePatientForm(
  value: PatientFormValue,
  options: { validateRrn?: boolean; now?: Date } = {},
): Record<string, string> {
  const errors: Record<string, string> = {};
  const checkText = (
    field: 'name' | 'occupation' | 'address',
    max: number,
    requiredMessage: string,
  ) => {
    const raw = value[field];
    if (hasControlChars(raw)) {
      errors[field] = patientMessages.invalidChar;
      return;
    }
    const len = countChars(raw);
    if (len === 0) errors[field] = requiredMessage;
    else if (len > max) errors[field] = patientTooLongMessage(max, len - max);
  };

  checkText('name', 100, patientMessages.nameRequired);

  if (options.validateRrn ?? true) {
    const rrnError = validateRrnMessage(value.rrn, options.now);
    if (rrnError) errors['rrn'] = rrnError;
  }

  const ccRaw = value.phoneCountry;
  const cc = ccRaw.trim();
  if (hasControlChars(ccRaw)) {
    errors['phoneCountry'] = patientMessages.invalidChar;
  } else if (!cc) {
    errors['phoneCountry'] = patientMessages.phoneCountryRequired;
  } else if (!/^\+\d{1,3}$/.test(cc)) {
    errors['phoneCountry'] = patientMessages.phoneCountryFormat;
  } else {
    const ccCheck = checkPhone(cc, '0');
    if (!ccCheck.ok && ccCheck.field === 'phoneCountry') {
      errors['phoneCountry'] = patientMessages.phoneCountryUnknown;
    }
  }

  const phoneRaw = value.phoneNumber;
  const phone = phoneRaw.trim();
  const phoneLen = countChars(phoneRaw);
  if (hasControlChars(phoneRaw)) {
    errors['phoneNumber'] = patientMessages.invalidChar;
  } else if (phoneLen === 0) {
    errors['phoneNumber'] = patientMessages.phoneNumberRequired;
  } else if (phoneLen > 50) {
    errors['phoneNumber'] = patientTooLongMessage(50, phoneLen - 50);
  } else if (!/^[\d ()-]+$/.test(phone)) {
    errors['phoneNumber'] = patientMessages.phoneNumberChars;
  } else if (!errors['phoneCountry']) {
    const phoneCheck = checkPhone(cc, phone);
    if (!phoneCheck.ok) {
      if (phoneCheck.field === 'phoneCountry') {
        errors['phoneCountry'] = patientMessages.phoneCountryUnknown;
      } else {
        errors['phoneNumber'] = patientMessages.phoneNumberFormat;
      }
    }
  }

  checkText('occupation', 100, patientMessages.occupationRequired);
  checkText('address', 300, patientMessages.addressRequired);

  return errors;
}

/** 서버 VALIDATION_FAILED 응답의 필드별 reason을 화면 문구로 바꿉니다(FR-SV-11, FR-SV-12). */
export function resolvePatientFieldError(
  field: PatientFormField,
  value: PatientFormValue,
  rawError: string | undefined,
  reason: unknown,
): string | undefined {
  if (!rawError) return undefined;
  if (typeof reason !== 'string') return rawError;
  if (reason === 'invalid_char') return patientMessages.invalidChar;
  switch (field) {
    case 'name':
      if (reason === 'required') return patientMessages.nameRequired;
      if (reason === 'too_long') return patientTooLongMessage(100, countChars(value.name) - 100);
      return rawError;
    case 'rrn':
      if (reason === 'required') return patientMessages.rrnRequired;
      if (reason === 'length') return patientMessages.rrnLength;
      if (reason === 'future') return patientMessages.rrnFuture;
      if (reason === 'birth')
        return validateRrnMessage(value.rrn) || patientMessages.rrnBirthFallback;
      return rawError;
    case 'phoneCountry':
      if (reason === 'required') return patientMessages.phoneCountryRequired;
      if (reason === 'format' || reason === 'too_long') {
        const cc = value.phoneCountry.trim();
        return !/^\+\d{1,3}$/.test(cc)
          ? patientMessages.phoneCountryFormat
          : patientMessages.phoneCountryUnknown;
      }
      return rawError;
    case 'phoneNumber':
      if (reason === 'required') return patientMessages.phoneNumberRequired;
      if (reason === 'too_long')
        return patientTooLongMessage(50, countChars(value.phoneNumber) - 50);
      if (reason === 'format') {
        const phone = value.phoneNumber.trim();
        return !/^[\d ()-]+$/.test(phone)
          ? patientMessages.phoneNumberChars
          : patientMessages.phoneNumberFormat;
      }
      return rawError;
    case 'occupation':
      if (reason === 'required') return patientMessages.occupationRequired;
      if (reason === 'too_long')
        return patientTooLongMessage(100, countChars(value.occupation) - 100);
      return rawError;
    case 'address':
      if (reason === 'required') return patientMessages.addressRequired;
      if (reason === 'too_long') return patientTooLongMessage(300, countChars(value.address) - 300);
      return rawError;
  }
}

const SUMMARY_FIELDS: readonly { key: PatientFormField; label: string }[] = [
  { key: 'name', label: '이름' },
  { key: 'rrn', label: '주민번호' },
  { key: 'phoneCountry', label: '국가번호' },
  { key: 'phoneNumber', label: '연락처' },
  { key: 'occupation', label: '직업' },
  { key: 'address', label: '주소' },
];

const PATIENT_FIELD_KEYS: ReadonlySet<string> = new Set(SUMMARY_FIELDS.map(({ key }) => key));

/** 서버 거절이 가리킨 칸 이름(`details.field`, `details.fields[].field`)을 모읍니다. */
function rejectedFieldNames(error: Pick<ApiError, 'details'>): string[] {
  const names: string[] = [];
  const single = error.details['field'];
  if (typeof single === 'string') names.push(single);
  const many = error.details['fields'];
  if (Array.isArray(many)) {
    for (const item of many) {
      const field = record(item)['field'];
      if (typeof field === 'string') names.push(field);
    }
  }
  return names;
}

/**
 * 저장 흐름의 칸별 오류를 화면 문구로 바꿉니다. 서버 `VALIDATION_FAILED`의 칸별 reason은
 * `resolvePatientFieldError`로 바꾸고, 주민번호 중복이면 전용 문구를 씁니다. S-22와 S-23이 함께 씁니다.
 */
export function patientFieldErrors(
  value: PatientFormValue,
  flowFields: Readonly<Record<string, string>>,
  error: Pick<ApiError, 'code' | 'details'> | null,
  options: { duplicateRrnMessage?: string | undefined } = {},
): Partial<Record<PatientFormField, string | undefined>> {
  const reasons = new Map<string, unknown>();
  const rawFields = error?.code === 'VALIDATION_FAILED' ? error.details['fields'] : undefined;
  if (Array.isArray(rawFields)) {
    for (const item of rawFields) {
      const entry = record(item);
      if (typeof entry['field'] === 'string') reasons.set(entry['field'], entry['reason']);
    }
  }
  const errors: Partial<Record<PatientFormField, string | undefined>> = {};
  for (const { key } of SUMMARY_FIELDS) {
    if (key === 'rrn' && options.duplicateRrnMessage) {
      errors.rrn = options.duplicateRrnMessage;
      continue;
    }
    const message = flowFields[key];
    if (!message) continue;
    errors[key] = reasons.has(key)
      ? resolvePatientFieldError(key, value, message, reasons.get(key))
      : message;
  }
  return errors;
}

/**
 * 서버의 입력 거절이 화면의 어느 칸도 가리키지 않는지 봅니다(예: `DUPLICATE_VALUE`의 `field: "id"`, 목록 밖 칸).
 * 이때 화면은 이유를 담은 일반 실패 안내를 보이고 초점을 옮깁니다(검토 R5, 2026-11-19 지휘 결정).
 * 화면에서 먼저 검사한 오류(`details` 없음)는 늘 칸을 가리키므로 해당하지 않습니다.
 */
export function isUnmappedPatientRejection(
  error: Pick<ApiError, 'code' | 'details'> | null,
): boolean {
  if (!error) return false;
  const names = rejectedFieldNames(error);
  if (names.some((name) => PATIENT_FIELD_KEYS.has(name))) return false;
  if (error.code === 'VALIDATION_FAILED') return Array.isArray(error.details['fields']);
  return true;
}

/** S22 376행·S23 435행: 상단 입력 오류 요약 문구를 만듭니다(주민번호 중복은 전용 배너로 분리). */
export function patientErrorSummary(
  errors: Partial<Record<PatientFormField, string | undefined>>,
  options: { actionLabel: string; excludeDuplicateRrn?: boolean },
): string {
  const active = SUMMARY_FIELDS.filter(
    ({ key }) => Boolean(errors[key]) && !(key === 'rrn' && options.excludeDuplicateRrn),
  );
  if (active.length === 0) return '';
  return `확인할 항목 ${active.length}개: ${active.map((item) => item.label).join(', ')}. 표시한 칸을 고친 뒤 다시 ${options.actionLabel}하세요.`;
}

export interface PatientFormProps {
  formRef?: Ref<HTMLFormElement> | undefined;
  value: PatientFormValue;
  errors: Partial<Record<PatientFormField, string | undefined>>;
  readOnly: boolean;
  saving: boolean;
  blocked: boolean;
  submitLabel: string;
  busyLabel: string;
  cancelTo: string;
  cancelState?: { focusLeave: true };
  footerInfo: ReactNode;
  onChange: (field: PatientFormField, nextValue: string) => void;
  onSubmit: () => void;
  /** S-22: 주민번호 칸을 벗어날 때 읽은 값 표시와 B4 미리 확인 */
  onRrnBlur?: (() => void) | undefined;
  rrnReadback?: string | undefined;
  rrnPreCheckNotice?: ReactNode;
  rrnPreCheckId?: string | undefined;
  rrnHelp?: string | undefined;
  rrnPlaceholder?: string | undefined;
  /** S-23: 가린 주민번호와 "번호 수정" 버튼을 그릴 때 전달합니다. */
  customRrnField?:
    ((ids: { inputId: string; errorId: string; hasError: boolean }) => ReactNode) | undefined;
  /** S-23: 최신 내용을 불러온 뒤 옆에 남은 내 입력(읽기 전용) ID 연결 */
  extraDescribedBy?: Partial<Record<PatientFormField, string | undefined>> | undefined;
}

export function PatientForm({
  formRef,
  value,
  errors,
  readOnly,
  saving,
  blocked,
  submitLabel,
  busyLabel,
  cancelTo,
  cancelState,
  footerInfo,
  onChange,
  onSubmit,
  onRrnBlur,
  rrnReadback,
  rrnPreCheckNotice,
  rrnPreCheckId,
  rrnHelp = '숫자 13자리. 하이픈은 자동으로 넣습니다. 칸을 벗어나면 중복을 확인합니다.',
  rrnPlaceholder = '######-#######',
  customRrnField,
  extraDescribedBy,
}: PatientFormProps) {
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const helpNameId = `${baseId}-help-name`;
  const errNameId = `${baseId}-err-name`;

  const rrnId = `${baseId}-rrn`;
  const rbRrnId = `${baseId}-rb-rrn`;
  const helpRrnId = `${baseId}-help-rrn`;
  const errRrnId = `${baseId}-err-rrn`;

  const ccId = `${baseId}-cc`;
  const phoneId = `${baseId}-phone`;
  const helpPhoneId = `${baseId}-help-phone`;
  const cntPhoneId = `${baseId}-cnt-phone`;
  const errCcId = `${baseId}-err-cc`;
  const errPhoneId = `${baseId}-err-phone`;

  const jobId = `${baseId}-job`;
  const cntJobId = `${baseId}-cnt-job`;
  const errJobId = `${baseId}-err-job`;

  const addrId = `${baseId}-addr`;
  const cntAddrId = `${baseId}-cnt-addr`;
  const errAddrId = `${baseId}-err-addr`;

  const nameCount = countChars(value.name);
  const phoneCount = countChars(value.phoneNumber);
  const jobCount = countChars(value.occupation);
  const addrCount = countChars(value.address);

  const nameOver = nameCount > 100;
  const phoneOver = phoneCount > 50;
  const jobOver = jobCount > 100;
  const addrOver = addrCount > 300;

  const describe = (...parts: (string | null | undefined | false)[]) =>
    parts.filter(Boolean).join(' ') || undefined;

  // 검토 R7: 하이픈을 다시 넣으면 제어 입력이 커서를 끝으로 보냅니다. 새 값이 그려진 뒤 고친 자리로 되돌립니다.
  const rrnInputRef = useRef<HTMLInputElement>(null);
  const rrnCaretRef = useRef<{ value: string; caret: number } | null>(null);
  useLayoutEffect(() => {
    const pending = rrnCaretRef.current;
    if (!pending) return;
    rrnCaretRef.current = null;
    const input = rrnInputRef.current;
    if (input && document.activeElement === input && input.value === pending.value) {
      input.setSelectionRange(pending.caret, pending.caret);
    }
  });

  function handleRrnChange(event: ChangeEvent<HTMLInputElement>) {
    const raw = event.target.value;
    const formatted = formatRrnInput(raw);
    const pos = event.target.selectionStart ?? raw.length;
    rrnCaretRef.current =
      formatted !== raw && pos < raw.length
        ? { value: formatted, caret: rrnCaretAfterFormat(raw, pos, formatted) }
        : null;
    onChange('rrn', formatted);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || blocked) return;
    onSubmit();
  }

  return (
    <form ref={formRef} className="form-sheet patient-form" noValidate onSubmit={handleSubmit}>
      <section className="form-sec" aria-labelledby={`${baseId}-sec-who`}>
        <div className="form-sec-head">
          <h2 id={`${baseId}-sec-who`}>신원</h2>
          <p>주민번호로 같은 환자가 두 번 등록되는 것을 막습니다.</p>
        </div>
        <div className="form-sec-body">
          <div className="field">
            <label className="field-label" htmlFor={nameId}>
              이름
            </label>
            <input
              id={nameId}
              type="text"
              className="input"
              value={value.name}
              onChange={(event) => onChange('name', event.target.value)}
              readOnly={readOnly}
              aria-required="true"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={describe(
                helpNameId,
                errors.name && errNameId,
                extraDescribedBy?.name,
              )}
            />
            <span className="field-foot">
              <span id={helpNameId} className="field-help">
                띄어쓰기와 하이픈은 그대로 저장합니다.
              </span>
              <span className={nameOver ? 'field-count is-over' : 'field-count'}>
                {nameCount} / 100
              </span>
            </span>
            <span className="sr-only" aria-live="polite">
              {nameOver ? '이름이 100자를 넘었습니다.' : ''}
            </span>
            {errors.name && (
              <span id={errNameId} className="field-error">
                {errors.name}
              </span>
            )}
          </div>

          <div className="field">
            <label className="field-label" htmlFor={rrnId}>
              주민번호
            </label>
            {customRrnField ? (
              customRrnField({
                inputId: rrnId,
                errorId: errRrnId,
                hasError: Boolean(errors.rrn),
              })
            ) : (
              <>
                <div className="rrn-row">
                  <input
                    ref={rrnInputRef}
                    id={rrnId}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={rrnPlaceholder}
                    className="input rrn-input"
                    value={value.rrn}
                    onChange={handleRrnChange}
                    onBlur={onRrnBlur}
                    readOnly={readOnly}
                    aria-required="true"
                    aria-invalid={errors.rrn ? true : undefined}
                    aria-describedby={describe(
                      rrnReadback && rbRrnId,
                      helpRrnId,
                      errors.rrn && errRrnId,
                      Boolean(rrnPreCheckNotice) && rrnPreCheckId,
                      extraDescribedBy?.rrn,
                    )}
                  />
                </div>
                {rrnReadback && (
                  <span id={rbRrnId} className="field-help rrn-readback">
                    읽은 값: <b>{rrnReadback}</b>. 신분증과 대조하세요.
                  </span>
                )}
                <span id={helpRrnId} className="field-help">
                  {rrnHelp}
                </span>
                {rrnPreCheckNotice}
              </>
            )}
            {errors.rrn && (
              <span id={errRrnId} className="field-error">
                {errors.rrn}
              </span>
            )}
          </div>
        </div>
      </section>

      <section className="form-sec" aria-labelledby={`${baseId}-sec-ct`}>
        <div className="form-sec-head">
          <h2 id={`${baseId}-sec-ct`}>연락처와 생활 정보</h2>
          <p>대표 번호 한 개만 받습니다. 국가번호를 붙여 저장합니다.</p>
        </div>
        <div className="form-sec-body">
          <fieldset className="form-fieldset">
            <legend>연락처</legend>
            <div className="form-pair">
              <div className="field">
                <label className="field-label sr-only" htmlFor={ccId}>
                  국가번호
                </label>
                <input
                  id={ccId}
                  type="text"
                  className="input"
                  value={value.phoneCountry}
                  onChange={(event) => onChange('phoneCountry', event.target.value)}
                  readOnly={readOnly}
                  aria-required="true"
                  aria-invalid={errors.phoneCountry ? true : undefined}
                  aria-describedby={describe(
                    helpPhoneId,
                    errors.phoneCountry && errCcId,
                    extraDescribedBy?.phoneCountry,
                  )}
                />
              </div>
              <div className="field">
                <label className="field-label sr-only" htmlFor={phoneId}>
                  전화번호
                </label>
                <input
                  id={phoneId}
                  type="text"
                  inputMode="tel"
                  className="input"
                  value={value.phoneNumber}
                  onChange={(event) => onChange('phoneNumber', event.target.value)}
                  readOnly={readOnly}
                  aria-required="true"
                  aria-invalid={errors.phoneNumber ? true : undefined}
                  aria-describedby={describe(
                    helpPhoneId,
                    cntPhoneId,
                    errors.phoneNumber && errPhoneId,
                    extraDescribedBy?.phoneNumber,
                  )}
                />
              </div>
            </div>
            <span className="field-foot">
              <span id={helpPhoneId} className="field-help">
                국가번호, 전화번호 순입니다. 숫자, 공백, 하이픈, 괄호를 쓸 수 있습니다. 예: +82 /
                010-1234-5678
              </span>
              <span id={cntPhoneId} className={phoneOver ? 'field-count is-over' : 'field-count'}>
                {phoneCount} / 50
              </span>
            </span>
            <span className="sr-only" aria-live="polite">
              {phoneOver ? '연락처가 50자를 넘었습니다.' : ''}
            </span>
            {errors.phoneCountry && (
              <span id={errCcId} className="field-error">
                {errors.phoneCountry}
              </span>
            )}
            {errors.phoneNumber && (
              <span id={errPhoneId} className="field-error">
                {errors.phoneNumber}
              </span>
            )}
          </fieldset>

          <div className="field">
            <label className="field-label" htmlFor={jobId}>
              직업
            </label>
            <input
              id={jobId}
              type="text"
              className="input"
              value={value.occupation}
              onChange={(event) => onChange('occupation', event.target.value)}
              readOnly={readOnly}
              aria-required="true"
              aria-invalid={errors.occupation ? true : undefined}
              aria-describedby={describe(
                cntJobId,
                errors.occupation && errJobId,
                extraDescribedBy?.occupation,
              )}
            />
            <span className="field-foot">
              <span />
              <span id={cntJobId} className={jobOver ? 'field-count is-over' : 'field-count'}>
                {jobCount} / 100
              </span>
            </span>
            <span className="sr-only" aria-live="polite">
              {jobOver ? '직업이 100자를 넘었습니다.' : ''}
            </span>
            {errors.occupation && (
              <span id={errJobId} className="field-error">
                {errors.occupation}
              </span>
            )}
          </div>

          <div className="field field-span">
            <label className="field-label" htmlFor={addrId}>
              주소
            </label>
            <input
              id={addrId}
              type="text"
              className="input"
              value={value.address}
              onChange={(event) => onChange('address', event.target.value)}
              readOnly={readOnly}
              aria-required="true"
              aria-invalid={errors.address ? true : undefined}
              aria-describedby={describe(
                cntAddrId,
                errors.address && errAddrId,
                extraDescribedBy?.address,
              )}
            />
            <span className="field-foot">
              <span />
              <span id={cntAddrId} className={addrOver ? 'field-count is-over' : 'field-count'}>
                {addrCount} / 300
              </span>
            </span>
            <span className="sr-only" aria-live="polite">
              {addrOver ? '주소가 300자를 넘었습니다.' : ''}
            </span>
            {errors.address && (
              <span id={errAddrId} className="field-error">
                {errors.address}
              </span>
            )}
          </div>
        </div>
      </section>

      <div className="form-foot">
        {footerInfo}
        <span className="btn-row">
          <Link className="btn btn-secondary" to={cancelTo} state={cancelState}>
            취소
          </Link>
          <Button
            variant="primary"
            type="submit"
            busy={saving}
            busyLabel={busyLabel}
            blocked={blocked && !saving}
          >
            {submitLabel}
          </Button>
        </span>
      </div>
    </form>
  );
}
