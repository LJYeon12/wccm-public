import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation } from 'react-router';
import { accountsApi, accountPath } from '../api/accounts';
import { ApiError } from '../api/client';
import { useAppRuntime, useAppSnapshot } from './AppContext';
import { AuthFrame } from '../features/accounts/AuthFrame';
import { Notice } from '../components/Notice';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { PageHeader } from '../components/Page';

export function AccountGate({ children }: { children: ReactNode }) {
  const runtime = useAppRuntime();
  const state = useAppSnapshot();
  const { pathname } = useLocation();
  if (!state.authReady) return <Bootstrap />;
  if (state.account?.id && state.logoutRequested && pathname === '/login') return <Logout />;
  if (!state.installed && pathname !== '/setup') return <Navigate to="/setup" replace />;
  const publicPath = ['/login', '/setup', '/password-help'].includes(pathname);
  if (!state.account && !publicPath) return <Navigate to="/login" replace />;
  if (state.account?.setupStep) {
    const target = accountPath({ setupStep: state.account.setupStep });
    if (pathname !== target && !runtime.canStayBeforeVerification(pathname))
      return <Navigate to={target} replace />;
  }
  if (
    state.account?.id &&
    !state.account.setupStep &&
    (pathname === '/' || publicPath || ['/first-password', '/recovery-email'].includes(pathname))
  )
    return <Navigate to="/me" replace />;
  if (!state.account && state.installed && pathname === '/setup')
    return <Navigate to="/login" replace />;
  if (state.account?.role === 'staff' && pathname.startsWith('/admin/'))
    return (
      <>
        {state.account.id && <AccountMonitor />}
        <AuthFrame>
          <PageHeader title="이 화면을 열 수 없습니다" />
          <p>관리자만 사용할 수 있는 화면입니다.</p>
          <Button onClick={() => void runtime.forceNavigate('/me')}>마이페이지로</Button>
        </AuthFrame>
      </>
    );
  const notice = state.recoveryNotice;
  return (
    <>
      {state.account?.id && <AccountMonitor />}
      {children}
      {notice && (
        <Dialog
          title="시스템 복구 안내"
          onCancel={() => runtime.dismissRecovery()}
          actions={
            <Button variant="primary" onClick={() => runtime.dismissRecovery()}>
              확인했습니다
            </Button>
          }
        >
          <p>
            시스템을 {recoveryTime(notice.restoredTo)} 기준으로 복구했습니다. 이 시각 뒤에 저장한
            내용은 남아 있지 않습니다. 그 뒤에 작업한 내용이 있으면 다시 입력해 주세요.
          </p>
        </Dialog>
      )}
    </>
  );
}

function recoveryTime(value: string): string {
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(value));
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('month')}월 ${part('day')}일 ${part('hour')}시 ${part('minute')}분`;
}

function Logout() {
  const runtime = useAppRuntime();
  const result = useQuery({
    queryKey: ['logout'],
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    retryOnMount: false,
    queryFn: async () => {
      const generation = runtime.getGeneration();
      await accountsApi(runtime.api).logout();
      if (generation === runtime.getGeneration())
        runtime.handleGlobalError(new ApiError(401, 'SESSION_ENDED', '', { reason: 'logout' }));
      return null;
    },
  });
  return (
    <AuthFrame>
      <Notice tone={result.isError ? 'error' : 'neutral'}>
        {result.isError ? '로그아웃을 확인하지 못했습니다. 다시 시도하세요.' : '로그아웃하는 중…'}
        {result.isError && <Button onClick={() => void result.refetch()}>다시 시도</Button>}
      </Notice>
    </AuthFrame>
  );
}

function Bootstrap() {
  const runtime = useAppRuntime();
  const api = accountsApi(runtime.api);
  const bootstrap = useQuery({
    queryKey: ['account-bootstrap'],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const generation = runtime.getGeneration();
      const installed = await api.setupStatus(signal);
      if (signal.aborted || runtime.getGeneration() !== generation) return null;
      if (!installed) {
        runtime.finishBootstrap(false);
        return null;
      }
      const account = await api.me(signal);
      if (!signal.aborted && runtime.getGeneration() === generation) {
        runtime.finishBootstrap(true);
        runtime.acceptAccount(account, false);
        runtime.refreshAccount(account);
      }
      return null;
    },
  });
  return (
    <AuthFrame>
      {bootstrap.isError ? (
        <Notice tone="error">
          내용을 불러오지 못했습니다.
          <Button onClick={() => void bootstrap.refetch()}>다시 불러오기</Button>
        </Notice>
      ) : (
        <Notice tone="neutral">불러오는 중입니다…</Notice>
      )}
    </AuthFrame>
  );
}

function AccountMonitor() {
  const runtime = useAppRuntime();
  const state = useAppSnapshot();
  const api = accountsApi(runtime.api);
  const { refetch } = useQuery({
    queryKey: ['account', state.account?.id],
    gcTime: 0,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: 0,
    queryFn: async ({ signal }) => {
      const generation = runtime.getGeneration();
      const account = await api.me(signal);
      if (!signal.aborted && generation === runtime.getGeneration())
        runtime.refreshAccount(account);
      return account;
    },
  });
  useEffect(() => {
    const focus = () => {
      if (document.visibilityState !== 'hidden' && runtime.getSnapshot().account?.id)
        void refetch();
    };
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, [runtime, refetch]);
  return null;
}
