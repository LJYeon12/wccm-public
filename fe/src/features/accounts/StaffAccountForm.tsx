// S-50 A15~A22: 입력과 결과 확인은 공통 저장 단위에 둡니다.
import { useLayoutEffect, useRef, useState } from 'react';
import { countChars } from '@wccm/shared';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { ApiError, ConnectionError, parseApiError, record } from '../../api/client';
import { parseAccount } from '../../api/accounts';
import { staffAccountsApi, type StaffAction, type StaffAccount } from '../../api/staffAccounts';
import { passwordFieldMessage, staffMessages, withInquiry } from '../../api/messages';
import { validateNewPassword } from '../../api/passwords';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { UnsavedDialog } from '../../components/UnsavedDialog';
import { Notice } from '../../components/Notice';
import { PasswordInput, TextInput } from '../../components/TextInput';

export const staffActions = {
  name: ['이름을 바꿀까요?', '이름 변경', '이름을 바꿨습니다.'],
  suspend: ['계정 사용을 중지할까요?', '사용 중지', '계정 사용을 중지했습니다.'],
  resume: ['계정을 다시 사용하게 할까요?', '다시 사용', '계정을 다시 사용할 수 있게 했습니다.'],
  'grant-admin': ['관리자 권한을 줄까요?', '관리자 권한 주기', '관리자 권한을 줬습니다.'],
  'revoke-admin': ['관리자 권한을 해제할까요?', '권한 해제', '관리자 권한을 해제했습니다.'],
  'password-reset': [
    '비밀번호를 재설정할까요?',
    '재설정',
    '비밀번호를 재설정했습니다. 새 초기 비밀번호를 직원에게 직접 전달하세요.',
  ],
  'unlock-login': ['', '잠금 풀기', '로그인 잠금을 풀었습니다.'],
} as const;
const notes: Record<StaffAction, string[]> = {
  name: [
    '바뀐 이름은 목록과 다음 로그인에 씁니다.',
    '이미 저장한 문서 본문과 과거 저장자 표시는 당시 이름을 그대로 둡니다.',
    '사건 담당은 바뀌지 않습니다.',
  ],
  suspend: [
    '이 계정의 모든 로그인이 바로 종료되고, 열린 화면에서도 조회와 수정이 막힙니다.',
    '저장하지 않은 수정은 남지 않습니다. 정식 저장한 자료는 그대로입니다.',
    '담당 사건은 자동으로 넘어가지 않습니다. 필요하면 사건 상세에서 담당을 바꾸세요.',
  ],
  resume: [
    '다시 로그인해야 합니다. 이전 로그인은 되살아나지 않습니다.',
    '현재 권한과 담당을 그대로 적용합니다. 넘긴 사건이 돌아오거나 완료 사건이 다시 열리지는 않습니다.',
  ],
  'grant-admin': [
    '기존 관리자의 권한은 그대로입니다.',
    '이 직원이 다음 화면으로 이동하면 복구 이메일을 등록하고 인증해야 업무를 계속할 수 있습니다(이미 인증한 주소가 있으면 다시 하지 않습니다).',
  ],
  'revoke-admin': [
    '일반 직원으로 바뀝니다. 계정, 담당 사건, 사용 상태는 바뀌지 않습니다.',
    '다음 요청부터 관리자 메뉴가 사라집니다.',
  ],
  'password-reset': [
    '이 직원의 모든 기기에서 로그인이 종료되고, 저장하지 않은 수정은 남지 않습니다.',
    '직원은 새 초기 비밀번호로 로그인한 뒤 본인 비밀번호로 바꿔야 업무를 시작합니다.',
    '새 초기 비밀번호는 직원에게 직접 전달하세요. 다시 볼 수 없습니다.',
  ],
  'unlock-login': [],
};
interface Input {
  name: string;
  newPassword: string;
  newPasswordConfirm: string;
  currentPassword: string;
}
const empty: Input = { name: '', newPassword: '', newPasswordConfirm: '', currentPassword: '' };
interface Props {
  target?: StaffAccount;
  action?: StaffAction;
  refresh: () => void;
  onClose?: () => void;
  onDone: (message: string) => void;
  onChanged: (error: ApiError) => void;
  onUnlocked?: () => void;
  conflictRef?: React.RefObject<HTMLDivElement | null>;
}
export function StaffAccountForm({
  target,
  action,
  refresh,
  onClose,
  onDone,
  onChanged,
  onUnlocked,
  conflictRef,
}: Props) {
  const runtime = useAppRuntime();
  const api = staffAccountsApi(runtime.api);
  const create = !target || !action;
  const nameNeeded = create || action === 'name';
  const newPasswordNeeded = create || action === 'password-reset';
  const passwordNeeded =
    action === 'password-reset' || action === 'grant-admin' || action === 'revoke-admin';
  const newId = useRef(crypto.randomUUID());
  const [baselineAccount, setBaselineAccount] = useState(target);
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  const passwordRef = useRef<HTMLInputElement>(null);
  const [exitPending, setExitPending] = useState(false);
  const [created, setCreated] = useState('');
  const label = create ? '계정 만들기' : staffActions[action][1];
  function handleFailure(error: unknown, isCurrent: () => boolean) {
    if (!isCurrent() || !(error instanceof ApiError)) return;
    if (error.code === 'LAST_ADMIN') refresh();
    if (['ACCOUNT_CHANGED', 'TARGET_NOT_STAFF', 'TARGET_DELETED'].includes(error.code))
      onChanged(error);
  }
  const flow = useSaveUnit<Input>(
    { id: create ? 'staff-create' : `staff-${target.id}-${action}`, action: label, scope: 'admin' },
    {
      initial: { value: { ...empty, name: create ? '' : target.baseName }, version: 0 },
      normalize: (value) => ({ ...value, name: value.name.trim() }),
      validate: (value) => {
        const errors: Record<string, string> = {};
        if (nameNeeded && !value.name.trim()) errors['name'] = '이름을 입력하세요.';
        else if (nameNeeded && countChars(value.name) > 50)
          errors['name'] = '이름은 50자까지 입력할 수 있습니다.';
        if (newPasswordNeeded) Object.assign(errors, validateNewPassword(value));
        if (passwordNeeded && !value.currentPassword)
          errors['currentPassword'] = '내 현재 비밀번호를 입력하세요.';
        return errors;
      },
      send: async ({ input, requestId, isCurrent }) => {
        try {
          const current = { requestId, isCurrent };
          if (create)
            return await api.create(
              {
                id: newId.current,
                name: input.name,
                initialPassword: input.newPassword,
                initialPasswordConfirm: input.newPasswordConfirm,
              },
              current,
            );
          const base = baselineAccount ?? target;
          const expected = { baseName: base.baseName, role: base.role, status: base.status };
          switch (action) {
            case 'name':
              return await api.action(target.id, action, { name: input.name, expected }, current);
            case 'grant-admin':
            case 'revoke-admin':
              return await api.action(
                target.id,
                action,
                { currentPassword: input.currentPassword, expected },
                current,
              );
            case 'password-reset':
              return await api.action(
                target.id,
                action,
                {
                  newPassword: input.newPassword,
                  newPasswordConfirm: input.newPasswordConfirm,
                  currentPassword: input.currentPassword,
                  expected,
                },
                current,
              );
            case 'unlock-login':
              return await api.action(target.id, action, undefined, current);
            default:
              return await api.action(target.id, action, { expected }, current);
          }
        } catch (error) {
          handleFailure(error, isCurrent);
          throw error;
        }
      },
      accept: (raw, sent) => {
        if (create) {
          const result = parseAccount(raw);
          setCreated(
            `계정을 만들었습니다. 로그인 이름: ${result.loginName}. 초기 비밀번호는 직원에게 직접 전달하세요. 다시 볼 수 없습니다.`,
          );
          newId.current = crypto.randomUUID();
        } else {
          const result =
            action === 'password-reset' || action === 'unlock-login' ? null : parseAccount(raw);
          if (result) setBaselineAccount({ ...target, ...result });
          if (result && target.isSelf && action === 'name') runtime.renameAccount(result);
          if (action === 'unlock-login') onUnlocked?.();
          const message =
            staffActions[action][2] +
            (action === 'name' && result ? ` 로그인 이름: ${result.loginName}` : '');
          onDone(message);
          const latest = flow.input;
          const changedWhileChecking =
            latest &&
            JSON.stringify({ ...latest, name: latest.name.trim() }) !== JSON.stringify(sent);
          if (changedWhileChecking) {
            setCreated(message);
            setExitPending(false);
          } else onClose?.();
        }
        return {
          value: create
            ? empty
            : { ...sent, newPassword: '', newPasswordConfirm: '', currentPassword: '' },
          version: 0,
        };
      },
      // FS-09-02: 생성 실패(NOT_DONE 제외) 때 이름은 두고 비밀번호만 지웁니다. flow.change로 비우면
      // failure()가 설정한 focus: 'error'가 지워지므로 단일 update() 안에서 정리합니다(I-4).
      discardRejectedInput: (value, apiError) => {
        if (
          create &&
          ![
            'VALIDATION_FAILED',
            'DUPLICATE_VALUE',
            'PASSWORD_INCORRECT',
            'CODE_INCORRECT',
            'ASSIGNEE_UNAVAILABLE',
            'FILE_TOO_LARGE',
            'FILE_UNSUPPORTED',
            'NOT_DONE',
          ].includes(apiError.code)
        )
          return { ...value, newPassword: '', newPasswordConfirm: '' };
        if (apiError.code === 'PASSWORD_INCORRECT') return { ...value, currentPassword: '' };
        return value;
      },
      check: async (requestId, isCurrent) => {
        const result = await runtime.api.checkRequest(requestId, isCurrent);
        if (result.status === 'done' && result.resultStatus >= 400)
          handleFailure(parseApiError(result.result, result.resultStatus), isCurrent);
        return result;
      },
      readLatest: () => Promise.reject(new ConnectionError()),
      invalidate: refresh,
    },
  );
  const input = flow.input ?? empty;
  const error = 'error' in flow.state ? flow.state.error : null;
  useLayoutEffect(() => {
    // 중첩 결과 창의 초점 복귀가 끝난 뒤 실패 안내에 초점을 둡니다(I-4).
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      if (flow.focus === 'first-error') {
        const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        if (invalid) invalid.focus();
        else noticeRef.current?.focus();
      } else if (flow.focus) noticeRef.current?.focus();
    });
    return () => {
      active = false;
    };
  }, [flow.focus, flow.focusKey]);
  useLayoutEffect(() => {
    if (error?.code === 'PASSWORD_INCORRECT' && !input.currentPassword)
      passwordRef.current?.focus();
  }, [error, input.currentPassword]);
  const pending = ['saving', 'checking', 'unknown'].includes(flow.state.kind);
  if (exitPending && !pending) setExitPending(false);
  const readOnly = flow.state.kind === 'saving';
  const blocked = !flow.canSave || error?.code === 'LAST_ADMIN';
  function cancel() {
    if (pending) setExitPending(true);
    else {
      flow.leave();
      onClose?.();
    }
  }
  function change(field: keyof Input, value: string) {
    setCreated('');
    flow.change({ ...input, [field]: value }, field);
    if (create && (field === 'newPassword' || field === 'newPasswordConfirm'))
      flow.change(
        { ...input, [field]: value },
        field === 'newPassword' ? 'initialPassword' : 'initialPasswordConfirm',
      );
  }
  const fieldError = (field: keyof Input) => {
    if (
      field === 'currentPassword' &&
      error?.code === 'PASSWORD_INCORRECT' &&
      !input.currentPassword
    ) {
      const remaining = error.details['remainingAttempts'];
      return (
        '내 현재 비밀번호가 맞지 않습니다. 다시 입력하세요. 대상 계정은 바뀌지 않았습니다.' +
        (typeof remaining === 'number' ? ` 남은 시도 ${remaining}회.` : '')
      );
    }
    const apiField =
      create && field === 'newPassword'
        ? 'initialPassword'
        : create && field === 'newPasswordConfirm'
          ? 'initialPasswordConfirm'
          : field;
    const value = flow.fields[field] || flow.fields[apiField];
    if (!value) return undefined;
    const fields = error?.details['fields'];
    const detail = Array.isArray(fields)
      ? fields.map(record).find((item) => item['field'] === apiField)
      : undefined;
    return detail && field !== 'name' ? passwordFieldMessage(detail['reason']) : value;
  };
  const baseNotice =
    flow.state.kind === 'saving'
      ? {
          tone: 'neutral' as const,
          message: staffMessages.saving,
        }
      : flow.notice;
  const message =
    action === 'unlock-login'
      ? baseNotice?.message
      : flow.state.kind === 'checking'
        ? create
          ? staffMessages.createChecking
          : staffMessages.checking
        : flow.state.kind === 'unknown'
          ? create
            ? staffMessages.createUnknown
            : staffMessages.unknown
          : error?.code === 'NOT_DONE'
            ? create
              ? staffMessages.createNotDone
              : staffMessages.notDone
            : flow.state.kind === 'failed' &&
                error?.status &&
                error.status >= 500 &&
                error.code !== 'SERVER_BUSY'
              ? create
                ? staffMessages.createFailed
                : staffMessages.failed
              : baseNotice?.message;
  const notice =
    error?.code === 'PASSWORD_INCORRECT'
      ? null
      : baseNotice && {
          ...baseNotice,
          message:
            (message ?? baseNotice.message) +
            (create &&
            flow.state.kind === 'failed' &&
            error?.code !== 'NOT_DONE' &&
            message !== staffMessages.createFailed
              ? staffMessages.createRetry
              : ''),
        };
  const fields = (
    <>
      {notice && (
        <Notice
          ref={noticeRef}
          tone={notice.tone}
          actions={
            flow.state.kind === 'unknown' && (
              <Button onClick={() => void flow.checkNow()}>다시 확인</Button>
            )
          }
        >
          {withInquiry(notice.message, flow.inquiryId)}
        </Notice>
      )}
      {created && <Notice tone="success">{created}</Notice>}
      {nameNeeded && (
        <TextInput
          label={create ? '로그인 이름' : '새 이름'}
          value={input.name}
          onChange={(event) => change('name', event.target.value)}
          readOnly={readOnly}
          error={fieldError('name')}
          help={`1~50자. 같은 이름이 있으면 번호가 붙습니다. (${countChars(input.name)}/50)`}
        />
      )}
      {newPasswordNeeded && (
        <>
          <PasswordInput
            label={create ? '초기 비밀번호' : '새 초기 비밀번호'}
            value={input.newPassword}
            onChange={(event) => change('newPassword', event.target.value)}
            readOnly={readOnly}
            error={fieldError('newPassword')}
            help="숫자 4~10자리"
            autoComplete="new-password"
            inputMode="numeric"
          />
          <PasswordInput
            label={create ? '초기 비밀번호 확인' : '새 초기 비밀번호 확인'}
            value={input.newPasswordConfirm}
            onChange={(event) => change('newPasswordConfirm', event.target.value)}
            readOnly={readOnly}
            error={fieldError('newPasswordConfirm')}
            autoComplete="new-password"
            inputMode="numeric"
          />
        </>
      )}
      {passwordNeeded && (
        <PasswordInput
          ref={passwordRef}
          label="내 현재 비밀번호 (본인 확인)"
          value={input.currentPassword}
          onChange={(event) => change('currentPassword', event.target.value)}
          readOnly={readOnly}
          error={fieldError('currentPassword')}
          autoComplete="current-password"
          inputMode="numeric"
        />
      )}
    </>
  );
  const submit = (
    <Button
      type="submit"
      form={create ? 'staff-create-form' : 'staff-action-form'}
      variant={action === 'suspend' || action === 'revoke-admin' ? 'danger' : 'primary'}
      busy={readOnly}
      busyLabel={create ? '만드는 중…' : '처리하는 중…'}
      disabled={blocked && !readOnly}
    >
      {label}
    </Button>
  );
  if (create)
    return (
      <section className="section section-pad" aria-labelledby="staff-create-title">
        <h2 id="staff-create-title">새 직원 계정</h2>
        <form
          ref={formRef}
          id="staff-create-form"
          className="side-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void flow.save();
          }}
        >
          {fields}
          {submit}
        </form>
        <p className="field-help">
          초기 비밀번호는 직원에게 직접 전달하세요. 만든 뒤에는 다시 볼 수 없습니다. 직원은 첫
          로그인 때 새 비밀번호로 바꿔야 업무를 시작합니다.
        </p>
      </section>
    );
  if (action === 'unlock-login')
    return (
      <div className="staff-unlock">
        <Button
          variant="ghost"
          size="sm"
          busy={readOnly}
          busyLabel="푸는 중…"
          disabled={blocked && !readOnly}
          aria-label={`로그인 잠금 풀기: ${target.loginName}`}
          onClick={() => void flow.save()}
        >
          잠금 풀기
        </Button>
        {notice && (
          <Notice
            ref={noticeRef}
            tone={notice.tone}
            actions={
              flow.state.kind === 'unknown' && (
                <Button onClick={() => void flow.checkNow()}>다시 확인</Button>
              )
            }
          >
            {withInquiry(notice.message, flow.inquiryId)}
          </Notice>
        )}
      </div>
    );
  return (
    <>
      <Dialog
        title={staffActions[action][0]}
        kicker={target.loginName}
        onCancel={cancel}
        initialFocusRef={cancelRef}
        returnFocusRef={conflictRef}
        actions={
          <>
            <Button ref={cancelRef} onClick={cancel}>
              취소
            </Button>
            {submit}
          </>
        }
      >
        <>
          {(action !== 'name' || input.name.trim()) && (
            <dl className="change-line">
              <dt>바뀔 내용</dt>
              <dd>
                {action === 'suspend'
                  ? '사용 중 → 사용 중지'
                  : action === 'resume'
                    ? '사용 중지 → 사용 중'
                    : action === 'grant-admin'
                      ? '직원 → 관리자'
                      : action === 'revoke-admin'
                        ? '관리자 → 직원'
                        : action === 'name'
                          ? input.name.trim() === (baselineAccount ?? target).baseName
                            ? `바뀌는 내용이 없습니다 (${(baselineAccount ?? target).loginName})`
                            : `새 기본 이름: ${input.name.trim()} (같은 이름이 있으면 번호가 붙습니다)`
                          : '새 초기 비밀번호로 변경'}
              </dd>
            </dl>
          )}
          <ul>
            {notes[action].map((note) => (
              <li key={note}>
                {action === 'password-reset' &&
                target.status === 'suspended' &&
                note === notes['password-reset'][2]
                  ? '이 계정은 사용 중지 상태라, 다시 사용하게 하기 전에는 로그인할 수 없습니다.'
                  : note}
              </li>
            ))}
          </ul>
          <form
            ref={formRef}
            id="staff-action-form"
            className="side-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!blocked) void flow.save();
            }}
          >
            {fields}
          </form>
        </>
      </Dialog>
      {exitPending && pending && (
        <UnsavedDialog
          kind="pending"
          action={label}
          phase={readOnly ? 'saving' : 'unknown'}
          leaveFocusTarget={opener}
          onCancel={() => setExitPending(false)}
          onCheck={() => {
            setExitPending(false);
            void flow.checkNow();
          }}
          onLeave={() => {
            flow.leave();
            onClose?.();
          }}
        />
      )}
    </>
  );
}
