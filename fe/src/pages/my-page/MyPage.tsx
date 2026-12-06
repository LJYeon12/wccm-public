import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { useAppRuntime, useAppSnapshot } from '../../app/AppContext';
import { myAccountMessages as text } from '../../api/messages';
import { Button } from '../../components/Button';
import { Page } from '../../components/Page';
import { ToastProvider, useToast } from '../../components/Toast';
import { UnsavedDialog } from '../../components/UnsavedDialog';
import { PasswordChangeForm } from '../../features/accounts/PasswordChangeForm';
import { RecoveryEmailForm } from '../../features/accounts/RecoveryEmailForm';
import { MyCasesList } from './MyCasesList';
import { UserGuide } from '../user-guide/UserGuide';
import { readGuideTopic } from '../user-guide/guideContent';
import './my-page.css';

export function MyPage() {
  const topic = readGuideTopic(useLocation().state);
  if (topic) return <UserGuide topic={topic} />;

  return (
    <div className="my-page-root">
      <ToastProvider>
        <MyAccount />
      </ToastProvider>
    </div>
  );
}
function MyAccount() {
  const runtime = useAppRuntime();
  const { account } = useAppSnapshot();
  const toast = useToast();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [closing, setClosing] = useState<'password' | 'email' | null>(null);
  const [focus, setFocus] = useState<{ target: 'password' | 'email' } | null>(null);
  const passwordButton = useRef<HTMLButtonElement>(null);
  const emailButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (focus) (focus.target === 'password' ? passwordButton : emailButton).current?.focus();
  }, [focus]);
  if (!account) return null;
  const isAdmin = account.role === 'admin';
  function units(target: 'password' | 'email') {
    return runtime
      .getUnits()
      .filter((unit) =>
        target === 'password' ? unit.id === 'my-password' : unit.id.startsWith('recovery-'),
      );
  }
  function close(target: 'password' | 'email') {
    for (const unit of units(target)) unit.leave();
    if (target === 'password') setPasswordOpen(false);
    else setEmailOpen(false);
    setClosing(null);
    setFocus({ target });
  }
  function cancel(target: 'password' | 'email') {
    if (units(target).some((unit) => unit.phase !== 'idle')) setClosing(target);
    else close(target);
  }
  const pending = closing ? units(closing).find((unit) => unit.phase !== 'idle') : undefined;
  // 열린 확인 창의 요청이 끝나면 다음 요청에 취소 의사를 이어 붙이지 않습니다.
  if (closing && !pending) setClosing(null);
  return (
    <>
      <header className="page-header my-page-head" aria-label="마이페이지와 내 정보">
        <div className="page-header-inner">
          <div className="page-header-row">
            <div className="page-header-main">
              <h1 className="t-card-title" data-page-title tabIndex={-1}>
                마이페이지
              </h1>
              <dl className="meta-list" aria-label="내 정보">
                <div>
                  <dt>이름</dt>
                  <dd>{account.loginName ?? account.name}</dd>
                </div>
                <div>
                  <dt>권한</dt>
                  <dd>{isAdmin ? '관리자' : '직원'}</dd>
                </div>
                <div>
                  <dt>계정 상태</dt>
                  <dd>사용 중</dd>
                </div>
                {isAdmin && account.recoveryEmail && (
                  <div>
                    <dt>복구 이메일</dt>
                    <dd>
                      <span>{account.recoveryEmail}</span>{' '}
                      <span className="status status-done">인증됨</span>
                    </dd>
                  </div>
                )}
              </dl>
              <span className="acct-note">
                이름은 관리자가 직원 계정 화면에서 바꿉니다. 로그인 아이디는 따로 없습니다.
              </span>
            </div>
            <div className="page-header-actions">
              <Link className="btn btn-secondary btn-sm" to="/me" state={{ guideTopic: 'patient' }}>
                사용 가이드
              </Link>
              {!passwordOpen && (
                <Button ref={passwordButton} size="sm" onClick={() => setPasswordOpen(true)}>
                  비밀번호 변경
                </Button>
              )}
              {isAdmin && !emailOpen && (
                <Button ref={emailButton} size="sm" onClick={() => setEmailOpen(true)}>
                  복구 이메일 변경
                </Button>
              )}
            </div>
          </div>
        </div>
      </header>
      <Page>
        {passwordOpen && (
          <section className="section acct-panel section-pad" aria-labelledby="my-password-title">
            <div className="acct-head">
              <h2 id="my-password-title">비밀번호 변경</h2>
            </div>
            <PasswordChangeForm
              onCancel={() => cancel('password')}
              onDone={() => {
                toast.show(text.passwordDone);
                setPasswordOpen(false);
                setClosing(null);
                setFocus({ target: 'password' });
              }}
            />
          </section>
        )}
        {isAdmin && emailOpen && (
          <section className="section acct-panel section-pad" aria-labelledby="my-email-title">
            <div className="acct-head">
              <h2 id="my-email-title">복구 이메일 변경</h2>
              <span className="field-help">{text.emailLead}</span>
            </div>
            <RecoveryEmailForm
              changing
              onCancel={() => cancel('email')}
              onVerified={(verified) => {
                // 진행 중인 옛 A5가 새 주소를 덮지 않도록 취소하고 성공 응답을 같은 캐시에 반영합니다.
                void runtime.queryClient.cancelQueries({ queryKey: ['account', account.id] });
                const updated = { ...verified, recoveryNotice: account.recoveryNotice ?? null };
                runtime.queryClient.setQueryData(['account', account.id], updated);
                runtime.refreshAccount(updated);
                setEmailOpen(false);
                setClosing(null);
                setFocus({ target: 'email' });
                toast.show(text.emailDone);
              }}
            />
          </section>
        )}
        <MyCasesList />
      </Page>
      {closing && pending && (
        <UnsavedDialog
          kind="pending"
          action={pending.action}
          phase={pending.phase === 'saving' ? 'saving' : 'unknown'}
          onCancel={() => setClosing(null)}
          onLeave={() => close(closing)}
          onCheck={() => {
            setClosing(null);
            void pending.check();
          }}
        />
      )}
    </>
  );
}
