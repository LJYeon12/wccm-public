// S-03 복구 이메일 등록·인증(FS-09-08, UI 시안 S03, 계정·인증 API A8, A9, A10, F04 3절 오류 표).
// 업무 진입 전 화면(/recovery-email)과 업무 중 SETUP_REQUIRED로 여는 창(API T8)이 같이 씁니다.
// A9, A10은 요청 번호를 붙이는 저장이라 useSaveFlow가 요청 번호와 결과 확인을 맡습니다(FR-SV-05).
// 오류는 보낸 요청의 실패와 결과 확인의 실패를 같은 처리기로 받습니다. 결과 확인으로 받은 실패(예: CODE_INCORRECT)도
// 같은 안내가 나오게 하기 위해서입니다.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  accountsApi,
  parseCodeSent,
  parseVerified,
  type VerifiedAccount,
  type CodeInput,
} from '../../api/accounts';
import {
  ApiError,
  ConnectionError,
  parseApiError,
  record,
  type CheckResult,
} from '../../api/client';
import {
  codeIncorrectMessage,
  codeRateLimitedMessage,
  EMAIL_PATTERN,
  passwordIncorrectMessage,
  passwordFieldMessage,
  recoveryMessages as text,
  myAccountMessages,
  formatWait,
  waitHint,
  withInquiry,
} from '../../api/messages';
import { useAppRuntime, useAppSnapshot, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { Steps, type StepItem } from '../../components/Steps';
import { PasswordInput, TextInput } from '../../components/TextInput';

type Step = 'pw' | 'mail' | 'code' | 'done';
const RESEND_MS = 60_000;
// 처리기가 따로 안내하는 코드. 일반 실패 안내에서 뺍니다.
const sendHandled = new Set(['EMAIL_IN_USE', 'PASSWORD_REVERIFY_REQUIRED', 'VALIDATION_FAILED']);
const verifyHandled = new Set([
  'CODE_INCORRECT',
  'CODE_EXPIRED',
  'CODE_ATTEMPTS_EXCEEDED',
  'NO_PENDING_CODE',
  'EMAIL_IN_USE',
  'VALIDATION_FAILED',
]);

/**
 * 결과 확인의 실패 결과를 오류 처리기에 넘기고 원래 결과를 그대로 돌려줍니다. 지나간 확인(사용자가 그사이 주소를
 * 바꾼 경우 등)의 결과는 화면을 바꾸지 않게 지금 요청일 때만 넘깁니다(검토 R6, FR-SY-06).
 */
async function checkWith(
  check: Promise<CheckResult>,
  isCurrent: () => boolean,
  onError: (error: ApiError) => void,
): Promise<CheckResult> {
  const result = await check;
  if (result.status === 'done' && result.resultStatus >= 400 && isCurrent())
    onError(parseApiError(result.result, result.resultStatus));
  return result;
}

export function RecoveryEmailForm({
  dialog = false,
  changing = false,
  onCancel,
  onVerified,
}: {
  /** 업무 중 창이면 제목은 창이 그리고, 완료 버튼도 창이 둡니다. */
  dialog?: boolean;
  changing?: boolean;
  onCancel?: () => void;
  onVerified?: (account: VerifiedAccount) => void;
}) {
  const runtime = useAppRuntime();
  const session = useAppSnapshot();
  const api = accountsApi(runtime.api);
  const [step, setStep] = useState<Step>('mail');
  const [needPw, setNeedPw] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const [verifiedAccount, setVerifiedAccount] = useState<VerifiedAccount | null>(null);
  const [afterCheck, setAfterCheck] = useState(false);
  const [mailError, setMailError] = useState('');
  const [currentError, setCurrentError] = useState('');
  const [resendAt, setResendAt] = useState(0);
  const [rate, setRate] = useState({ until: 0, seconds: 0 });
  const [now, setNow] = useState(() => Date.now());
  // 번호 칸의 안내. 번호를 쓸 수 없게 되면(dead) 칸을 새로 만들어 입력과 요청 번호를 버립니다.
  const [code, setCode] = useState({ round: 0, error: '', locked: false, dead: false });
  const interrupted = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);
  const mailNoticeRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  function onSendError(error: ApiError) {
    if (changing && error.code === 'PASSWORD_INCORRECT') {
      setCurrentError(passwordIncorrectMessage(error.details['remainingAttempts']));
    } else if (changing && error.code === 'PASSWORD_REVERIFY_REQUIRED') {
      setCurrentError(text.passwordRequired);
    } else if (error.code === 'PASSWORD_REVERIFY_REQUIRED') {
      setNeedPw(true);
      setStep('pw');
    } else if (error.code === 'EMAIL_IN_USE') setMailError(text.emailInUse);
    else if (error.code === 'VALIDATION_FAILED') {
      const fields = error.details['fields'];
      if (Array.isArray(fields))
        for (const item of fields) {
          const { field, reason } = record(item);
          if (field === 'currentPassword' && changing)
            setCurrentError(
              reason === 'required' ? text.passwordRequired : passwordFieldMessage(reason),
            );
          if (field === 'email')
            setMailError(reason === 'required' ? text.emailRequired : text.emailFormat);
        }
    } else if (error.code === 'RATE_LIMITED') {
      const raw = error.details['retryAfterSeconds'];
      const seconds = typeof raw === 'number' && raw > 0 ? Math.ceil(raw) : 60;
      const at = Date.now();
      setNow(at);
      setRate({ until: at + seconds * 1000, seconds });
    }
  }
  const send = useSaveUnit<CodeInput>(
    { id: 'recovery-code', action: '인증번호 보내기', scope: changing ? 'admin' : 'business' },
    {
      initial: { value: changing ? { email: '', currentPassword: '' } : { email: '' }, version: 0 },
      normalize: (value) => ({ ...value, email: value.email.trim().toLowerCase() }),
      validate: ({ email, currentPassword }) => {
        if (changing && !currentPassword) return { currentPassword: text.passwordRequired };
        const value = email.trim();
        if (!value) return { email: text.emailRequired };
        return EMAIL_PATTERN.test(value) ? {} : { email: text.emailFormat };
      },
      send: async ({ input, requestId, isCurrent }) => {
        interrupted.current = false;
        try {
          return await api.sendCode(input, { requestId, isCurrent });
        } catch (error) {
          if (error instanceof ConnectionError) interrupted.current = true;
          else if (error instanceof ApiError && isCurrent()) onSendError(error);
          throw error;
        }
      },
      accept: (raw, sent) => {
        const result = parseCodeSent(raw);
        const at = Date.now();
        // 서버 시각과 PC 시각이 달라도 60초를 넘겨 막지 않습니다.
        const available = Math.min(
          Math.max(Date.parse(result.resendAvailableAt), at),
          at + RESEND_MS,
        );
        setNow(at);
        setResendAt(available);
        setRate({ until: 0, seconds: 0 });
        setSentTo(sent.email);
        // 응답이 끊겨 결과 확인으로 성공을 안 경우입니다. 실제 발송 실패는 알 수 없습니다(API A9).
        setAfterCheck(interrupted.current);
        interrupted.current = false;
        setMailError('');
        setCode((value) => ({ round: value.round + 1, error: '', locked: false, dead: false }));
        // 결과 확인 중 새로 쓴 주소나 비밀번호는 입력 단계에 남깁니다(F04 2절).
        if (
          send.input?.email.trim().toLowerCase() === sent.email &&
          send.input.currentPassword === sent.currentPassword
        )
          setStep('code');
        return { value: sent, version: 0 };
      },
      check: (requestId, isCurrent) =>
        checkWith(runtime.api.checkRequest(requestId, isCurrent), isCurrent, onSendError),
      readLatest: () => Promise.reject(new ConnectionError()),
      invalidate: () => undefined,
    },
  );

  const until = Math.max(resendAt, rate.until);
  useEffect(() => {
    if (until <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  const wait = Math.max(0, Math.ceil((until - now) / 1000));

  // 단계가 바뀌면 그 단계의 첫 칸으로 초점을 옮깁니다(시안의 autoFocus, I-4).
  useLayoutEffect(() => {
    if (step === 'pw') pwRef.current?.focus();
    else if (step === 'mail') (changing ? pwRef : emailRef).current?.focus();
    else if (step === 'done') doneRef.current?.focus();
  }, [step, changing]);
  // 보내기 실패의 초점. 입력 오류는 이메일 칸, 그 밖은 안내입니다.
  useLayoutEffect(() => {
    if (!send.focus || step !== 'mail') return;
    if (changing && (currentError || send.fields['currentPassword'])) pwRef.current?.focus();
    else if (send.focus === 'first-error' || mailError) emailRef.current?.focus();
    else mailNoticeRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 초점 요청이 올 때만 옮깁니다.
  }, [send.focus, send.focusKey]);

  // A8 비밀번호 다시 확인. 요청 번호가 없고 결과 확인도 하지 않습니다(FR-SV-14).
  const [pw, setPw] = useState({ value: '', error: '', notice: '', busy: false, key: 0 });
  async function reverify() {
    if (pw.busy) return;
    if (!pw.value) {
      setPw((value) => ({ ...value, error: text.passwordRequired, key: value.key + 1 }));
      return;
    }
    const generation = runtime.getGeneration();
    setPw((value) => ({ ...value, busy: true, error: '', notice: '' }));
    try {
      await api.reverify(pw.value);
      if (runtime.getGeneration() !== generation) return;
      setPw({ value: '', error: '', notice: '', busy: false, key: 0 });
      // 확인 뒤에는 새 요청 번호로 사용자가 다시 보냅니다. 화면이 A9를 스스로 보내지 않습니다(F04 3절, K9).
      if (send.input) send.change(send.input);
      setStep('mail');
    } catch (error) {
      if (runtime.getGeneration() !== generation || (error instanceof ApiError && error.handled))
        return;
      setPw((value) =>
        error instanceof ApiError && error.code === 'PASSWORD_INCORRECT'
          ? {
              ...value,
              busy: false,
              error: passwordIncorrectMessage(error.details['remainingAttempts']),
              key: value.key + 1,
            }
          : {
              ...value,
              busy: false,
              notice: withInquiry(
                text.reverifyFailed,
                error instanceof ApiError ? error.traceId : undefined,
              ),
            },
      );
    }
  }
  useLayoutEffect(() => {
    if (pw.key) pwRef.current?.focus();
  }, [pw.key]);

  const order: Step[] = needPw ? ['pw', 'mail', 'code', 'done'] : ['mail', 'code', 'done'];
  const labels: Record<Step, string> = {
    pw: '본인 확인',
    mail: '주소 입력',
    code: '인증번호 입력',
    done: '완료',
  };
  const index = order.indexOf(step);
  const steps: StepItem[] = order.map((item, i) => ({
    label: labels[item],
    state: step === 'done' || i < index ? 'done' : i === index ? 'current' : 'todo',
  }));

  const sendState = send.state;
  const sendError = 'error' in sendState ? sendState.error : null;
  const sendFields = sendError?.details['fields'];
  const handledValidation =
    Array.isArray(sendFields) &&
    sendFields.some((item) => {
      const field = record(item)['field'];
      return field === 'email' || (changing && field === 'currentPassword');
    });
  const mailNotice =
    sendState.kind === 'checking'
      ? { tone: 'neutral' as const, message: text.sendChecking }
      : sendState.kind === 'unknown'
        ? { tone: 'warning' as const, message: withInquiry(text.sendUnknown, send.inquiryId) }
        : sendError?.code === 'RATE_LIMITED'
          ? // 남은 시간을 따라 바꾸고, 기다림이 끝나면 지웁니다(F04 3절 RATE_LIMITED, 검토 R7).
            rate.until > now
            ? {
                tone: 'error' as const,
                message: codeRateLimitedMessage(formatWait(Math.ceil((rate.until - now) / 1000))),
              }
            : null
          : sendError?.code === 'MAIL_SEND_FAILED'
            ? { tone: 'error' as const, message: withInquiry(text.sendFailed, send.inquiryId) }
            : sendError &&
                (!sendHandled.has(sendError.code) ||
                  (sendError.code === 'VALIDATION_FAILED' && !handledValidation)) &&
                !(changing && sendError.code === 'PASSWORD_INCORRECT')
              ? { tone: 'error' as const, message: withInquiry(text.sendError, send.inquiryId) }
              : null;
  const sending = sendState.kind === 'saving';

  function verified(account: VerifiedAccount) {
    setVerifiedAccount(account);
    setStep('done');
    onVerified?.(account);
  }

  return (
    <div className="auth-fields">
      {!dialog && !changing && (
        <h1 data-page-title tabIndex={-1} className="t-page-title">
          복구 이메일 등록
        </h1>
      )}
      {!changing && session.adminGranted && step !== 'done' && (
        <Notice tone="warning">{text.granted}</Notice>
      )}
      <p className={changing ? 'field-help' : undefined}>
        {changing ? myAccountMessages.emailKeep : text.lead}
      </p>
      {!changing && <Steps items={steps} />}

      {step === 'pw' && (
        <form
          className="auth-fields"
          noValidate
          aria-label="본인 확인"
          onSubmit={(event) => {
            event.preventDefault();
            void reverify();
          }}
        >
          <p>{text.reverifyLead}</p>
          {pw.notice && (
            <Notice
              tone="error"
              actions={<Button onClick={() => void reverify()}>다시 시도</Button>}
            >
              {pw.notice}
            </Notice>
          )}
          <PasswordInput
            ref={pwRef}
            label="현재 비밀번호"
            value={pw.value}
            onChange={(event) => {
              const value = event.target.value;
              setPw((current) => ({ ...current, value, error: '' }));
            }}
            autoComplete="current-password"
            inputMode="numeric"
            readOnly={pw.busy}
            error={pw.error}
          />
          <div className="btn-row">
            <Button variant="primary" type="submit" busy={pw.busy} busyLabel="확인하는 중…">
              확인
            </Button>
          </div>
        </form>
      )}

      {step === 'mail' && (
        <form
          className="auth-fields"
          noValidate
          aria-label="주소 입력"
          onSubmit={(event) => {
            event.preventDefault();
            if (wait === 0) void send.save();
          }}
        >
          {mailNotice && (
            <Notice
              ref={mailNoticeRef}
              tone={mailNotice.tone}
              actions={
                sendState.kind === 'unknown' && (
                  <Button onClick={() => void send.checkNow()}>다시 확인</Button>
                )
              }
            >
              {mailNotice.message}
            </Notice>
          )}
          <div className={changing ? 'acct-fields' : undefined}>
            {changing && (
              <PasswordInput
                ref={pwRef}
                label="현재 비밀번호"
                value={send.input?.currentPassword ?? ''}
                onChange={(event) => {
                  setCurrentError('');
                  send.change(
                    { email: send.input?.email ?? '', currentPassword: event.target.value },
                    'currentPassword',
                  );
                }}
                inputMode="numeric"
                autoComplete="current-password"
                readOnly={sending}
                error={currentError || send.fields['currentPassword']}
              />
            )}
            <TextInput
              ref={emailRef}
              label={changing ? '새 복구 이메일' : '복구 이메일 주소'}
              value={send.input?.email ?? ''}
              onChange={(event) => {
                setMailError('');
                send.change({ ...send.input, email: event.target.value }, 'email');
              }}
              inputMode="email"
              autoComplete="email"
              readOnly={sending}
              error={mailError || send.fields['email']}
              help="예: name@example.com"
            />
          </div>
          <div className="btn-row">
            <Button
              variant="primary"
              type="submit"
              busy={sending}
              busyLabel="보내는 중…"
              blocked={wait > 0 || ['checking', 'unknown'].includes(sendState.kind)}
              aria-describedby={wait > 0 ? 'recovery-send-wait' : undefined}
            >
              {wait > 0 ? `인증번호 보내기 (${formatWait(wait)})` : '인증번호 보내기'}
            </Button>
            {changing && (
              <Button busy={sending} busyLabel="취소" onClick={onCancel}>
                취소
              </Button>
            )}
          </div>
          {wait > 0 && !sending && (
            <span id="recovery-send-wait" className="field-help">
              인증번호는 마지막으로 보낸 뒤 60초가 지나야 다시 보낼 수 있습니다. 주소를 바꿔도
              같습니다. {formatWait(wait)} 남았습니다.
            </span>
          )}
        </form>
      )}

      {step === 'code' && (
        <>
          {changing && (
            <div className="acct-fields">
              <PasswordInput
                label="현재 비밀번호"
                value={send.input?.currentPassword ?? ''}
                disabled
                autoComplete="current-password"
              />
              <TextInput label="새 복구 이메일" value={sentTo} disabled />
            </div>
          )}
          <CodeStep
            key={code.round}
            sentTo={sentTo}
            changing={changing}
            onCancel={onCancel}
            afterCheck={afterCheck}
            wait={wait}
            error={code.error}
            locked={code.locked}
            dead={code.dead}
            onEdit={() =>
              setCode((value) =>
                value.error && !value.locked && !value.dead ? { ...value, error: '' } : value,
              )
            }
            onCodeError={(next) =>
              setCode((value) => ({
                round: next.dead ? value.round + 1 : value.round,
                error: next.error,
                locked: next.locked,
                dead: next.dead,
              }))
            }
            onEmailInUse={() => {
              setMailError(text.emailInUse);
              setStep('mail');
            }}
            onChangeMail={() => {
              setAfterCheck(false);
              setStep('mail');
            }}
            onResend={() => {
              if (wait > 0 || sending) return;
              setStep('mail');
              void send.save();
            }}
            onVerified={verified}
          />
        </>
      )}

      {step === 'done' && (
        <Notice
          tone="success"
          title="복구 이메일을 등록했습니다."
          actions={
            !dialog && (
              <Button
                ref={doneRef}
                variant="primary"
                onClick={() => {
                  if (verifiedAccount) runtime.completeVerification(verifiedAccount);
                  void runtime.forceNavigate('/me');
                }}
              >
                업무 시작 (마이페이지)
              </Button>
            )
          }
        >
          {dialog ? text.doneInDialog : text.done}
        </Notice>
      )}
    </div>
  );
}

function CodeStep({
  sentTo,
  changing,
  onCancel,
  afterCheck,
  wait,
  error,
  locked,
  dead,
  onEdit,
  onCodeError,
  onEmailInUse,
  onChangeMail,
  onResend,
  onVerified,
}: {
  sentTo: string;
  changing: boolean;
  onCancel: (() => void) | undefined;
  afterCheck: boolean;
  wait: number;
  error: string;
  locked: boolean;
  dead: boolean;
  onEdit: () => void;
  onCodeError: (next: { error: string; locked: boolean; dead: boolean }) => void;
  onEmailInUse: () => void;
  onChangeMail: () => void;
  onResend: () => void;
  onVerified: (account: VerifiedAccount) => void;
}) {
  const runtime = useAppRuntime();
  const api = accountsApi(runtime.api);
  const codeRef = useRef<HTMLInputElement>(null);
  const resendRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  function onVerifyError(apiError: ApiError) {
    switch (apiError.code) {
      case 'CODE_INCORRECT': {
        const remaining = apiError.details['remainingAttempts'];
        const over = !(typeof remaining === 'number' && remaining > 0);
        onCodeError({ error: codeIncorrectMessage(remaining), locked: over, dead: false });
        break;
      }
      case 'CODE_EXPIRED':
        onCodeError({ error: text.codeExpired, locked: false, dead: true });
        break;
      case 'CODE_ATTEMPTS_EXCEEDED':
        onCodeError({ error: text.codeLocked, locked: false, dead: true });
        break;
      case 'NO_PENDING_CODE':
        onCodeError({ error: text.noCode, locked: false, dead: true });
        break;
      case 'EMAIL_IN_USE':
        onEmailInUse();
        break;
    }
  }
  const flow = useSaveUnit<{ code: string }>(
    {
      id: 'recovery-verify',
      action: '복구 이메일 인증',
      scope: changing ? 'admin' : 'business',
      unsavedTitle: text.leaveTitle,
      unsavedMessage: text.leaveMessage,
      saveLabel: text.leaveSave,
    },
    {
      initial: { value: { code: '' }, version: 0 },
      normalize: (value) => ({ code: value.code.trim() }),
      validate: ({ code }) => (/^[0-9]{6}$/.test(code.trim()) ? {} : { code: text.codeFormat }),
      send: async ({ input, requestId, isCurrent }) => {
        try {
          return await api.verifyCode(input, { requestId, isCurrent });
        } catch (failure) {
          if (failure instanceof ApiError && isCurrent()) onVerifyError(failure);
          throw failure;
        }
      },
      accept: (raw, sent) => {
        onVerified(parseVerified(raw));
        return { value: sent, version: 0 };
      },
      check: (requestId, isCurrent) =>
        checkWith(runtime.api.checkRequest(requestId, isCurrent), isCurrent, onVerifyError),
      readLatest: () => Promise.reject(new ConnectionError()),
      invalidate: () => undefined,
    },
  );
  // 시안 S03: 번호를 쓸 수 없게 된 순간과, 그 뒤 다시 보내기가 풀린 순간에 초점을 [인증번호 다시 보내기]로 옮깁니다.
  // 처음 그릴 때는 번호 칸입니다. 5회 틀려 잠긴 경우(locked)도 다시 보내기로 옮깁니다(검토 R5).
  const stopped = locked || dead;
  const ready = stopped && wait === 0;
  useLayoutEffect(() => {
    (stopped ? resendRef.current : codeRef.current)?.focus();
  }, [stopped]);
  useLayoutEffect(() => {
    if (ready) resendRef.current?.focus();
  }, [ready]);
  useLayoutEffect(() => {
    if (!flow.focus || stopped) return;
    if (flow.focus === 'first-error' || error) codeRef.current?.focus();
    else noticeRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 초점 요청이 올 때만 옮깁니다.
  }, [flow.focus, flow.focusKey]);

  const state = flow.state;
  const failure = 'error' in state ? state.error : null;
  const notice =
    state.kind === 'checking'
      ? { tone: 'neutral' as const, message: text.verifyChecking }
      : state.kind === 'unknown'
        ? { tone: 'warning' as const, message: withInquiry(text.verifyUnknown, flow.inquiryId) }
        : failure?.code === 'NOT_DONE'
          ? { tone: 'error' as const, message: text.verifyNotDone }
          : failure && !verifyHandled.has(failure.code)
            ? { tone: 'error' as const, message: withInquiry(text.verifyFailed, flow.inquiryId) }
            : null;
  const busy = state.kind === 'saving';
  const changeMailBlocked = ['saving', 'checking', 'unknown'].includes(state.kind);
  return (
    <form
      className="auth-fields"
      noValidate
      aria-label="인증번호 입력"
      onSubmit={(event) => {
        event.preventDefault();
        if (!stopped) void flow.save();
      }}
    >
      <Notice tone="neutral">
        <b className="auth-sent-to">{sentTo}</b>으로 인증번호를 보냈습니다. 10분 안에 입력하세요.
        주소가 틀렸으면{' '}
        <button
          type="button"
          className="link link-btn"
          aria-disabled={changeMailBlocked || undefined}
          onClick={() => {
            if (!changeMailBlocked) onChangeMail();
          }}
        >
          주소 바꾸기
        </button>
      </Notice>
      {afterCheck && <Notice tone="neutral">{text.sentAfterCheck}</Notice>}
      <TextInput
        ref={codeRef}
        label="인증번호 6자리"
        value={flow.input?.code ?? ''}
        onChange={(event) => {
          onEdit();
          flow.change({ code: event.target.value }, 'code');
        }}
        inputMode="numeric"
        autoComplete="one-time-code"
        readOnly={stopped || busy}
        error={flow.fields['code'] ?? (error || undefined)}
        help={text.codeHelp}
      />
      <div className="btn-row">
        <Button
          variant="primary"
          type="submit"
          busy={busy}
          busyLabel="인증하는 중…"
          blocked={stopped || ['checking', 'unknown'].includes(state.kind)}
        >
          인증
        </Button>
        <Button
          ref={resendRef}
          blocked={wait > 0 || ['saving', 'checking', 'unknown'].includes(state.kind)}
          aria-describedby="recovery-resend-help"
          onClick={onResend}
        >
          {wait > 0 ? `인증번호 다시 보내기 (${formatWait(wait)})` : '인증번호 다시 보내기'}
        </Button>
        {changing && (
          <Button busy={busy} busyLabel="취소" onClick={onCancel}>
            취소
          </Button>
        )}
      </div>
      <span id="recovery-resend-help" className="field-help">
        {waitHint(wait, stopped)}
      </span>
      <span className="field-help">{text.spam}</span>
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
    </form>
  );
}
