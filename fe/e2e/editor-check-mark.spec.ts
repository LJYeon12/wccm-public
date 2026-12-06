import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type * as DocumentEngineModule from '../src/editor/engine/document-engine';

const engineModuleUrl = '/src/editor/engine/document-engine.ts';

function formBytes(group: string, prefix = ''): string {
  const dir = join(import.meta.dirname, '../../docs/forms', group);
  const file = readdirSync(dir).find((name) => name.startsWith(prefix) && name.endsWith('.hwp'));
  if (!file) throw new Error('빈 HWP 시험 자료를 찾을 수 없습니다.');
  return readFileSync(join(dir, file)).toString('base64');
}

test.beforeEach(async ({ page }) => {
  await page.route('**/__editor-test', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>문서 엔진 시험</title><canvas></canvas>',
      headers: {
        'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
      },
    }),
  );
  await page.goto('/__editor-test');
});

test('특진 양식의 체크를 그리고 내보낸 뒤 원래 공백을 복원한다', async ({ page }) => {
  const wasm = page.waitForResponse(
    (response) =>
      response.url().includes('rhwp_bg.wasm') &&
      response.headers()['content-type']?.startsWith('application/wasm') === true,
  );
  const checked = page.evaluate(
    async ({ engineModuleUrl, bytes }) => {
      const { openDocument } = (await import(engineModuleUrl)) as typeof DocumentEngineModule;
      const doc = await openDocument(Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0)));
      const fieldRef = 's0.p0.t2.c18.p0';
      try {
        doc.fillField(fieldRef, { mode: 'check', checked: true });
        const canvas = document.querySelector('canvas')!;
        const canvases = (['screen', 'print'] as const).map((profile) => {
          doc.renderPageToCanvas(1, canvas, 1, profile);
          const pixels = canvas
            .getContext('2d')!
            .getImageData(0, 0, canvas.width, canvas.height).data;
          return pixels.some(
            (red, index) => index % 4 === 0 && red < 240 && pixels[index + 3]! > 0,
          );
        });
        const restored = [];
        for (const format of ['hwp', 'hwpx'] as const) {
          const reopened = await openDocument(doc.export(format));
          try {
            reopened.fillField(fieldRef, { mode: 'check', checked: false });
            restored.push(reopened.readField(fieldRef));
          } finally {
            reopened.close();
          }
        }
        return { mark: doc.readField(fieldRef), canvases, restored };
      } finally {
        doc.close();
      }
    },
    { engineModuleUrl, bytes: formBytes('04-special-medical') },
  );
  const [result, response] = await Promise.all([checked, wasm]);
  expect(response.status()).toBe(200);
  expect(result).toEqual({ mark: '[V]', canvases: [true, true], restored: ['[  ]', '[  ]'] });
});

test('국세 양식의 한 문단에 체크 표기가 여러 개면 양식을 유지한다', async ({ page }) => {
  const result = await page.evaluate(
    async ({ engineModuleUrl, bytes }) => {
      const { DocumentEngineError, openDocument } = (await import(
        engineModuleUrl
      )) as typeof DocumentEngineModule;
      const doc = await openDocument(Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0)));
      const fieldRef = 's0.p0.t2.c25.p0';
      try {
        const before = doc.renderPage(1).svg;
        let code: string | undefined;
        try {
          doc.fillField(fieldRef, { mode: 'check', checked: true });
        } catch (error) {
          if (!(error instanceof DocumentEngineError)) throw error;
          code = error.code;
        }
        return { code, unchanged: doc.renderPage(1).svg === before, mark: doc.readField(fieldRef) };
      } finally {
        doc.close();
      }
    },
    { engineModuleUrl, bytes: formBytes('01-tax', '기준-') },
  );
  expect(result).toEqual({ code: 'unsupported-check', unchanged: true, mark: null });
});

test('국세 양식의 체크 하나를 넣은 HWP를 rhwp로 다시 열어 그린다', async ({ page }, info) => {
  const bytes = formBytes('01-tax', '기준-');
  const fieldRef = 's0.p0.t2.c71.p0.o8';
  const render = async (input: string) =>
    page.evaluate(
      async ({ engineModuleUrl, input, fieldRef }) => {
        const { openDocument } = (await import(engineModuleUrl)) as typeof DocumentEngineModule;
        const doc = await openDocument(Uint8Array.from(atob(input), (char) => char.charCodeAt(0)));
        try {
          const canvas = document.querySelector('canvas')!;
          doc.renderPageToCanvas(1, canvas, 1, 'screen');
          return { mark: doc.readField(fieldRef), image: canvas.toDataURL() };
        } finally {
          doc.close();
        }
      },
      { engineModuleUrl, input, fieldRef },
    );

  const original = await render(bytes);
  const filled = await page.evaluate(
    async ({ engineModuleUrl, bytes, fieldRef }) => {
      const { openDocument } = (await import(engineModuleUrl)) as typeof DocumentEngineModule;
      const doc = await openDocument(Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0)));
      try {
        doc.fillField(fieldRef, { mode: 'check', checked: true });
        return Array.from(doc.export('hwp'));
      } finally {
        doc.close();
      }
    },
    { engineModuleUrl, bytes, fieldRef },
  );

  const savedPath = info.outputPath('tax-checked.hwp');
  writeFileSync(savedPath, Buffer.from(filled));
  const reopened = await render(readFileSync(savedPath).toString('base64'));
  expect(original.mark).toBeNull();
  expect(reopened.mark).toBe('☑');
  expect(reopened.image).not.toBe(original.image);
  for (const [name, { image }] of [
    ['tax-original.png', original],
    ['tax-reopened.png', reopened],
  ] as const) {
    const path = info.outputPath(name);
    writeFileSync(path, Buffer.from(image.split(',')[1]!, 'base64'));
    await info.attach(name, { path, contentType: 'image/png' });
  }
});
