import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { ChromiumPdfRenderer } from '../../be/src/lib/chromium-pdf';
import { TEST_APP_VERSION } from '../../be/test/helpers/fixtures';
import { startOutputServer } from './fixtures/live-document-server';

async function capture(page: Page, info: TestInfo, screen: 'S41' | 'S42' | 'S45') {
  if (process.env['WCCM_DOCUMENT_BACK_CAPTURES'] !== '1') return;
  const boardUrl = pathToFileURL(
    resolve(import.meta.dirname, `../../docs/design/ui/${screen}.dc.html`),
  );
  for (const [width, height] of [
    [1366, 768],
    [1920, 1080],
  ] as const) {
    const board = await page.context().newPage();
    try {
      await page.setViewportSize({ width, height });
      await board.setViewportSize({ width, height });
      await board.goto(boardUrl.href);
      await board.addStyleTag({ content: '.wf > .rv, .wf > .meta { display: none }' });
      if (screen !== 'S41') {
        const previous = board.getByRole('button', { name: '이전', exact: true });
        await expect(previous).toBeVisible();
        await previous.scrollIntoViewIfNeeded();
        await page.getByRole('button', { name: '이전', exact: true }).scrollIntoViewIfNeeded();
      }
      await page.evaluate(() => document.fonts.ready);
      await board.evaluate(() => document.fonts.ready);
      await page.mouse.move(0, 0);
      const appImage = (await page.screenshot()).toString('base64');
      const boardImage = (await board.screenshot()).toString('base64');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await board.setViewportSize({ width: width * 2, height: height + 32 });
      await board.setContent(
        `<style>body{margin:0;display:flex;font:14px sans-serif}figure{margin:0}figcaption{height:32px;line-height:32px;text-align:center}img{display:block}</style>
      <figure><figcaption>구현 화면</figcaption><img alt="구현 화면" src="data:image/png;base64,${appImage}"></figure>
      <figure><figcaption>${screen} 시안</figcaption><img alt="시안" src="data:image/png;base64,${boardImage}"></figure>`,
      );
      await board.screenshot({ path: info.outputPath(`${screen}-이전-${width}.png`) });
    } finally {
      await board.close();
    }
  }
}

test.skip(process.env['WCCM_DOCUMENT_BACK_LIVE'] !== '1', '시험 DB와 전용 포트가 필요합니다.');

test('양식 선택, 값 입력, 미리보기 사이에서 이전으로 돌아간다', async ({
  page,
  context,
  baseURL,
}, info) => {
  test.setTimeout(150_000);
  const liveExpect = expect.configure({ timeout: 25_000 });
  if (!baseURL || ['', '3000', '5173'].includes(new URL(baseURL).port))
    throw new Error('문서 이전 시험 전용 화면 포트를 지정하세요.');
  const port = Number(process.env['WCCM_DOCUMENT_BACK_API_PORT']);
  if (
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    [3000, 5173, Number(new URL(baseURL).port)].includes(port)
  )
    throw new Error('문서 이전 시험 전용 서버 포트를 지정하세요.');
  const renderer = new ChromiumPdfRenderer({ fontDir: '' });
  try {
    const server = await startOutputServer({
      render: renderer,
      origin: new URL(baseURL).origin,
      password: '2468',
      port,
    });
    try {
      await context.addInitScript((version) => {
        Object.defineProperty(window, 'wccmShell', { value: { version, features: [] } });
      }, TEST_APP_VERSION);
      await page.goto('/login');
      await page.getByLabel('이름', { exact: true }).fill(server.loginName);
      await page.getByLabel('비밀번호', { exact: true }).fill('2468');
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/me$/);
      await page.goto(`/cases/${server.caseId}/documents/new`);
      const bundle = page.getByRole('checkbox', { name: new RegExp(server.forms[0]!.formName) });
      const step = page.getByRole('button', { name: /값 확인으로/ });
      const previous = page.getByRole('button', { name: '이전', exact: true });
      const writer = page.getByRole('textbox', { name: '담당자', exact: true });
      await bundle.check();
      await step.click();
      await writer.fill('이번 문서 담당자');
      await previous.click();
      const inputs = page.getByRole('dialog', { name: '입력한 값이 저장되지 않습니다' });
      await inputs.getByRole('button', { name: '계속 입력' }).click();
      await expect(writer).toHaveValue('이번 문서 담당자');
      await previous.click();
      await inputs.getByRole('button', { name: '그냥 나가기' }).click();
      await expect(bundle).toBeChecked();
      await capture(page, info, 'S41');
      await step.click();
      await writer.fill('미리보기 담당자');
      await capture(page, info, 'S42');
      await page.getByRole('button', { name: '문서 채우기' }).click();
      await liveExpect(page.getByRole('img', { name: '문서 미리보기 1쪽' })).toBeVisible();
      await capture(page, info, 'S45');
      await previous.click();
      const documents = page.getByRole('dialog', { name: '저장하지 않은 문서가 1개 있습니다' });
      await documents.getByRole('button', { name: '변경 버리기' }).click();
      await expect(writer).toHaveValue('미리보기 담당자');
      await expect(page.getByRole('button', { name: '문서 채우기' })).toBeEnabled();
    } finally {
      try {
        await page.close();
      } finally {
        await server.close();
      }
    }
  } finally {
    await renderer.close();
  }
});
