// 업무 진입 전 흐름의 브라우저 시험(FR-TE-16·17)과 시안 나란히 캡처(FR-TE-02).
// 서버 응답은 흉내 냅니다. 실제 서버와 Mailpit을 거치는 확인은 부모 통합 검토에서 따로 합니다.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page, type Route } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { auditViewport, auditWidths } from './fixtures/screen-audit';

const captures = resolve(import.meta.dirname, '.captures', 'auth-recovery');
mkdirSync(captures, { recursive: true });
const staff: {
  id: string;
  loginName: string;
  baseName: string;
  role: string;
  status: string;
  setupStep: string | null;
} = {
  id: '00000000-0000-4000-8000-000000000002',
  loginName: '김하늘(1)',
  baseName: '김하늘',
  role: 'staff',
  status: 'active',
  setupStep: 'change_password',
};
const admin = { ...staff, loginName: '이서준', baseName: '이서준', role: 'admin' };
const ended = {
  status: 401,
  json: { error: { code: 'SESSION_ENDED', details: { reason: 'logout' } } },
};
function sent() {
  return {
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    resendAvailableAt: new Date(Date.now() + 60_000).toISOString(),
  };
}
/** 로그인부터 업무까지의 서버 흉내. 계정 상태는 요청에 따라 바뀝니다. */
async function serve(page: Page, start: typeof staff) {
  let current: typeof staff | null = null;
  await page.route('**/api/v1/**', async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const me = () => ({ ...current, recoveryEmail: null, recoveryNotice: null });
    if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
    if (path.endsWith('/auth/login')) {
      current = { ...start };
      return route.fulfill({ json: current });
    }
    if (path.endsWith('/me')) return current ? route.fulfill({ json: me() }) : route.fulfill(ended);
    if (path.endsWith('/me/cases'))
      return route.fulfill({
        json: { items: [], page: 1, pageSize: 20, total: 0, assignedTotal: 0 },
      });
    if (path.endsWith('/me/initial-password')) {
      current = { ...start, setupStep: start.role === 'admin' ? 'verify_email' : null };
      return route.fulfill({ json: current });
    }
    if (path.endsWith('/me/recovery-email/code')) return route.fulfill({ json: sent() });
    if (path.endsWith('/me/recovery-email/verify')) {
      current = { ...start, setupStep: null };
      return route.fulfill({ json: { ...current, recoveryEmail: 'admin@example.com' } });
    }
    throw new Error(`흉내 내지 않은 요청: ${path}`);
  });
}
async function login(page: Page) {
  await page.goto('/');
  await page.getByLabel('이름', { exact: true }).fill('시험 이름');
  await page.getByLabel('비밀번호', { exact: true }).fill('1357');
  await page.keyboard.press('Enter');
}

test('직원 첫 로그인은 새 비밀번호를 정한 뒤 업무를 시작한다', async ({ page }) => {
  await serve(page, staff);
  await login(page);
  await expect(page.getByRole('heading', { name: '새 비밀번호 정하기' })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await page.getByLabel('새 비밀번호', { exact: true }).fill('2468');
  await page.getByLabel('새 비밀번호 확인').fill('2468');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '업무 시작 (마이페이지)' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '마이페이지' })).toBeVisible();
  // eslint-disable-next-line no-restricted-syntax -- FR-SE-02 준수 확인을 위한 읽기 전용 시험입니다.
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

test('관리자 첫 로그인은 새 비밀번호와 복구 이메일 인증을 마친 뒤 업무를 시작한다', async ({
  page,
}) => {
  await serve(page, admin);
  await login(page);
  await page.getByLabel('새 비밀번호', { exact: true }).fill('2468');
  await page.getByLabel('새 비밀번호 확인').fill('2468');
  await page.getByRole('button', { name: '새 비밀번호 저장' }).click();
  await page.getByRole('button', { name: '다음: 복구 이메일 등록' }).click();
  await expect(page.getByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
  await expect(page.getByLabel('복구 이메일 주소')).toBeFocused();
  await page.keyboard.type('admin@example.com');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('인증번호 6자리')).toBeFocused();
  await page.keyboard.type('135790');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '업무 시작 (마이페이지)' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '마이페이지' })).toBeVisible();
});

test('비밀번호 찾기를 요청하고 메일 링크의 브라우저 화면에서 새 비밀번호를 정한다', async ({
  page,
}) => {
  const bodies: unknown[] = [];
  let version: string | undefined;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
    if (path.endsWith('/me')) return route.fulfill(ended);
    if (path.endsWith('/password-resets')) return route.fulfill({ status: 202 });
    bodies.push(request.postDataJSON());
    version = await request.headerValue('X-Wccm-App-Version').then((v) => v ?? undefined);
    if (path.endsWith('/password-resets/inspect'))
      return route.fulfill({ json: { usable: true, expiresAt: new Date().toISOString() } });
    if (path.endsWith('/password-resets/complete')) return route.fulfill({ status: 204 });
    throw new Error(`흉내 내지 않은 요청: ${path}`);
  });
  await page.goto('/');
  await page.getByRole('link', { name: '관리자 비밀번호 찾기' }).click();
  await page.getByLabel('복구 이메일 주소').fill('admin@example.com');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '메일을 확인하세요' })).toBeFocused();
  await page.goto('/reset/#e2e-link-value');
  await expect(page.getByLabel('새 비밀번호', { exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  await page.getByLabel('새 비밀번호', { exact: true }).fill('2468');
  await page.getByLabel('새 비밀번호 확인').fill('2468');
  await page.keyboard.press('Enter');
  await expect(page.getByText('새 비밀번호로 바꿨습니다.')).toBeVisible();
  expect(bodies).toEqual([
    { token: 'e2e-link-value' },
    { token: 'e2e-link-value', newPassword: '2468', newPasswordConfirm: '2468' },
  ]);
  expect(version).toBeUndefined();
});

// 시안 보드와 같은 상태로 앱 화면을 찍습니다. 보드는 검토용 조작을 빼고 .app-login만 찍습니다.
const boards: {
  name: string;
  board: string;
  boardSetup?: (page: Page) => Promise<void>;
  open: (page: Page) => Promise<void>;
}[] = [
  {
    name: 'S02',
    board: 'S02',
    open: async (page) => {
      await serve(page, staff);
      await login(page);
      await page.getByLabel('새 비밀번호', { exact: true }).waitFor();
    },
  },
  {
    name: 'S03-mail',
    board: 'S03',
    open: async (page) => {
      await serve(page, { ...admin, setupStep: 'verify_email' });
      await login(page);
      await page.getByLabel('복구 이메일 주소').waitFor();
    },
  },
  {
    name: 'S03-code',
    board: 'S03',
    boardSetup: async (page) => {
      await page.locator('#ma').fill('admin@example.com');
      await page.getByRole('button', { name: '인증번호 보내기' }).click();
      await page.locator('#mc').waitFor();
    },
    open: async (page) => {
      await serve(page, { ...admin, setupStep: 'verify_email' });
      await login(page);
      await page.getByLabel('복구 이메일 주소').fill('admin@example.com');
      await page.keyboard.press('Enter');
      await page.getByLabel('인증번호 6자리').waitFor();
    },
  },
  {
    name: 'S04-request',
    board: 'S04',
    open: async (page) => {
      await page.route('**/api/v1/setup', (route) => route.fulfill({ json: { installed: true } }));
      await page.route('**/api/v1/me', (route) => route.fulfill(ended));
      await page.goto('/');
      await page.getByRole('link', { name: '관리자 비밀번호 찾기' }).click();
      await page.getByLabel('복구 이메일 주소').waitFor();
    },
  },
  {
    name: 'S04-link',
    board: 'S04',
    boardSetup: async (page) => {
      await page.locator('.rv select').first().selectOption('link');
      await page.locator('#np').waitFor();
    },
    open: async (page) => {
      await page.route('**/api/v1/password-resets/inspect', (route) =>
        route.fulfill({ json: { usable: true, expiresAt: new Date().toISOString() } }),
      );
      await page.goto('/reset/#capture-link');
      await page.getByLabel('새 비밀번호', { exact: true }).waitFor();
    },
  },
];
for (const width of auditWidths)
  for (const item of boards)
    test(`${item.name} 시안 비교 ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 1920 ? 1080 : 768 });
      await item.open(page);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: resolve(captures, `${item.name}-app-${width}.png`),
        fullPage: true,
      });
      await auditViewport(page, item.name, width);
      await page.goto(
        pathToFileURL(resolve(import.meta.dirname, `../../docs/design/ui/${item.board}.dc.html`))
          .href,
      );
      await page.locator('.app-login').waitFor();
      await item.boardSetup?.(page);
      await page.evaluate(() => document.fonts.ready);
      await page
        .locator('.app-login')
        .screenshot({ path: resolve(captures, `${item.name}-board-${width}.png`) });
    });
