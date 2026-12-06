import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { HwpDocument, initSync } from '@rhwp/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/api/client';
import type { DocumentField, JobForm } from '../../src/api/documents';
import { DocumentEngine, openDocument } from '../../src/editor/engine/document-engine';
import { formatForDocument, type DocumentValues } from '../../src/editor/fill/formatForDocument';
import { fillFormDocument } from '../../src/editor/fill/fillFormDocument';
import { applyChangedValues, computeChangedValues } from '../../src/editor/fill/changedValues';

const groups = [
  ['01-tax', 's0.p0.t2.c11.p0', 2],
  ['02-certificate', 's0.p2.t1.c10.p0', 1],
  ['03-medical-care', 's0.p0.t2.c4.p0', 4],
  ['04-special-medical', 's0.p0.t2.c11.p0', 1],
  ['05-temporary-disability', 's0.p1.t0.c5.p0', 3],
  ['06-treatment-cost', 's0.p1.t0.c2.p0', 2],
  ['07-disability-bundle', 's0.p1.t0.c9.p0', 7],
  ['08-national-pension', 's0.p1.t0.c0.p0', 2],
] as const;

function template(group: string): Uint8Array {
  const dir = join(import.meta.dirname, '../../../docs/forms', group);
  const name = readdirSync(dir).find(
    (name) => name.endsWith('.hwp') && (group !== '02-certificate' || name.startsWith('기준-')),
  );
  if (!name) throw new Error('빈 HWP 시험 양식이 없습니다.');
  return new Uint8Array(readFileSync(join(dir, name)));
}

function field(fieldRef: string, overrides: Partial<DocumentField> = {}): DocumentField {
  return {
    fieldRef,
    label: fieldRef,
    mode: 'value',
    sourceKey: 'p.name',
    commonItemId: null,
    pageNo: 1,
    sortOrder: 0,
    fixedText: null,
    defaultChecked: null,
    ...overrides,
  };
}

function form(fields: DocumentField[], fileFormat: JobForm['fileFormat'] = 'hwp'): JobForm {
  return {
    formId: 'form',
    revisionId: 'revision',
    name: '가상 양식',
    editionLabel: '',
    pageCount: 1,
    fields,
    fileFormat,
  };
}

const values: DocumentValues = {
  patient: {
    name: '가상 이름',
    rrn: '000229-3000000',
    phone: '+820000000000',
    address: '',
    occupation: '',
  },
  caseName: '가상 사건',
  diagnosisText: '가상병명  (오른쪽)',
  authorValue: '',
  writeDate: '2026-04-03',
  commonValues: [],
};

const ref = 's0.p0.t2.c11.p0';
const special = () => template('04-special-medical');

beforeAll(() => {
  initSync({
    module: readFileSync(createRequire(import.meta.url).resolve('@rhwp/core/rhwp_bg.wasm')),
  });
});

describe('문서용 표기', () => {
  it.each([
    ['+821012345678', '010-1234-5678'],
    ['+12025550123', '+1 202-555-0123'],
    ['+820000000000', '+820000000000'],
  ])('연락처 %s를 문서에 %s로 넣는다', (phone, expected) => {
    expect(
      formatForDocument(field(ref, { sourceKey: 'p.phone' }), {
        ...values,
        patient: { ...values.patient, phone },
      }),
    ).toEqual({ mode: 'value', text: expected });
  });

  it.each([
    ['0001011000003', '000101-1000003'],
    ['000101-1000003', '000101-1000003'],
    ['000101-100000', '000101-100000'],
  ])('주민번호 %s를 문서에 %s로 넣는다', (rrn, expected) => {
    expect(
      formatForDocument(field(ref, { sourceKey: 'p.rrn' }), {
        ...values,
        patient: { ...values.patient, rrn },
      }),
    ).toEqual({ mode: 'value', text: expected });
  });

  it('문서용 주민번호로 생년월일을 다시 구하고 공유 규칙에서 거절한 번호는 비운다', () => {
    const birth = field(ref, { sourceKey: 'p.birth' });
    const now = new Date('2026-11-22T00:00:00Z');
    expect(formatForDocument(birth, values, now)).toEqual({ mode: 'value', text: '2000-02-29' });
    for (const rrn of ['000229-1000000', '121212-9000000', '301231-3000000', '']) {
      expect(
        formatForDocument(birth, { ...values, patient: { ...values.patient, rrn } }, now),
      ).toEqual({
        mode: 'value',
        text: '',
      });
    }
  });

  it.each([
    ['w.y', '2026'],
    ['w.m', '04'],
    ['w.d', '03'],
    ['c.dx', '가상병명  (오른쪽)'],
  ])('%s에 문서용 값 %s을 넣는다', (sourceKey, text) => {
    expect(formatForDocument(field(ref, { sourceKey }), values)).toEqual({ mode: 'value', text });
  });
});

describe('보관 문서의 연락처와 주민번호 비교', () => {
  const phoneField = field(ref, { sourceKey: 'p.phone' });
  const rrnField = field('s0.p0.t2.c12.p0', { sourceKey: 'p.rrn' });
  const current = { ...values, patient: { ...values.patient, phone: '+821012345678' } };

  it.each([
    ['+821012345678', '+821012345678'],
    ['010-1234-5678', '+821012345678'],
    ['01012345678', '+821012345678'],
    ['010 1234 5678', '+821012345678'],
    ['', ''],
    ['+1 202-555-0123', '+12025550123'],
  ])('보관 연락처 %j와 원본 %j, 하이픈 없는 주민번호를 같은 값으로 본다', (before, phone) => {
    const original = { readField: (key: string) => (key === ref ? before : '0002293000000') };
    const input = { ...current, patient: { ...current.patient, phone } };
    expect(computeChangedValues(original, [phoneField, rrnField], input)).toEqual([]);
  });

  it('실제로 다른 번호를 문서에 넣을 표기로 비교한다', () => {
    const original = {
      readField: (key: string) => (key === ref ? '010-1234-5679' : '0002293000001'),
    };
    expect(computeChangedValues(original, [phoneField, rrnField], current)).toEqual([
      {
        kind: 'changed',
        fieldRef: ref,
        label: ref,
        before: '010-1234-5679',
        after: '010-1234-5678',
      },
      {
        kind: 'changed',
        fieldRef: rrnField.fieldRef,
        label: rrnField.label,
        before: '0002293000001',
        after: '000229-3000000',
      },
    ]);
  });
});

describe('작성 날짜 표기 경계', () => {
  it.each([
    [' 2026-04-03 ', ['2026', '04', '03']],
    ['2026-4-3', ['', '', '']],
    ['2026-04-', ['', '', '']],
  ])('작성 날짜 %j를 문서용 연·월·일로 바꾼다', (writeDate, expected) => {
    const dateFields = ['w.y', 'w.m', 'w.d'].map((sourceKey) => field(ref, { sourceKey }));
    expect(dateFields.map((part) => formatForDocument(part, { ...values, writeDate }))).toEqual(
      expected.map((text) => ({ mode: 'value', text })),
    );
  });
});

describe('양식 채우기', () => {
  it('같은 문단의 이름 붙은 위치를 뒤부터 채우고 다시 연 저장본에서 값만 바꾼다', async () => {
    const first = 's0.p0.t2.c5.p0.o1';
    const later = 's0.p0.t2.c5.p0.o5';
    const fields = [field(first, { mode: 'fixed', fixedText: '앞' }), field(later)];
    const result = await fillFormDocument(form(fields), values, () =>
      Promise.resolve(template('01-tax')),
    );
    expect(result.kind).toBe('filled');
    if (result.kind !== 'filled') throw new Error(result.code);
    const doc = await openDocument(result.bytes);
    try {
      expect(doc.readField(first)).toBe('앞');
      const changed = computeChangedValues(doc, fields, {
        ...values,
        patient: { ...values.patient, name: '새 가상 이름' },
      });
      expect(changed).toEqual([
        {
          kind: 'changed',
          fieldRef: later,
          label: later,
          before: values.patient.name,
          after: '새 가상 이름',
        },
      ]);
      expect(applyChangedValues(doc, changed)).toEqual({ applied: [later], missing: [] });
      const raw = new HwpDocument(doc.export('hwp'));
      try {
        const length = raw.getCellParagraphLength(0, 0, 2, 5, 0);
        expect(raw.getTextInCell(0, 0, 2, 5, 0, 0, length)).toBe(' 앞한글: 새 가상 이름');
      } finally {
        raw.free();
      }
    } finally {
      doc.close();
    }
  });

  it('같은 문단 전체와 글자 위치에 모두 값을 쓰는 설정은 칸 연결 오류로 남긴다', async () => {
    const result = await fillFormDocument(form([field(ref), field(ref + '.o0')]), values, () =>
      Promise.resolve(special()),
    );
    expect(result).toEqual({ kind: 'failed', code: 'field-link-failed' });
  });

  it('같은 문단에서 직접 작성으로 남긴 옛 설정은 글자 위치 채우기를 막지 않는다', async () => {
    const legacy = 's0.p0.t2.c5.p0';
    const positioned = legacy + '.o5';
    const result = await fillFormDocument(
      form([field(legacy, { mode: 'manual', sourceKey: null }), field(positioned)]),
      values,
      () => Promise.resolve(template('01-tax')),
    );
    if (result.kind !== 'filled') throw new Error(result.code);
    const doc = await openDocument(result.bytes);
    try {
      expect(doc.readField(legacy)).toBeNull();
      expect(doc.readField(positioned)).toBe(values.patient.name);
    } finally {
      doc.close();
    }
  });

  it.each(groups)(
    '%s 실제 빈 HWP를 두 형식으로 채우고 다시 연다',
    async (group, fieldRef, pageCount) => {
      const hwp = template(group);
      const original = await openDocument(hwp);
      let hwpx: Uint8Array;
      try {
        hwpx = original.export('hwpx');
      } finally {
        original.close();
      }
      const sources = [
        ['hwp', hwp, [0xd0, 0xcf, 0x11, 0xe0]],
        ['hwpx', hwpx, [0x50, 0x4b, 0x03, 0x04]],
      ] as const;
      for (const [format, bytes, header] of sources) {
        const result = await fillFormDocument(form([field(fieldRef)], format), values, () =>
          Promise.resolve(bytes),
        );
        expect(result).toMatchObject({
          kind: 'filled',
          templatePageCount: pageCount,
          filledPageCount: pageCount,
        });
        if (result.kind !== 'filled') throw new Error(result.code);
        expect([...result.bytes.slice(0, 4)]).toEqual(header);
        const reopened = await openDocument(result.bytes);
        try {
          expect(reopened.readField(fieldRef)).toBe(values.patient.name);
          expect(reopened.pageCount).toBe(result.filledPageCount);
        } finally {
          reopened.close();
        }
      }
    },
  );

  it.each([
    ['설정이 없는 경우', []],
    ['모두 수동인 경우', [field(ref, { mode: 'manual', sourceKey: null })]],
  ] as const)('%s에도 읽고 내보낼 수 있는 원본 양식은 성공으로 남긴다', async (_label, fields) => {
    const result = await fillFormDocument(form([...fields]), values, () =>
      Promise.resolve(special()),
    );
    expect(result).toMatchObject({ kind: 'filled', templatePageCount: 1, filledPageCount: 1 });
    if (result.kind !== 'filled') throw new Error(result.code);
    const doc = await openDocument(result.bytes);
    try {
      expect(doc.readField(ref)).toBeNull();
    } finally {
      doc.close();
    }
  });

  it('고정 내용과 체크를 채우고 수동 칸은 그대로 둔다', async () => {
    const source = new HwpDocument(special());
    const check = 's0.p0.t2.c12.p0';
    const manual = 's0.p0.t2.c2.p0';
    let bytes: Uint8Array;
    try {
      source.insertTextInCell(0, 0, 2, 12, 0, 0, '□');
      bytes = source.exportHwp();
    } finally {
      source.free();
    }
    const result = await fillFormDocument(
      form([
        field(ref, { mode: 'fixed', sourceKey: null, fixedText: '고정 시험' }),
        field(check, { mode: 'check', sourceKey: null, defaultChecked: true }),
        field(manual, { mode: 'manual', sourceKey: null }),
      ]),
      values,
      () => Promise.resolve(bytes),
    );
    expect(result.kind).toBe('filled');
    if (result.kind !== 'filled') throw new Error(result.code);
    const doc = await openDocument(result.bytes);
    try {
      expect(doc.readField(ref)).toBe('고정 시험');
      expect(doc.readField(check)).toBe('☑');
      expect(doc.readField(manual)).toBeNull();
    } finally {
      doc.close();
    }
  });

  it.each([
    ['file-request-failed', [field(ref)], () => Promise.reject(new Error('C18 실패'))],
    ['template-read-failed', [field(ref)], () => Promise.resolve(Uint8Array.of(1, 2, 3))],
    ['field-link-failed', [field(ref), field('s99.p0.t0.c0.p0')], () => Promise.resolve(special())],
    [
      'unsupported-element',
      [field(ref, { mode: 'check', defaultChecked: true })],
      () => Promise.resolve(special()),
    ],
  ] as const)('%s는 문서 바이트 없이 실패로 남긴다', async (code, fields, load) => {
    const result = await fillFormDocument(form([...fields]), values, load);
    expect(result).toMatchObject({ kind: 'failed', code });
    expect(result).not.toHaveProperty('bytes');
  });

  it('C18 ApiError의 상태, 코드와 조회 번호를 보존한다', async () => {
    const error = new ApiError(409, 'JOB_ENDED', 'test-trace');
    const result = await fillFormDocument(form([field(ref)]), values, () => Promise.reject(error));
    expect(result).toEqual({ kind: 'failed', code: 'file-request-failed', error });
    if (result.kind === 'failed' && result.code === 'file-request-failed')
      expect(result.error).toBe(error);
  });

  it.each([
    [0, 'template-read-failed'],
    [1, 'export-failed'],
  ] as const)(
    '0쪽 문서는 %s쪽 원본으로 읽기 시작했어도 실패로 남긴다',
    async (initialPages, code) => {
      const pages = vi.spyOn(DocumentEngine.prototype, 'pageCount', 'get').mockReturnValue(0);
      pages.mockReturnValueOnce(initialPages);
      try {
        const result = await fillFormDocument(form([field(ref)]), values, () =>
          Promise.resolve(special()),
        );
        expect(result).toEqual({ kind: 'failed', code });
      } finally {
        pages.mockRestore();
      }
    },
  );

  it.each([undefined, new Uint8Array()])(
    '내보내기 오류나 빈 출력은 성공으로 보이지 않는다',
    async (output) => {
      const exported = vi.spyOn(DocumentEngine.prototype, 'export').mockImplementation(() => {
        if (output) return output;
        throw new Error('내보내기 실패');
      });
      try {
        const result = await fillFormDocument(form([field(ref)]), values, () =>
          Promise.resolve(special()),
        );
        expect(result).toEqual({ kind: 'failed', code: 'export-failed' });
      } finally {
        exported.mockRestore();
      }
    },
  );
});

it('저장본의 이름 붙은 변수 칸만 비교하고 삭제 안내 뒤 찾은 칸만 바꾼다', async () => {
  const deleted = 's0.p0.t2.c12.p0';
  const fixed = 's0.p0.t2.c13.p0';
  const check = 's0.p0.t2.c14.p0';
  const manual = 's0.p0.t2.c15.p0';
  const fields = [
    field(ref),
    field(deleted, { sourceKey: 'p.addr' }),
    field(fixed, { mode: 'fixed', fixedText: '양식 설정값' }),
    field(check, { mode: 'check', defaultChecked: false }),
    field(manual, { mode: 'manual', sourceKey: null }),
  ];
  const original = await openDocument(special());
  let edited: Uint8Array;
  try {
    original.fillField(ref, { mode: 'value', text: '전에 수기로 쓴 이름' });
    original.fillField(deleted, { mode: 'value', text: '삭제할 입력칸' });
    original.fillField(fixed, { mode: 'fixed', text: '그대로 둘 내용' });
    const raw = new HwpDocument(original.export('hwp'));
    const checked = new DocumentEngine(raw);
    try {
      expect(JSON.parse(raw.removeFieldAtInCell(0, 0, 2, 12, 0, 0, false))).toMatchObject({
        ok: true,
      });
      raw.insertTextInCell(0, 0, 2, 14, 0, 0, '□');
      raw.insertTextInCell(0, 0, 2, 15, 0, 0, '가상 수동 입력');
      raw.insertText(0, 0, 0, '가상 일반 본문');
      checked.fillField(check, { mode: 'check', checked: true });
      edited = checked.export('hwp');
    } finally {
      checked.close();
    }
  } finally {
    original.close();
  }
  const doc = await openDocument(edited);
  try {
    const changes = computeChangedValues(doc, fields, values);
    expect(changes).toEqual([
      {
        kind: 'changed',
        fieldRef: ref,
        label: ref,
        before: '전에 수기로 쓴 이름',
        after: values.patient.name,
      },
      {
        kind: 'missing',
        fieldRef: deleted,
        label: deleted,
        message: '이 칸을 찾지 못해 반영할 수 없습니다',
      },
    ]);
    expect(applyChangedValues(doc, changes)).toMatchObject({
      applied: [ref],
      missing: [changes[1]],
    });
    expect(doc.readField(ref)).toBe(values.patient.name);
    expect(doc.readField(deleted)).toBeNull();
    expect(doc.readField(fixed)).toBe('그대로 둘 내용');
    expect(doc.readField(check)).toBe('☑');
    expect(doc.readField(manual)).toBeNull();
    const raw = new HwpDocument(doc.export('hwp'));
    try {
      expect(raw.getTextInCell(0, 0, 2, 15, 0, 0, '가상 수동 입력'.length)).toBe('가상 수동 입력');
      expect(raw.getTextRange(0, 0, 0, '가상 일반 본문'.length)).toBe('가상 일반 본문');
    } finally {
      raw.free();
    }
    expect(computeChangedValues(doc, fields, values)).toEqual([changes[1]]);

    const changeBeforeDeletion = {
      kind: 'changed',
      fieldRef: deleted,
      label: deleted,
      before: '삭제할 입력칸',
      after: '',
    } as const;
    expect(doc.writeField(deleted, '')).toBe(false);
    expect(applyChangedValues(doc, [changeBeforeDeletion])).toEqual({
      applied: [],
      missing: [changes[1]],
    });
    expect(doc.readField(deleted)).toBeNull();
  } finally {
    doc.close();
  }
  expect(() => doc.writeField(ref, '수정 값')).toThrow(expect.objectContaining({ code: 'closed' }));
});
