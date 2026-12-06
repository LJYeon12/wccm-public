import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Route } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const captures = resolve(import.meta.dirname, '.captures/staff-accounts');
mkdirSync(captures, { recursive: true });
const admin = {
  id: '00000000-0000-4000-8000-000000000001',
  loginName: '이서준',
  baseName: '이서준',
  role: 'admin',
  status: 'active',
  setupStep: null,
  emailVerified: true,
  isSelf: true,
  loginLockedUntil: null,
};
const items = [
  admin,
  {
    ...admin,
    id: '00000000-0000-4000-8000-000000000002',
    loginName: '김하늘(1)',
    baseName: '김하늘',
    role: 'staff',
    isSelf: false,
    emailVerified: false,
    loginLockedUntil: '2099-01-01T00:00:00Z',
  },
  {
    ...admin,
    id: '00000000-0000-4000-8000-000000000003',
    loginName: '정하은',
    baseName: '정하은',
    isSelf: false,
  },
];
for (const width of [1366, 1920])
  test(`S50 시안 비교 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 1080 });
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
      if (path.endsWith('/me'))
        return route.fulfill({ json: { ...admin, recoveryEmail: null, recoveryNotice: null } });
      if (path.endsWith('/staff-accounts')) return route.fulfill({ json: { items } });
      throw new Error(`예상하지 않은 요청: ${path}`);
    });
    await page.goto('/admin/accounts');
    await expect(page.getByRole('cell', { name: '김하늘(1)', exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(page.getByRole('button', { name: '계정 만들기' })).toBeInViewport();
    await page.screenshot({ path: resolve(captures, `actual-${width}.png`), fullPage: true });
    await page
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: '김하늘(1)', exact: true }) })
      .getByRole('button', { name: '사용 중지', exact: true })
      .click();
    await expect(page.getByRole('button', { name: '취소' })).toBeFocused();
    await page.screenshot({ path: resolve(captures, `dialog-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const target = page
      .getByRole('row')
      .filter({ has: page.getByRole('cell', { name: '김하늘(1)', exact: true }) });
    await target.getByRole('button', { name: '이름 변경' }).click();
    await expect(page.getByText('바뀌는 내용이 없습니다 (김하늘(1))')).toBeVisible();
    await page.getByLabel('새 이름', { exact: true }).fill('새 직원');
    await expect(
      page.getByText('새 기본 이름: 새 직원 (같은 이름이 있으면 번호가 붙습니다)'),
    ).toBeVisible();
    await page.screenshot({ path: resolve(captures, `rename-${width}.png`), fullPage: true });
    await page.keyboard.press('Escape');
    let pending: Route | undefined;
    await page.route('**/staff-accounts/*/suspend', (route) => {
      pending = route;
    });
    await target.getByRole('button', { name: '사용 중지', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: '사용 중지', exact: true }).click();
    await expect(page.getByRole('button', { name: '처리하는 중…' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '결과 확인하기' })).toBeFocused();
    await page.screenshot({ path: resolve(captures, `pending-${width}.png`), fullPage: true });
    await expect.poll(() => Boolean(pending)).toBe(true);
    await pending!.fulfill({
      status: 500,
      json: { error: { code: 'SERVER_ERROR', traceId: 'pending-test' } },
    });
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(page.getByRole('button', { name: '결과 확인하기' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.route('**/api/v1/staff-accounts', (route) =>
      route.fulfill({
        status: 500,
        json: { error: { code: 'SERVER_ERROR', traceId: 'visual-test' } },
      }),
    );
    await page.reload();
    await expect(page.getByRole('button', { name: '다시 불러오기' })).toBeVisible();
    await page.screenshot({ path: resolve(captures, `error-${width}.png`), fullPage: true });
    await page.goto(
      pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S50.dc.html')).href,
    );
    await page.locator('.app').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.app').screenshot({ path: resolve(captures, `board-${width}.png`) });
  });
