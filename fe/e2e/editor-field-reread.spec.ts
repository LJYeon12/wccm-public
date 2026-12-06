import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { ChromiumPdfRenderer } from '../../be/src/lib/chromium-pdf';
import { testDatabaseUrl } from '../../be/test/helpers/db';
import { TEST_APP_VERSION } from '../../be/test/helpers/fixtures';
import type * as Engine from '../src/editor/engine/document-engine';
import type * as Studio from '../src/editor/studio/editor';
import { startOutputServer } from './fixtures/live-document-server';
import { numberCellRows } from './fixtures/number-cell-rows';

const sampleNumber = '000101-1000003';
const groups = [...new Set(numberCellRows.map(({ group }) => group))];
const studyUrl = '/__number-cell-rows-studio';
type Format = 'hwp' | 'hwpx';
type StudioHandle = Awaited<ReturnType<typeof Studio.createStudioEditor>>;

async function canvasClick(canvas: Locator, x: number, y: number) {
  const position = await canvas.evaluate(
    (element: HTMLCanvasElement, point) => {
      const { width, height } = element.getBoundingClientRect();
      return { x: (point.x * width) / element.width, y: (point.y * height) / element.height };
    },
    { x, y },
  );
  await canvas.click({ position });
}

async function captureCanvas(canvas: Locator, path: string) {
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width))
    .toBeGreaterThan(300);
  const data = await canvas.evaluate(async (element: HTMLCanvasElement) => {
    await new Promise<void>((painted) =>
      requestAnimationFrame(() => requestAnimationFrame(() => painted())),
    );
    return element.toDataURL();
  });
  writeFileSync(path, Buffer.from(data.split(',')[1]!, 'base64'));
}

async function reread(page: Page, bytes: Buffer, refs: string[], convert = false) {
  return page.evaluate(
    async ({ encoded, refs, convert }) => {
      const base = '/src/editor/engine/document-engine.ts';
      const { openDocument } = (await import(base)) as typeof Engine;
      const doc = await openDocument(
        Uint8Array.from(atob(encoded), (value) => value.charCodeAt(0)),
      );
      try {
        return {
          values: refs.map((fieldRef) => doc.readField(fieldRef)),
          hwpx: convert ? Array.from(doc.export('hwpx')) : [],
        };
      } finally {
        doc.close();
      }
    },
    { encoded: bytes.toString('base64'), refs, convert },
  );
}

async function studioRoundTrip(
  page: Page,
  bytes: Buffer,
  format: Format,
  pages: number[],
  prefix: string,
  folder: string,
) {
  await page.goto(studyUrl);
  await page.evaluate(async (encoded) => {
    const path = '/src/editor/studio/editor.ts';
    const { createStudioEditor } = (await import(path)) as typeof Studio;
    const studio = await createStudioEditor(document.querySelector('main')!);
    (window as Window & { numberRowStudio?: StudioHandle }).numberRowStudio = studio;
    await studio.loadFile(Uint8Array.from(atob(encoded), (value) => value.charCodeAt(0)));
  }, bytes.toString('base64'));
  const frame = page.frameLocator('iframe[title="문서 편집기"]');
  const region = frame.getByRole('region', { name: '문서 페이지' });
  const documentCanvas = 'canvas.document-page-canvas[data-rhwp-surface-cache-lookup-key';
  const firstPage = region.locator(documentCanvas + '*="|page:0|"]');
  const pageHeight = await firstPage.evaluate((canvas) => canvas.getBoundingClientRect().height);
  for (const pageNo of pages) {
    await region.evaluate(
      (element, offset) => {
        element.scrollTop = offset;
      },
      (pageNo - 1) * (pageHeight + 20),
    );
    const canvas = region.locator(documentCanvas + '*="|page:' + (pageNo - 1) + '|"]');
    await canvas.scrollIntoViewIfNeeded();
    await captureCanvas(
      canvas,
      resolve(folder, prefix + '-editor-' + format + '-p' + pageNo + '.png'),
    );
  }
  const saved = await page.evaluate(async (format) => {
    const host = window as Window & { numberRowStudio?: StudioHandle };
    const studio = host.numberRowStudio!;
    try {
      return Array.from(await studio.exportDocument(format));
    } finally {
      studio.destroy();
      delete host.numberRowStudio;
    }
  }, format);
  return Buffer.from(saved);
}

test('숫자 칸 줄 일곱 곳을 실제 설정, 편집기와 PDF에서 확인한다', async ({
  page,
  baseURL,
}, info) => {
  test.skip(
    process.env['WCCM_NUMBER_ROWS_LIVE'] !== '1',
    '격리한 시험 DB와 임시 포트가 필요합니다.',
  );
  test.setTimeout(600_000);
  page.setDefaultTimeout(30_000);
  const port = Number(process.env['WCCM_NUMBER_ROWS_API_PORT']);
  const database = process.env['WCCM_NUMBER_ROWS_DATABASE'];
  if (
    !baseURL ||
    !/^http:\/\/127\.0\.0\.1:\d+$/u.test(baseURL) ||
    /:(3000|5173)$/u.test(baseURL) ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65_535 ||
    [3000, 5173, Number(new URL(baseURL).port)].includes(port) ||
    !database ||
    new URL(testDatabaseUrl()).pathname !== '/' + database
  )
    throw new Error('숫자 칸 시험에는 지정한 시험 DB와 별도의 화면 및 API 포트가 필요합니다.');

  const folder = process.env['WCCM_NUMBER_ROWS_CAPTURES'] ?? info.outputPath('captures');
  mkdirSync(folder, { recursive: true });
  const renderer = new ChromiumPdfRenderer({
    fontDir: resolve(import.meta.dirname, '../public/fonts'),
  });
  const password = '2468';
  try {
    const live = await startOutputServer({
      render: renderer,
      origin: baseURL,
      password,
      role: 'admin',
      port,
      localOutputDir: info.outputPath('files'),
    });
    try {
      await page.addInitScript((version) => {
        Object.defineProperty(window, 'wccmShell', { value: { version, features: [] } });
      }, TEST_APP_VERSION);
      await page.route('**' + studyUrl, (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><main style="height:100vh"></main>',
        }),
      );
      await page.goto('/login');
      await page.getByLabel('이름', { exact: true }).fill(live.loginName);
      await page.getByLabel('비밀번호', { exact: true }).fill(password);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/me$/);

      for (const group of groups) {
        const form = live.forms.find(({ groupCode }) => groupCode === Number(group.slice(0, 2)))!;
        const rows = numberCellRows.filter((row) => row.group === group);
        const pages = [...new Set(rows.map(({ pageNo }) => pageNo))];
        await page.goto('/admin/forms/' + form.id + '/setup');
        let currentPage = 1;
        for (const [
          index,
          {
            pageNo,
            separator: [x, y],
          },
        ] of rows.entries()) {
          while (currentPage < pageNo) {
            await page.getByRole('button', { name: /다음 쪽/u }).click();
            currentPage++;
          }
          const canvas = page.getByRole('img', { name: '양식 쪽 미리보기 ' + pageNo + '쪽' });
          await expect(canvas).toBeVisible({ timeout: 25_000 });
          await page.getByRole('button', { name: '쪽에서 칸 고르기' }).click();
          await canvasClick(canvas, index % 2 === 0 ? x - 110 : x, y);
          const label = '주민번호 ' + (index + 1);
          await page.getByRole('textbox', { name: '칸 이름' }).fill(label);
          await page.getByRole('button', { name: '이 칸 더하기' }).click();
          await page
            .getByRole('combobox', { name: new RegExp(label + '.*처리') })
            .selectOption('value');
          await page
            .getByRole('combobox', { name: new RegExp(label + '.*값의 출처') })
            .selectOption('p.rrn');
        }
        const saved = page.waitForResponse(
          (response) =>
            response.url().endsWith('/settings') && response.request().method() === 'PUT',
        );
        await page.getByRole('button', { name: '설정 저장' }).click();
        const settings = await saved;
        const refs = rows.map(({ fieldRef }) => fieldRef);
        expect(settings.ok()).toBe(true);
        expect(settings.request().postDataJSON()).toMatchObject({
          fields: refs.map((fieldRef) => ({ fieldRef, sourceKey: 'p.rrn' })),
        });

        await page.getByRole('button', { name: '가상값으로 미리보기' }).click();
        for (; currentPage > 1; currentPage--) {
          await page.getByRole('button', { name: /이전 쪽/u }).click();
        }
        for (const pageNo of pages) {
          for (; currentPage < pageNo; currentPage++) {
            await page.getByRole('button', { name: /다음 쪽/u }).click();
          }
          await captureCanvas(
            page.getByRole('img', { name: '가상값 쪽 미리보기 ' + pageNo + '쪽' }),
            resolve(folder, group + '-preview-p' + pageNo + '.png'),
          );
        }
        const hwpDownload = page.waitForEvent('download');
        await page.getByRole('button', { name: '가상값 HWP 내려받기' }).click();
        const hwp = readFileSync(await (await hwpDownload).path());
        const expected = refs.map(() => sampleNumber);
        const { values, hwpx } = await reread(page, hwp, refs, true);
        expect(values).toEqual(expected);
        const hwpxBytes = Buffer.from(hwpx);

        const pdfDownload = page.waitForEvent('download', { timeout: 80_000 });
        await page.getByRole('button', { name: '가상값 PDF 내려받기' }).click();
        const pdfPath = resolve(folder, group + '-hwp.pdf');
        await (await pdfDownload).saveAs(pdfPath);
        expect(readFileSync(pdfPath).subarray(0, 5).toString()).toBe('%PDF-');

        const hwpxPath = info.outputPath(group + '.hwpx');
        writeFileSync(hwpxPath, hwpxBytes);
        const hwpxPdf = await renderer.render(
          { path: hwpxPath, format: 'hwpx' },
          AbortSignal.timeout(60_000),
        );
        expect(hwpxPdf.subarray(0, 5).toString()).toBe('%PDF-');
        writeFileSync(resolve(folder, group + '-hwpx.pdf'), hwpxPdf);

        for (const [format, bytes] of [
          ['hwp', hwp],
          ['hwpx', hwpxBytes],
        ] as const) {
          const exported = await studioRoundTrip(page, bytes, format, pages, group, folder);
          expect((await reread(page, exported, refs)).values).toEqual(expected);
        }
      }
    } finally {
      await live.close();
    }
  } finally {
    await renderer.close();
  }
});
