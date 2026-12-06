import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { HwpDocument, initSync } from '@rhwp/core';
import { isFieldRef, type FieldRefCell } from '@wccm/shared';
import { fillDocumentFields } from '../../src/editor/fill/fill-fields';
import {
  DocumentEngine,
  openDocument,
  orderFieldMarks,
} from '../../src/editor/engine/document-engine';

const require = createRequire(import.meta.url);
const formsDir = join(import.meta.dirname, '../../../docs/forms');
const forms = readdirSync(formsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .flatMap(({ name: group }) => {
    const dir = join(formsDir, group);
    const files = readdirSync(dir).filter((name) => name.endsWith('.hwp'));
    return files.map((file) => ({
      group: group === '02-certificate' && !file.startsWith('기준-') ? group + ' 보존본' : group,
      bytes: readFileSync(join(dir, file)),
    }));
  });

// 01 HWPX 보존본은 기입값이 있어 시험에 쓰지 않습니다(docs/forms/README.md).
const specialMedical = forms.find(({ group }) => group === '04-special-medical')!.bytes;
const tax = forms.find(({ group }) => group === '01-tax')!.bytes;

function withCheckText(text: string): Uint8Array {
  const fixture = new HwpDocument(specialMedical);
  try {
    fixture.insertTextInCell(0, 0, 2, 11, 0, 0, text);
    return fixture.exportHwp();
  } finally {
    fixture.free();
  }
}

beforeAll(() => {
  initSync({ module: readFileSync(require.resolve('@rhwp/core/rhwp_bg.wasm')) });
});

it('Vitest에서 실제 WASM으로 빈 HWP를 열고 그린다', () => {
  const doc = HwpDocument.createEmpty();
  try {
    expect(doc.pageCount()).toBe(1);
    expect(doc.renderPageSvg(0)).toMatch(/^<svg /);
  } finally {
    doc.free();
  }
});

describe('문서 엔진', () => {
  it('국세 양식에서 한글과 영문 자리를 따로 고르고 용도의 체크 하나만 표시한다', () => {
    const raw = new HwpDocument(tax);
    const doc = new DocumentEngine(raw);
    try {
      const korean = doc.hitTest(1, 275, 186);
      const english = doc.hitTest(1, 330, 200);
      expect(korean?.fieldRef).toBe('s0.p0.t2.c5.p0.o5');
      expect(english?.fieldRef).toBe('s0.p0.t2.c5.p1.o16');
      expect(korean!.width).toBeLessThan(40);
      expect(korean!.y + korean!.height).toBeLessThan(english!.y);

      const path = JSON.stringify([{ controlIndex: 2, cellIndex: 71, cellParaIndex: 0 }]);
      const checkRectangles = [0, 8].map((offset) => {
        const [rect] = JSON.parse(
          raw.getSelectionRectsInCellByPath(0, 0, path, 0, offset, 0, offset + 1),
        ) as { x: number; y: number; width: number; height: number }[];
        const { x, y, width, height } = rect!;
        return { x, y, width, height };
      });
      const checks = checkRectangles.map(({ x, y, width, height }) =>
        doc.hitTest(1, x + width * 0.8, y + height / 2),
      );
      for (const [index, offset] of [0, 8].entries()) {
        expect(checks[index]).toMatchObject({
          ...checkRectangles[index],
          pageNo: 1,
          fieldRef: 's0.p0.t2.c71.p0.o' + offset,
        });
        expect(doc.getFieldMark(1, checks[index]!.fieldRef)).toEqual(checks[index]);
      }
    } finally {
      doc.close();
    }
  });

  it('유니코드 코드 포인트 위치에 값을 넣고 앞뒤 안내를 보존한다', () => {
    const raw = new HwpDocument(specialMedical);
    const doc = new DocumentEngine(raw);
    const fieldRef = 's0.p0.t2.c11.p0.o4';
    try {
      raw.insertTextInCell(0, 0, 2, 11, 0, 0, '😀한글: (서명)');
      doc.fillField(fieldRef, { mode: 'fixed', text: '가상' });
      expect(doc.readField(fieldRef)).toBe('가상');
      const length = raw.getCellParagraphLength(0, 0, 2, 11, 0);
      expect(raw.getTextInCell(0, 0, 2, 11, 0, 0, length)).toBe('😀한글:가상(서명)');
    } finally {
      doc.close();
    }
  });

  it.each([
    { mode: 'value', source: '    ', offset: 2, text: '가', filled: '  가' },
    {
      mode: 'fixed',
      source: '성명: ' + ' '.repeat(12) + '(서명)',
      offset: 4,
      text: '이민석',
      filled: '성명: 이민석      (서명)',
    },
    { mode: 'value', source: ' \t\u3000   ', offset: 2, text: '시험', filled: ' \t시험 ' },
    {
      mode: 'fixed',
      source: '안내: \u3000    (끝)',
      offset: 4,
      text: 'Ａ1',
      filled: '안내: Ａ1   (끝)',
    },
    {
      mode: 'fixed',
      source: '안내: \u3000    (끝)',
      offset: 4,
      text: 'A',
      filled: '안내: A\u3000    (끝)',
    },
    { mode: 'value', source: '안내:    (끝)', offset: 4, text: '', filled: '안내:    (끝)' },
  ] as const)(
    '$mode 글자 위치 앞을 보존하고 뒤 공백을 입력 폭만큼만 줄인다 ($text)',
    ({ mode, source, offset, text, filled }) => {
      const raw = new HwpDocument(specialMedical);
      const doc = new DocumentEngine(raw);
      const fieldRef = 's0.p0.t2.c11.p0.o' + offset;
      try {
        raw.insertTextInCell(0, 0, 2, 11, 0, 0, source);
        doc.fillField(fieldRef, { mode, text });
        const length = raw.getCellParagraphLength(0, 0, 2, 11, 0);
        expect(raw.getTextInCell(0, 0, 2, 11, 0, 0, length)).toBe(filled);
        expect(doc.readField(fieldRef)).toBe(text);
      } finally {
        doc.close();
      }
    },
  );

  it('공백 문단의 여러 값은 앞 공백과 다음 값 앞 분리 공백을 지킨다', () => {
    const raw = new HwpDocument(specialMedical);
    const doc = new DocumentEngine(raw);
    const fieldRef = 's0.p0.t2.c11.p0.o';
    try {
      raw.insertTextInCell(0, 0, 2, 11, 0, 0, '        ');
      fillDocumentFields(doc, [
        { fieldRef: fieldRef + '5', input: { mode: 'value', text: ' 둘' } },
        { fieldRef: fieldRef + '2', input: { mode: 'fixed', text: '하나' } },
      ]);
      const length = raw.getCellParagraphLength(0, 0, 2, 11, 0);
      expect(raw.getTextInCell(0, 0, 2, 11, 0, 0, length)).toBe('  하나  둘');
      expect(doc.readField(fieldRef + '2')).toBe('하나');
      expect(doc.readField(fieldRef + '5')).toBe(' 둘');
      expect(doc.writeField(fieldRef + '2', '앞')).toBe(true);
      expect(doc.readField(fieldRef + '5')).toBe(' 둘');
      expect(doc.writeField(fieldRef + '5', '뒤')).toBe(true);
      expect(doc.readField(fieldRef + '2')).toBe('앞');
    } finally {
      doc.close();
    }
  });

  it('기준 국세 HWP를 다시 열어 영문 이름과 원래 앞뒤 공백을 확인한다', () => {
    const raw = new HwpDocument(tax);
    const doc = new DocumentEngine(raw);
    const ref = 's0.p0.t2.c5.p1.o5';
    const read = (document: HwpDocument, cell: number, para: number) =>
      document.getTextInCell(
        0,
        0,
        2,
        cell,
        para,
        0,
        document.getCellParagraphLength(0, 0, 2, cell, para),
      );
    try {
      const original = read(raw, 5, 1);
      expect(original).toMatch(/^ 영문: {8,}$/u);
      expect(read(raw, 9, 0)).toBe(' ');
      doc.fillField(ref, { mode: 'fixed', text: 'Sample' });
      doc.fillField('s0.p0.t2.c9.p0.o1', { mode: 'value', text: '시험' });

      const saved = new HwpDocument(doc.export('hwp'));
      const reopened = new DocumentEngine(saved);
      try {
        expect(read(saved, 5, 1)).toBe(' 영문: Sample' + original.slice(11));
        expect(read(saved, 9, 0)).toBe(' 시험');
        expect(reopened.readField(ref)).toBe('Sample');
        expect(reopened.writeField(ref, 'Update')).toBe(true);
        expect(reopened.readField(ref)).toBe('Update');
        expect(read(saved, 5, 1)).toBe(' 영문: Update' + original.slice(11));
      } finally {
        reopened.close();
      }
    } finally {
      doc.close();
    }
  });

  it.each([
    ['02-certificate', 2, 3, 7, 0, false],
    ['03-medical-care', 2, 0, 9, 0, false],
    ['04-special-medical', 0, 2, 6, 1, false],
    ['05-temporary-disability', 1, 0, 13, 0, true],
    ['05-temporary-disability', 1, 0, 14, 1, false],
    ['05-temporary-disability', 7, 0, 4, 0, false],
    ['07-disability-bundle', 1, 0, 16, 0, true],
    ['07-disability-bundle', 1, 0, 17, 1, false],
    ['07-disability-bundle', 4, 0, 11, 0, false],
    ['07-disability-bundle', 4, 0, 13, 0, false],
    ['07-disability-bundle', 7, 0, 2, 0, true],
    ['07-disability-bundle', 7, 0, 5, 0, false],
    ['07-disability-bundle', 7, 0, 7, 0, false],
    ['07-disability-bundle', 12, 0, 2, 0, true],
    ['07-disability-bundle', 15, 0, 2, 0, true],
    ['07-disability-bundle', 19, 0, 2, 0, true],
  ] as const)(
    '기준 양식 %s p%i t%i c%i p%i 날짜 숫자 칸을 채우고 다시 읽는다',
    async (group, paragraphIndex, controlIndex, cellIndex, cellParaIndex, birth) => {
      const raw = new HwpDocument(forms.find((form) => form.group === group)!.bytes);
      const doc = new DocumentEngine(raw);
      const cells = [{ controlIndex, cellIndex, cellParaIndex }];
      const paragraphRef = `s0.p${paragraphIndex}.t${controlIndex}.c${cellIndex}.p${cellParaIndex}`;
      const digitRef = (index: number) => paragraphRef + `.t${index}.c0.p0`;
      const path = (index: number) =>
        JSON.stringify([...cells, { controlIndex: index, cellIndex: 0, cellParaIndex: 0 }]);
      const fields = birth
        ? ([[paragraphRef, '2004-02-09', '1999-12-31']] as const)
        : ([
            [digitRef(0), '2004', '1999'],
            [digitRef(4), '02', '12'],
            [digitRef(6), '09', '31'],
          ] as const);
      try {
        for (let index = 0; index < 8; index++) {
          const [box] = JSON.parse(
            raw.getTableCellBboxesByPath(0, paragraphIndex, path(index)),
          ) as { pageIndex: number; x: number; y: number; w: number; h: number }[];
          const ref = fields[birth || index < 4 ? 0 : index < 6 ? 1 : 2]![0];
          const mark = doc.hitTest(box!.pageIndex + 1, box!.x + box!.w / 2, box!.y + box!.h / 2);
          expect(mark).toMatchObject({ fieldRef: ref, pageNo: box!.pageIndex + 1 });
          expect(doc.getFieldMark(box!.pageIndex + 1, ref)).toEqual(mark);
        }
        fillDocumentFields(
          doc,
          fields.map(([fieldRef, text]) => ({ fieldRef, input: { mode: 'value', text } })),
        );
        for (let index = 0; index < 8; index++) {
          expect(raw.getTextInCellByPath(0, paragraphIndex, path(index), 0, 1)).toBe(
            '20040209'[index],
          );
        }
        for (const format of ['hwp', 'hwpx'] as const) {
          const reopened = await openDocument(doc.export(format));
          try {
            for (const [ref, value, next] of fields) {
              expect(reopened.readField(ref)).toBe(value);
              expect(reopened.writeField(ref, next)).toBe(true);
              expect(reopened.readField(ref)).toBe(next);
            }
          } finally {
            reopened.close();
          }
        }
      } finally {
        doc.close();
      }
    },
  );

  it.each([
    {
      group: '04-special-medical',
      ref: 's0.p0.t2.c6.p1.t4.c0.p0',
      value: '02',
      invalid: ['2', '002', '0월'],
    },
    {
      group: '05-temporary-disability',
      ref: 's0.p1.t0.c13.p0',
      value: '2004-02-09',
      invalid: ['2004-2-9', '200402090', '2004년02월09일'],
    },
  ])('날짜 숫자 칸 $ref가 빈값과 오류 입력을 처리한다', async ({ group, ref, value, invalid }) => {
    const doc = new DocumentEngine(
      new HwpDocument(forms.find((form) => form.group === group)!.bytes),
    );
    try {
      expect(doc.readField(ref)).toBe('');
      doc.fillField(ref, { mode: 'value', text: value });
      for (const text of invalid) {
        expect(() => doc.writeField(ref, text)).toThrow(
          expect.objectContaining({ code: 'fill-failed' }),
        );
        expect(doc.readField(ref)).toBe(value);
      }
      expect(() => doc.fillField(ref, { mode: 'check', checked: true })).toThrow(
        expect.objectContaining({ code: 'unsupported-check' }),
      );
      expect(doc.readField(ref)).toBe(value);
      expect(doc.writeField(ref, '')).toBe(true);
      const reopened = await openDocument(doc.export('hwp'));
      try {
        expect(reopened.readField(ref)).toBe('');
      } finally {
        reopened.close();
      }
    } finally {
      doc.close();
    }
  });

  it('같은 연 숫자 묶음에서 서로 다른 칸 경로를 중복 등록해 채우지 않는다', () => {
    const doc = new DocumentEngine(new HwpDocument(specialMedical));
    const year = 's0.p0.t2.c6.p1.t0.c0.p0';
    const lastYearDigit = 's0.p0.t2.c6.p1.t3.c0.p0';
    try {
      expect(doc.numberCellRowRef(lastYearDigit)).toBe(year);
      expect(() =>
        fillDocumentFields(doc, [
          { fieldRef: year, input: { mode: 'value', text: '2004' } },
          { fieldRef: lastYearDigit, input: { mode: 'fixed', text: '1999' } },
        ]),
      ).toThrow(expect.objectContaining({ code: 'field-not-found' }));
      expect(doc.readField(year)).toBe('');
    } finally {
      doc.close();
    }
  });

  it('안내 글자가 있는 문단에서 두 값과 값 자체의 공백을 유지한다', () => {
    const raw = new HwpDocument(specialMedical);
    const doc = new DocumentEngine(raw);
    const first = 's0.p0.t2.c11.p0.o3';
    const second = 's0.p0.t2.c11.p0.o8';
    try {
      raw.insertTextInCell(0, 0, 2, 11, 0, 0, '이름:        (서명)');
      fillDocumentFields(doc, [
        { fieldRef: first, input: { mode: 'fixed', text: '하나' } },
        { fieldRef: second, input: { mode: 'value', text: ' 둘' } },
      ]);
      const length = raw.getCellParagraphLength(0, 0, 2, 11, 0);
      expect(raw.getTextInCell(0, 0, 2, 11, 0, 0, length)).toBe('이름:하나  둘(서명)');
      expect(doc.writeField(second, '뒤')).toBe(true);
      expect(doc.readField(first)).toBe('하나');
      expect(doc.writeField(first, '앞')).toBe(true);
      expect(doc.readField(second)).toBe('뒤');
    } finally {
      doc.close();
    }
  });

  it('위치 경로의 다른 체크는 그대로 두고 이름 붙은 체크만 다시 바꾼다', () => {
    const raw = new HwpDocument(tax);
    const doc = new DocumentEngine(raw);
    const fieldRef = 's0.p0.t2.c71.p0.o8';
    const text = (document: HwpDocument) => {
      const length = document.getCellParagraphLength(0, 0, 2, 71, 0);
      return document.getTextInCell(0, 0, 2, 71, 0, 0, length);
    };
    try {
      const original = text(raw);
      const before = original.indexOf('□', 1);
      expect(before).toBe(8);
      doc.fillField(fieldRef, { mode: 'check', checked: true });
      expect(text(raw)).toBe(original.slice(0, before) + '☑' + original.slice(before + 1));
      expect(doc.readField(fieldRef)).toBe('☑');
      doc.fillField(fieldRef, { mode: 'check', checked: false });
      expect(text(raw)).toBe(original);
    } finally {
      doc.close();
    }
  });

  it('맞닿은 두 체크의 경계 양쪽을 눌러 각각의 표기를 고른다', () => {
    const fixture = forms.find(({ group }) => group === '06-treatment-cost')!.bytes;
    const doc = new DocumentEngine(new HwpDocument(fixture));
    const paragraph = 's0.p1.t0.c19.p0';
    try {
      // 기준 양식의 첫째와 둘째 □는 x=224.4에서 맞닿습니다.
      expect(doc.hitTest(1, 224.2, 255)?.fieldRef).toBe(paragraph + '.o1');
      expect(doc.hitTest(1, 224.6, 255)?.fieldRef).toBe(paragraph + '.o2');
    } finally {
      doc.close();
    }
  });

  it('대괄호 체크의 첫 글자가 아닌 위치에 체크를 넣으려 하면 원문을 보존한다', async () => {
    const fieldRef = 's0.p0.t2.c11.p0.o2';
    const doc = await openDocument(withCheckText('😀[ ]'));
    try {
      const before = doc.renderPage(1);
      expect(() => doc.fillField(fieldRef, { mode: 'check', checked: true })).toThrow(
        expect.objectContaining({ code: 'unsupported-check' }),
      );
      expect(doc.readField(fieldRef)).toBeNull();
      expect(doc.renderPage(1)).toEqual(before);
    } finally {
      doc.close();
    }
  });

  it('손상 파일을 거절하고 닫은 문서에 다시 접근하지 않는다', async () => {
    await expect(openDocument(Uint8Array.of(0, 1, 2))).rejects.toMatchObject({
      code: 'open-failed',
    });
    const fixture = HwpDocument.createEmpty();
    const bytes = fixture.exportHwpx();
    fixture.free();
    const doc = await openDocument(bytes);
    expect(doc.pageCount).toBe(1);
    expect(doc.hitTest(1, 150, 150)).toBeNull();
    doc.close();
    doc.close();
    expect(() => doc.renderPage(1)).toThrow(expect.objectContaining({ code: 'closed' }));
  });

  it('가장 안쪽 칸의 경로와 쪽 단위 위치를 구하고 같은 줄은 왼쪽부터 매긴다', async () => {
    const doc = await openDocument(specialMedical);
    try {
      const right = doc.hitTest(1, 451, 138);
      const left = doc.hitTest(1, 190, 138);
      const below = doc.hitTest(1, 431, 350);
      expect(right?.fieldRef).toBe('s0.p0.t2.c2.p0.t0.c3.p0.o0');
      expect(doc.getFieldMark(1, 's0.p0.t2.c2.p0.t0.c3.p0')).toEqual({
        fieldRef: 's0.p0.t2.c2.p0.t0.c3.p0',
        pageNo: 1,
        x: 357.2,
        y: 127.4,
        width: 187.3,
        height: 29.5,
      });
      expect(doc.getFieldMark(1, right!.fieldRef)).toEqual(right);
      expect(doc.hitTest(1, 1, 1)).toBeNull();
      expect(
        orderFieldMarks([below!, right!, left!]).map(({ fieldRef, sortOrder }) => [
          fieldRef,
          sortOrder,
        ]),
      ).toEqual([
        [left!.fieldRef, 0],
        [right!.fieldRef, 1],
        [below!.fieldRef, 2],
      ]);
    } finally {
      doc.close();
    }
  });

  it.each([0, 1.5])('닫힌 문서는 잘못된 쪽 번호 %s에도 closed 오류를 던진다', async (pageNo) => {
    const doc = await openDocument(specialMedical);
    doc.close();
    const expectClosed = (read: () => unknown) =>
      expect(read).toThrow(expect.objectContaining({ code: 'closed' }));
    expectClosed(() => doc.renderPage(pageNo));
    expectClosed(() => doc.renderPageToCanvas(pageNo, document.createElement('canvas')));
    expectClosed(() => doc.hitTest(pageNo, 10, 10));
    expectClosed(() => doc.getFieldMark(pageNo, 's0.p0.t2.c11.p0'));
  });

  it('글상자처럼 표가 아닌 경로는 칸으로 반환하지 않는다', () => {
    const raw = new HwpDocument(specialMedical);
    const doc = new DocumentEngine(raw);
    try {
      vi.spyOn(raw, 'hitTest').mockReturnValue(
        JSON.stringify({
          sectionIndex: 0,
          parentParaIndex: 0,
          cellPath: [{ controlIndex: 99, cellIndex: 0, cellParaIndex: 0 }],
        }),
      );
      const tableBounds = vi.spyOn(raw, 'getTableCellBboxes').mockImplementation(() => {
        throw new Error('표가 아닌 컨트롤');
      });
      expect(doc.hitTest(1, 20, 20)).toBeNull();
      expect(tableBounds).toHaveBeenCalledOnce();
    } finally {
      doc.close();
    }
  });

  it.each([false, true])(
    '깊이 9를 건너뛰고 안쪽 칸의 오류를 만나면 바깥 칸을 찾는다 (%s)',
    (invalidIndex) => {
      const raw = new HwpDocument(specialMedical);
      const doc = new DocumentEngine(raw);
      const cellPath = Array.from({ length: 9 }, (_, cellIndex) => ({
        controlIndex: invalidIndex && cellIndex === 7 ? 10_000 : 0,
        cellIndex,
        cellParaIndex: 0,
      }));
      const parentPath = cellPath.slice(0, 7);
      try {
        vi.spyOn(raw, 'hitTest').mockReturnValue(
          JSON.stringify({
            sectionIndex: 0,
            parentParaIndex: 0,
            cellPath,
          }),
        );
        const tableBounds = vi
          .spyOn(raw, 'getTableCellBboxesByPath')
          .mockImplementation((_section, _paragraph, path) => {
            if (path !== JSON.stringify(parentPath))
              throw new Error('안쪽 표의 경계를 찾을 수 없음');
            return JSON.stringify([{ cellIdx: 6, pageIndex: 0, x: 10, y: 10, w: 30, h: 40 }]);
          });
        vi.spyOn(raw, 'getCellParagraphLengthByPath').mockReturnValue(0);
        expect(doc.hitTest(1, 20, 20)).toEqual({
          fieldRef:
            's0.p0' + parentPath.map(({ cellIndex }) => '.t0.c' + cellIndex + '.p0').join(''),
          pageNo: 1,
          x: 10,
          y: 10,
          width: 30,
          height: 40,
        });
        expect(tableBounds.mock.calls.map(([, , path]) => path)).toEqual(
          invalidIndex
            ? [JSON.stringify(parentPath)]
            : [JSON.stringify(cellPath.slice(0, 8)), JSON.stringify(parentPath)],
        );
      } finally {
        doc.close();
      }
    },
  );

  it.each(['hitTest', 'pageCount'] as const)(
    'WASM %s 오류는 칸 찾기 결과에 노출하지 않는다',
    (method) => {
      const raw = new HwpDocument(specialMedical);
      const doc = new DocumentEngine(raw);
      try {
        vi.spyOn(raw, method).mockImplementation(() => {
          throw new RangeError('WASM 오류');
        });
        expect(doc.hitTest(1, 20, 20)).toBeNull();
      } finally {
        doc.close();
      }
    },
  );

  it('기존 텍스트를 지우고 입력칸 하나를 만들어 읽고 바꾼다', () => {
    const source = new HwpDocument(specialMedical);
    const doc = new DocumentEngine(source);
    const ref = 's0.p0.t2.c2.p0.t0.c2.p0';
    const path = JSON.stringify([
      { controlIndex: 2, cellIndex: 2, cellParaIndex: 0 },
      { controlIndex: 0, cellIndex: 2, cellParaIndex: 0 },
    ]);
    const cellText = (raw: HwpDocument) =>
      raw.getTextInCellByPath(0, 0, path, 0, raw.getCellParagraphLengthByPath(0, 0, path));
    try {
      expect(cellText(source).length).toBeGreaterThan(0);
      expect(doc.readField(ref)).toBeNull();

      doc.fillField(ref, { mode: 'fixed', text: '고정 시험' });
      expect(doc.readField(ref)).toBe('고정 시험');
      expect(cellText(source)).toBe('고정 시험');
      doc.fillField(ref, { mode: 'value', text: '가상 시험' });
      expect(doc.readField(ref)).toBe('가상 시험');
      expect(cellText(source)).toBe('가상 시험');

      for (const format of ['hwp', 'hwpx'] as const) {
        const raw = new HwpDocument(doc.export(format));
        try {
          expect(cellText(raw)).toBe('가상 시험');
          expect(
            (JSON.parse(raw.getFieldList()) as { name: string }[]).filter(
              (field) => field.name === 'wccm_' + ref,
            ),
          ).toHaveLength(1);
        } finally {
          raw.free();
        }
      }
    } finally {
      doc.close();
    }
  });

  it.each(['', '첫 줄\n둘째 줄'])(
    '고정 내용 %j을 넣고 HWP와 HWPX에서 다시 읽는다',
    async (text) => {
      const doc = await openDocument(specialMedical);
      const ref = 's0.p0.t2.c11.p0';
      try {
        doc.fillField(ref, { mode: 'fixed', text });
        expect(doc.readField(ref)).toBe(text);
        for (const format of ['hwp', 'hwpx'] as const) {
          const reopened = await openDocument(doc.export(format));
          try {
            expect(reopened.readField(ref)).toBe(text);
          } finally {
            reopened.close();
          }
        }
      } finally {
        doc.close();
      }
    },
  );

  it.each(['□', '☐'])('체크 %s를 표시하고 저장한 뒤 원래 표기로 해제한다', async (unchecked) => {
    const ref = 's0.p0.t2.c11.p0';
    const doc = await openDocument(withCheckText(unchecked));
    try {
      doc.fillField(ref, { mode: 'check', checked: false });
      expect(doc.readField(ref)).toBe(unchecked);
      doc.fillField(ref, { mode: 'check', checked: true });
      expect(doc.readField(ref)).toBe('☑');
      for (const format of ['hwp', 'hwpx'] as const) {
        const reopened = await openDocument(doc.export(format));
        try {
          expect(reopened.readField(ref)).toBe('☑');
          reopened.fillField(ref, { mode: 'check', checked: false });
          expect(reopened.readField(ref)).toBe(unchecked);
        } finally {
          reopened.close();
        }
      }
    } finally {
      doc.close();
    }
  });

  it.each([
    ['■', '□'],
    ['☑', '☐'],
  ])('옛 문서의 %s를 읽고 이전 방식에 맞게 체크를 해제한다', async (checked, unchecked) => {
    const ref = 's0.p0.t2.c11.p0.o0';
    const raw = new HwpDocument(withCheckText(unchecked));
    const doc = new DocumentEngine(raw);
    try {
      doc.fillField(ref, { mode: 'fixed', text: checked });
      raw.deleteTextInCell(0, 0, 2, 11, 0, 1, 1);
      const reopened = await openDocument(doc.export('hwp'));
      try {
        expect(reopened.readField(ref)).toBe(checked);
        reopened.fillField(ref, { mode: 'check', checked: true });
        expect(reopened.readField(ref)).toBe(checked);
        reopened.fillField(ref, { mode: 'check', checked: false });
        expect(reopened.readField(ref)).toBe(unchecked);
      } finally {
        reopened.close();
      }
    } finally {
      doc.close();
    }
  });

  it.each([
    ['[ ]', '[V]'],
    ['[  ]', '[V]'],
    ['[\u2007\u2007]', '[V]'],
    ['[\u00a0]', '[V]'],
    ['[   ]', '[ V ]'],
    ['[    ]', '[ V  ]'],
    ['[ \u2007\u2007\u00a0 ]', '[ \u2007V\u00a0 ]'],
    ['[      ]', '[  V   ]'],
  ])('대괄호 체크 %j의 원래 공백을 양쪽 파일 형식에서 복원한다', async (unchecked, checked) => {
    const doc = await openDocument(withCheckText(unchecked));
    const ref = 's0.p0.t2.c11.p0';
    try {
      doc.fillField(ref, { mode: 'check', checked: true });
      expect(doc.readField(ref)).toBe(checked);
      for (const format of ['hwp', 'hwpx'] as const) {
        const reopened = await openDocument(doc.export(format));
        try {
          expect(reopened.readField(ref)).toBe(checked);
          reopened.fillField(ref, { mode: 'check', checked: false });
          expect(reopened.readField(ref)).toBe(unchecked);
          reopened.fillField(ref, { mode: 'check', checked: true });
          expect(reopened.readField(ref)).toBe(checked);
        } finally {
          reopened.close();
        }
      }
    } finally {
      doc.close();
    }
  });

  it('실제 특진 양식의 두 공백 체크를 끄거나 켠다', async () => {
    const doc = await openDocument(specialMedical);
    const ref = 's0.p0.t2.c18.p0';
    try {
      doc.fillField(ref, { mode: 'check', checked: false });
      expect(doc.readField(ref)).toBe('[  ]');
      doc.fillField(ref, { mode: 'check', checked: true });
      expect(doc.readField(ref)).toBe('[V]');
      doc.fillField(ref, { mode: 'check', checked: false });
      expect(doc.readField(ref)).toBe('[  ]');
    } finally {
      doc.close();
    }
  });

  it.each(['[  ] 예   [\u2007\u2007] 아니오', '□ 예   [  ] 아니오', '[ ] 예   [ ] 아니오'])(
    '다중 체크 %j를 거절하고 원문을 보존한다',
    async (text) => {
      const doc = await openDocument(withCheckText(text));
      const ref = 's0.p0.t2.c11.p0';
      try {
        const before = doc.renderPage(1);
        for (const checked of [true, false]) {
          expect(() => doc.fillField(ref, { mode: 'check', checked })).toThrow(
            expect.objectContaining({ code: 'unsupported-check' }),
          );
        }
        expect(doc.readField(ref)).toBeNull();
        expect(doc.renderPage(1)).toEqual(before);
      } finally {
        doc.close();
      }
    },
  );

  it('기존 이름 붙은 칸을 체크로 바꿔도 원래 공백을 복원한다', async () => {
    const doc = await openDocument(withCheckText('[ ]'));
    const ref = 's0.p0.t2.c11.p0';
    try {
      doc.fillField(ref, { mode: 'fixed', text: '[\u2007\u2007]' });
      doc.fillField(ref, { mode: 'check', checked: true });
      expect(doc.readField(ref)).toBe('[V]');
      doc.fillField(ref, { mode: 'check', checked: false });
      expect(doc.readField(ref)).toBe('[\u2007\u2007]');
    } finally {
      doc.close();
    }
  });

  it('입력칸 옆에 두 번째 체크가 생기면 기존 입력칸도 바꾸지 않는다', async () => {
    const ref = 's0.p0.t2.c11.p0';
    const fixture = new HwpDocument(withCheckText('[   ]'));
    let bytes: Uint8Array;
    try {
      fixture.deleteTextInCell(0, 0, 2, 11, 0, 0, 5);
      fixture.insertClickHereFieldInCell(
        0,
        0,
        2,
        11,
        0,
        0,
        false,
        '[   ]',
        '',
        'wccm_' + ref,
        true,
      );
      fixture.setFieldValueByName('wccm_' + ref, '[ V ]');
      fixture.insertTextInCell(0, 0, 2, 11, 0, 5, ' □');
      bytes = fixture.exportHwp();
    } finally {
      fixture.free();
    }
    const doc = await openDocument(bytes);
    try {
      expect(() => doc.fillField(ref, { mode: 'check', checked: false })).toThrow(
        expect.objectContaining({ code: 'unsupported-check' }),
      );
      expect(doc.readField(ref)).toBe('[ V ]');
    } finally {
      doc.close();
    }
  });

  it('국세 양식의 체크 표기만 입력칸으로 바꾸고 옆 문구는 보존한다', async () => {
    const bytes = forms.find(({ group }) => group === '01-tax')!.bytes;
    const ref = 's0.p0.t2.c24.p0';
    const fixture = new HwpDocument(bytes);
    let original: string;
    try {
      const length = fixture.getCellParagraphLength(0, 0, 2, 24, 0);
      original = fixture.getTextInCell(0, 0, 2, 24, 0, 0, length);
    } finally {
      fixture.free();
    }
    expect(original).toContain('□');
    const doc = await openDocument(bytes);
    try {
      doc.fillField(ref, { mode: 'check', checked: true });
      expect(doc.readField(ref)).toBe('☑');
      const reopened = new HwpDocument(doc.export('hwp'));
      try {
        const length = reopened.getCellParagraphLength(0, 0, 2, 24, 0);
        expect(reopened.getTextInCell(0, 0, 2, 24, 0, 0, length)).toBe(original.replace('□', '☑'));
      } finally {
        reopened.free();
      }
    } finally {
      doc.close();
    }
  });

  it('알 수 없는 체크 표기는 실패하며 기존 내용을 보존한다', async () => {
    const doc = await openDocument(specialMedical);
    const ref = 's0.p0.t2.c11.p0';
    try {
      expect(() => doc.fillField(ref, { mode: 'check', checked: true })).toThrow(
        expect.objectContaining({ code: 'unsupported-check' }),
      );
      expect(doc.readField(ref)).toBeNull();
    } finally {
      doc.close();
    }
  });

  it('틀린 경로에 값을 넣으면 실패하며 양식의 현재 내용을 보존한다', async () => {
    const doc = await openDocument(specialMedical);
    try {
      const before = doc.renderPage(1);
      expect(() => doc.fillField('s0.p0.t2.c999.p0', { mode: 'value', text: '가상 시험' })).toThrow(
        expect.objectContaining({ code: 'field-not-found' }),
      );
      expect(doc.renderPage(1)).toEqual(before);
    } finally {
      doc.close();
    }
  });

  it.each(forms)(
    '$group 빈 양식의 모든 쪽을 그리고 칸을 채워 HWP/HWPX로 다시 연다',
    async ({ bytes }) => {
      const doc = await openDocument(bytes);
      const source = new HwpDocument(bytes);
      try {
        expect(doc.pageCount).toBeGreaterThan(0);
        let fieldRef: string | undefined;
        for (let pageNo = 1; pageNo <= doc.pageCount; pageNo++) {
          for (const profile of ['screen', 'print'] as const) {
            const { svg, width, height } = doc.renderPage(pageNo, profile);
            expect(svg).toMatch(/^<svg /);
            expect(width).toBeGreaterThan(0);
            expect(height).toBeGreaterThan(0);
          }
          const layout = JSON.parse(source.getPageControlLayout(pageNo - 1)) as {
            controls: { type: string; cells?: { x: number; y: number; w: number; h: number }[] }[];
          };
          for (const table of layout.controls.filter(({ type }) => type === 'table')) {
            for (const cell of table.cells ?? []) {
              const mark = doc.hitTest(pageNo, cell.x + cell.w / 2, cell.y + cell.h / 2);
              if (!mark) continue;
              expect(isFieldRef(mark.fieldRef)).toBe(true);
              expect(doc.getFieldMark(pageNo, mark.fieldRef)).toEqual(mark);
              const hit = JSON.parse(
                source.hitTest(pageNo - 1, cell.x + cell.w / 2, cell.y + cell.h / 2),
              ) as {
                sectionIndex: number;
                parentParaIndex: number;
                controlIndex: number;
                cellIndex: number;
                cellPath?: FieldRefCell[];
              };
              if (
                !fieldRef &&
                cell.w > 90 &&
                hit.cellPath?.length === 1 &&
                source.getCellParagraphCount(
                  hit.sectionIndex,
                  hit.parentParaIndex,
                  hit.controlIndex,
                  hit.cellIndex,
                ) === 1 &&
                source.getCellParagraphLength(
                  hit.sectionIndex,
                  hit.parentParaIndex,
                  hit.controlIndex,
                  hit.cellIndex,
                  0,
                ) === 0
              ) {
                fieldRef = mark.fieldRef;
              }
            }
          }
        }
        expect(fieldRef).toBeDefined();
        doc.fillField(fieldRef!, { mode: 'value', text: '시험' });
        expect(doc.readField(fieldRef!)).toBe('시험');
        for (const [format, header] of [
          ['hwp', [0xd0, 0xcf, 0x11, 0xe0]],
          ['hwpx', [0x50, 0x4b, 0x03, 0x04]],
        ] as const) {
          const exported = doc.export(format);
          expect([...exported.subarray(0, header.length)]).toEqual(header);
          const reopened = await openDocument(exported);
          try {
            expect(reopened.pageCount).toBe(source.pageCount());
            expect(reopened.readField(fieldRef!)).toBe('시험');
          } finally {
            reopened.close();
          }
        }
      } finally {
        source.free();
        doc.close();
      }
    },
    30_000,
  );
});
