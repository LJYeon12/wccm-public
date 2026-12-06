import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const captures = resolve(import.meta.dirname, '.captures', 'app-shell');
mkdirSync(captures, { recursive: true });
test.beforeEach(async ({ page }) => {
  await page.goto('/app-sample/index.html');
});

test('미저장 이동의 초점, Tab 순환, Esc와 저장 후 이동', async ({ page }) => {
  await page.getByRole('textbox', { name: '견본 이름' }).fill('수정 견본');
  await page.getByRole('link', { name: '환자 찾기' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: '저장하고 나가기' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '닫기' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: '저장하고 나가기' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveValue('수정 견본');
  await page.getByRole('link', { name: '환자 찾기' }).click();
  await dialog.getByRole('button', { name: '저장하고 나가기' }).click();
  await expect(page.getByRole('heading', { name: '환자 찾기' })).toBeVisible();
});

test('저장하고 나가기가 입력 검사에서 막히면 창을 닫고 첫 오류 칸에 초점을 둔다(I-4, 8.1 통합 검토 F-R2)', async ({
  page,
}) => {
  const input = page.getByRole('textbox', { name: '견본 이름' });
  await input.fill('');
  await page.getByRole('link', { name: '환자 찾기' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '저장하고 나가기' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '저장 흐름 견본' })).toBeVisible();
  await expect(input).toBeFocused();
});

test('확인 창은 디자인 시스템 글꼴로 그린다(FR-UI-01, 8.1 통합 검토 F-R1)', async ({ page }) => {
  await page.getByRole('textbox', { name: '견본 이름' }).fill('수정 견본');
  await page.getByRole('link', { name: '환자 찾기' }).click();
  const body = page.getByRole('dialog').getByText('그냥 나가면 입력한 내용은 남지 않습니다.');
  const style = await body.evaluate((el) => {
    const s = getComputedStyle(el);
    return { family: s.fontFamily, track: s.letterSpacing };
  });
  expect(style.family).toContain('IBM Plex Sans');
  expect(style.track).toBe('0.16px');
});

test('결과 확인 중 이동은 다시 저장하지 않는다', async ({ page }) => {
  await page.getByLabel('시험 응답').selectOption('connection');
  await page.getByRole('textbox').fill('수정 견본');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('응답이 끊겨 저장 결과를 확인 중입니다…')).toBeVisible();
  await page.getByRole('link', { name: '환자 찾기' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toHaveAccessibleName('저장 결과를 아직 확인하지 못했습니다');
  await expect(dialog.getByRole('button', { name: '결과 확인하기' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: '저장하고 나가기' })).toHaveCount(0);
  await dialog.getByRole('button', { name: '확인하지 않고 나가기' }).click();
  await expect(page.getByRole('heading', { name: '환자 찾기' })).toBeVisible();
});

for (const width of [1366, 1920])
  test(`공통 틀과 안내 화면 캡처 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 1080 });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: resolve(captures, `shell-${width}.png`) });
    await page.getByRole('textbox').fill('수정 견본');
    await page.getByRole('link', { name: '환자 찾기' }).click();
    await page.getByRole('dialog').screenshot({ path: resolve(captures, `unsaved-${width}.png`) });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '점검 응답' }).click();
    await expect(page.getByRole('heading', { name: '복구 점검 중입니다' })).toBeVisible();
    await page.screenshot({ path: resolve(captures, `recovery-${width}.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.goto('/app-sample/index.html');
    await page.getByRole('button', { name: '업데이트 응답' }).click();
    await expect(page.getByRole('heading', { name: '새 버전의 앱이 필요합니다' })).toBeVisible();
    await page.screenshot({ path: resolve(captures, `update-${width}.png`) });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const board = pathToFileURL(
      resolve(import.meta.dirname, '../../docs/design/ui/S22.dc.html'),
    ).href;
    await page.goto(board);
    await page.evaluate(() => document.fonts.ready);
    await page
      .locator('nav.shell-nav')
      .screenshot({ path: resolve(captures, `nav-board-${width}.png`) });
  });
