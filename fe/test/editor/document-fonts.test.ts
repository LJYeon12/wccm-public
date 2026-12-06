import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as DocumentEngine from '../../src/editor/engine/document-engine';
import type * as DocumentFonts from '../../src/editor/engine/document-fonts';

const require = createRequire(import.meta.url);
const wasm = readFileSync(require.resolve('@rhwp/core/rhwp_bg.wasm'));
const forms = join(import.meta.dirname, '../../../docs/forms/04-special-medical');
const bytes = readFileSync(
  join(
    forms,
    readdirSync(forms).find((file) => file.endsWith('.hwp'))!,
  ),
);
const originalFontDescriptor = Object.getOwnPropertyDescriptor(document, 'fonts');
let engine: typeof DocumentEngine;
let fonts: typeof DocumentFonts;

class FontRule {
  readonly style: { fontFamily: string; fontWeight: string };

  constructor(fontFamily: string, fontWeight = '400') {
    this.style = { fontFamily, fontWeight };
  }
}

function stubFontAssets(rules?: readonly unknown[]) {
  const load = vi.fn().mockResolvedValue([]);
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
  vi.stubGlobal('CSSFontFaceRule', FontRule);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(document.head, 'append').mockImplementation((link) => {
    if (!(link instanceof HTMLLinkElement)) throw new Error('글꼴 링크가 없습니다.');
    expect(link.getAttribute('href')).toBe('/fonts/fonts.css');
    if (rules) Object.defineProperty(link, 'sheet', { value: { cssRules: rules } });
    link.dispatchEvent(new Event(rules ? 'load' : 'error'));
  });
  return { load, warn };
}

beforeEach(async () => {
  vi.resetModules();
  const { initSync } = await import('@rhwp/core');
  initSync({ module: wasm });
  engine = await import('../../src/editor/engine/document-engine');
  fonts = await import('../../src/editor/engine/document-fonts');
}, 20_000);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalFontDescriptor) Object.defineProperty(document, 'fonts', originalFontDescriptor);
  else Reflect.deleteProperty(document, 'fonts');
});

it('fonts.css를 받지 못해도 문서를 엽니다', async () => {
  const { load, warn } = stubFontAssets();
  const opened = await engine.openDocument(bytes);
  try {
    expect(opened.pageCount).toBe(1);
    expect(load).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  } finally {
    opened.close();
  }
});

it('글꼴 파일을 받지 못해도 문서를 엽니다', async () => {
  const { load, warn } = stubFontAssets([
    new FontRule('"한양중고딕"'),
    new FontRule('"한양중고딕"', '700'),
  ]);
  load.mockRejectedValueOnce(new Error('글꼴 없음'));
  const opened = await engine.openDocument(bytes);
  try {
    expect(opened.pageCount).toBe(1);
    expect(load).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalled();
  } finally {
    opened.close();
  }
});

it('문서에 쓰인 글꼴 이름과 일치하는 규칙만 불러옵니다', async () => {
  const { load } = stubFontAssets([
    new FontRule("'HY중고딕'", '700'),
    new FontRule('"함초롬바탕"'),
    new FontRule('돋움'),
    { style: new FontRule('함초롬바탕', '500').style },
  ]);
  await fonts.loadDocumentFonts([' hy중고딕 ', '함초롬바탕', '다른 이름']);
  expect(load.mock.calls).toEqual([
    ["700 16px 'HY중고딕'", '한글 0123 □☐☑'],
    ['400 16px "함초롬바탕"', '한글 0123 □☐☑'],
  ]);
});

it('범위로 선언한 굵기 규칙은 첫 굵기 하나로 미리 읽습니다', async () => {
  const { load } = stubFontAssets([new FontRule('"함초롬바탕"', '100 900')]);
  await fonts.loadDocumentFonts(['함초롬바탕']);
  expect(load).toHaveBeenCalledExactlyOnceWith('100 16px "함초롬바탕"', '한글 0123 □☐☑');
});

it('한 글꼴의 본문과 체크 규칙은 굵기별로 한 번만 불러옵니다', async () => {
  const { load } = stubFontAssets([
    new FontRule('"바탕"'),
    new FontRule('"바탕"', '700'),
    new FontRule('"바탕"'),
    new FontRule('"바탕"', '700'),
  ]);
  await fonts.loadDocumentFonts(['바탕']);
  expect(load.mock.calls).toEqual([
    ['400 16px "바탕"', '한글 0123 □☐☑'],
    ['700 16px "바탕"', '한글 0123 □☐☑'],
  ]);
});
