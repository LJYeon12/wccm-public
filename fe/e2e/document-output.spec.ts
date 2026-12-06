import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { fromBufferPromise } from 'yauzl';
import { ChromiumPdfRenderer } from '../../be/src/lib/chromium-pdf';
import { TEST_APP_VERSION } from '../../be/test/helpers/fixtures';
import { startOutputServer } from './fixtures/live-document-server';

const origin = 'http://localhost:5173';
const testPassword = '2468';
const boardUrl = pathToFileURL(
  resolve(import.meta.dirname, '../../docs/design/ui/S45.dc.html'),
).href;
const sizes = [1366, 1920] as const;
const heights = { 1366: 768, 1920: 1080 };
async function compare(page: Page, width: 1366 | 1920, path: string, app: Buffer, board: Buffer) {
  await page.setViewportSize({ width: width * 2, height: heights[width] + 32 });
  await page.setContent(
    '<style>body{margin:0;display:flex;font:14px sans-serif}figure{margin:0}figcaption{height:32px;line-height:32px;text-align:center}img{display:block}</style>' +
      '<figure><figcaption>구현 화면</figcaption><img alt="구현 화면" src="data:image/png;base64,' +
      app.toString('base64') +
      '"></figure><figure><figcaption>S-45 시안</figcaption><img alt="S-45 시안" src="data:image/png;base64,' +
      board.toString('base64') +
      '"></figure>',
  );
  await page.screenshot({ path });
}

async function captureOutput({
  page,
  context,
  folder,
  width,
  state,
}: {
  page: Page;
  context: BrowserContext;
  folder: string;
  width: 1366 | 1920;
  state: 'unsaved' | 'format' | 'partial' | 'print' | 'download-failed' | 'print-active';
}) {
  const board = await context.newPage();
  board.setDefaultTimeout(15_000);
  await page.setViewportSize({ width, height: heights[width] });
  try {
    await board.setViewportSize({ width, height: heights[width] });
    await board.goto(boardUrl);
    await expect(board.getByRole('button', { name: '전체 저장' })).toBeVisible();
    if (state !== 'unsaved') {
      await board.getByRole('button', { name: '전체 저장' }).click();
      await expect(board.getByRole('button', { name: '모두 내려받기 (ZIP)' })).toBeEnabled();
      if (state === 'format' || state === 'partial') {
        if (state === 'partial') await board.getByLabel('다운로드 결과').selectOption('partial');
        await board.getByRole('button', { name: '모두 내려받기 (ZIP)' }).click();
        const format = board.getByRole('dialog', { name: '파일 형식을 고르세요' });
        await expect(format).toBeVisible();
        if (state === 'partial') {
          await format.getByRole('radio', { name: 'PDF' }).check();
          await format.getByRole('button', { name: '내려받기' }).click();
          await expect(
            board.getByRole('dialog', { name: '일부 파일을 만들지 못했습니다' }),
          ).toBeVisible();
        }
      } else if (state === 'download-failed') {
        const retry = { name: '다시 받기' };
        await board.getByLabel('다운로드 결과').selectOption('fail');
        await board.getByRole('button', { name: 'PDF 내려받기' }).click();
        await board.getByRole('button', retry).scrollIntoViewIfNeeded();
        await page.getByRole('button', retry).scrollIntoViewIfNeeded();
      } else {
        if (state === 'print-active') await board.getByLabel('인쇄 결과').selectOption('unknown');
        await board.getByRole('button', { name: '인쇄', exact: true }).click();
        await expect(
          board.getByText(
            state === 'print-active' ? /인쇄 요청이 프린터까지/ : /인쇄 창을 열었습니다/,
          ),
        ).toBeVisible();
      }
    }
    await board.addStyleTag({
      content: '.wf > .rv, .wf > .meta { visibility: hidden; position: absolute; }',
    });
    await page.evaluate(() => document.fonts.ready);
    await board.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await compare(
      board,
      width,
      resolve(folder, 'S45-' + state + '-' + width + '.png'),
      await page.screenshot(),
      await board.screenshot(),
    );
  } finally {
    await board.close();
  }
}

// Prisma 마이그레이션을 적용한 시험 DB에서 실행합니다.
const outputTest = test.extend<{ outputServer: Awaited<ReturnType<typeof startOutputServer>> }>({
  outputServer: async ({ context }, provide) => {
    const renderer = new ChromiumPdfRenderer({ fontDir: '' });
    try {
      const server = await startOutputServer({ render: renderer, origin, password: testPassword });
      try {
        await context.addInitScript((version) => {
          Object.defineProperty(window, 'wccmShell', { value: { version, features: [] } });
        }, TEST_APP_VERSION);
        await provide(server);
      } finally {
        await server.close();
      }
    } finally {
      await renderer.close();
    }
  },
});
outputTest.skip(
  process.env['WCCM_DOCUMENT_OUTPUT_LIVE'] !== '1',
  '시험 DB와 서버 포트 3000이 필요합니다.',
);

outputTest(
  'E06 실제 서버가 S-45에서 저장한 문서 3개의 PDF를 ZIP으로 내려줍니다',
  async ({ page, context, outputServer: server }, info) => {
    outputTest.setTimeout(240_000);
    page.setDefaultTimeout(15_000);
    const folder = process.env['WCCM_S45_OUTPUT_CAPTURES'] ?? info.outputPath('captures');
    mkdirSync(folder, { recursive: true });
    await page.goto(origin + '/login');
    await page.getByLabel('이름', { exact: true }).fill(server.loginName);
    await page.getByLabel('비밀번호', { exact: true }).fill(testPassword);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/me$/);
    await page.goto(origin + '/cases/' + server.caseId + '/documents/new');
    for (const form of server.forms)
      await page.getByRole('checkbox', { name: new RegExp(form.formName) }).check();
    const started = page.waitForResponse(
      (res) => res.request().method() === 'POST' && res.url().endsWith('/document-jobs'),
    );
    await page.getByRole('button', { name: /값 확인으로/ }).click();
    expect((await started).status(), 'C16 작성 작업 시작').toBe(201);
    await page.getByRole('button', { name: '문서 채우기' }).click();
    const preview = page.getByRole('img', { name: '문서 미리보기 1쪽' });
    await expect(preview).toBeVisible();
    const zip = page.getByRole('button', { name: '모두 내려받기 (ZIP)' });
    await expect(zip).toBeDisabled();
    await expect(page.getByRole('button', { name: '인쇄', exact: true })).toBeDisabled();
    for (const width of sizes)
      await captureOutput({ page, context, folder, width, state: 'unsaved' });

    const list = page.getByRole('navigation', { name: '이번 작업의 문서' });
    for (const form of server.forms) {
      await list.getByRole('button', { name: new RegExp(form.formName) }).click();
      await page.getByRole('textbox', { name: '문서 이름' }).fill(form.name);
    }
    await page.getByRole('button', { name: '전체 저장' }).click();
    await expect(list.getByText('저장됨', { exact: true })).toHaveCount(3, { timeout: 30_000 });
    await zip.click();
    const format = page.getByRole('dialog', { name: '파일 형식을 고르세요' });
    await expect(format.getByRole('radio', { name: 'HWP' })).toBeFocused();
    for (const width of sizes)
      await captureOutput({ page, context, folder, width, state: 'format' });
    await format.getByRole('radio', { name: 'PDF' }).check();
    const received = page.waitForResponse((res) => res.url().endsWith('/api/v1/documents/export'), {
      timeout: 120_000,
    });
    const download = page.waitForEvent('download', { timeout: 120_000 });
    await format.getByRole('button', { name: '내려받기' }).click();
    const response = await received;
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('application/zip');
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^시험 출력 사건_\d{4}-\d{2}-\d{2}\.zip$/);
    const archive = await fromBufferPromise(readFileSync(await file.path()));
    try {
      const counts = new Map<string, number>();
      for await (const entry of archive.eachEntry()) {
        const stream = await archive.openReadStreamPromise(entry);
        const bytes = Buffer.concat((await stream.toArray()) as Buffer[]);
        expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
        counts.set(
          entry.fileName,
          bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0,
        );
      }
      expect(counts).toEqual(
        new Map(server.forms.map(({ name, pageCount }) => [name + '.pdf', pageCount])),
      );
    } finally {
      archive.close();
    }

    // 실제 ZIP을 확인한 뒤 한 번만 실패 응답을 넣어 시안의 부분 실패 창과 비교합니다.
    await page.route(
      '**/api/v1/documents/export',
      async (route) => {
        const { documents } = route.request().postDataJSON() as { documents: { id: string }[] };
        await route.fulfill({
          status: 500,
          json: {
            error: {
              code: 'CONVERT_FAILED',
              details: {
                failures: [{ documentId: documents[1]?.id, reason: 'font', retryable: false }],
              },
            },
          },
        });
      },
      { times: 1 },
    );
    await zip.click();
    await format.getByRole('radio', { name: 'PDF' }).check();
    await format.getByRole('button', { name: '내려받기' }).click();
    const partial = page.getByRole('dialog', { name: '일부 파일을 만들지 못했습니다' });
    await expect(partial.getByRole('button', { name: '취소' })).toBeFocused();
    for (const width of sizes)
      await captureOutput({ page, context, folder, width, state: 'partial' });
    await partial.getByRole('button', { name: '취소' }).click();
    await expect(zip).toBeFocused();

    const first = server.forms[0]!;
    await list.getByRole('button', { name: new RegExp(first.name) }).click();
    await page.route(
      (url) =>
        /^\/api\/v1\/documents\/[^/]+\/file$/.test(url.pathname) &&
        url.searchParams.get('format') === 'pdf',
      (route) => route.fulfill({ status: 500, json: { error: { code: 'SERVER_ERROR' } } }),
      { times: 1 },
    );
    await page.getByRole('button', { name: 'PDF 내려받기' }).click();
    await expect(page.getByRole('button', { name: '다시 받기' })).toBeVisible();
    for (const width of sizes)
      await captureOutput({ page, context, folder, width, state: 'download-failed' });

    await page.evaluate(() => {
      window.print = () => {
        document.body.dataset['printedPages'] = String(
          document.querySelectorAll('.document-print canvas').length,
        );
      };
    });
    await page.getByRole('button', { name: '인쇄', exact: true }).click();
    await expect(page.locator('body')).toHaveAttribute(
      'data-printed-pages',
      String(first.pageCount),
    );
    await expect(page.locator('.document-print canvas')).toHaveCount(first.pageCount);
    for (const width of sizes)
      await captureOutput({ page, context, folder, width, state: 'print' });
    await page.getByRole('button', { name: '인쇄', exact: true }).click();
    await expect(page.getByText(/인쇄 창이 이미 열려 있습니다/)).toBeVisible();
    for (const width of sizes)
      await captureOutput({ page, context, folder, width, state: 'print-active' });
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(page.locator('.document-print')).toHaveCount(0);
  },
);
