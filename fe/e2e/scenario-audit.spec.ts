import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { fromBufferPromise } from 'yauzl';
import { ChromiumPdfRenderer } from '../../be/src/lib/chromium-pdf';
import { TEST_APP_VERSION } from '../../be/test/helpers/fixtures';
import { startOutputServer } from './fixtures/live-document-server';
import { auditViewport, auditWidths } from './fixtures/screen-audit';
import { expectNoExcludedStudioActions } from './fixtures/studio-commands';

const origin = 'http://localhost:5173';

async function captureScreen(page: Page, board: Page, folder: string, screen: string) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const filename = screen === 'S40' ? 'S32' : screen;
  await board.goto(
    pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui', filename + '.dc.html')).href,
  );
  await board.locator('.app').waitFor();
  if (screen === 'S40') await board.getByRole('tab', { name: '작성 문서' }).click();
  await board.addStyleTag({ content: '.wf > .rv, .wf > .meta { display: none; }' });
  for (const width of auditWidths) {
    const viewport = { width, height: width === 1920 ? 1080 : 768 };
    await page.setViewportSize(viewport);
    await auditViewport(page, screen, width);
    await page.screenshot({ path: resolve(folder, screen + '-app-' + width + '.png') });
    if (width !== 683) {
      await board.setViewportSize(viewport);
      await board.evaluate(() => document.fonts.ready);
      await board.screenshot({ path: resolve(folder, screen + '-board-' + width + '.png') });
    }
  }
}

async function checkArchive(page: Page, format: 'HWP' | 'PDF', expected: Map<string, number>) {
  await page.getByRole('button', { name: '모두 내려받기 (ZIP)' }).click();
  const dialog = page.getByRole('dialog', { name: '파일 형식을 고르세요' });
  await dialog.getByRole('radio', { name: format }).check();
  const [file] = await Promise.all([
    page.waitForEvent('download', { timeout: 180_000 }),
    dialog.getByRole('button', { name: '내려받기' }).click(),
  ]);
  const archive = await fromBufferPromise(readFileSync(await file.path()));
  const seen: string[] = [];
  try {
    for await (const entry of archive.eachEntry()) {
      seen.push(entry.fileName);
      const stream = await archive.openReadStreamPromise(entry);
      const bytes = Buffer.concat(await stream.toArray());
      if (format === 'PDF') {
        expect(bytes.subarray(0, 5).toString(), entry.fileName).toBe('%PDF-');
        expect(bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, entry.fileName).toBe(
          expected.get(entry.fileName),
        );
      } else {
        expect(bytes.subarray(0, 8).toString('hex'), entry.fileName).toBe('d0cf11e0a1b11ae1');
      }
    }
  } finally {
    archive.close();
  }
  expect(seen.sort()).toEqual([...expected.keys()].sort());
}

test('V04 G01 실제 서버 화면과 8개 양식 그룹의 저장·HWP·PDF 출력', async ({
  page,
  context,
}, info) => {
  test.skip(
    process.env['WCCM_DOCUMENT_OUTPUT_LIVE'] !== '1',
    '시험 DB와 서버 포트 3000이 필요합니다.',
  );
  test.setTimeout(540_000);
  const folder = process.env['WCCM_AUDIT_CAPTURES'] ?? info.outputPath('captures');
  mkdirSync(folder, { recursive: true });
  const renderer = new ChromiumPdfRenderer({ fontDir: '' });
  try {
    const password = '2468';
    const server = await startOutputServer({
      render: renderer,
      origin,
      password,
      role: 'admin',
      withSetupDraft: true,
      localOutputDir: info.outputPath('local-storage'),
    });
    try {
      await context.addInitScript((version) => {
        Object.defineProperty(window, 'wccmShell', { value: { version, features: [] } });
      }, TEST_APP_VERSION);
      const board = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (error) => pageErrors.push(error.message));
      await page.goto(origin + '/login');
      await page.getByLabel('이름', { exact: true }).fill(server.loginName);
      await page.getByLabel('비밀번호', { exact: true }).fill(password);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/me$/);
      const patient = '/patients/' + server.patientId;
      const incident = '/cases/' + server.caseId;
      const form = '/admin/forms/' + server.forms[0]!.id;
      for (const [screen, path] of [
        ['S10', '/me'],
        ['S20', '/patients'],
        ['S21', patient],
        ['S22', '/patients/new'],
        ['S23', patient + '/edit'],
        ['S30', '/cases'],
        ['S31', patient + '/cases/new'],
        ['S32', incident + '/basic'],
        ['S40', incident + '/documents'],
        ['S50', '/admin/accounts'],
        ['S51', '/admin/common-items'],
        ['S52', '/admin/forms'],
        ['S53', form + '/setup'],
        ['S41', incident + '/documents/new'],
      ] as const) {
        await test.step(screen, async () => {
          await page.goto(origin + path);
          await expect(page).toHaveURL(origin + path);
          await captureScreen(page, board, folder, screen);
        });
      }
      expect(server.forms.map(({ groupCode }) => groupCode)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      for (const { formName } of server.forms) {
        await page.getByRole('checkbox', { name: new RegExp(formName) }).check();
      }
      await page.getByRole('button', { name: /값 확인으로/ }).click();
      await expect(page.getByRole('button', { name: '문서 채우기' })).toBeEnabled();
      await test.step('S42', () => captureScreen(page, board, folder, 'S42'));
      await page.getByRole('button', { name: '문서 채우기' }).click();
      await expect(page.getByRole('img', { name: '문서 미리보기 1쪽' })).toBeVisible({
        timeout: 60_000,
      });
      await test.step('S45', () => captureScreen(page, board, folder, 'S45'));
      const list = page.getByRole('navigation', { name: '이번 작업의 문서' });
      for (const { formName, name } of server.forms) {
        await list.getByRole('button', { name: new RegExp(formName) }).click();
        await page.getByRole('textbox', { name: '문서 이름' }).fill(name);
      }
      await page.getByRole('button', { name: '전체 저장' }).click();
      await expect(list.getByText('저장됨', { exact: true })).toHaveCount(8, { timeout: 60_000 });
      await page.getByRole('link', { name: '편집기로 열기' }).click();
      await expect(page.getByTitle('문서 편집기')).toBeVisible();
      await expectNoExcludedStudioActions(page.frameLocator('iframe[title="문서 편집기"]'));
      await test.step('S43', () => captureScreen(page, board, folder, 'S43'));
      await page.getByRole('button', { name: '닫기', exact: true }).click();
      for (const format of ['HWP', 'PDF'] as const) {
        const expected = new Map(
          server.forms.map(({ name, pageCount }) => [name + '.' + format.toLowerCase(), pageCount]),
        );
        await test.step(format + ' 묶음 출력', () => checkArchive(page, format, expected));
      }
      expect(pageErrors).toEqual([]);
    } finally {
      await server.close();
    }
  } finally {
    await renderer.close();
  }
});
