import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { auditViewport } from './fixtures/screen-audit';

const captures = resolve(
  process.env['WCCM_CASE_LIST_CAPTURES'] ?? resolve(import.meta.dirname, '.captures/case-lists'),
);
const staff = {
  id: '00000000-0000-4000-8000-000000000001',
  loginName: '박지현',
  baseName: '박지현',
  role: 'staff',
  status: 'active',
  setupStep: null,
  recoveryEmail: null,
  recoveryNotice: null,
};
const assignee = { id: staff.id, name: staff.loginName, suspended: false };
const cases = Array.from({ length: 23 }, (_, index) => ({
  id: '20000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  name: index === 1 ? '' : `시험 사건 ${index + 1}`,
  patient: { id: '10000000-0000-4000-8000-000000000001', name: '가상 환자' },
  assignee,
  status: index === 2 ? 'completed' : 'in_progress',
  createdDate: '2026-09-20',
  lastChangedDate: '2026-10-12',
  progress: { doneCount: 3, nextStage: 'planned_documents' },
  stagesDone: [false, true, false, true, true, false, false, false, false, false],
  diagnoses: [
    { major: 'injury', sub: 'neck', text: '목 염좌', matched: true },
    { major: null, sub: null, text: '허리 통증', matched: false },
  ],
}));
async function fixture(page: Page) {
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    switch (pathname) {
      case '/api/v1/setup':
        return route.fulfill({ json: { installed: true } });
      case '/api/v1/me':
        return route.fulfill({ json: staff });
      case '/api/v1/staff-directory':
        return route.fulfill({ json: { items: [assignee] } });
      case '/api/v1/diagnosis-categories':
        return route.fulfill({
          json: {
            majors: [
              { code: 'injury', label: '사고로 인한 부상', subs: [{ code: 'neck', label: '목' }] },
            ],
          },
        });
      case '/api/v1/cases/search':
      case '/api/v1/me/cases': {
        const mine = request.method() === 'GET';
        const input = mine ? null : (request.postDataJSON() as { page: number });
        const pageNumber = Number(mine ? searchParams.get('page') : input?.page);
        const filtered =
          mine && searchParams.get('status') === 'in_progress'
            ? cases.filter((item) => item.status !== 'completed')
            : cases;
        return route.fulfill({
          json: {
            items: filtered.slice((pageNumber - 1) * 20, pageNumber * 20),
            page: pageNumber,
            pageSize: 20,
            total: filtered.length,
            assignedTotal: cases.length,
          },
        });
      }
    }
    const item = cases.find(({ id }) => pathname.includes(id));
    if (item && pathname.endsWith('/basic'))
      return route.fulfill({
        json: {
          name: item.name,
          diagnoses: [],
          version: 1,
          savedByName: staff.loginName,
          savedAt: '2026-10-12T12:00:00+09:00',
        },
      });
    if (item) return route.fulfill({ json: { ...item, canManage: false } });
    throw new Error(`예상하지 않은 요청: ${pathname}`);
  });
}

test('V04 S-10의 넓은 사건 표는 683px에서 페이지 바깥으로 넘치지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 683, height: 768 });
  await fixture(page);
  await page.goto('/me');
  await expect(page.getByRole('table', { name: /^내 담당 사건 목록/ })).toBeVisible();
  await auditViewport(page, 'S-10', 683);
});

for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  for (const [screenId, path, board, heading] of [
    ['s30', '/cases', 'S30', '전체 사건 23건'],
    ['s10', '/me', 'S10', '내 담당 사건'],
  ] as const) {
    test(`${board} 시안과 실제 화면 ${width}×${height}`, async ({ page }) => {
      mkdirSync(captures, { recursive: true });
      await page.setViewportSize({ width, height });
      await fixture(page);
      await page.goto(path);
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await expect(page.getByRole('table')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      expect(
        await page.getByRole('table').evaluate((table) => table.scrollWidth),
      ).toBeLessThanOrEqual(await page.getByRole('table').evaluate((table) => table.clientWidth));
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: resolve(captures, `${screenId}-actual-${width}.png`) });
      await page.goto(
        pathToFileURL(resolve(import.meta.dirname, `../../docs/design/ui/${board}.dc.html`)).href,
      );
      await expect(page.locator('.app').getByRole('table')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.locator('.app').evaluate((app) => {
        // 검토용 조작 줄이 위에서 차지한 높이를 빼고, 같은 높이의 앱 화면을 캡처합니다.
        app.scrollIntoView();
      });
      const box = await page.locator('.app').boundingBox();
      expect(box).not.toBeNull();
      await page.screenshot({
        path: resolve(captures, `${screenId}-board-${width}.png`),
        clip: { x: box!.x, y: box!.y, width: Math.min(box!.width, width - box!.x), height },
      });
    });
  }
}

test('S30 상세에서 브라우저 뒤로 가면 검색 조건과 행 위치를 복구한다', async ({ page }) => {
  await fixture(page);
  await page.goto('/cases');
  const name = page.getByRole('textbox', { name: '환자 이름' });
  await name.fill('가상');
  await name.press('Enter');
  await expect(page.getByRole('heading', { name: '검색 결과 23건' })).toBeVisible();
  const link = page.getByRole('link', { name: '시험 사건 16' });
  await link.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await link.click();
  await expect(page.getByRole('navigation', { name: '이동 경로' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: '시험 사건 16, 방금 연 사건' })).toBeFocused();
  await expect(name).toHaveValue('가상');
  await expect(page).toHaveURL(/\/cases$/);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});
