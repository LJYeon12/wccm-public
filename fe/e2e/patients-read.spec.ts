import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Route } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const captures = resolve(import.meta.dirname, '.captures/patients-read');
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

const patients = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    name: '김민수',
    phone: '+821027415583',
    phoneCountry: '+82',
    address: '경기도 성남시 분당구 판교역로 10',
    occupation: '물류센터 상하차 작업원',
    rrnMasked: '850312-1******',
    inProgressCaseCount: 2,
    latestCaseDate: '2026-09-03',
    version: 1,
    savedAt: '2026-10-08T14:32:07+09:00',
    savedByName: '정하은',
    canAccessRrn: true,
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    name: '김민수',
    phone: '+821090381162',
    phoneCountry: '+82',
    address: '서울특별시 송파구 올림픽로 25',
    occupation: '배달 기사',
    rrnMasked: '920705-1******',
    inProgressCaseCount: 0,
    latestCaseDate: null,
    version: 1,
    savedAt: '2026-10-01T09:15:00+09:00',
    savedByName: '박지현',
    canAccessRrn: false,
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    name: '남궁 민수',
    phone: '+82234710098',
    phoneCountry: '+82',
    address: '인천광역시 남동구 구월남로 12',
    occupation: '현장 기술자',
    rrnMasked: '681130-1******',
    inProgressCaseCount: 1,
    latestCaseDate: '2026-06-22',
    version: 2,
    savedAt: '2026-10-05T11:00:00+09:00',
    savedByName: '정하은',
    canAccessRrn: false,
  },
];

for (const width of [1366, 1920]) {
  test(`S20·S21 시안 비교와 조회 흐름 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 1080 });
    let pendingSearch: Route | undefined;
    let searchMode: 'normal' | 'busy' | 'error' = 'normal';

    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
      if (path.endsWith('/me')) return route.fulfill({ json: staff });
      if (/\/patients\/[^/]+\/cases$/.test(path)) return route.fulfill({ json: { items: [] } });
      if (path.endsWith('/patients/search')) {
        if (searchMode === 'busy') {
          pendingSearch = route;
          return;
        }
        if (searchMode === 'error') {
          return route.fulfill({
            status: 500,
            json: { error: { code: 'SERVER_ERROR', traceId: 'S-20261011-1420' } },
          });
        }
        const body = route.request().postDataJSON() as { query: string; page: number };
        if (body.query === '5583') {
          return route.fulfill({
            json: {
              items: [patients[0]],
              total: 1,
              page: 1,
              pageSize: 20,
              matchKind: 'phone_last4',
            },
          });
        }
        if (body.query === '850312') {
          return route.fulfill({
            json: { items: [patients[0]], total: 1, page: 1, pageSize: 20, matchKind: 'birth6' },
          });
        }
        if (body.query === '홍길순') {
          return route.fulfill({
            json: { items: [], total: 0, page: 1, pageSize: 20, matchKind: 'name' },
          });
        }
        return route.fulfill({
          json: {
            items: patients,
            total: patients.length,
            page: 1,
            pageSize: 20,
            matchKind: 'name',
          },
        });
      }
      if (path.includes('/api/v1/patients/')) {
        const id = path.split('/').pop();
        const found = patients.find((p) => p.id === id) ?? patients[0]!;
        return route.fulfill({ json: found });
      }
      throw new Error(`예상하지 않은 요청: ${path}`);
    });

    await page.goto('/patients');
    await expect(page.getByLabel('이름·연락처·생년월일')).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: resolve(captures, `s20-before-${width}.png`), fullPage: true });

    await page.getByLabel('이름·연락처·생년월일').fill('민수');
    await page.getByRole('button', { name: '검색' }).click();
    await expect(page.getByRole('heading', { name: '"민수" 검색 결과 3명' })).toBeVisible();
    await expect(page.getByText('010-2741-5583')).toBeVisible();
    await page.screenshot({ path: resolve(captures, `s20-many-${width}.png`), fullPage: true });

    await page.getByRole('link', { name: /남궁 민수/ }).click();
    await expect(page.getByRole('heading', { name: '남궁 민수' })).toBeVisible();
    await expect(page.getByText('02-3471-0098')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: resolve(captures, `s21-actual-${width}.png`), fullPage: true });

    await page
      .getByRole('navigation', { name: '이동 경로' })
      .getByRole('link', { name: '환자 찾기' })
      .click();
    await expect(page.getByRole('link', { name: /방금 연 환자/ })).toBeFocused();
    await page.screenshot({ path: resolve(captures, `s20-back-${width}.png`), fullPage: true });

    await page.getByLabel('이름·연락처·생년월일').fill('5583');
    await page.getByRole('button', { name: '검색' }).click();
    await expect(page.locator('mark.hit')).toHaveText('5583');
    await page.screenshot({ path: resolve(captures, `s20-phone-${width}.png`), fullPage: true });

    searchMode = 'busy';
    await page.getByLabel('이름·연락처·생년월일').fill('민수');
    await page.getByRole('button', { name: '검색' }).click();
    await expect(page.getByRole('button', { name: '검색 중…' })).toBeVisible();
    await page.screenshot({ path: resolve(captures, `s20-busy-${width}.png`), fullPage: true });
    await expect.poll(() => Boolean(pendingSearch)).toBe(true);
    await pendingSearch!.fulfill({
      status: 500,
      json: { error: { code: 'SERVER_ERROR', traceId: 'S-20261011-1420' } },
    });
    await expect(page.getByRole('button', { name: '다시 불러오기' })).toBeVisible();
    await page.screenshot({ path: resolve(captures, `s20-error-${width}.png`), fullPage: true });

    // S-20, S-21 시안 보드 캡처
    await page.goto(
      pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S20.dc.html')).href,
    );
    await page.locator('.app').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.getByRole('combobox', { name: '결과 영역 상태' }).selectOption('before');
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s20-board-before-${width}.png`) });
    await page.getByRole('combobox', { name: '결과 영역 상태' }).selectOption('many');
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s20-board-many-${width}.png`) });
    await page.getByRole('combobox', { name: '결과 영역 상태' }).selectOption('back');
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s20-board-back-${width}.png`) });
    await page.getByRole('combobox', { name: '결과 영역 상태' }).selectOption('busy');
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s20-board-busy-${width}.png`) });
    await page.getByRole('combobox', { name: '결과 영역 상태' }).selectOption('error');
    await page
      .locator('.app')
      .screenshot({ path: resolve(captures, `s20-board-error-${width}.png`) });

    await page.goto(
      pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S21.dc.html')).href,
    );
    await page.locator('.app').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.locator('.app').screenshot({ path: resolve(captures, `s21-board-${width}.png`) });
  });
}

test('200% 확대(683px 폭)에서 S20·S21 가로 스크롤이 없다(V04)', async ({ page }) => {
  await page.setViewportSize({ width: 683, height: 768 });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/setup')) return route.fulfill({ json: { installed: true } });
    if (path.endsWith('/me')) return route.fulfill({ json: staff });
    if (path.endsWith('/patients/search')) {
      return route.fulfill({
        json: { items: patients, total: patients.length, page: 1, pageSize: 20, matchKind: 'name' },
      });
    }
    if (path.includes('/api/v1/patients/')) {
      const id = path.split('/').pop();
      const found = patients.find((p) => p.id === id) ?? patients[0]!;
      return route.fulfill({ json: found });
    }
    throw new Error(`예상하지 않은 요청: ${path}`);
  });
  await page.goto('/patients');
  await expect(page.getByLabel('이름·연락처·생년월일')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByLabel('이름·연락처·생년월일').fill('민수');
  await page.getByRole('button', { name: '검색' }).click();
  await expect(page.getByRole('heading', { name: '"민수" 검색 결과 3명' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('link', { name: /남궁 민수/ }).click();
  await expect(page.getByRole('heading', { name: '남궁 민수' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
