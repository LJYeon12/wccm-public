// S-02 첫 비밀번호 변경(FS-09-02, FS-09-07, UI 시안 S02, 계정·인증 API A6).
// 요청 번호를 붙이는 저장이므로 useSaveFlow가 요청 번호와 결과 확인을 맡습니다(FR-SV-05, FR-SV-14).
import { useLayoutEffect, useRef, useState } from 'react';
import { accountsApi, parseAccount, type Account } from '../../api/accounts';
import { ApiError, ConnectionError, parseApiError, record } from '../../api/client';
import {
  firstPasswordMessages as text,
  passwordFieldMessage,
  withInquiry,
} from '../../api/messages';
import {
  emptyNewPassword as empty,
  validateNewPassword,
  type NewPasswordInput as Input,
} from '../../api/passwords';
import { useAppRuntime, useAppSnapshot, useSaveUnit } from '../../app/AppContext';
import { AuthFrame } from '../../components/AuthFrame';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { PasswordInput } from '../../components/TextInput';

export function FirstPasswordPage() {
  const runtime = useAppRuntime();
  const session = useAppSnapshot();
  const api = accountsApi(runtime.api);
  const [done, setDone] = useState<Account | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const goRef = useRef<HTMLButtonElement>(null);
  // ACCOUNT_CHANGED이면 A5를 불러 setupStep에 맞는 화면으로 갑니다(F04 5절 "버전 번호가 없는 충돌", 검토 R10).
  // A5를 읽지 못하면 그 사실을 알리고 사용자가 다시 확인합니다.
  const [followFailed, setFollowFailed] = useState(false);
  async function follow() {
    const generation = runtime.getGeneration();
    setFollowFailed(false);
    try {
      const account = await api.me();
      if (runtime.getGeneration() === generation) runtime.acceptAccount(account);
    } catch (failure) {
      if (
        runtime.getGeneration() === generation &&
        !(failure instanceof ApiError && failure.handled)
      )
        setFollowFailed(true);
    }
  }
  const flow = useSaveUnit<Input>(
    { id: 'first-password', action: '비밀번호 변경', scope: 'business' },
    {
      initial: { value: empty, version: 0 },
      normalize: (value) => value,
      validate: (value) => validateNewPassword(value),
      send: async ({ input, requestId, isCurrent }) => {
        try {
          return await api.initialPassword(input, { requestId, isCurrent });
        } catch (failure) {
          if (failure instanceof ApiError && failure.code === 'ACCOUNT_CHANGED' && isCurrent())
            void follow();
          throw failure;
        }
      },
      accept: (raw, sent) => {
        setDone(parseAccount(raw));
        return { value: sent, version: 0 };
      },
      check: async (requestId, isCurrent) => {
        const result = await runtime.api.checkRequest(requestId, isCurrent);
        if (
          result.status === 'done' &&
          result.resultStatus === 409 &&
          isCurrent() &&
          parseApiError(result.result, result.resultStatus).code === 'ACCOUNT_CHANGED'
        )
          void follow();
        return result;
      },
      readLatest: () => Promise.reject(new ConnectionError()),
      invalidate: () => undefined,
    },
  );
  const state = flow.state;
  const error = 'error' in state ? state.error : null;
  useLayoutEffect(() => {
    if (flow.focus === 'first-error')
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    else if (flow.focus) noticeRef.current?.focus();
  }, [flow.focus, flow.focusKey]);
  useLayoutEffect(() => {
    if (done) goRef.current?.focus();
  }, [done]);

  // 서버 입력 오류는 reason에 맞는 문구로 바꿉니다. 칸을 고치면 flow.fields에서 빠져 함께 사라집니다.
  const reasons = new Map<string, unknown>();
  const raw = error?.code === 'VALIDATION_FAILED' ? error.details['fields'] : undefined;
  if (Array.isArray(raw))
    for (const item of raw) reasons.set(String(record(item)['field']), record(item)['reason']);
  const fieldError = (field: keyof Input) => {
    const message = flow.fields[field];
    if (!message) return undefined;
    return reasons.has(field) ? passwordFieldMessage(reasons.get(field)) : message;
  };
  const lock = ['saving', 'checking', 'unknown'].includes(state.kind);
  const input = flow.input ?? empty;
  const account = session.account;
  const toMail = done?.setupStep === 'verify_email';
  const notice =
    state.kind === 'saving'
      ? { tone: 'neutral' as const, message: text.saving }
      : state.kind === 'checking'
        ? { tone: 'neutral' as const, message: text.checking }
        : state.kind === 'unknown'
          ? { tone: 'warning' as const, message: withInquiry(text.unknown, flow.inquiryId) }
          : state.kind === 'failed' && error?.code === 'NOT_DONE'
            ? { tone: 'error' as const, message: text.notDone }
            : state.kind === 'failed' && error?.code === 'ACCOUNT_CHANGED'
              ? followFailed
                ? { tone: 'error' as const, message: text.followFailed }
                : { tone: 'neutral' as const, message: text.following }
              : state.kind === 'failed'
                ? { tone: 'error' as const, message: withInquiry(text.failed, flow.inquiryId) }
                : null;
  return (
    <AuthFrame
      bar={{
        hint: text.hint,
        user: account ? `${account.name} (${account.role === 'admin' ? '관리자' : '직원'})` : '',
        onLogout: () => runtime.requestLogout(),
      }}
    >
      <form
        ref={formRef}
        className="auth-fields"
        noValidate
        aria-labelledby="first-password-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (!done) void flow.save();
        }}
      >
        <h1 id="first-password-title" data-page-title tabIndex={-1} className="t-page-title">
          새 비밀번호 정하기
        </h1>
        <p>{text.lead}</p>
        {notice && (
          <Notice
            ref={noticeRef}
            tone={notice.tone}
            actions={
              state.kind === 'unknown' ? (
                <Button onClick={() => void flow.checkNow()}>다시 확인</Button>
              ) : (
                followFailed && <Button onClick={() => void follow()}>다시 확인</Button>
              )
            }
          >
            {notice.message}
          </Notice>
        )}
        {done ? (
          <Notice
            tone="success"
            title="비밀번호를 바꿨습니다."
            actions={
              <Button
                ref={goRef}
                variant="primary"
                onClick={() => {
                  runtime.acceptAccount(done);
                }}
              >
                {toMail ? '다음: 복구 이메일 등록' : '업무 시작 (마이페이지)'}
              </Button>
            }
          >
            {toMail ? text.doneToMail : text.doneToWork}
          </Notice>
        ) : (
          <>
            <PasswordInput
              label="새 비밀번호"
              value={input.newPassword}
              onChange={(event) =>
                flow.change({ ...input, newPassword: event.target.value }, 'newPassword')
              }
              autoComplete="new-password"
              inputMode="numeric"
              readOnly={lock}
              error={fieldError('newPassword')}
              help="숫자 4~10자리. 관리자에게 받은 비밀번호와 달라야 합니다."
            />
            <PasswordInput
              label="새 비밀번호 확인"
              value={input.newPasswordConfirm}
              onChange={(event) =>
                flow.change(
                  { ...input, newPasswordConfirm: event.target.value },
                  'newPasswordConfirm',
                )
              }
              autoComplete="new-password"
              inputMode="numeric"
              readOnly={lock}
              error={fieldError('newPasswordConfirm')}
            />
            {(!lock || state.kind === 'saving') && (
              <Button
                variant="primary"
                type="submit"
                busy={state.kind === 'saving'}
                busyLabel="바꾸는 중…"
              >
                새 비밀번호 저장
              </Button>
            )}
          </>
        )}
      </form>
    </AuthFrame>
  );
}
