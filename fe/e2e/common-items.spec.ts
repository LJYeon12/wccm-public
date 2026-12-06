import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const captures = resolve(
  process.env['WCCM_COMMON_ITEMS_CAPTURES'] ??
    resolve(import.meta.dirname, '.captures/common-items'),
);
const staff = {
  id: '00000000-0000-4000-8000-000000000001',
  loginName: '이서준',
  baseName: '이서준',
  role: 'admin',
  status: 'active',
  setupStep: null,
  recoveryEmail: null,
  recoveryNotice: null,
};
const saved = { version: 1, savedAt: '2026-11-21T00:00:00Z', savedByName: staff.loginName };
const items = ['사업장명', '사업장번호', '재해 장소', '대리인', '은행명', '계좌번호', '비고'].map(
  (name, index) => ({
    id: `00000000-0000-4000-8000-${String(index + 11).padStart(12, '0')}`,
    name,
    sortOrder: index + 1,
    linkedForms: Array.from({ length: [2, 1, 1, 0, 1, 1, 0][index] ?? 0 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 21).padStart(12, '0')}`,
      name: ['[양식 묶음 3] 요양·급여 신청 묶음', '[양식 묶음 7] 장해급여 청구 묶음'][i] ?? '',
    })),
  }),
);

async function fixture(page: Page, scenario: 'normal' | 'empty' | 'conflict' | 'error' = 'normal') {
  let version = 1;
  let posted = items;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    switch (path) {
      case '/api/v1/setup':
        return route.fulfill({ json: { installed: true } });
      case '/api/v1/me':
        return route.fulfill({ json: staff });
      case '/api/v1/staff-accounts':
        return route.fulfill({ json: { items: [] } });
      case '/api/v1/common-items':
        if (request.method() === 'PUT') {
          version++;
          if (scenario === 'conflict')
            return route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } });
          const body = request.postDataJSON() as { items: { id: string; name: string }[] };
          posted = body.items.map((item, index) => ({
            ...item,
            sortOrder: index + 1,
            linkedForms: items.find(({ id }) => id === item.id)?.linkedForms ?? [],
          }));
          return route.fulfill({ json: { ...saved, version } });
        }
        if (scenario === 'error')
          return route.fulfill({
            status: 500,
            json: { error: { code: 'SERVER_ERROR', traceId: 'C-20261011-1131' } },
          });
        return route.fulfill({
          json: {
            ...saved,
            version,
            dateItem: { id: '00000000-0000-4000-8000-000000000005', name: '작성 날짜' },
            items:
              scenario === 'empty'
                ? []
                : scenario === 'conflict' && version > 1
                  ? [
                      ...items,
                      {
                        id: '00000000-0000-4000-8000-000000000041',
                        name: '현장 책임자',
                        sortOrder: 8,
                        linkedForms: [],
                      },
                    ]
                  : posted,
          },
        });
      default:
        throw new Error(`예상하지 않은 요청: ${path}`);
    }
  });
  await page.goto('/admin/common-items');
}

async function goToBoard(page: Page) {
  await page.goto(
    pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S51.dc.html')).href,
  );
  await expect(page.locator('.app').getByRole('heading', { name: '공통 입력 항목' })).toBeVisible();
}

async function captureBoard(page: Page, filename: string, width: number, height: number) {
  await page.evaluate(() => document.fonts.ready);
  await page.locator('.app').evaluate((app) => app.scrollIntoView());
  const box = await page.locator('.app').boundingBox();
  if (!box) throw new Error('시안 화면의 경계를 찾을 수 없습니다.');
  await page.screenshot({
    path: resolve(captures, filename),
    clip: { x: box.x, y: box.y, width: Math.min(box.width, width - box.x), height },
  });
}

for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test(`S-51 시안과 실제 화면 ${width}×${height}`, async ({ page }) => {
    mkdirSync(captures, { recursive: true });
    await page.setViewportSize({ width, height });
    await fixture(page);
    await expect(page.getByRole('table', { name: '일반 항목' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const table = page.getByRole('table', { name: '일반 항목' });
    expect(await table.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(
      await table.evaluate((node) => node.clientWidth),
    );
    await expect(page.getByRole('button', { name: '변경 저장' })).toBeInViewport();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(captures, `actual-${width}.png`) });
    await goToBoard(page);
    await captureBoard(page, `board-${width}.png`, width, height);
  });
}

test('S-51 빈 목록, 목록 오류, 충돌을 시안과 비교한다', async ({ page }) => {
  mkdirSync(captures, { recursive: true });
  for (const [scenario, expected] of [
    ['empty', '일반 항목이 없습니다. 아래에서 항목을 추가하세요. 기본 날짜 항목은 항상 있습니다.'],
    ['error', '내용을 불러오지 못했습니다. 문의 번호: C-20261011-1131'],
    ['conflict', '최신 저장값'],
  ] as const) {
    await page.unrouteAll();
    await fixture(page, scenario);
    if (scenario === 'conflict') {
      await page.getByRole('textbox', { name: '1번째 항목 이름' }).fill('내 사업장');
      await page.getByRole('button', { name: '변경 저장' }).click();
      await expect(page.getByText('현장 책임자', { exact: true })).toBeVisible();
      await expect(page.getByText('저장 안 함', { exact: true })).toHaveClass(/\bhint-inline\b/);
      const load = page.getByRole('button', { name: '최신 내용 불러오기' });
      await expect(load.locator('..')).toHaveCSS('margin-left', '0px');
    }
    await expect(page.getByText(expected, { exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(captures, `actual-${scenario}.png`) });
    await goToBoard(page);
    if (scenario === 'conflict') {
      await page.getByRole('combobox', { name: '다음 저장·삭제 결과' }).selectOption('conflict');
      await page
        .locator('.app')
        .getByRole('textbox', { name: '1번째 항목 이름' })
        .fill('내 사업장');
      await page.locator('.app').getByRole('button', { name: '변경 저장' }).click();
    } else await page.getByRole('combobox', { name: '목록', exact: true }).selectOption(scenario);
    await expect(page.locator('.app').getByText(expected, { exact: true })).toBeVisible();
    await captureBoard(page, `board-${scenario}.png`, 1366, 768);
  }
});

test('관리자 메뉴에서 이동할 때 저장하고 나가기와 재진입이 실제 저장값을 사용한다', async ({
  page,
}) => {
  await fixture(page);
  const first = page.getByRole('textbox', { name: '1번째 항목 이름' });
  await first.fill('변경 사업장');
  await page.getByRole('link', { name: '직원 계정' }).click();
  const confirmation = page.getByRole('dialog', { name: '저장하지 않은 변경이 있습니다' });
  await expect(confirmation.getByRole('button', { name: '저장하고 나가기' })).toBeFocused();
  await confirmation.getByRole('button', { name: '저장하고 나가기' }).click();
  await expect(page).toHaveURL('/admin/accounts');
  await page.getByRole('link', { name: '공통 입력 항목' }).click();
  await expect(first).toHaveValue('변경 사업장');
});
