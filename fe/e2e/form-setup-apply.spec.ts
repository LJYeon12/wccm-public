import { resolve } from 'node:path';
import { expect } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { ChromiumPdfRenderer } from '../../be/src/lib/chromium-pdf';
import { testDatabaseUrl } from '../../be/test/helpers/db';
import { TEST_APP_VERSION } from '../../be/test/helpers/fixtures';
import { startOutputServer } from './fixtures/live-document-server';

test('S-53에서 가상값 미리보기만 대조하고 실제 서버에 직원 적용을 저장한다', async ({
  page,
  baseURL,
}, info) => {
  test.skip(process.env['WCCM_S53_APPLY_LIVE'] !== '1', '격리한 시험 DB와 임시 포트가 필요합니다.');
  test.setTimeout(60_000);
  const apiPort = Number(process.env['WCCM_S53_API_PORT']);
  if (
    !baseURL ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL) ||
    /:(3000|5173)$/.test(baseURL) ||
    !Number.isInteger(apiPort) ||
    apiPort < 1024 ||
    apiPort > 65_535 ||
    [3000, 5173, Number(new URL(baseURL).port)].includes(apiPort)
  ) {
    throw new Error('S-53 실제 적용 시험에는 별도의 화면 및 API 포트가 필요합니다.');
  }
  testDatabaseUrl();

  const password = '2468';
  const server = await startOutputServer({
    render: new ChromiumPdfRenderer({ fontDir: resolve(import.meta.dirname, '../public/fonts') }),
    origin: baseURL,
    password,
    role: 'admin',
    withSetupDraft: true,
    port: apiPort,
  });
  try {
    await page.addInitScript((version) => {
      Object.defineProperty(window, 'wccmShell', { value: { version, features: [] } });
    }, TEST_APP_VERSION);
    await page.goto('/login');
    await page.getByLabel('이름', { exact: true }).fill(server.loginName);
    await page.getByLabel('비밀번호', { exact: true }).fill(password);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/me$/);
    await page.goto('/admin/forms/' + server.forms[0]!.id + '/setup');

    const record = page.getByRole('button', { name: '대조를 마쳤습니다' });
    const apply = page.getByRole('button', { name: '직원에게 적용' });
    await expect(record).toBeDisabled();
    await expect(apply).toBeDisabled();
    await expect(page.getByRole('button', { name: '가상값 인쇄' })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('s53-before-preview.png') });
    await page.getByRole('button', { name: '가상값으로 미리보기' }).click();
    await expect(page.getByRole('img', { name: /가상값 쪽 미리보기/ })).toBeVisible();
    await expect(record).toBeEnabled();
    await expect(apply).toBeDisabled();

    const checks = page.waitForResponse(
      (response) =>
        response.url().endsWith('/settings/checks') && response.request().method() === 'POST',
    );
    await record.click();
    const checksResponse = await checks;
    expect(checksResponse.ok()).toBe(true);
    expect(checksResponse.request().postDataJSON()).toMatchObject({ kinds: ['preview'] });
    expect(await checksResponse.json()).toMatchObject({
      checks: { preview: expect.any(String), hwp: null, pdf: null, print: null },
    });
    await expect(apply).toBeEnabled();
    await expect(apply).toBeFocused();
    await page.screenshot({ path: info.outputPath('s53-preview-recorded.png') });

    const applied = page.waitForResponse(
      (response) =>
        response.url().endsWith('/settings/apply') && response.request().method() === 'POST',
    );
    await apply.click();
    expect((await applied).ok()).toBe(true);
    await expect(page.getByText(/직원에게 적용했습니다/)).toBeVisible();
    await page.reload();
    await expect(page.getByRole('list', { name: '단계 상태' })).toContainText('적용함');
  } finally {
    await server.close();
  }
});
