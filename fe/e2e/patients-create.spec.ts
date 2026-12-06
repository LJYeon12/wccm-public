import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Route } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const captures = resolve(import.meta.dirname, '.captures/patients-create');
mkdirSync(captures, { recursive: true });

const staff = {
  id: '00000000-0000-4000-8000-000000000010',
  loginName: '박지현',
  baseName: '박지현',
  role: 'staff',
  status: 'active',
  setupStep: null,
  recoveryEmail: null,
  recoveryNotice: null,
};

const createdPatient = {
  id: '20000000-0000-4000-8000-000000000001',
  name: '탁 미 경',
  phone: '+821058213307',
  phoneCountry: '+82',
  address: '인천광역시 남동구 논현로 2층',
  occupation: '자동차 부품 조립원',
  rrnMasked: '840517-2******',
  inProgressCaseCount: 0,
  latestCaseDate: null,
  version: 1,
  savedAt: '2026-11-19T02:00:00+09:00',
  savedByName: '박지현',
  canAccessRrn: false,
};

const existingPatient = { id: '10000000-0000-4000-8000-000000000099', name: '박성호' };

for (const width of [1366, 1920]) {
  test(`S22 시안 비교와 환자 등록 흐름 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 1080 });
    let rrnCheckMode: 'ok' | 'dup' | 'fail' = 'ok';
    let createMode: 'dup' | 'busy' | 'ok' = 'dup';
    let pendingCreate: Route | undefined;

    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
      if (path.endsWith('/me')) return route.fulfill({ json: staff });
      if (/\/patients\/[^/]+\/cases$/.test(path)) return route.fulfill({ json: { items: [] } });
      if (path.endsWith('/patients/search')) {
        return route.fulfill({
          json: { items: [], total: 0, page: 1, pageSize: 20, matchKind: 'name' },
        });
      }
      if (path.endsWith('/patients/rrn-check')) {
        if (rrnCheckMode === 'dup') {
          return route.fulfill({
            json: {
              duplicate: true,
              existingPatient,
            },
          });
        }
        if (rrnCheckMode === 'fail') {
          return route.fulfill({
            status: 500,
            json: { error: { code: 'SERVER_ERROR', traceId: 'R-20261011-0940' } },
          });
        }
        return route.fulfill({ json: { duplicate: false } });
      }
      if (path.endsWith('/api/v1/patients') && route.request().method() === 'POST') {
        if (createMode === 'dup') {
          return route.fulfill({
            status: 409,
            json: {
              error: {
                code: 'DUPLICATE_VALUE',
                traceId: 'R-20261011-1015',
                details: {
                  field: 'rrn',
                  existingPatient,
                },
              },
            },
          });
        }
        if (createMode === 'busy') {
          pendingCreate = route;
          return;
        }
        const body = route.request().postDataJSON() as { id: string };
        return route.fulfill({
          status: 201,
          json: { ...createdPatient, id: body.id },
        });
      }
      if (path.includes('/api/v1/patients/')) {
        const id = path.split('/').pop() ?? createdPatient.id;
        return route.fulfill({
          json:
            id === existingPatient.id
              ? { ...createdPatient, ...existingPatient }
              : { ...createdPatient, id },
        });
      }
      throw new Error(`예상하지 않은 요청: ${path}`);
    });

    // S-20 -> 새 환자 등록 -> S-22 진입
    await page.goto('/patients');
    await page.getByRole('link', { name: '새 환자 등록' }).click();
    await expect(page.getByRole('heading', { name: '환자 등록' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: resolve(captures, `s22-blank-${width}.png`), fullPage: true });

    // 입력 오류 상태 캡처
    await page.getByLabel('주민번호').fill('84051');
    await page.getByLabel('전화번호').fill('010-abcd-1234');
    await page.getByRole('button', { name: '등록' }).click();
    await expect(page.getByText('이름을 입력하세요.')).toBeVisible();
    await page.screenshot({ path: resolve(captures, `s22-invalid-${width}.png`), fullPage: true });

    // B4 미리 확인 중복 상태 캡처 (모든 칸을 정상 값으로 채워 이전 입력 오류를 지운 뒤 비교)
    rrnCheckMode = 'dup';
    await page.getByLabel('이름').fill('박성호');
    await page.getByLabel('전화번호').fill('010-4418-2075');
    await page.getByLabel('직업').fill('물류센터 상하차 작업원');
    await page.getByLabel('주소').fill('경기도 성남시 중원구 산성대로 204 2층');
    await page.getByLabel('주민번호').fill('7709251234567');
    await page.getByLabel('전화번호').click();
    await expect(page.getByText(/같은 주민번호로 등록된 환자가 있습니다:/)).toBeVisible();
    await page.screenshot({ path: resolve(captures, `s22-pre-dup-${width}.png`), fullPage: true });

    // B4 미리 확인 실패 상태 캡처
    rrnCheckMode = 'fail';
    await page.getByLabel('이름').fill('탁 미 경');
    await page.getByLabel('주민번호').fill('8405172345678');
    await page.getByLabel('전화번호').fill('010-5821-3307');
    await page.getByLabel('직업').fill('자동차 부품 조립원');
    await page.getByLabel('주소').fill('인천광역시 남동구 논현로 2층');
    await expect(
      page.getByText('지금은 중복 여부를 확인하지 못했습니다. 등록할 때 다시 확인합니다.'),
    ).toBeVisible();
    await page.screenshot({ path: resolve(captures, `s22-pre-fail-${width}.png`), fullPage: true });

    // B5 주민번호 중복(409) 상태 캡처
    await page.getByRole('button', { name: '등록' }).click();
    await expect(page.getByRole('alert')).toContainText('같은 주민번호의 환자가 이미 있습니다:');
    await page.screenshot({ path: resolve(captures, `s22-dup-${width}.png`), fullPage: true });

    // C02: 입력을 버리고 기존 환자로 바로 이동합니다. 뒤로 가면 빈 등록 화면입니다.
    await page.getByRole('link', { name: '기존 환자 보기' }).click();
    await expect(page).toHaveURL(`/patients/${existingPatient.id}`);
    await expect(page.getByRole('heading', { name: existingPatient.name })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByLabel('이름')).toHaveValue('');
    await expect(page.getByLabel('주민번호')).toHaveValue('');

    // B5 등록 중 -> 등록 성공 -> S-21 이동
    rrnCheckMode = 'ok';
    createMode = 'busy';
    await page.getByLabel('이름').fill('탁 미 경');
    await page.getByLabel('주민번호').fill('8405172345679');
    await page.getByLabel('전화번호').fill('010-5821-3307');
    await page.getByLabel('직업').fill('자동차 부품 조립원');
    await page.getByLabel('주소').fill('인천광역시 남동구 논현로 2층');
    await page.getByRole('button', { name: '등록' }).click();
    await expect(page.getByRole('button', { name: '등록 중…' })).toBeVisible();
    await page.screenshot({ path: resolve(captures, `s22-saving-${width}.png`), fullPage: true });
    await expect.poll(() => Boolean(pendingCreate)).toBe(true);
    const body = pendingCreate!.request().postDataJSON() as { id: string };
    await pendingCreate!.fulfill({
      status: 201,
      json: { ...createdPatient, id: body.id },
    });

    await expect(page.getByRole('heading', { name: '탁 미 경' })).toBeVisible();
    await expect(page.getByText('010-5821-3307')).toBeVisible();

    // S-22 시안 보드 캡처
    await page.goto(
      pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S22.dc.html')).href,
    );
    await page.locator('.app').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s22-board-blank-${width}.png`) });

    await page.getByRole('combobox', { name: '미리 채우기' }).selectOption('errs');
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s22-board-invalid-${width}.png`) });

    await page.getByRole('combobox', { name: '미리 채우기' }).selectOption('dup');
    await page.getByRole('textbox', { name: '주민번호' }).focus();
    await page.getByRole('textbox', { name: '전화번호' }).click();
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s22-board-pre-dup-${width}.png`) });

    await page.getByRole('button', { name: '등록' }).click();
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s22-board-dup-${width}.png`) });

    await page.getByRole('combobox', { name: '주민번호 중복 미리 확인' }).selectOption('fail');
    await page.getByRole('combobox', { name: '미리 채우기' }).selectOption('ok');
    await page.getByRole('textbox', { name: '주민번호' }).focus();
    await page.getByRole('textbox', { name: '전화번호' }).click();
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s22-board-pre-fail-${width}.png`) });
  });
}

test('200% 확대(683px 폭)에서 S22 가로 스크롤이 없다(V04)', async ({ page }) => {
  await page.setViewportSize({ width: 683, height: 768 });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
    if (path.endsWith('/me')) return route.fulfill({ json: staff });
    if (path.endsWith('/patients/rrn-check')) {
      return route.fulfill({ json: { duplicate: false } });
    }
    throw new Error(`예상하지 않은 요청: ${path}`);
  });
  await page.goto('/patients/new');
  await expect(page.getByRole('heading', { name: '환자 등록' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: '등록' }).click();
  await expect(page.getByText('이름을 입력하세요.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
