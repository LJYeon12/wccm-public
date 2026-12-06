// S-10 / A7. 현재 기기의 로그인과 다른 저장 단위는 유지합니다(FS-09-06).
import { useLayoutEffect, useRef, useState } from 'react';
import { accountsApi, type PasswordChangeInput } from '../../api/accounts';
import { ConnectionError, record } from '../../api/client';
import {
  myAccountMessages as text,
  passwordFieldMessage,
  passwordIncorrectMessage,
  passwordMessages,
  recoveryMessages,
  withInquiry,
} from '../../api/messages';
import { validateNewPassword } from '../../api/passwords';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { PasswordInput } from '../../components/TextInput';

const empty: PasswordChangeInput = { currentPassword: '', newPassword: '', newPasswordConfirm: '' };
export function PasswordChangeForm({
  onDone,
  onCancel,
}: {
  onDone: () => void;
  onCancel: () => void;
}) {
  const runtime = useAppRuntime();
  const formRef = useRef<HTMLFormElement>(null);
  const currentRef = useRef<HTMLInputElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [passwordError, setPasswordError] = useState(false);
  const flow = useSaveUnit<PasswordChangeInput>(
    { id: 'my-password', action: '비밀번호 변경', scope: 'business' },
    {
      initial: { value: empty, version: 0 },
      normalize: (value) => value,
      validate: (value) => {
        if (!value.currentPassword) return { currentPassword: recoveryMessages.passwordRequired };
        if (value.newPassword === value.currentPassword)
          return { newPassword: passwordMessages.same_as_current };
        return validateNewPassword(value);
      },
      send: async (attempt) => {
        setPasswordError(true);
        return accountsApi(runtime.api).changePassword(attempt.input, attempt);
      },
      accept: (_raw, sent) => {
        // S10 시안과 사용자 결정: 성공하면 변경 중 고친 값도 닫고 비웁니다.
        onDone();
        return { value: sent, version: 0 };
      },
      check: (id, isCurrent) => runtime.api.checkRequest(id, isCurrent),
      readLatest: () => Promise.reject(new ConnectionError()),
      invalidate: () => undefined,
    },
  );
  const state = flow.state;
  const error = 'error' in state ? state.error : null;
  const reasons = new Map<string, unknown>();
  const fields = error?.details['fields'];
  if (Array.isArray(fields))
    for (const item of fields) reasons.set(String(record(item)['field']), record(item)['reason']);
  function fieldError(field: keyof PasswordChangeInput) {
    if (field === 'currentPassword' && passwordError && error?.code === 'PASSWORD_INCORRECT')
      return passwordIncorrectMessage(error.details['remainingAttempts']);
    if (!flow.fields[field]) return undefined;
    const message = reasons.has(field)
      ? passwordFieldMessage(reasons.get(field))
      : flow.fields[field];
    if (message === passwordMessages.format) return text.passwordFormat;
    if (message === passwordMessages.confirm_mismatch) return text.passwordMismatch;
    return message;
  }
  useLayoutEffect(() => {
    currentRef.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (flow.focus === 'first-error')
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    else if (flow.focus) noticeRef.current?.focus();
  }, [flow.focus, flow.focusKey]);
  const notice =
    state.kind === 'saving'
      ? { tone: 'neutral' as const, message: text.saving }
      : state.kind === 'checking'
        ? { tone: 'neutral' as const, message: text.checking }
        : state.kind === 'unknown'
          ? { tone: 'warning' as const, message: withInquiry(text.unknown, flow.inquiryId) }
          : state.kind === 'failed'
            ? {
                tone: 'error' as const,
                message: withInquiry(
                  error?.code === 'NOT_DONE' ? text.notDone : text.failed,
                  flow.inquiryId,
                ),
              }
            : null;
  const input = flow.input ?? empty;
  const locked = state.kind === 'readonly' || state.kind === 'closed';
  return (
    <form
      ref={formRef}
      className="auth-fields"
      aria-label="비밀번호 변경"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void flow.save();
      }}
    >
      {notice && (
        <Notice
          ref={noticeRef}
          tone={notice.tone}
          actions={
            state.kind === 'unknown' && (
              <Button onClick={() => void flow.checkNow()}>다시 확인</Button>
            )
          }
        >
          {notice.message}
        </Notice>
      )}
      <div className="acct-fields">
        <PasswordInput
          ref={currentRef}
          label="현재 비밀번호"
          value={input.currentPassword}
          onChange={(event) => {
            setPasswordError(false);
            flow.change({ ...input, currentPassword: event.target.value }, 'currentPassword');
          }}
          inputMode="numeric"
          autoComplete="current-password"
          readOnly={state.kind === 'saving' || locked}
          error={fieldError('currentPassword')}
        />
        <PasswordInput
          label="새 비밀번호"
          value={input.newPassword}
          onChange={(event) =>
            flow.change({ ...input, newPassword: event.target.value }, 'newPassword')
          }
          inputMode="numeric"
          autoComplete="new-password"
          readOnly={state.kind === 'saving' || locked}
          error={fieldError('newPassword')}
          help="숫자 4~10자리. 현재 비밀번호와 달라야 합니다."
        />
        <PasswordInput
          label="새 비밀번호 확인"
          value={input.newPasswordConfirm}
          onChange={(event) =>
            flow.change({ ...input, newPasswordConfirm: event.target.value }, 'newPasswordConfirm')
          }
          inputMode="numeric"
          autoComplete="new-password"
          readOnly={state.kind === 'saving' || locked}
          error={fieldError('newPasswordConfirm')}
        />
      </div>
      <span className="field-help">
        바꾸면 이 기기의 로그인은 유지되고, 같은 계정의 다른 기기는 로그아웃됩니다. 다른 기기에서
        저장하지 않은 내용은 남지 않습니다.
      </span>
      <div className="btn-row">
        <Button
          variant="primary"
          type="submit"
          busy={state.kind === 'saving'}
          busyLabel="변경 중…"
          disabled={locked || ['checking', 'unknown'].includes(state.kind)}
        >
          {state.kind === 'failed' ? '다시 변경' : '비밀번호 변경'}
        </Button>
        <Button busy={state.kind === 'saving'} busyLabel="취소" onClick={onCancel}>
          취소
        </Button>
      </div>
    </form>
  );
}
