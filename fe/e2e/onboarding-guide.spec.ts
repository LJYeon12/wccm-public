import { expect, test } from '@playwright/test';

test('새 프로필 첫 실행, 재실행과 로그인 뒤 가이드 복귀를 확인합니다', async ({ page }) => {
  const account = {
    id: '00000000-0000-4000-8000-000000000001',
    loginName: '시연 담당자',
    baseName: '시연 담당자',
    role: 'staff',
    status: 'active',
    setupStep: null,
    recoveryEmail: null,
    recoveryNotice: null,
  };
  let signedIn = false;
  await page.route('**/api/v1/setup', (route) => route.fulfill({ json: { installed: true } }));
  await page.route('**/api/v1/me', (route) =>
    signedIn
      ? route.fulfill({ json: account })
      : route.fulfill({
          status: 401,
          json: {
            error: {
              code: 'SESSION_ENDED',
              message: '',
              traceId: 'test',
              details: { reason: 'logout' },
            },
          },
        }),
  );
  await page.route('**/api/v1/auth/login', (route) => {
    signedIn = true;
    return route.fulfill({ json: account });
  });
  await page.route('**/api/v1/me/cases?**', (route) =>
    route.fulfill({ json: { items: [], page: 1, pageSize: 20, total: 0, assignedTotal: 0 } }),
  );

  await page.goto('/');
  await expect(page.getByRole('heading', { name: '환자와 사건 관리' })).toBeFocused();
  await expect(page.getByRole('heading', { name: '로그인' })).toHaveCount(0);
  const image = page.locator('figure img');
  await expect
    .poll(() => image.evaluate((node) => (node as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await page.getByRole('button', { name: '다음' }).click();
  await page.reload();
  await expect(page.getByRole('heading', { name: '환자와 사건 관리' })).toBeFocused();
  await page.getByRole('button', { name: '건너뛰기' }).click();
  await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();

  await page.getByLabel('이름', { exact: true }).fill(account.loginName);
  await page.getByLabel('비밀번호', { exact: true }).fill('2468');
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.getByRole('link', { name: '사용 가이드', exact: true }).click();
  await page.getByRole('link', { name: '문서 만들기', exact: true }).click();
  const replay = page.getByRole('button', { name: '기능 소개 다시 보기' });
  await replay.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: '문서 만들기' })).toBeVisible();
  await expect(replay).toBeFocused();
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({ 'wccm-onboarding-seen': '1' });
});
