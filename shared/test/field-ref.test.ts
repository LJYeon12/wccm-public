import { describe, expect, it } from 'vitest';
import { formatFieldRef, isFieldRef, parseFieldRef } from '../src/index.js';

describe('칸 경로 fieldRef (2026-11-19 지휘 결정 Q4)', () => {
  it('writes the section, paragraph and every table cell from outside to inside', () => {
    expect(
      formatFieldRef({
        sectionIndex: 0,
        paragraphIndex: 3,
        cells: [
          { controlIndex: 0, cellIndex: 12, cellParaIndex: 0 },
          { controlIndex: 0, cellIndex: 2, cellParaIndex: 0 },
        ],
      }),
    ).toBe('s0.p3.t0.c12.p0.t0.c2.p0');
  });

  it('accepts what it writes and the documented example', () => {
    expect(isFieldRef('s0.p3.t0.c12.p0')).toBe(true);
    expect(isFieldRef('s0.p3.t0.c12.p0.t0.c2.p0')).toBe(true);
    expect(isFieldRef('s9999.p999999' + '.t9999.c99999.p99999'.repeat(8))).toBe(true);
  });

  it('rejects other shapes, leading zeros, too many nested cells and too large numbers', () => {
    for (const value of [
      '',
      's0.p3',
      's0.p3.t0.c12',
      'S0.p3.t0.c1.p0',
      ' s0.p3.t0.c1.p0',
      's0.p3.t0.c1.p0 ',
      's01.p3.t0.c1.p0',
      's0.p3.t0.c01.p0',
      's0.p3.t0.c1.p-1',
      's10000.p3.t0.c1.p0',
      's0.p3' + '.t0.c1.p0'.repeat(9),
      's0.p3.t0.c1.p0\n',
    ]) {
      expect(isFieldRef(value), JSON.stringify(value)).toBe(false);
    }
  });

  describe('칸 안 글자 위치 (2026-11-26 사용자 결정 안 A)', () => {
    const cells = [{ controlIndex: 2, cellIndex: 5, cellParaIndex: 1 }];

    it('writes an optional character offset after the innermost cell paragraph', () => {
      expect(formatFieldRef({ sectionIndex: 0, paragraphIndex: 0, cells, charOffset: 4 })).toBe(
        's0.p0.t2.c5.p1.o4',
      );
      expect(formatFieldRef({ sectionIndex: 0, paragraphIndex: 0, cells, charOffset: 0 })).toBe(
        's0.p0.t2.c5.p1.o0',
      );
      expect(formatFieldRef({ sectionIndex: 0, paragraphIndex: 0, cells })).toBe('s0.p0.t2.c5.p1');
    });

    it('accepts paths with and without an offset, nested or not', () => {
      expect(isFieldRef('s0.p0.t2.c5.p1.o4')).toBe(true);
      expect(isFieldRef('s0.p3.t0.c12.p0.t0.c2.p0.o999999')).toBe(true);
      expect(isFieldRef('s0.p3.t0.c12.p0')).toBe(true);
    });

    it('rejects a misplaced, repeated or malformed offset', () => {
      for (const value of [
        's0.p0.o4',
        's0.p0.o4.t2.c5.p1',
        's0.p0.t2.c5.o4.p1',
        's0.p0.t2.c5.p1.o4.o5',
        's0.p0.t2.c5.p1.o04',
        's0.p0.t2.c5.p1.o-1',
        's0.p0.t2.c5.p1.o1000000',
        's0.p0.t2.c5.p1.o',
        's0.p0.t2.c5.p1.o4.t0.c1.p0',
      ]) {
        expect(isFieldRef(value), JSON.stringify(value)).toBe(false);
      }
      expect(() =>
        formatFieldRef({ sectionIndex: 0, paragraphIndex: 0, cells, charOffset: -1 }),
      ).toThrow(RangeError);
      expect(() =>
        formatFieldRef({ sectionIndex: 0, paragraphIndex: 0, cells, charOffset: 1.5 }),
      ).toThrow(RangeError);
    });

    it('parses what it writes, with and without an offset', () => {
      expect(parseFieldRef('s0.p0.t2.c5.p1.o4')).toEqual({
        sectionIndex: 0,
        paragraphIndex: 0,
        cells,
        charOffset: 4,
      });
      expect(parseFieldRef('s0.p3.t0.c12.p0.t0.c2.p0')).toEqual({
        sectionIndex: 0,
        paragraphIndex: 3,
        cells: [
          { controlIndex: 0, cellIndex: 12, cellParaIndex: 0 },
          { controlIndex: 0, cellIndex: 2, cellParaIndex: 0 },
        ],
      });
      expect(() => parseFieldRef('s0.p0.o4')).toThrow(RangeError);
    });
  });

  it('refuses to write a path without a cell or with invalid numbers', () => {
    expect(() => formatFieldRef({ sectionIndex: 0, paragraphIndex: 0, cells: [] })).toThrow(
      RangeError,
    );
    expect(() =>
      formatFieldRef({
        sectionIndex: -1,
        paragraphIndex: 0,
        cells: [{ controlIndex: 0, cellIndex: 0, cellParaIndex: 0 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      formatFieldRef({
        sectionIndex: 0,
        paragraphIndex: 1.5,
        cells: [{ controlIndex: 0, cellIndex: 0, cellParaIndex: 0 }],
      }),
    ).toThrow(RangeError);
  });
});
