// 실제 Playwright Chromium으로 저장소의 빈 양식을 PDF로 만들고, 격리와 중단을 확인합니다(BR-TE-19, C13, BR-SE-09).
// Chromium을 띄우므로 메모리를 씁니다. 평소 시험에서는 건너뛰고, WCCM_CHROMIUM_TEST=1일 때만 돌립니다
// (2026-11-19 지휘 결정: 실제 Chromium 시험은 돌리기 전에 알림).
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HwpDocument, initSync } from '@rhwp/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENV_DEFAULTS } from '../src/config/env.js';
import { ChromiumPdfRenderer } from '../src/lib/chromium-pdf.js';
import { inspectFormFile } from '../src/modules/forms/inspect-file.js';

const enabled = process.env['WCCM_CHROMIUM_TEST'] === '1';
const formsRoot = fileURLToPath(new URL('../../docs/forms/', import.meta.url));

async function blankForm(group: string, extension: '.hwp' | '.hwpx') {
  const folder = join(formsRoot, group);
  const name = (await readdir(folder)).find((file) => file.endsWith(extension));
  if (!name) throw new Error(`시험용 빈 양식이 없습니다: ${group}${extension}`);
  return readFile(join(folder, name));
}

describe.runIf(enabled)('Playwright Chromium PDF', () => {
  let directory = '';
  let hwpx = '';
  let hwp = '';
  let renderer: ChromiumPdfRenderer;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'wccm-pdf-test-'));
    hwpx = join(directory, 'input.hwpx');
    hwp = join(directory, 'input.hwp');
    await writeFile(hwpx, await blankForm('01-tax', '.hwpx'));
    await writeFile(hwp, await blankForm('02-certificate', '.hwp'));
    // 글꼴 폴더는 하위 폴더로 따로 둡니다. 그 밖의 파일(입력 파일 등)은 /fonts/로 닿지 않아야 합니다.
    const fonts = join(directory, 'fonts');
    await mkdir(fonts);
    await writeFile(join(fonts, 'probe.woff2'), Buffer.from('not a real font'));
    renderer = new ChromiumPdfRenderer({ fontDir: fonts });
  });
  afterAll(async () => {
    await renderer.close();
    await rm(directory, { recursive: true, force: true });
  });

  it('renders a blank HWPX form into a PDF with the same page count', async () => {
    const pdf = await renderer.render({ path: hwpx, format: 'hwpx' }, AbortSignal.timeout(60_000));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    // PDF의 쪽 객체 수가 서버의 rhwp(C5 등록 검사)가 센 쪽 수와 같아야 합니다.
    const { pageCount } = await inspectFormFile(hwpx);
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(pageCount);
  }, 120_000);

  it('embeds the same local document fonts used by the app', async () => {
    const localFonts = new ChromiumPdfRenderer({ fontDir: ENV_DEFAULTS.PDF_FONT_DIR });
    try {
      const pdf = await localFonts.render(
        { path: hwp, format: 'hwp' },
        AbortSignal.timeout(60_000),
      );
      expect(pdf.toString('latin1')).toMatch(/\/BaseFont\s*\/[^\s/]*Nanum/);
    } finally {
      await localFonts.close();
    }
  }, 60_000);

  it('embeds a common font for checked and unchecked PDF boxes', async () => {
    const wasm = await readFile(new URL('rhwp_bg.wasm', import.meta.resolve('@rhwp/core')));
    initSync({ module: wasm });
    const document = HwpDocument.createEmpty();
    const path = join(directory, 'check-boxes.hwp');
    try {
      document.insertText(0, 0, 0, '□☐☑');
      await writeFile(path, document.exportHwp());
    } finally {
      document.free();
    }

    const localFonts = new ChromiumPdfRenderer({ fontDir: ENV_DEFAULTS.PDF_FONT_DIR });
    try {
      const pdf = await localFonts.render({ path, format: 'hwp' }, AbortSignal.timeout(60_000));
      const fonts = [...pdf.toString('latin1').matchAll(/\/BaseFont\s*\/([^\s/]+)/g)];
      expect(fonts.length).toBeGreaterThan(0);
      for (const [, font] of fonts) expect(font).toContain('NotoSansSymbols2');
    } finally {
      await localFonts.close();
    }
  }, 60_000);

  it('keeps the wrapped text of filled certificate rows when reopening a PDF input', async () => {
    const wasm = await readFile(new URL('rhwp_bg.wasm', import.meta.resolve('@rhwp/core')));
    initSync({ module: wasm });
    const source = join(formsRoot, '02-certificate', '기준-카카오톡-20230220-제증명발급신청서.hwp');
    const document = new HwpDocument(await readFile(source));
    const path = join(directory, 'filled-certificate.hwp');
    try {
      const checks = [
        { cellIndex: 2, offset: 39, guide: '[ ]', value: '[V]' },
        { cellIndex: 2, offset: 30, guide: '[ ]', value: '[V]' },
        { cellIndex: 2, offset: 19, guide: '', value: '1' },
        { cellIndex: 3, offset: 45, guide: '[ ]', value: '[V]' },
        { cellIndex: 3, offset: 3, guide: '[ ]', value: '[V]' },
        { cellIndex: 20, offset: 30, guide: '', value: '02-0000-0000' },
      ];
      for (const { cellIndex, offset, guide, value } of checks) {
        const cell = JSON.stringify([{ controlIndex: 1, cellIndex, cellParaIndex: 0 }]);
        const name = 'wccm_s0.p2.t1.c' + cellIndex + '.p0.o' + offset;
        document.deleteTextInCellByPath(0, 2, cell, offset, guide.length || value.length);
        document.insertClickHereFieldByPath(0, 2, cell, offset, guide, '', name, true);
        document.setFieldValueByName(name, value);
      }
      await writeFile(path, document.exportHwp());
    } finally {
      document.free();
    }

    const sandbox = await renderer.openSandboxPage(path);
    try {
      await sandbox.page.waitForFunction(() => '__pdf' in globalThis);
      const text = (await sandbox.page.locator('.pg svg text').allTextContents())
        .join('')
        .replace(/\s/gu, '');
      const ending = '일용근로·단기노무제공내역([V]전체[]기간별(년월~년월))';
      expect(text).toContain(ending);

      const rhwpJs = await readFile(new URL('rhwp.js', import.meta.resolve('@rhwp/core')), 'utf8');
      await sandbox.page.route('**/rhwp/rhwp.js', (route) =>
        route.fulfill({
          contentType: 'text/javascript; charset=utf-8',
          body:
            rhwpJs +
            '\nHwpDocument.prototype.setTableProperties = () => {' +
            'globalThis.__layoutTestFailed = true; throw new Error("layout test"); };',
        }),
      );
      await sandbox.page.reload();
      await sandbox.page.waitForFunction(() => '__pdf' in globalThis);
      expect(await sandbox.page.evaluate(() => '__layoutTestFailed' in globalThis)).toBe(true);
      const fallbackText = (await sandbox.page.locator('.pg svg text').allTextContents())
        .join('')
        .replace(/\s/gu, '');
      expect(fallbackText).toContain('기간별(년월~년');
      expect(fallbackText).not.toContain(ending);
      expect((await sandbox.page.pdf()).subarray(0, 5).toString()).toBe('%PDF-');
    } finally {
      await sandbox.close();
    }
  }, 60_000);

  it('resolves each page clip within that page of a multi-page form', async () => {
    const path = join(directory, 'medical-care.hwp');
    await writeFile(path, await blankForm('03-medical-care', '.hwp'));
    const sandbox = await renderer.openSandboxPage(path);
    try {
      await sandbox.page.waitForFunction(() => '__pdf' in globalThis);
      const localClips = await sandbox.page.locator('.pg svg').evaluateAll((pages) => {
        interface SvgNode {
          id: string;
          getRootNode(): { getElementById(id: string): SvgNode | null };
          querySelectorAll(selector: string): ArrayLike<SvgNode>;
        }
        return pages.map((element) => {
          const page = element as unknown as SvgNode;
          const clips = Array.from(page.querySelectorAll('clipPath[id]'));
          return (
            clips.length > 0 &&
            clips.every((clip) => clip.getRootNode().getElementById(clip.id) === clip)
          );
        });
      });
      expect(localClips).toEqual([true, true, true, true]);
    } finally {
      await sandbox.close();
    }
  }, 60_000);

  it('blocks outside requests, outside WebSocket and paths outside the font folder (R3)', async () => {
    const sandbox = await renderer.openSandboxPage(hwp);
    try {
      const result = await sandbox.page.evaluate(async () => {
        type Socket = { onopen: () => void; onerror: () => void; onclose: () => void };
        const scope = globalThis as unknown as {
          fetch: (url: string) => Promise<{ status: number }>;
          WebSocket: new (url: string) => Socket;
        };
        const status = async (url: string) => {
          try {
            return (await scope.fetch(url)).status;
          } catch {
            return 'blocked';
          }
        };
        const socket = (url: string) =>
          new Promise<string>((resolve) => {
            try {
              const ws = new scope.WebSocket(url);
              ws.onopen = () => resolve('open');
              ws.onerror = () => resolve('blocked');
              ws.onclose = () => resolve('blocked');
            } catch {
              resolve('blocked');
            }
          });
        return {
          outside: await status('https://example.com/'),
          loopback: await status('http://127.0.0.1:9/'),
          font: await status('/fonts/probe.woff2'),
          traversal: await status('/fonts/../input.hwp'),
          encoded: await status('/fonts/..%2Finput.hwp'),
          socket: await socket('wss://example.com/'),
        };
      });
      expect(result).toEqual({
        outside: 'blocked',
        loopback: 'blocked',
        font: 200,
        traversal: 404,
        encoded: 404,
        socket: 'blocked',
      });
    } finally {
      await sandbox.close();
    }
    expect(await renderer.openContextCount()).toBe(0);
  }, 60_000);

  describe('abort (R2)', () => {
    it('rejects at once with an already aborted signal', async () => {
      await expect(
        renderer.render({ path: hwp, format: 'hwp' }, AbortSignal.abort()),
      ).rejects.toThrow();
    }, 10_000);

    it('ends a render aborted midway and leaves no open context', async () => {
      const controller = new AbortController();
      const pending = renderer.render({ path: hwp, format: 'hwp' }, controller.signal);
      setTimeout(() => controller.abort(), 50);
      await expect(pending).rejects.toThrow();
      await expect.poll(() => renderer.openContextCount(), { timeout: 10_000 }).toBe(0);
    }, 30_000);

    it('renders the next document after an abort', async () => {
      const pdf = await renderer.render({ path: hwp, format: 'hwp' }, AbortSignal.timeout(60_000));
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(await renderer.openContextCount()).toBe(0);
    }, 60_000);
  });
});
