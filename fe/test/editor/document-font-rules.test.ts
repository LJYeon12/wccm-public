import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('문서 글꼴 24개에 체크 두 기호의 보통과 굵은 글씨를 연결합니다', () => {
  const css = readFileSync(join(import.meta.dirname, '../../public/fonts/fonts.css'), 'utf8');
  const rules = Array.from(css.matchAll(/@font-face\s*\{([^}]+)\}/gu), ([, body]) => {
    const property = (name: string) =>
      body?.match(new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'mu'))?.[1]?.trim() ?? '';
    return {
      family: property('font-family').replace(/^['"]|['"]$/gu, ''),
      source: property('src'),
      weight: property('font-weight'),
      range: property('unicode-range'),
      size: property('size-adjust'),
    };
  });
  const documentFamilies = new Set(
    rules
      .filter(({ source }) => /Nanum(?:Gothic|Myeongjo)-/u.test(source))
      .map(({ family }) => family),
  );
  const symbolRules = rules.filter(
    ({ family, source }) =>
      family !== 'Noto Sans Symbols 2' && source.includes('NotoSansSymbols2-Regular.ttf'),
  );

  expect(documentFamilies.size).toBe(24);
  expect(symbolRules).toHaveLength(48);
  expect(symbolRules.some(({ family }) => /^IBM Plex/iu.test(family))).toBe(false);
  for (const family of documentFamilies) {
    const matching = symbolRules.filter((rule) => rule.family === family);
    expect(matching.map(({ weight }) => weight).sort(), family).toEqual(['400', '700']);
    for (const { range, size } of matching) {
      expect(range, family).toBe('U+2610-2611');
      expect(size, family).toBe('108%');
    }
  }
});
