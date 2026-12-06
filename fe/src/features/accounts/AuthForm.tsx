import { useEffect, useId, useLayoutEffect, useReducer, useRef } from 'react';
import { Link } from 'react-router';
import { countChars } from '@wccm/shared';
import { accountsApi } from '../../api/accounts';
import { ApiError, ConnectionError } from '../../api/client';
import { authMessages, errorMessage, loginLockedMessage, sessionMessage } from '../../api/messages';
import { useAppRuntime, useAppSnapshot } from '../../app/AppContext';
import { TextInput, PasswordInput } from '../../components/TextInput';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { AuthFrame } from './AuthFrame';

type Field = 'name' | 'password' | 'confirm';
type Phase = 'idle' | 'busy' | 'checking' | 'unknown' | 'already';
interface FormState {
  name: string;
  password: string;
  confirm: string;
  errors: Partial<Record<Field, string>>;
  phase: Phase;
  message: string;
}
type Action =
  { type: 'edit'; field: Field; value: string } | { type: 'status'; patch: Partial<FormState> };
const initial: FormState = {
  name: '',
  password: '',
  confirm: '',
  errors: {},
  phase: 'idle',
  message: '',
};
function reducer(state: FormState, action: Action): FormState {
  if (action.type === 'status') return { ...state, ...action.patch };
  const errors = { ...state.errors };
  delete errors[action.field];
  return { ...state, [action.field]: action.value, errors };
}
// A2/A3는 로그인 전 요청이므로 요청 번호 기반 useSaveFlow가 아닌 API 명세의 별도 확인 절차를 따릅니다.
export function AuthForm({ setup = false }: { setup?: boolean }) {
  const runtime = useAppRuntime();
  const session = useAppSnapshot();
  const api = accountsApi(runtime.api);
  const [state, dispatch] = useReducer(reducer, initial);
  const formRef = useRef<HTMLFormElement>(null);
  const firstRef = useRef<HTMLInputElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const focusError = useRef(false);
  const interrupted = useRef(false);
  const id = useRef(crypto.randomUUID());
  const reasonId = useId();
  const titleId = useId();
  useEffect(() => {
    firstRef.current?.focus();
    return () => {
      controller.current?.abort();
    };
  }, []);
  useEffect(
    () =>
      runtime.registerCleanup(() => {
        controller.current?.abort();
        busy.current = false;
        dispatch({ type: 'status', patch: initial });
      }),
    [runtime],
  );
  useLayoutEffect(() => {
    const invalid = formRef.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]');
    if (focusError.current && invalid) {
      invalid.focus();
      focusError.current = false;
    }
  }, [state.errors]);
  useLayoutEffect(() => {
    if (state.message) noticeRef.current?.focus();
  }, [state.message]);
  const change = (field: Field, value: string) => dispatch({ type: 'edit', field, value });
  const status = (patch: Partial<FormState>) => dispatch({ type: 'status', patch });
  async function check(signal: AbortSignal) {
    status({ phase: 'checking', message: authMessages.setupChecking });
    try {
      const installed = await api.setupStatus(signal);
      if (signal.aborted) return;
      if (installed) runtime.setupFinished();
      else status({ phase: 'idle', message: authMessages.setupNotDone });
    } catch (error) {
      if (!signal.aborted && !(error instanceof ApiError && error.handled))
        status({ phase: 'unknown', message: authMessages.setupUnknown });
    }
  }
  async function submit() {
    if (busy.current || ['unknown', 'checking', 'already'].includes(state.phase)) return;
    const errors: FormState['errors'] = {};
    if (!state.name.trim()) errors.name = '이름을 입력하세요.';
    else if (setup && countChars(state.name) > 50)
      errors.name = `이름은 50자까지 입력할 수 있습니다. ${countChars(state.name) - 50}자를 줄이세요.`;
    if (!state.password) errors.password = '비밀번호를 입력하세요.';
    else if (!/^[0-9]{4,10}$/.test(state.password))
      errors.password = '비밀번호는 숫자 4~10자리로 입력하세요.';
    if (setup && !errors.password && state.confirm !== state.password)
      errors.confirm = '비밀번호 확인이 맞지 않습니다. 같은 번호를 입력하세요.';
    if (Object.keys(errors).length) {
      focusError.current = true;
      status({ errors });
      return;
    }
    busy.current = true;
    const request = new AbortController();
    controller.current = request;
    const generation = runtime.getGeneration();
    status({ phase: 'busy', errors: {}, message: '' });
    try {
      const account = setup
        ? await api.setup(
            {
              id: id.current,
              name: state.name.trim(),
              password: state.password,
              passwordConfirm: state.confirm,
            },
            request.signal,
          )
        : await api.login(
            { loginName: state.name.trim(), password: state.password },
            request.signal,
          );
      if (!request.signal.aborted && runtime.getGeneration() === generation)
        runtime.acceptAccount(account);
    } catch (error) {
      if (
        request.signal.aborted ||
        runtime.getGeneration() !== generation ||
        (error instanceof ApiError && error.handled)
      )
        return;
      if (setup && error instanceof ConnectionError) {
        interrupted.current = true;
        await check(request.signal);
      } else if (error instanceof ApiError && error.code === 'INSTALL_REQUIRED') {
        runtime.finishBootstrap(false);
        void runtime.forceNavigate('/setup');
      } else if (setup && error instanceof ApiError && error.code === 'ALREADY_INSTALLED') {
        if (interrupted.current) runtime.setupFinished();
        else status({ phase: 'already', message: error.message });
      } else {
        const message =
          error instanceof ApiError
            ? error.code === 'LOGIN_LOCKED'
              ? loginLockedMessage(error.details['retryAfterSeconds'])
              : errorMessage(error.code, error.status)
            : setup
              ? authMessages.setupFailed
              : authMessages.loginFailed;
        status({
          phase: 'idle',
          message:
            message +
            (error instanceof ApiError && error.traceId ? ` 문의 번호: ${error.traceId}` : ''),
        });
      }
    } finally {
      busy.current = false;
    }
  }
  const reason = session.loginNotice || sessionMessage(session.sessionReason);
  const locked = state.phase === 'busy';
  return (
    <AuthFrame>
      <form
        ref={formRef}
        className="auth-fields"
        noValidate
        aria-labelledby={titleId}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1
          id={titleId}
          data-page-title
          tabIndex={-1}
          className={setup ? 't-page-title' : 'auth-title'}
        >
          {setup ? '처음 설정: 관리자 계정 만들기' : '로그인'}
        </h1>
        {setup && (
          <p>
            이 프로그램을 처음 씁니다. 관리자 계정을 하나 만드세요. 이 계정으로 직원 계정을 만들고
            관리합니다. 이 화면은 한 번만 쓸 수 있습니다.
          </p>
        )}
        {!setup && reason && (
          <Notice tone={session.sessionReason === 'account_suspended' ? 'error' : 'info'}>
            <span id={reasonId}>{reason}</span>
          </Notice>
        )}
        {state.message && (
          <div ref={noticeRef} tabIndex={-1}>
            <Notice
              tone={
                state.phase === 'checking'
                  ? 'neutral'
                  : state.phase === 'unknown'
                    ? 'warning'
                    : 'error'
              }
            >
              {state.message}
              {state.phase === 'unknown' && (
                <Button
                  onClick={() => {
                    if (busy.current) return;
                    busy.current = true;
                    const next = new AbortController();
                    controller.current = next;
                    void check(next.signal).finally(() => {
                      busy.current = false;
                    });
                  }}
                >
                  다시 확인
                </Button>
              )}
            </Notice>
          </div>
        )}
        {state.phase === 'already' ? (
          <Link
            className="btn btn-primary"
            to="/login"
            onClick={() => runtime.finishBootstrap(true)}
          >
            로그인 화면으로
          </Link>
        ) : (
          <>
            {setup && locked && (
              <Notice tone="neutral">
                관리자 계정을 만드는 중입니다… 버튼을 다시 누르지 않아도 됩니다.
              </Notice>
            )}
            <TextInput
              ref={firstRef}
              label="이름"
              value={state.name}
              onChange={(event) => change('name', event.target.value)}
              autoComplete="username"
              readOnly={locked}
              error={state.errors.name}
              aria-describedby={!setup && reason ? reasonId : undefined}
              help={
                setup
                  ? '로그인할 때 이 이름을 그대로 입력합니다. 1~50자. 별도 아이디는 없습니다.'
                  : '동명이인은 이름 뒤 번호까지 입력하세요. 예: 김하늘(1)'
              }
            />
            <PasswordInput
              label="비밀번호"
              value={state.password}
              onChange={(event) => change('password', event.target.value)}
              autoComplete={setup ? 'new-password' : 'current-password'}
              inputMode="numeric"
              readOnly={locked}
              error={state.errors.password}
              help="숫자 4~10자리"
            />
            {setup && (
              <PasswordInput
                label="비밀번호 확인"
                value={state.confirm}
                onChange={(event) => change('confirm', event.target.value)}
                autoComplete="new-password"
                inputMode="numeric"
                readOnly={locked}
                error={state.errors.confirm}
              />
            )}
            <Button
              variant="primary"
              type="submit"
              busy={locked}
              busyLabel={setup ? '만드는 중…' : '로그인 중…'}
              disabled={state.phase === 'unknown' || state.phase === 'checking'}
            >
              {setup ? (
                '관리자 계정 만들기'
              ) : (
                <>
                  로그인
                  <svg className="auth-arrow" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M9.3 3.3 8.6 4l3.5 3.5H2v1h10.1L8.6 12l.7.7L14 8z" />
                  </svg>
                </>
              )}
            </Button>
          </>
        )}
        {!setup && (
          <div className="auth-foot">
            <Link className="link" to="/password-help">
              관리자 비밀번호 찾기
            </Link>
            <span className="field-help">직원은 관리자에게 비밀번호 재설정을 요청하세요.</span>
          </div>
        )}
      </form>
    </AuthFrame>
  );
}
