import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Route } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const captures = resolve(import.meta.dirname, '.captures/my-page');
mkdirSync(captures, { recursive: true });
const admin = {
  id: '00000000-0000-4000-8000-000000000003',
  loginName: '박지현',
  baseName: '박지현',
  role: 'admin',
  status: 'active',
  setupStep: null,
  recoveryEmail: 'old@example.com',
  recoveryNotice: null,
};
for (const width of [1366, 1920])
  test(`S10 계정 시안과 변경 흐름 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 1080 });
    let email = admin.recoveryEmail;
    let passwordRequest: Route | undefined;
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
      if (path.endsWith('/me')) return route.fulfill({ json: { ...admin, recoveryEmail: email } });
      if (path.endsWith('/me/cases'))
        return route.fulfill({
          json: { items: [], page: 1, pageSize: 20, total: 0, assignedTotal: 0 },
        });
      if (path.endsWith('/me/password')) {
        passwordRequest = route;
        return;
      }
      if (path.endsWith('/recovery-email/code'))
        return route.fulfill({
          json: {
            expiresAt: new Date(Date.now() + 600000).toISOString(),
            resendAvailableAt: new Date(Date.now() + 60000).toISOString(),
          },
        });
      if (path.endsWith('/recovery-email/verify')) {
        email = 'new@example.com';
        return route.fulfill({ json: { ...admin, recoveryEmail: email } });
      }
      throw new Error(`예상하지 않은 요청: ${path}`);
    });
    await page.goto('/me');
    await expect(page.getByText('old@example.com')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(captures, `actual-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: '비밀번호 변경', exact: true }).click();
    await expect(page.getByLabel('현재 비밀번호', { exact: true })).toBeFocused();
    await page.screenshot({ path: resolve(captures, `password-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: '비밀번호 변경', exact: true }).click();
    await expect(page.getByText('현재 비밀번호를 입력하세요.')).toBeVisible();
    await page.screenshot({ path: resolve(captures, `error-${width}.png`), fullPage: true });
    await page.getByLabel('현재 비밀번호', { exact: true }).fill('1357');
    await page.getByLabel('새 비밀번호', { exact: true }).fill('2468');
    await page.getByLabel('새 비밀번호 확인').fill('2468');
    await page.getByRole('button', { name: '비밀번호 변경', exact: true }).click();
    await expect(page.getByRole('button', { name: '변경 중…' })).toBeVisible();
    await page.screenshot({ path: resolve(captures, `saving-${width}.png`), fullPage: true });
    await expect.poll(() => Boolean(passwordRequest)).toBe(true);
    await passwordRequest!.fulfill({ status: 204 });
    await expect(
      page.getByText('비밀번호를 바꿨습니다. 다른 기기의 로그인은 종료되었습니다.'),
    ).toBeVisible();
    await expect(
      page.getByText('비밀번호를 바꿨습니다. 다른 기기의 로그인은 종료되었습니다.'),
    ).toHaveCount(0);
    await page.getByRole('button', { name: '복구 이메일 변경', exact: true }).click();
    await expect(page.getByLabel('현재 비밀번호', { exact: true })).toBeFocused();
    await page.screenshot({ path: resolve(captures, `email-${width}.png`), fullPage: true });
    await page.getByLabel('현재 비밀번호', { exact: true }).fill('2468');
    await page.getByLabel('새 복구 이메일').fill('new@example.com');
    await page.getByRole('button', { name: '인증번호 보내기', exact: true }).click();
    await expect(page.getByLabel('인증번호 6자리')).toBeFocused();
    await page.screenshot({ path: resolve(captures, `code-${width}.png`), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(page.getByRole('button', { name: '인증', exact: true })).toBeInViewport();
    await page.getByLabel('인증번호 6자리').fill('123456');
    await page.getByRole('button', { name: '인증', exact: true }).click();
    await expect(page.getByText('new@example.com')).toBeVisible();
    await page.goto(
      pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S10.dc.html')).href,
    );
    await page.locator('.app').waitFor();
    await page.getByRole('combobox', { name: '권한', exact: true }).selectOption('admin');
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.app').screenshot({ path: resolve(captures, `board-${width}.png`) });
    await page.getByRole('button', { name: '비밀번호 변경', exact: true }).click();
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `board-password-${width}.png`) });
    await page.getByRole('button', { name: '취소', exact: true }).click();
    await page.getByRole('button', { name: '복구 이메일 변경', exact: true }).click();
    await page.locator('.app').screenshot({ path: resolve(captures, `board-email-${width}.png`) });
  });
