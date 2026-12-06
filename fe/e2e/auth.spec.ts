import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { auditViewport, auditWidths } from './fixtures/screen-audit';

const captures = resolve(import.meta.dirname, '.captures', 'auth');
mkdirSync(captures, { recursive: true });
const account = {
  id: '00000000-0000-4000-8000-000000000001',
  loginName: '시험 직원(1)',
  baseName: '시험 직원',
  role: 'staff',
  status: 'active',
  setupStep: null,
  recoveryEmail: null,
  recoveryNotice: null,
};

test('로그인, 계정 조회, 창 앞으로 오기와 로그아웃', async ({ page }) => {
  await page.clock.install();
  let loggedIn = false;
  let meCalls = 0;
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
    if (path.endsWith('/auth/login')) {
      loggedIn = true;
      return route.fulfill({ json: account });
    }
    if (path.endsWith('/auth/logout')) {
      loggedIn = false;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith('/me/cases'))
      return route.fulfill({
        json: { items: [], page: 1, pageSize: 20, total: 0, assignedTotal: 0 },
      });
    if (path.endsWith('/me')) {
      meCalls++;
      return loggedIn
        ? route.fulfill({ json: account })
        : route.fulfill({
            status: 401,
            json: { error: { code: 'SESSION_ENDED', details: { reason: 'logout' } } },
          });
    }
    throw new Error(`흉내 내지 않은 요청: ${path}`);
  });
  await page.goto('/');
  await expect(page.getByLabel('이름', { exact: true })).toBeFocused();
  await page.getByLabel('이름', { exact: true }).fill('시험 직원(1)');
  await page.getByLabel('비밀번호', { exact: true }).fill('1357');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '마이페이지' })).toBeVisible();
  const intervalBefore = meCalls;
  await page.clock.fastForward(60_000);
  await expect.poll(() => meCalls).toBeGreaterThan(intervalBefore);
  // 숨김 사건은 브라우저에서 모의합니다. 실제 Electron 최소화 검증과 구분합니다.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  const hiddenBefore = meCalls;
  await page.clock.fastForward(60_000);
  expect(meCalls).toBe(hiddenBefore);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
  });
  await expect.poll(() => meCalls).toBeGreaterThan(hiddenBefore);
  const before = meCalls;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => meCalls).toBeGreaterThan(before);
  await page.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
  await expect(page.getByLabel('비밀번호', { exact: true })).toHaveValue('');
  // eslint-disable-next-line no-restricted-syntax -- FR-SE-02 준수 확인을 위한 읽기 전용 시험입니다.
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
});

for (const width of auditWidths)
  for (const setup of [false, true]) {
    test(`${setup ? 'S00' : 'S01'} 시안 비교 ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 1920 ? 1080 : 768 });
      await page.route('**/api/v1/setup', (route) =>
        route.fulfill({ json: { installed: !setup } }),
      );
      await page.route('**/api/v1/me', (route) =>
        route.fulfill({
          status: 401,
          json: { error: { code: 'SESSION_ENDED', details: { reason: 'logout' } } },
        }),
      );
      await page.goto('/');
      await expect(page.getByLabel('이름', { exact: true })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const name = setup ? 'S00' : 'S01';
      await page.screenshot({
        path: resolve(captures, `${name}-app-${width}.png`),
        fullPage: true,
      });
      await auditViewport(page, name, width);
      await expect(
        page.getByRole('button', { name: setup ? '관리자 계정 만들기' : '로그인', exact: true }),
      ).toBeInViewport();
      await page.goto(
        pathToFileURL(
          resolve(import.meta.dirname, `../../docs/design/ui/${setup ? 'S00' : 'Main'}.dc.html`),
        ).href,
      );
      await page.locator('.app-login').waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page
        .locator('.app-login')
        .screenshot({ path: resolve(captures, `${name}-board-${width}.png`) });
    });
  }
