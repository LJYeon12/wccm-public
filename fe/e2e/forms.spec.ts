import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const captures = resolve(
  process.env['WCCM_FORMS_CAPTURES'] ?? resolve(import.meta.dirname, '.captures/forms'),
);
const ungroupedName = '가상 업무 확인서';
const sample = [
  ['[양식 묶음 3] 요양·급여 신청 묶음', 3, '2025.01 개정(가상)', 'hwpx', 5, 'active', false],
  [
    '[양식 묶음 5] 요양·급여 청구 묶음 (휴업급여)',
    5,
    '2024.07 개정(가상)',
    'hwp',
    4,
    'active',
    true,
  ],
  ['[양식 묶음 7] 장해급여 청구 묶음', 7, '2025.03 개정(가상)', 'hwp', 7, 'active', false],
  [
    '[양식 묶음 1] 증명·확인 양식 (진료 사실 확인)',
    1,
    '2023.12 개정(가상)',
    'hwp',
    2,
    'suspended',
    false,
  ],
  ['[양식 묶음 8] 증명·확인 양식 (위임 확인)', 8, '2025.06 개정(가상)', 'hwpx', 1, 'setup', false],
  [ungroupedName, null, '2026.11 개정(가상)', 'hwpx', 1, 'setup', false],
] as const;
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
const saved = { savedAt: '2026-11-21T00:00:00Z', savedByName: staff.loginName };
const items = sample.map(
  ([name, code, editionLabel, fileFormat, pageCount, status, hasPendingDraft], index) => ({
    id: '00000000-0000-4000-8000-00000000001' + index,
    group: code === null ? null : { code, label: '[그룹 ' + code + ']' },
    name,
    editionLabel,
    fileFormat,
    pageCount,
    status,
    hasPendingDraft,
    ...saved,
  }),
);

async function openApp(page: Page, scenario: 'empty' | 'error' | 'normal' = 'normal') {
  await page.route('**/api/v1/setup', (route) => route.fulfill({ json: { installed: true } }));
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: staff }));
  await page.route('**/api/v1/forms', (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (scenario === 'error')
      return route.fulfill({
        status: 500,
        json: { error: { code: 'SERVER_ERROR', traceId: 'F-20261011-1151' } },
      });
    return route.fulfill({ json: { items: scenario === 'empty' ? [] : items } });
  });
  await page.goto('/admin/forms');
  await expect(page.getByRole('heading', { name: '양식 목록·등록' })).toBeVisible();
}

async function openBoard(page: Page) {
  await page.goto(
    pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S52.dc.html')).href,
  );
  const app = page.locator('.app');
  await expect(app.getByRole('heading', { name: '양식 목록·등록' })).toBeVisible();
  return app;
}

async function capture(page: Page, filename: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(captures, filename) });
}

async function captureBoard(page: Page, filename: string) {
  await page.evaluate(() => document.fonts.ready);
  // 시안의 검토용 도구를 접고 실제 화면의 시작점을 맞춥니다.
  await page.addStyleTag({
    content: '.wf > .rv, .wf > .meta { display: none; } .app { min-height: 100vh; }',
  });
  await capture(page, filename);
}

for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test('S-52 시안 비교 ' + width + '×' + height, async ({ page }) => {
    mkdirSync(captures, { recursive: true });
    await page.setViewportSize({ width, height });
    await openApp(page);
    const table = page.getByRole('table', { name: '등록한 양식' });
    await expect(table).toBeVisible();
    const ungrouped = table.getByRole('row', { name: new RegExp(ungroupedName) });
    await expect(ungrouped.getByRole('cell', { name: '없음' })).toBeVisible();
    await expect(ungrouped.getByRole('cell', { name: '2026.11 개정(가상)' })).toBeVisible();
    await expect(page.getByRole('button', { name: '등록', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    expect(await table.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(
      await table.evaluate((node) => node.clientWidth),
    );
    await capture(page, 'actual-' + width + '.png');
    const board = await openBoard(page);
    await expect(
      board
        .getByRole('row', { name: new RegExp(ungroupedName) })
        .getByRole('cell', { name: '없음' }),
    ).toBeVisible();
    await captureBoard(page, 'board-' + width + '.png');
  });
}

test('S-52 빈 목록, 목록 오류와 삭제 확인 창을 시안과 비교한다', async ({ page }) => {
  mkdirSync(captures, { recursive: true });
  for (const [scenario, option, message] of [
    ['empty', 'empty', /등록한 양식이 없습니다/],
    ['error', 'error', /내용을 불러오지 못했습니다/],
  ] as const) {
    await page.unrouteAll();
    await openApp(page, scenario);
    await expect(page.getByText(message)).toBeVisible();
    await capture(page, 'actual-' + scenario + '.png');
    const board = await openBoard(page);
    await page.getByRole('combobox', { name: '목록', exact: true }).selectOption(option);
    await expect(board.getByText(message)).toBeVisible();
    await captureBoard(page, 'board-' + scenario + '.png');
  }

  await page.unrouteAll();
  await openApp(page);
  const remove = page
    .getByRole('row')
    .filter({ hasText: sample[0][0] })
    .getByRole('button', { name: '삭제' });
  await remove.click();
  const dialog = page.getByRole('dialog', { name: '양식을 삭제할까요?' });
  await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused();
  await capture(page, 'actual-delete.png');
  await page.keyboard.press('Escape');
  await expect(remove).toBeFocused();

  const board = await openBoard(page);
  await board
    .getByRole('row')
    .filter({ hasText: sample[0][0] })
    .getByRole('button', { name: '삭제' })
    .click();
  await expect(board.getByRole('dialog')).toBeVisible();
  await captureBoard(page, 'board-delete.png');
});

test('S-50에서 S-52로 이동해 파일 선택 창과 실제 multipart 요청을 연결한다', async ({ page }) => {
  let posted = '';
  await page.route('**/api/v1/staff-accounts', (route) => route.fulfill({ json: { items: [] } }));
  await page.route('**/api/v1/forms', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const request = route.request();
    posted = request.postData() ?? '';
    return route.fulfill({
      status: 201,
      json: {
        id: posted.match(/"id":"([a-f0-9-]+)"/)?.[1],
        ...saved,
        version: 1,
        status: 'setup',
        fileFormat: 'hwp',
        pageCount: 2,
      },
    });
  });
  await openApp(page, 'empty');
  await page.getByRole('link', { name: '직원 계정' }).click();
  await page
    .getByRole('navigation', { name: '관리자 메뉴' })
    .getByRole('link', { name: '양식 목록·등록' })
    .click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: '파일 고르기' }).click();
  await (
    await chooser
  ).setFiles({ name: 'fixture.hwp', mimeType: 'application/x-hwp', buffer: Buffer.from('test') });
  await expect(page.getByRole('combobox', { name: '양식 그룹' })).toHaveCount(0);
  await page.getByRole('textbox', { name: '판본·개정일' }).fill('2026.11 개정');
  await page.getByRole('button', { name: '등록', exact: true }).click();
  await expect(page.getByText(/등록했습니다: fixture/)).toBeVisible();
  await expect(page.getByRole('link', { name: '공용 폼 설정으로' })).toHaveAttribute(
    'href',
    /^\/admin\/forms\/[a-f0-9-]{36}\/setup$/,
  );
  expect(posted.indexOf('name="meta"')).toBeGreaterThan(-1);
  expect(posted.indexOf('name="file"')).toBeGreaterThan(posted.indexOf('name="meta"'));
  expect(posted).toContain('filename="fixture.hwp"');
  expect(posted).toContain('"editionLabel":"2026.11 개정"');
  expect(posted).not.toContain('"groupCode"');
});
