// 비밀번호 정하기(/reset#<링크 값>, S-04 링크 단계, FS-09-09, 계정·인증 API A12·A13).
// 메일 링크를 기본 브라우저에서 엽니다. 업무 앱 코드를 싣지 않고(FR-ST-01), 앱 버전 머리글도 붙이지 않습니다.
// 링크 값은 주소에서 지운 뒤 요청 내용으로만 보냅니다(설치형 앱 구조와 배포 문서).
// 브라우저에는 로그인 화면이 없으므로 성공과 링크 오류 안내는 설치한 앱으로 안내합니다(F03 6절).
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { resetApi } from '../src/api/accounts';
import { ApiError, ConnectionError, createApiClient, record } from '../src/api/client';
import { passwordFieldMessage, resetMessages as text, withInquiry } from '../src/api/messages';
import { emptyNewPassword, validateNewPassword, type NewPasswordInput } from '../src/api/passwords';
import { AuthFrame } from '../src/components/AuthFrame';
import { Button } from '../src/components/Button';
import { Notice } from '../src/components/Notice';
import { PasswordInput } from '../src/components/TextInput';

type Field = keyof NewPasswordInput;
type Phase =
  | { kind: 'inspecting' }
  | { kind: 'inspectFailed'; inquiry: string }
  | { kind: 'bad'; reason: string }
  | { kind: 'form' }
  | { kind: 'saving' }
  | { kind: 'checking' }
  | { kind: 'unknown'; inquiry: string }
  | { kind: 'maybeChanged' }
  | { kind: 'done' };
interface State {
  phase: Phase;
  input: NewPasswordInput;
  errors: Partial<Record<Field, string>>;
  /** 저장 실패나 처리되지 않음 안내 */
  notice: string;
  focus: { to: 'error' | 'notice' | 'done'; key: number } | null;
}
type Action =
  | { type: 'edit'; field: Field; value: string }
  | { type: 'set'; patch: Partial<State> }
  | { type: 'focus'; to: NonNullable<State['focus']>['to']; patch?: Partial<State> };
function reducer(state: State, action: Action): State {
  if (action.type === 'edit') {
    const errors = { ...state.errors };
    delete errors[action.field];
    return { ...state, input: { ...state.input, [action.field]: action.value }, errors };
  }
  if (action.type === 'set') return { ...state, ...action.patch };
  return {
    ...state,
    ...action.patch,
    focus: { to: action.to, key: (state.focus?.key ?? 0) + 1 },
  };
}

/** 주소의 # 뒤 링크 값을 읽습니다. 지우는 일은 그린 뒤 한 번만 합니다. */
function readToken(): string {
  const raw = window.location.hash.slice(1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return '';
  }
}
function reasonOf(error: ApiError): string {
  const reason = error.details['reason'];
  return typeof reason === 'string' ? reason : 'not_usable';
}

export function ResetPage() {
  const [token] = useState(readToken);
  const [api] = useState(() => resetApi(createApiClient({ entry: 'reset' })));
  const [state, dispatch] = useReducer(reducer, {
    phase: token ? { kind: 'inspecting' } : { kind: 'bad', reason: 'not_usable' },
    input: emptyNewPassword,
    errors: {},
    notice: '',
    focus: null,
  });
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const started = useRef(false);

  async function inspect() {
    if (busy.current) return;
    busy.current = true;
    dispatch({ type: 'set', patch: { phase: { kind: 'inspecting' } } });
    try {
      await api.inspect(token);
      dispatch({ type: 'set', patch: { phase: { kind: 'form' } } });
    } catch (error) {
      // 처음 확인의 실패도 안내로 초점을 옮깁니다(I-4, 검토 R8).
      dispatch({
        type: 'focus',
        to: 'notice',
        patch: {
          phase:
            error instanceof ApiError && error.code === 'RESET_LINK_INVALID'
              ? { kind: 'bad', reason: reasonOf(error) }
              : {
                  kind: 'inspectFailed',
                  inquiry: error instanceof ApiError ? error.traceId : '',
                },
        },
      });
    } finally {
      busy.current = false;
    }
  }
  useEffect(() => {
    // 링크 값이 방문 기록과 화면 주소에 남지 않게 지웁니다.
    if (window.location.hash)
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (started.current || !token) return;
    started.current = true;
    void inspect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 처음 열 때 한 번만 확인합니다.
  }, []);
  useLayoutEffect(() => {
    if (!state.focus) return;
    if (state.focus.to === 'error')
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    else if (state.focus.to === 'done') doneRef.current?.focus();
    else noticeRef.current?.focus();
  }, [state.focus]);

  // A13 응답이 끊기면 A12로 확인합니다. used이면 바뀌었을 수 있고, usable이면 처리되지 않은 것입니다(API A13).
  async function check() {
    dispatch({ type: 'set', patch: { phase: { kind: 'checking' }, notice: '' } });
    try {
      await api.inspect(token);
      dispatch({
        type: 'focus',
        to: 'notice',
        patch: { phase: { kind: 'form' }, notice: text.notDone },
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'RESET_LINK_INVALID') {
        const reason = reasonOf(error);
        dispatch({
          type: 'focus',
          to: 'notice',
          patch: { phase: reason === 'used' ? { kind: 'maybeChanged' } : { kind: 'bad', reason } },
        });
      } else
        dispatch({
          type: 'focus',
          to: 'notice',
          patch: {
            phase: { kind: 'unknown', inquiry: error instanceof ApiError ? error.traceId : '' },
          },
        });
    }
  }
  async function save() {
    if (busy.current || state.phase.kind !== 'form') return;
    const errors = validateNewPassword(state.input);
    if (Object.keys(errors).length) {
      dispatch({ type: 'focus', to: 'error', patch: { errors } });
      return;
    }
    busy.current = true;
    dispatch({ type: 'set', patch: { phase: { kind: 'saving' }, notice: '', errors: {} } });
    try {
      await api.complete({ token, ...state.input });
      dispatch({ type: 'focus', to: 'done', patch: { phase: { kind: 'done' } } });
    } catch (error) {
      if (error instanceof ConnectionError) {
        await check();
        return;
      }
      const apiError = error instanceof ApiError ? error : new ApiError(500, 'SERVER_ERROR');
      if (apiError.code === 'RESET_LINK_INVALID') {
        dispatch({
          type: 'focus',
          to: 'notice',
          patch: { phase: { kind: 'bad', reason: reasonOf(apiError) } },
        });
      } else if (
        apiError.code === 'VALIDATION_FAILED' &&
        Array.isArray(apiError.details['fields'])
      ) {
        const fieldErrors: State['errors'] = {};
        for (const item of apiError.details['fields']) {
          const field = record(item)['field'];
          if (field === 'newPassword' || field === 'newPasswordConfirm')
            fieldErrors[field] = passwordFieldMessage(record(item)['reason']);
        }
        dispatch({
          type: 'focus',
          to: 'error',
          patch: { phase: { kind: 'form' }, errors: fieldErrors },
        });
      } else {
        dispatch({
          type: 'focus',
          to: 'notice',
          patch: { phase: { kind: 'form' }, notice: withInquiry(text.failed, apiError.traceId) },
        });
      }
    } finally {
      busy.current = false;
    }
  }

  const phase = state.phase;
  const lock = ['saving', 'checking', 'unknown'].includes(phase.kind);
  const showForm = ['form', 'saving', 'checking', 'unknown'].includes(phase.kind);
  return (
    <div className="ds">
      <AuthFrame>
        <div className="auth-fields">
          <h1 data-page-title tabIndex={-1} className="t-page-title">
            관리자 새 비밀번호 정하기
          </h1>
          {phase.kind === 'inspecting' && <Notice tone="neutral">{text.inspecting}</Notice>}
          {phase.kind === 'inspectFailed' && (
            <Notice
              ref={noticeRef}
              tone="error"
              actions={<Button onClick={() => void inspect()}>다시 시도</Button>}
            >
              {withInquiry(text.inspectFailed, phase.inquiry)}
            </Notice>
          )}
          {phase.kind === 'bad' && (
            <Notice ref={noticeRef} tone="error">
              {phase.reason === 'expired' ? text.expired : text.unusable} {text.requestAgain}
            </Notice>
          )}
          {phase.kind === 'maybeChanged' && (
            <Notice ref={noticeRef} tone="warning">
              {text.maybeChanged}
            </Notice>
          )}
          {phase.kind === 'done' && (
            <Notice ref={doneRef} tone="success" title={text.doneTitle}>
              {text.done}
            </Notice>
          )}
          {showForm && (
            <form
              ref={formRef}
              className="auth-fields"
              noValidate
              aria-label="새 비밀번호 정하기"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <p>{text.linkLead}</p>
              <span className="field-help">{text.linkHelp}</span>
              {state.notice && phase.kind === 'form' && (
                <Notice ref={noticeRef} tone="error">
                  {state.notice}
                </Notice>
              )}
              {phase.kind === 'saving' && <Notice tone="neutral">{text.saving}</Notice>}
              {phase.kind === 'checking' && <Notice tone="neutral">{text.checking}</Notice>}
              {phase.kind === 'unknown' && (
                <Notice
                  ref={noticeRef}
                  tone="warning"
                  actions={<Button onClick={() => void check()}>다시 확인</Button>}
                >
                  {withInquiry(text.unknown, phase.inquiry)}
                </Notice>
              )}
              <PasswordInput
                label="새 비밀번호"
                value={state.input.newPassword}
                onChange={(event) =>
                  dispatch({ type: 'edit', field: 'newPassword', value: event.target.value })
                }
                autoComplete="new-password"
                inputMode="numeric"
                readOnly={lock}
                error={state.errors.newPassword}
                help="숫자 4~10자리"
              />
              <PasswordInput
                label="새 비밀번호 확인"
                value={state.input.newPasswordConfirm}
                onChange={(event) =>
                  dispatch({ type: 'edit', field: 'newPasswordConfirm', value: event.target.value })
                }
                autoComplete="new-password"
                inputMode="numeric"
                readOnly={lock}
                error={state.errors.newPasswordConfirm}
              />
              {(!lock || phase.kind === 'saving') && (
                <div className="btn-row">
                  <Button
                    variant="primary"
                    type="submit"
                    busy={phase.kind === 'saving'}
                    busyLabel="저장하는 중…"
                  >
                    새 비밀번호 저장
                  </Button>
                </div>
              )}
            </form>
          )}
        </div>
      </AuthFrame>
    </div>
  );
}
