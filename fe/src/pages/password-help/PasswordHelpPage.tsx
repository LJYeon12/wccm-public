// S-04 관리자 비밀번호 찾기의 요청 단계(/password-help, FS-09-09, UI 시안 S04, 계정·인증 API A11).
// 로그인 전 요청이라 요청 번호와 결과 확인이 없습니다. 응답이 끊기면 같은 안내에 "다시 요청" 안내를 더합니다(API A11).
// 입력 칸은 복구 이메일 주소입니다(2026-11-05 사용자 결정).
import { useLayoutEffect, useReducer, useRef } from 'react';
import { Link } from 'react-router';
import { resetApi } from '../../api/accounts';
import { ApiError, ConnectionError } from '../../api/client';
import {
  EMAIL_PATTERN,
  recoveryMessages,
  resetLimitedMessage,
  resetMessages as text,
  withInquiry,
} from '../../api/messages';
import { useAppRuntime } from '../../app/AppContext';
import { AuthFrame } from '../../components/AuthFrame';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { TextInput } from '../../components/TextInput';

type Banner = { tone: 'neutral' | 'error'; message: string } | null;
interface State {
  email: string;
  error: string;
  busy: boolean;
  sent: boolean;
  interrupted: boolean;
  request: Banner;
  resend: Banner;
  /** 초점을 옮길 곳과 요청 번호. 같은 곳이어도 다시 옮기게 번호를 올립니다. */
  focus: { to: 'email' | 'title' | 'request' | 'resend'; key: number } | null;
}
const initial: State = {
  email: '',
  error: '',
  busy: false,
  sent: false,
  interrupted: false,
  request: null,
  resend: null,
  focus: null,
};
function reducer(state: State, patch: Partial<State>): State {
  return { ...state, ...patch };
}

export function PasswordHelpPage() {
  const runtime = useAppRuntime();
  const api = resetApi(runtime.api);
  const [state, update] = useReducer(reducer, initial);
  const busy = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const requestRef = useRef<HTMLDivElement>(null);
  const resendRef = useRef<HTMLDivElement>(null);
  const focusKey = useRef(0);
  const focus = (to: NonNullable<State['focus']>['to']) => ({
    focus: { to, key: ++focusKey.current },
  });
  useLayoutEffect(() => {
    if (!state.focus) return;
    const targets = { email: emailRef, title: titleRef, request: requestRef, resend: resendRef };
    targets[state.focus.to].current?.focus();
  }, [state.focus]);
  useLayoutEffect(() => {
    emailRef.current?.focus();
  }, []);

  async function send(again: boolean) {
    if (busy.current) return;
    const email = state.email.trim();
    if (!email) return update({ error: recoveryMessages.emailRequired, ...focus('email') });
    if (!EMAIL_PATTERN.test(email))
      return update({ error: recoveryMessages.emailFormat, ...focus('email') });
    busy.current = true;
    update({ busy: true, error: '', request: null, resend: null });
    try {
      await api.request({ email });
      update(
        again
          ? { busy: false, resend: { tone: 'neutral', message: text.resent }, ...focus('resend') }
          : { busy: false, sent: true, interrupted: false, ...focus('title') },
      );
    } catch (error) {
      if (error instanceof ApiError && error.handled) return update({ busy: false });
      if (error instanceof ConnectionError) {
        // 서버가 받았는지 모르므로 같은 안내를 보이고 다시 요청 안내를 더합니다(API A11).
        update(
          again
            ? {
                busy: false,
                resend: { tone: 'neutral', message: `${text.resent} ${text.interrupted}` },
                ...focus('resend'),
              }
            : { busy: false, sent: true, interrupted: true, ...focus('title') },
        );
        return;
      }
      const apiError = error instanceof ApiError ? error : null;
      if (apiError?.code === 'VALIDATION_FAILED' && !again)
        return update({ busy: false, error: recoveryMessages.emailFormat, ...focus('email') });
      // 접속 주소별 제한이라 버튼은 막지 않고 다시 할 수 있는 때만 알립니다(F04 3절 RATE_LIMITED).
      const banner: Banner = {
        tone: 'error',
        message:
          apiError?.code === 'RATE_LIMITED'
            ? resetLimitedMessage(apiError.details['retryAfterSeconds'], again)
            : withInquiry(again ? text.resendFailed : text.requestFailed, apiError?.traceId),
      };
      update(
        again
          ? { busy: false, resend: banner, ...focus('resend') }
          : { busy: false, request: banner, ...focus('request') },
      );
    } finally {
      busy.current = false;
    }
  }

  return (
    <AuthFrame>
      {state.sent ? (
        <div className="auth-fields">
          <h1 ref={titleRef} data-page-title tabIndex={-1} className="t-page-title">
            메일을 확인하세요
          </h1>
          <Notice tone="neutral">{text.sent}</Notice>
          {state.interrupted && <p>{text.interrupted}</p>}
          <dl className="kv kv-compact">
            <dt>입력한 주소</dt>
            <dd>{state.email.trim()}</dd>
          </dl>
          <p className="field-help">{text.sentHelp}</p>
          <div className="btn-row">
            <Button
              variant="ghost"
              size="sm"
              aria-describedby="reenter-help"
              onClick={() =>
                update({ sent: false, resend: null, request: null, ...focus('email') })
              }
            >
              주소 다시 입력
            </Button>
            <span id="reenter-help" className="field-help">
              주소가 틀렸다면 고쳐서 다시 요청하세요.
            </span>
          </div>
          {state.resend && (
            <Notice ref={resendRef} tone={state.resend.tone}>
              {state.resend.message}
            </Notice>
          )}
          <Link className="btn btn-primary" to="/login">
            로그인으로 돌아가기
          </Link>
          <div className="btn-row">
            <Button
              busy={state.busy}
              busyLabel="보내는 중…"
              aria-describedby="resend-warn"
              onClick={() => void send(true)}
            >
              재설정 링크 다시 보내기
            </Button>
            <span id="resend-warn" className="field-help">
              {text.resendWarn}
            </span>
          </div>
        </div>
      ) : (
        <form
          className="auth-fields"
          noValidate
          aria-labelledby="password-help-title"
          onSubmit={(event) => {
            event.preventDefault();
            void send(false);
          }}
        >
          <div>
            <Link className="link" to="/login">
              <span aria-hidden="true">← </span>로그인으로 돌아가기
            </Link>
          </div>
          <h1 id="password-help-title" data-page-title tabIndex={-1} className="t-page-title">
            관리자 비밀번호 찾기
          </h1>
          <p>{text.requestLead}</p>
          <p className="field-help">{text.staffHelp}</p>
          {state.request && (
            <Notice ref={requestRef} tone={state.request.tone}>
              {state.request.message}
            </Notice>
          )}
          <TextInput
            ref={emailRef}
            label="복구 이메일 주소"
            value={state.email}
            onChange={(event) => update({ email: event.target.value, error: '' })}
            inputMode="email"
            autoComplete="email"
            readOnly={state.busy}
            error={state.error || undefined}
            help={text.emailHelp}
          />
          <div className="btn-row">
            <Button variant="primary" type="submit" busy={state.busy} busyLabel="요청하는 중…">
              재설정 링크 받기
            </Button>
            <Link className="btn btn-secondary" to="/login">
              취소
            </Link>
          </div>
          <div className="auth-aside">
            <b className="auth-aside-title">복구 이메일을 쓸 수 없을 때</b>
            <span className="field-help">{text.noEmail}</span>
          </div>
        </form>
      )}
    </AuthFrame>
  );
}
