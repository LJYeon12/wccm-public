// 업무 앱의 공통 틀입니다. 화면(S-00~S-53)은 구현 단계에서 routes에 더합니다.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useLayoutEffect, useState } from 'react';
// RouterProvider는 react-router에서 가져옵니다. react-router/dom에서 가져오면 시험(Vitest)에서 두 모듈 형식이
// 섞여 화면 안쪽(Outlet)이 그려지지 않았습니다(2026-11-10, React Router 7.18.5). server.deps.inline(이름, 정규식)으로
// 고쳐 보았지만 풀리지 않았습니다(검토 R6). 이 방식의 한계: navigate(..., { flushSync: true })는 무시됩니다.
// flushSync가 필요해지면 이 결정을 다시 봅니다.
import {
  createBrowserRouter,
  createMemoryRouter,
  Outlet,
  RouterProvider,
  type RouteObject,
  useLocation,
  useNavigate,
} from 'react-router';
import { studioStorage } from '../editor/studio/recovery';
import { AppRuntime } from './runtime';
import { AppRuntimeProvider, useAppRuntime, useAppSnapshot } from './AppContext';
import { UnsavedGuard } from './UnsavedGuard';
import { ErrorBoundary, SafeErrorScreen } from './ErrorBoundary';
import { SystemScreen, SessionNotice } from './SystemScreen';
import { TopNav } from '../components/TopNav';
import { BrandMark } from '../components/BrandMark';
import { Page, PageHeader } from '../components/Page';
import { Notice } from '../components/Notice';
import { caseActionMessages, caseMessages } from '../api/messages';
import './app.css';
import { AccountGate } from './AccountGate';
import { LoginPage } from '../pages/login/LoginPage';
import { SetupPage } from '../pages/setup/SetupPage';
import { FirstPasswordPage } from '../pages/first-password/FirstPasswordPage';
import { RecoveryEmailPage } from '../pages/recovery-email/RecoveryEmailPage';
import { PasswordHelpPage } from '../pages/password-help/PasswordHelpPage';
import { VerificationDialog } from '../features/accounts/VerificationDialog';
import { StaffAccountsPage } from '../pages/staff-accounts/StaffAccountsPage';
import { MyPage } from '../pages/my-page/MyPage';
import { PatientsPage } from '../pages/patients/PatientsPage';
import { PatientCreatePage } from '../pages/patients/PatientCreatePage';
import { PatientEditPage } from '../pages/patients/PatientEditPage';
import { PatientDetailPage } from '../pages/patients/PatientDetailPage';
import { CaseCreatePage } from '../pages/cases/CaseCreatePage';
import { CaseDetailEntry } from '../pages/cases/CaseDetailEntry';

import { CaseSearchPage } from '../pages/cases/CaseSearchPage';
import { CommonItemsPage } from '../pages/common-items/CommonItemsPage';
import { DocumentSelectionPage } from '../pages/document-selection/DocumentSelectionPage';
import { DocumentValuesPage } from '../pages/document-values/DocumentValuesPage';
import { FormsPage } from '../pages/forms/FormsPage';
import { OnboardingIntro } from '../features/onboarding/OnboardingIntro';
import { hasSeenOnboarding, markOnboardingSeen } from '../features/onboarding/seen';

function hasOwnLayout(pathname: string): boolean {
  return (
    [
      '/admin/accounts',
      '/admin/common-items',
      '/admin/forms',
      '/me',
      '/patients',
      '/cases',
    ].includes(pathname) ||
    pathname.startsWith('/admin/forms/') ||
    pathname.startsWith('/patients/') ||
    pathname.startsWith('/cases/')
  );
}

function Layout() {
  const runtime = useAppRuntime();
  const state = useAppSnapshot();
  const location = useLocation();
  const navigate = useNavigate();
  const [introDone, setIntroDone] = useState(hasSeenOnboarding);
  useLayoutEffect(() => {
    runtime.attachNavigation(location.pathname, async (path, force, replace, state) => {
      await navigate(path, { replace, state: { ...state, force } });
    });
  }, [runtime, location.pathname, navigate]);
  if (state.mode === 'recovery') return <SystemScreen kind="recovery" />;
  if (state.mode === 'update' || location.pathname === '/update-required')
    return <SystemScreen kind="update" />;
  if (!introDone) {
    return (
      <>
        <header className="top-nav">
          <span className="top-nav-brand">
            <BrandMark />
            <span>한결</span>
          </span>
        </header>
        <main>
          <OnboardingIntro
            onFinish={() => {
              markOnboardingSeen();
              setIntroDone(true);
            }}
          />
        </main>
      </>
    );
  }
  // 로그인 전 화면과 업무 진입 전 화면은 각자 AuthFrame의 본문(main)을 그립니다.
  const caseLayoutOwnsNotice =
    location.pathname.startsWith('/cases/') && state.notice === caseActionMessages.roleRevoked;
  const setupPath = ['/first-password', '/recovery-email'].includes(location.pathname);
  const authPath = ['/login', '/setup', '/password-help'].includes(location.pathname) || setupPath;
  return (
    <>
      <AccountGate>
        {state.account && !authPath && (
          <TopNav
            items={[
              { to: '/me', label: '마이페이지' },
              { to: '/patients', label: '환자 찾기', state: { resetSearch: true } },
              { to: '/cases', label: '사건 검색' },
              { to: '/admin/accounts', label: '관리자', adminOnly: true, activeUnder: '/admin' },
            ]}
            isAdmin={state.account.role === 'admin'}
            userName={state.account.name}
            roleLabel={state.account.role === 'admin' ? '관리자' : '직원'}
            onLogout={() => runtime.requestLogout()}
          />
        )}
        {authPath ? (
          <Outlet />
        ) : (
          <main>
            {hasOwnLayout(location.pathname) ? (
              <>
                {state.notice &&
                  state.notice !== caseMessages.roleRevoked &&
                  !caseLayoutOwnsNotice && <Notice tone="error">{state.notice}</Notice>}
                <Outlet />
              </>
            ) : (
              <Page>
                {/* I-2: 권한 해제는 빨강 안내(alert)입니다. */}
                {state.notice && <Notice tone="error">{state.notice}</Notice>}
                <Outlet />
              </Page>
            )}
          </main>
        )}
        {state.verificationDialog && state.account && !setupPath && <VerificationDialog />}
      </AccountGate>
      <UnsavedGuard />
    </>
  );
}

function Placeholder({ title = '산재 노무 관리' }: { title?: string }) {
  return (
    <>
      <PageHeader title={title} />
      {title === '로그인' && <SessionNotice />}
    </>
  );
}

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <Layout />,
    errorElement: <SafeErrorScreen />,
    children: [
      { index: true, element: <Placeholder /> },
      { path: 'setup', element: <SetupPage /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'password-help', element: <PasswordHelpPage /> },
      { path: 'first-password', element: <FirstPasswordPage /> },
      { path: 'recovery-email', element: <RecoveryEmailPage /> },
      { path: 'admin/accounts', element: <StaffAccountsPage /> },
      { path: 'admin/common-items', element: <CommonItemsPage /> },
      { path: 'admin/forms', element: <FormsPage /> },
      {
        path: 'admin/forms/:formId/setup',
        lazy: async () => ({
          Component: (await import('../pages/form-setup/FormSetupPage')).FormSetupPage,
        }),
      },
      { path: 'me', element: <MyPage /> },
      { path: 'patients', element: <PatientsPage /> },
      { path: 'patients/new', element: <PatientCreatePage /> },
      { path: 'patients/:patientId', element: <PatientDetailPage /> },
      { path: 'patients/:patientId/edit', element: <PatientEditPage /> },
      { path: 'patients/:patientId/cases/new', element: <CaseCreatePage /> },
      { path: 'cases', element: <CaseSearchPage /> },
      { path: 'cases/:caseId/:tab', element: <CaseDetailEntry /> },
      { path: 'cases/:caseId/documents/new', element: <DocumentSelectionPage /> },
      {
        path: 'cases/:caseId/documents/new/values',
        element: <DocumentValuesPage />,
      },
      {
        path: 'cases/:caseId/documents/:documentId/refill',
        element: <DocumentValuesPage />,
      },
      {
        path: 'cases/:caseId/work/:workId',
        hydrateFallbackElement: <Notice tone="neutral">불러오는 중입니다…</Notice>,
        lazy: async () => ({
          Component: (await import('../pages/document-review/DocumentReviewPage'))
            .DocumentReviewPage,
        }),
      },
      {
        path: 'cases/:caseId/work/:workId/documents/:documentId',
        hydrateFallbackElement: <Notice tone="neutral">불러오는 중입니다…</Notice>,
        lazy: async () => ({
          Component: (await import('../pages/document-editor/DocumentEditorPage'))
            .DocumentEditorPage,
        }),
      },
      // 주소를 맞추는 자리만 둡니다. 업데이트 화면을 띄울지는 Layout 한 곳이 정합니다.
      { path: 'update-required', element: null },
    ],
  },
];

export function createQueryClient(): QueryClient {
  // 자동 재시도는 끕니다. 저장 결과 확인은 직접 만든 저장 흐름이 맡습니다(Frontend 설계 04).
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

/** 견본과 시험이 공용 routes를 바꾸지 않고 화면을 끼워 넣도록 me 자리만 바꾼 사본을 만듭니다. */
export function routesWithMe(element: RouteObject['element']): RouteObject[] {
  return routes.map((route) => {
    if (route.index || !route.children) return route;
    return {
      ...route,
      children: route.children.map((child) =>
        child.path === 'me' ? { ...child, element } : child,
      ),
    };
  });
}

export function App({
  initialPath,
  runtime: supplied,
  routes: suppliedRoutes = routes,
}: {
  initialPath?: string;
  runtime?: AppRuntime;
  routes?: RouteObject[];
}) {
  useLayoutEffect(() => studioStorage.clean(), []);
  const [runtime] = useState(() => supplied ?? new AppRuntime(createQueryClient()));
  const [router] = useState(() =>
    initialPath
      ? createMemoryRouter(suppliedRoutes, { initialEntries: [initialPath] })
      : createBrowserRouter(suppliedRoutes),
  );
  return (
    <div className="ds">
      <ErrorBoundary>
        <QueryClientProvider client={runtime.queryClient}>
          <AppRuntimeProvider runtime={runtime}>
            <RouterProvider router={router} />
          </AppRuntimeProvider>
        </QueryClientProvider>
      </ErrorBoundary>
    </div>
  );
}
