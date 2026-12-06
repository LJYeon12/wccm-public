import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { HwpDocument, initSync } from '@rhwp/core';
import { parseFieldRef, type FieldRefCell } from '@wccm/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { numberCellRows, readForm } from '../../e2e/fixtures/number-cell-rows';
import { DocumentEngine, openDocument } from '../../src/editor/engine/document-engine';
import { findNumberCellRows } from '../../src/editor/engine/number-cell-row';
import { applyChangedValues, computeChangedValues } from '../../src/editor/fill/changedValues';
import { fillDocumentFields } from '../../src/editor/fill/fill-fields';
import { fillSample } from '../../src/features/forms/setupFieldValues';
import type { DocumentField } from '../../src/api/documents';
import type { FormSettings } from '../../src/api/formSetup';

const require = createRequire(import.meta.url);
const number = '000101-1000003';
const digits = [...number.replace('-', '')];
const next = '000102-2000004';
const formats = ['hwp', 'hwpx'] as const;
const specialRow = 's0.p0.t2.c5.p1';
const dateTimeParts = [
  { start: 0, end: 3, name: '연', value: '2026' },
  { start: 4, end: 5, name: '월', value: '10' },
  { start: 6, end: 7, name: '일', value: '11' },
  { start: 8, end: 9, name: '시', value: '09' },
] as const;
const dateTimeForms = [
  { group: '06-treatment-cost', parent: 's0.p1.t0.c24.p0', parts: dateTimeParts },
  {
    group: '03-medical-care',
    parent: 's0.p0.t2.c16.p0',
    parts: [...dateTimeParts, { start: 10, end: 11, name: '분', value: '30' }],
  },
] as const;
const field: DocumentField = {
  fieldRef: specialRow,
  label: '주민번호',
  pageNo: 1,
  sortOrder: 0,
  mode: 'value',
  sourceKey: 'p.rrn',
  commonItemId: null,
  fixedText: null,
  defaultChecked: null,
};

beforeAll(() => {
  initSync({ module: readFileSync(require.resolve('@rhwp/core/rhwp_bg.wasm')) });
});

function childPath(cells: readonly FieldRefCell[], controlIndex: number) {
  return JSON.stringify([...cells, { controlIndex, cellIndex: 0, cellParaIndex: 0 }]);
}

function contents(raw: HwpDocument, fieldRef: string) {
  const { sectionIndex, paragraphIndex, cells } = parseFieldRef(fieldRef);
  const read = (path: string) =>
    raw.getTextInCellByPath(
      sectionIndex,
      paragraphIndex,
      path,
      0,
      raw.getCellParagraphLengthByPath(sectionIndex, paragraphIndex, path),
    );
  return {
    separator: read(JSON.stringify(cells)),
    digits: digits.map((_, index) => read(childPath(cells, index))),
  };
}

it('기준 양식 8종에서 주민번호 7곳과 날짜와 시간 묶음 45개만 찾는다', () => {
  const groups = [
    '01-tax',
    '02-certificate',
    '03-medical-care',
    '04-special-medical',
    '05-temporary-disability',
    '06-treatment-cost',
    '07-disability-bundle',
    '08-national-pension',
  ];
  const dates: Record<string, { birth: string[]; parts: string[] }> = {
    '02-certificate': { birth: [], parts: ['s0.p2.t3.c7.p0'] },
    '03-medical-care': { birth: [], parts: ['s0.p2.t0.c9.p0'] },
    '04-special-medical': { birth: [], parts: ['s0.p0.t2.c6.p1'] },
    '05-temporary-disability': {
      birth: ['s0.p1.t0.c13.p0'],
      parts: ['s0.p1.t0.c14.p1', 's0.p7.t0.c4.p0'],
    },
    '07-disability-bundle': {
      birth: [
        's0.p1.t0.c16.p0',
        's0.p7.t0.c2.p0',
        's0.p12.t0.c2.p0',
        's0.p15.t0.c2.p0',
        's0.p19.t0.c2.p0',
      ],
      parts: [
        's0.p1.t0.c17.p1',
        's0.p4.t0.c11.p0',
        's0.p4.t0.c13.p0',
        's0.p7.t0.c5.p0',
        's0.p7.t0.c7.p0',
      ],
    },
  };
  const counts = { rrn: 0, 'birth-date': 0, 'date-part': 0 };
  for (const group of groups) {
    const raw = new HwpDocument(readForm(group));
    try {
      const expected = [
        ...numberCellRows
          .filter((row) => row.group === group)
          .map(({ fieldRef }) => 'rrn:' + fieldRef),
        ...(dates[group]?.birth ?? []).map((fieldRef) => 'birth-date:' + fieldRef),
        ...(dates[group]?.parts ?? []).flatMap((parent) =>
          [0, 4, 6].map((index) => 'date-part:' + parent + '.t' + index + '.c0.p0'),
        ),
      ];
      const dateTime = dateTimeForms.find((form) => form.group === group);
      if (dateTime) {
        expected.push(
          ...dateTime.parts.map(
            ({ start }) => 'date-part:' + dateTime.parent + '.t' + start + '.c0.p0',
          ),
        );
      }
      const rows = [...findNumberCellRows(raw).values()];
      for (const { kind } of rows) counts[kind]++;
      const actual = rows.map(({ kind, fieldRef }) => kind + ':' + fieldRef);
      expect(actual.sort(), group).toEqual(expected.sort());
    } finally {
      raw.free();
    }
  }
  expect(counts).toEqual({ rrn: 7, 'birth-date': 6, 'date-part': 39 });
});

it('숫자 칸 줄 탐색 중 한 그룹에서 예외가 나도 다른 줄을 찾는다', () => {
  const raw = new HwpDocument(readForm('02-certificate'));
  const doc = new DocumentEngine(raw);
  const [broken, intact] = numberCellRows;
  const brokenPath = JSON.stringify(parseFieldRef(broken.fieldRef).cells);
  const getLength = raw.getCellParagraphLengthByPath.bind(raw);
  vi.spyOn(raw, 'getCellParagraphLengthByPath').mockImplementation((section, paragraph, path) => {
    if (path === brokenPath) throw new Error('시험용 그룹 탐색 오류');
    return getLength(section, paragraph, path);
  });
  try {
    expect(doc.numberCellRowRef(broken.fieldRef)).toBeUndefined();
    expect(doc.numberCellRowRef(intact.fieldRef)).toBe(intact.fieldRef);
    doc.fillField(intact.fieldRef, { mode: 'value', text: number });
    expect(doc.readField(intact.fieldRef)).toBe(number);
  } finally {
    doc.close();
  }
});

it('숫자 칸 줄 전체 탐색 오류를 빈 결과로 기억하고 일반 칸을 채우고 읽는다', () => {
  const raw = new HwpDocument(readForm('04-special-medical'));
  const doc = new DocumentEngine(raw);
  const controls = vi.spyOn(raw, 'getControls').mockImplementation(() => {
    throw new Error('시험용 전체 탐색 오류');
  });
  try {
    const ordinaryRef = 's0.p0.t2.c8.p1';
    expect(doc.numberCellRowRef(specialRow)).toBeUndefined();
    doc.fillField(ordinaryRef, { mode: 'value', text: number });
    expect(doc.readField(ordinaryRef)).toBe(number);
    expect(controls).toHaveBeenCalledTimes(1);
  } finally {
    doc.close();
  }
});

describe.each(numberCellRows)('$group $fieldRef', ({ group, fieldRef, pageNo, separator }) => {
  it('하이픈과 숫자 칸 양쪽에서 같은 줄을 고른다', () => {
    const raw = new HwpDocument(readForm(group));
    const doc = new DocumentEngine(raw);
    try {
      const { sectionIndex, paragraphIndex, cells } = parseFieldRef(fieldRef);
      const picked = doc.hitTest(pageNo, separator[0], separator[1]);
      expect(picked?.fieldRef).toBe(fieldRef);
      for (const index of [0, 12]) {
        const [box] = JSON.parse(
          raw.getTableCellBboxesByPath(sectionIndex, paragraphIndex, childPath(cells, index)),
        ) as { x: number; y: number; w: number; h: number }[];
        const { x, y, w, h } = box!;
        expect(doc.hitTest(pageNo, x + w / 2, y + h / 2)).toEqual(picked);
      }
      expect(doc.getFieldMark(pageNo, fieldRef)).toEqual(picked);
    } finally {
      doc.close();
    }
  });

  it.each(formats)('%s에서 칸마다 숫자 하나를 보존하고 바뀐 값을 다시 반영한다', (format) => {
    const raw = new HwpDocument(readForm(group));
    const doc = new DocumentEngine(raw);
    try {
      const original = contents(raw, fieldRef);
      doc.fillField(fieldRef, { mode: 'value', text: number });
      expect(contents(raw, fieldRef)).toEqual({ separator: original.separator, digits });
      expect(doc.readField(fieldRef)).toBe(number);
      expect(raw.getFieldList()).not.toContain('wccm_' + fieldRef);

      const reopenedRaw = new HwpDocument(doc.export(format));
      const reopened = new DocumentEngine(reopenedRaw);
      try {
        expect(reopened.readField(fieldRef)).toBe(number);
        expect(reopened.readField(fieldRef + '.o0')).toBe(number);
        expect(reopened.readField(fieldRef + '.t12.c0.p0.o0')).toBe(number);
        expect(contents(reopenedRaw, fieldRef).digits).toEqual(digits);
        expect(reopened.writeField(fieldRef, next)).toBe(true);
        expect(reopened.readField(fieldRef)).toBe(next);
        expect(contents(reopenedRaw, fieldRef).separator.trim()).toBe('-');
      } finally {
        reopened.close();
      }
    } finally {
      doc.close();
    }
  });
});

it.each(formats)('%s에서 일반 칸과 기존 주민번호 줄 위치를 각각 읽는다', (format) => {
  const raw = new HwpDocument(readForm('04-special-medical'));
  const doc = new DocumentEngine(raw);
  const refs = ['s0.p0.t2.c5.p1.o0', 's0.p0.t2.c5.p0.o8', 's0.p0.t2.c8.p1'];
  try {
    for (const fieldRef of refs) doc.fillField(fieldRef, { mode: 'value', text: number });
    const reopened = new DocumentEngine(new HwpDocument(doc.export(format)));
    try {
      for (const fieldRef of refs) expect(reopened.readField(fieldRef), fieldRef).toBe(number);
    } finally {
      reopened.close();
    }
  } finally {
    doc.close();
  }
});

it.each(formats.flatMap((format) => [undefined, 0, 1].map((offset) => [format, offset] as const)))(
  '%s의 과거 문서에서 칸 밖 위치 %s에 남은 번호를 보존한다',
  (format, offset) => {
    const raw = new HwpDocument(readForm('04-special-medical'));
    const path = JSON.stringify(parseFieldRef(specialRow).cells);
    const fieldRef = offset === undefined ? specialRow : specialRow + '.o' + offset;
    try {
      if (offset === undefined) raw.deleteTextInCellByPath(0, 0, path, 0, 1);
      raw.insertClickHereFieldByPath(0, 0, path, offset ?? 0, '', '', 'wccm_' + fieldRef, true);
      raw.setFieldValueByName('wccm_' + fieldRef, number);
      const reopenedRaw = new HwpDocument(format === 'hwp' ? raw.exportHwp() : raw.exportHwpx());
      const reopened = new DocumentEngine(reopenedRaw);
      try {
        const length = reopenedRaw.getCellParagraphLengthByPath(0, 0, path);
        expect(reopenedRaw.getTextInCellByPath(0, 0, path, 0, length)).toContain(number);
        const before = reopened.renderPage(1).svg;
        expect(reopened.readField(fieldRef)).toBeNull();
        expect(reopened.writeField(fieldRef, next)).toBe(false);
        expect(reopened.renderPage(1).svg).toBe(before);
      } finally {
        reopened.close();
      }
    } finally {
      raw.free();
    }
  },
);

it('숫자 줄은 빈 값으로 지우고 자릿수가 맞지 않으면 전체 줄을 유지한다', () => {
  const raw = new HwpDocument(readForm('04-special-medical'));
  const doc = new DocumentEngine(raw);
  try {
    doc.fillField(specialRow, { mode: 'value', text: '' });
    expect(doc.readField(specialRow)).toBe('');
    doc.fillField(specialRow, { mode: 'value', text: number });
    const before = contents(raw, specialRow);
    for (const value of ['123', number + '4', '900101-1******']) {
      expect(() => doc.writeField(specialRow, value)).toThrow(
        expect.objectContaining({ code: 'fill-failed' }),
      );
      expect(contents(raw, specialRow)).toEqual(before);
    }
    expect(doc.writeField(specialRow, '')).toBe(true);
    expect(contents(raw, specialRow).digits).toEqual(digits.map(() => ''));
    expect(doc.readField(specialRow)).toBe('');
  } finally {
    doc.close();
  }
});

it('같은 줄의 과거 위치 둘을 서로 다른 설정으로 채우지 않는다', () => {
  const doc = new DocumentEngine(new HwpDocument(readForm('04-special-medical')));
  try {
    expect(() =>
      fillDocumentFields(doc, [
        { fieldRef: specialRow + '.o0', input: { mode: 'value', text: number } },
        { fieldRef: specialRow + '.t12.c0.p0', input: { mode: 'value', text: next } },
      ]),
    ).toThrow(expect.objectContaining({ code: 'field-not-found' }));
    expect(doc.readField(specialRow)).toBe('');
  } finally {
    doc.close();
  }
});

it('S-53 가상값을 채우고 S-42에서 다른 숫자만 바뀐 값으로 반영한다', () => {
  const raw = new HwpDocument(readForm('04-special-medical'));
  const doc = new DocumentEngine(raw);
  const settings: Pick<FormSettings, 'fields' | 'commonItems'> = {
    fields: [field],
    commonItems: [],
  };
  const values = {
    patient: { name: '', rrn: number.replace('-', ''), phone: '', address: '', occupation: '' },
    caseName: '',
    diagnosisText: '',
    authorValue: '',
    writeDate: '2026-11-27',
    commonValues: [],
  };
  try {
    fillSample(doc, settings, 'normal');
    const saved = new DocumentEngine(new HwpDocument(doc.export('hwpx')));
    try {
      expect(computeChangedValues(saved, [field], values)).toEqual([]);
      const changes = computeChangedValues(saved, [field], {
        ...values,
        patient: { ...values.patient, rrn: next },
      });
      expect(changes).toEqual([
        { kind: 'changed', fieldRef: specialRow, label: '주민번호', before: number, after: next },
      ]);
      expect(applyChangedValues(saved, changes)).toEqual({ applied: [specialRow], missing: [] });
      expect(saved.readField(specialRow)).toBe(next);
    } finally {
      saved.close();
    }
  } finally {
    doc.close();
  }
});

it.each([
  ['02-certificate', 's0.p2.t3.c7.p0'],
  ['04-special-medical', 's0.p0.t2.c6.p1'],
])('S-53 %s의 공통 항목에 연·월·일 숫자 가상값을 채운다', (group, parent) => {
  const commonItems = ['연', '월', '일'].map((unit, index) => ({
    id: 'injury-date-' + unit,
    name: '재해일자 ' + unit,
    sortOrder: index,
  }));
  const fields = [0, 4, 6].map((control, index) => ({
    ...field,
    fieldRef: parent + '.t' + control + '.c0.p0',
    sourceKey: 'common' as const,
    commonItemId: commonItems[index]!.id,
    sortOrder: index,
  }));
  for (const sample of ['normal', 'long'] as const) {
    const doc = new DocumentEngine(new HwpDocument(readForm(group)));
    try {
      fillSample(doc, { fields, commonItems }, sample);
      const saved = new DocumentEngine(new HwpDocument(doc.export('hwp')));
      try {
        expect(fields.map(({ fieldRef }) => saved.readField(fieldRef))).toEqual([
          '2026',
          '10',
          '11',
        ]);
      } finally {
        saved.close();
      }
    } finally {
      doc.close();
    }
  }
});

describe.each(dateTimeForms)('S-53 $group', ({ group, parent, parts }) => {
  it('각 숫자 칸에서 같은 단위의 묶음을 고른다', () => {
    const raw = new HwpDocument(readForm(group));
    const doc = new DocumentEngine(raw);
    try {
      const { sectionIndex, paragraphIndex, cells } = parseFieldRef(parent);
      for (const { start, end } of parts) {
        const ref = parent + '.t' + start + '.c0.p0';
        const mark = doc.getFieldMark(1, ref);
        for (let digit = start; digit <= end; digit++) {
          const [box] = JSON.parse(
            raw.getTableCellBboxesByPath(sectionIndex, paragraphIndex, childPath(cells, digit)),
          ) as { x: number; y: number; w: number; h: number }[];
          const { x, y, w, h } = box!;
          const picked = doc.hitTest(1, x + w / 2, y + h / 2);
          expect(picked?.fieldRef).toBe(ref);
          expect(picked).toEqual(mark);
        }
      }
    } finally {
      doc.close();
    }
  });

  it.each(formats)('S-53 재해발생일시 가상값을 채워 %s에서 다시 읽는다', (format) => {
    const commonItems = parts.map(({ name }, index) => ({
      id: 'injury-time-' + name,
      name: '재해발생일시 ' + name,
      sortOrder: index,
    }));
    const fields = parts.map(({ start }, index) => ({
      ...field,
      fieldRef: parent + '.t' + start + '.c0.p0',
      label: commonItems[index]!.name,
      sourceKey: 'common' as const,
      commonItemId: commonItems[index]!.id,
      sortOrder: index,
    }));
    for (const sample of ['normal', 'long'] as const) {
      const doc = new DocumentEngine(new HwpDocument(readForm(group)));
      try {
        fillSample(doc, { fields, commonItems }, sample);
        const reopened = new DocumentEngine(new HwpDocument(doc.export(format)));
        try {
          expect(fields.map(({ fieldRef }) => reopened.readField(fieldRef))).toEqual(
            parts.map(({ value }) => value),
          );
        } finally {
          reopened.close();
        }
      } finally {
        doc.close();
      }
    }
  });
});

it('S-53 본인부담치료비 청구서의 기존 칸과 재해일자 세 묶음을 함께 미리 그린다', () => {
  const prefix = 's0.p1.t0.';
  const row = 'c24.p0';
  const commonItems = ['연', '월', '일'].map((unit, sortOrder) => ({
    id: 'accident-' + unit,
    name: '재해일자-' + unit,
    sortOrder,
  }));
  const items: (Partial<DocumentField> & { fieldRef: string })[] = [
    { fieldRef: 'c15.p0', sourceKey: 'p.rrn' },
    { fieldRef: 'c13.p0.o0', sourceKey: 'p.name' },
    { fieldRef: 'c20.p0.o3', sourceKey: 'p.phone' },
    { fieldRef: 'c19.p1.o0', sourceKey: 'p.addr' },
    ...[0, 4, 6].map((table, index) => ({
      fieldRef: `${row}.t${table}.c0.p0`,
      sourceKey: 'common',
      commonItemId: commonItems[index]!.id,
    })),
    { fieldRef: 'c38.p0.o56', mode: 'check', sourceKey: null, defaultChecked: true },
    { fieldRef: 'c38.p1.o60', mode: 'check', sourceKey: null, defaultChecked: true },
    { fieldRef: 'c41.p2.o16', sourceKey: 'p.name' },
    { fieldRef: 'c41.p3.o13', mode: 'fixed', sourceKey: null, fixedText: '가상 대리인' },
    { fieldRef: 'c41.p4.o10', sourceKey: 'p.phone' },
  ];
  const fields = items.map((item, sortOrder) => ({
    ...field,
    ...item,
    fieldRef: prefix + item.fieldRef,
    sortOrder,
  }));
  const dateRefs = fields.slice(4, 7).map(({ fieldRef }) => fieldRef);
  const raw = new HwpDocument(readForm('06-treatment-cost'));
  const doc = new DocumentEngine(raw);
  const { sectionIndex, paragraphIndex, cells } = parseFieldRef(prefix + row);
  const fontSizes = (hwp: HwpDocument) =>
    Array.from({ length: 10 }, (_, index) => {
      const { fontSize } = JSON.parse(
        hwp.getCellCharPropertiesAtByPath(sectionIndex, paragraphIndex, childPath(cells, index), 0),
      ) as { fontSize: number };
      return fontSize;
    });
  try {
    expect(fontSizes(raw)).toEqual(Array<number>(10).fill(100));
    fillSample(doc, { fields, commonItems }, 'normal');
    const expected = ['2026', '10', '11'];
    const expectedFontSizes = [...Array<number>(8).fill(1000), 100, 100];
    expect(dateRefs.map((ref) => doc.readField(ref))).toEqual(expected);
    expect(doc.readField(prefix + row + '.t8.c0.p0')).toBe('');
    const glyphs = [
      ...doc
        .renderPage(1)
        .svg.matchAll(
          /<text transform="translate\(([\d.]+),([\d.]+)\)[^"]*"[^>]*font-size="([\d.]+)"[^>]*>(\d)<\/text>/gu,
        ),
    ].map(([, x, y, size, digit]) => ({ x: Number(x), y: Number(y), size: Number(size), digit }));
    const renderedDigits = Array.from({ length: 8 }, (_, index) => {
      const [box] = JSON.parse(
        raw.getTableCellBboxesByPath(sectionIndex, paragraphIndex, childPath(cells, index)),
      ) as { x: number; y: number; w: number; h: number }[];
      const { x, y, w, h } = box!;
      return glyphs.find(
        (glyph) =>
          glyph.x >= x && glyph.x < x + w && glyph.y >= y && glyph.y < y + h && glyph.size > 8,
      )?.digit;
    });
    expect(renderedDigits).toEqual([...expected.join('')]);
    expect(fontSizes(raw)).toEqual(expectedFontSizes);
    for (const format of formats) {
      const saved = new HwpDocument(doc.export(format));
      const reopened = new DocumentEngine(saved);
      try {
        expect(dateRefs.map((ref) => reopened.readField(ref))).toEqual(expected);
        expect(fontSizes(saved)).toEqual(expectedFontSizes);
      } finally {
        reopened.close();
      }
    }
  } finally {
    doc.close();
  }
});

it('S-53 숫자 칸의 글자 속성 읽기가 실패해도 날짜 값을 넣는다', () => {
  const raw = new HwpDocument(readForm('06-treatment-cost'));
  const doc = new DocumentEngine(raw);
  const fieldRef = 's0.p1.t0.c24.p0.t0.c0.p0';
  const readStyle = vi.spyOn(raw, 'getCellCharPropertiesAtByPath').mockReturnValue('{');
  try {
    doc.fillField(fieldRef, { mode: 'value', text: '2026' });
    expect(readStyle).toHaveBeenCalled();
    expect(doc.readField(fieldRef)).toBe('2026');
  } finally {
    readStyle.mockRestore();
    doc.close();
  }
});

it('S-53 주민번호와 생년월일 숫자 줄은 다른 출처를 골라도 입력 형식에 맞는 가상값을 쓴다', () => {
  const raw = new HwpDocument(readForm('07-disability-bundle'));
  const doc = new DocumentEngine(raw);
  try {
    const rows = numberCellRows.filter(({ group }) => group === '07-disability-bundle');
    const birth = { ...field, fieldRef: 's0.p1.t0.c16.p0', sourceKey: 'p.name' as const };
    const rrn = { ...field, fieldRef: rows[0]!.fieldRef, sourceKey: 'p.addr' as const };
    const { sectionIndex, paragraphIndex, cellPaths } = findNumberCellRows(raw).get(rrn.fieldRef)!;
    const rrnFontSizes = () =>
      cellPaths.map((path) => {
        const { fontSize } = JSON.parse(
          raw.getCellCharPropertiesAtByPath(sectionIndex, paragraphIndex, path, 0),
        ) as { fontSize: number };
        return fontSize;
      });
    const originalSizes = rrnFontSizes();
    expect(originalSizes).toHaveLength(13);
    expect(Math.min(...originalSizes)).toBeGreaterThanOrEqual(300);
    fillSample(doc, { fields: [birth, rrn], commonItems: [] }, 'normal');
    expect(doc.readField(birth.fieldRef)).toBe('1990-01-01');
    expect(doc.readField(rrn.fieldRef)).toBe(number);
    expect(rrnFontSizes()).toEqual(originalSizes);
  } finally {
    doc.close();
  }
});

it('저장한 제증명 HWP를 다시 열어도 신청 구분의 줄 끝이 보인다', async () => {
  const doc = new DocumentEngine(new HwpDocument(readForm('02-certificate')));
  const userInputs = [
    { fieldRef: 's0.p2.t1.c2.p0.o19', input: { mode: 'fixed', text: '1' } } as const,
    ...['s0.p2.t1.c2.p0.o30', 's0.p2.t1.c2.p0.o39', 's0.p2.t1.c3.p0.o3', 's0.p2.t1.c3.p0.o45'].map(
      (fieldRef) => ({ fieldRef, input: { mode: 'check', checked: true } as const }),
    ),
    { fieldRef: 's0.p2.t1.c20.p0.o30', input: { mode: 'fixed', text: '02-0000-0000' } } as const,
  ];
  const visibleText = (svg: string) =>
    Array.from(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('text'))
      .map(({ textContent }) => textContent)
      .join('')
      .replace(/\s/gu, '');
  try {
    fillDocumentFields(doc, userInputs);
    const ending = '일용근로·단기노무제공내역([V]전체[]기간별(년월~년월))';
    expect(visibleText(doc.renderPage(1).svg)).toContain(ending);
    const bytes = doc.export('hwp');
    const original = bytes.slice();
    const reopened = await openDocument(bytes, { forDisplay: true });
    try {
      for (const profile of ['screen', 'print'] as const) {
        expect(visibleText(reopened.renderPage(1, profile).svg)).toContain(ending);
      }
      expect(bytes).toEqual(original);
    } finally {
      reopened.close();
    }
    const raw = new HwpDocument(bytes);
    const originalLayout = raw.renderPageSvgWithProfile(0, 'print');
    raw.free();
    const editing = await openDocument(bytes);
    try {
      expect(editing.renderPage(1, 'print').svg).toBe(originalLayout);
    } finally {
      editing.close();
    }
    const failedRecalculation = vi
      .spyOn(HwpDocument.prototype, 'setTableProperties')
      .mockImplementationOnce(() => {
        throw new Error('시험용 표 재계산 실패');
      });
    try {
      const fallback = await openDocument(bytes, { forDisplay: true });
      try {
        expect(fallback.renderPage(1, 'print').svg).toBe(originalLayout);
      } finally {
        fallback.close();
      }
    } finally {
      failedRecalculation.mockRestore();
    }
  } finally {
    doc.close();
  }
});
