import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const captures = resolve(import.meta.dirname, '.captures/patients-edit');
const boardUrl = pathToFileURL(
  resolve(import.meta.dirname, '../../docs/design/ui/S23.dc.html'),
).href;
const patient = {
  id: '20000000-0000-4000-8000-000000000002',
  version: 1,
  savedAt: '2026-11-19T02:00:00+09:00',
  savedByName: '박지현',
  name: '박성호',
  phone: '+821044182075',
  phoneCountry: '+82',
  address: '경기도 성남시 중원구 둔촌대로 [번지 생략] 3층',
  occupation: '물류센터 상하차 작업원',
  rrnMasked: '770925-1******',
  canAccessRrn: true,
};
const myAddress = '경기도 성남시 수정구 [번지 생략] 5층';
const latestAddress = '경기도 광주시 오포읍 [번지 생략] 101동';

for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test(`S-23 환자 상세 진입, 충돌과 저장, 시안 배치 ${width}`, async ({ page }) => {
    mkdirSync(captures, { recursive: true });
    await page.setViewportSize({ width, height });
    let current = patient;
    let saves = 0;
    await page.route('**/api/v1/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
      if (pathname.endsWith('/me'))
        return route.fulfill({
          json: {
            id: '00000000-0000-4000-8000-000000000010',
            loginName: '박지현',
            baseName: '박지현',
            role: 'staff',
            status: 'active',
            setupStep: null,
            recoveryEmail: null,
            recoveryNotice: null,
          },
        });
      if (pathname.endsWith(`/patients/${patient.id}/cases`))
        return route.fulfill({ json: { items: [] } });
      expect(pathname).toBe(`/api/v1/patients/${patient.id}`);
      if (route.request().method() === 'GET') return route.fulfill({ json: current });
      if (++saves === 1) {
        current = { ...patient, version: 2, address: latestAddress };
        return route.fulfill({
          status: 409,
          json: { error: { code: 'VERSION_CONFLICT', traceId: 'T-S23' } },
        });
      }
      expect(route.request().method()).toBe('PUT');
      expect(route.request().postDataJSON()).toMatchObject({ version: 2, address: myAddress });
      expect(route.request().postDataJSON()).not.toHaveProperty('rrn');
      current = { ...current, version: 3, address: myAddress };
      const { id, version, savedAt, savedByName, phone, phoneCountry } = current;
      return route.fulfill({ json: { id, version, savedAt, savedByName, phone, phoneCountry } });
    });

    await page.goto(`/patients/${patient.id}`);
    await page.getByRole('link', { name: '환자 정보 수정' }).click();
    await expect(page.getByLabel('주민번호')).toHaveValue(patient.rrnMasked);
    const header = page.locator('main .page-header');
    expect(await header.boundingBox()).toMatchObject({ x: 0, width });
    await expect(page.locator('main .page .page')).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: resolve(captures, `app-normal-${width}.png`), fullPage: true });
    await page.getByLabel('주소').fill(myAddress);
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expect(page.getByRole('table', { name: '내 입력과 최신 저장값' })).toContainText(
      latestAddress,
    );
    await page.screenshot({ path: resolve(captures, `app-conflict-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: '최신 내용 불러오기' }).click();
    await expect(page.getByRole('complementary', { name: /내 입력/ })).toContainText(myAddress);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: resolve(captures, `app-loaded-${width}.png`), fullPage: true });
    await page.getByLabel('주소').fill(myAddress);
    await page.getByRole('button', { name: '저장', exact: true }).click();
    await expect(page.getByRole('heading', { name: '환자 정보를 저장했습니다' })).toBeFocused();
    await page.getByRole('link', { name: '환자 상세로 이동' }).click();
    await expect(page.getByText(myAddress, { exact: true })).toBeVisible();

    await page.goto(boardUrl);
    const board = page.locator('.app');
    await board.getByRole('heading', { name: '환자 정보 수정' }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    await board.screenshot({ path: resolve(captures, `board-normal-${width}.png`) });
    await page.getByLabel('미리 채우기').selectOption('edited');
    await page
      .getByRole('combobox', { name: '다음 저장 결과', exact: true })
      .selectOption('conflict');
    await board.getByRole('button', { name: '저장', exact: true }).click();
    await board.getByRole('table', { name: '내 입력과 최신 저장값' }).waitFor();
    await board.screenshot({ path: resolve(captures, `board-conflict-${width}.png`) });
    await board.getByRole('button', { name: '최신 내용 불러오기' }).click();
    await board.getByRole('complementary', { name: /내 입력/ }).waitFor();
    await board.screenshot({ path: resolve(captures, `board-loaded-${width}.png`) });
  });
}
