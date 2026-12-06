// 디자인 시스템 부품 캡처 비교(FR-TE-02, ROOT8.1.3 D3).
// React 부품 견본(fe/ds-sample)과 디자인 시스템 견본(docs/design/system/index.html), UI 시안 보드의 같은 부분을
// 같은 창 크기로 캡처합니다. 비교는 사람이 눈으로 하고 결과는 작업 보고서에 적습니다(design-rules 화면 검토).
// 저장 위치는 CAPTURE_DIR이고, 없으면 fe/e2e/.captures입니다(저장소에 올리지 않음).
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Locator, type Page } from '@playwright/test';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const outDir = process.env['CAPTURE_DIR'] ?? resolve(import.meta.dirname, '.captures');
mkdirSync(outDir, { recursive: true });

const docsSample = pathToFileURL(join(repoRoot, 'docs/design/system/index.html')).href;
const board = (name: string) =>
  pathToFileURL(join(repoRoot, `docs/design/ui/${name}.dc.html`)).href;
const reactSample = '/ds-sample/index.html';

async function shot(target: Locator, name: string) {
  await target.scrollIntoViewIfNeeded();
  await target.screenshot({ path: join(outDir, `${name}.png`), animations: 'disabled' });
}

async function fontsReady(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
}

test.describe('부품 견본과 디자인 시스템 견본 나란히', () => {
  for (const id of ['buttons', 'inputs', 'notices']) {
    test(`${id} 절`, async ({ page }) => {
      await page.goto(docsSample);
      await fontsReady(page);
      await shot(page.locator(`section#${id}`), `${id}-docs`);

      await page.goto(reactSample);
      await fontsReady(page);
      const section = page.locator(`section#${id}`);
      await expect(section).toBeVisible();
      await shot(section, `${id}-react`);
    });
  }

  test('상단 메뉴', async ({ page }) => {
    await page.goto(docsSample);
    await fontsReady(page);
    await shot(page.locator('section#nav .top-nav'), 'nav-docs');

    await page.goto(board('S22'));
    await fontsReady(page);
    const boardNav = page.locator('nav.shell-nav');
    await expect(boardNav).toBeVisible();
    await shot(boardNav, 'nav-board-s22');

    await page.goto(reactSample);
    await fontsReady(page);
    await shot(page.locator('section#nav .top-nav').first(), 'nav-react-admin');
    await shot(page.locator('section#nav .top-nav').nth(1), 'nav-react-staff');
  });

  test('화면 틀', async ({ page }) => {
    await page.goto(docsSample);
    await fontsReady(page);
    await shot(page.locator('section#example .g-frame'), 'page-docs');

    await page.goto(reactSample);
    await fontsReady(page);
    await shot(page.locator('section#example .s-frame'), 'page-react');
  });

  test('짧은 알림', async ({ page }) => {
    await page.goto(`${reactSample}?toast=1`);
    await fontsReady(page);
    const toast = page.locator('.toast-layer .toast');
    await expect(toast).toBeVisible();
    await shot(toast, 'toast-react');
  });
});

test.describe('확인 창', () => {
  test('디자인 시스템 견본', async ({ page }) => {
    await page.goto(docsSample);
    await fontsReady(page);
    await shot(page.locator('section#dialogs .g-grid2'), 'dialog-docs');
  });

  for (const kind of ['delete', 'unsaved', 'pending']) {
    test(`부품 ${kind}`, async ({ page }) => {
      await page.goto(`${reactSample}?dialog=${kind}`);
      await fontsReady(page);
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.screenshot({ path: join(outDir, `dialog-react-${kind}.png`) });
    });
  }

  test('UI 시안 S-22 결과 확인 중 이동 창', async ({ page }) => {
    // 검토 R10: 등록 응답이 끊기고 확인도 안 되게 한 뒤 상단 메뉴를 눌러 결과 확인 중 이동 창을 엽니다.
    await page.goto(board('S22'));
    await fontsReady(page);
    await page.getByLabel('미리 채우기').selectOption('ok');
    await page.getByLabel('다음 등록 결과').selectOption('unknown');
    await page.getByLabel('결과 확인 응답').selectOption('unknown');
    await page.locator('main, .app').getByRole('button', { name: '등록', exact: true }).click();
    await page.locator('nav.shell-nav').getByRole('link', { name: '마이페이지' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.screenshot({ path: join(outDir, 'dialog-board-s22-pending.png') });
  });

  test('UI 시안 S-22 미저장 이동 창', async ({ page }) => {
    // 시안 보드의 검토용 조작으로 입력을 채운 뒤 상단 메뉴를 눌러 미저장 이동 창을 엽니다.
    await page.goto(board('S22'));
    await fontsReady(page);
    await page.getByLabel('미리 채우기').selectOption('ok');
    await page.locator('nav.shell-nav').getByRole('link', { name: '마이페이지' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.screenshot({ path: join(outDir, 'dialog-board-s22-unsaved.png') });
  });
});

test('견본 화면은 1366×768에서 가로 스크롤이 없다(FR-UI-17)', async ({ page }) => {
  await page.goto(reactSample);
  await fontsReady(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
