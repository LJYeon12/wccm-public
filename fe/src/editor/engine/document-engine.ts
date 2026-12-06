import initCore, { HwpDocument } from '@rhwp/core';
import wasmUrl from '@rhwp/core/rhwp_bg.wasm?url';
import { isFieldRef, parseFieldRef } from '@wccm/shared';
import { checkMarks, isCheckMark } from './check-marks';
import { loadDocumentFonts } from './document-fonts';
import { fillTextWidth } from './fill-text-width';
import { findFieldMark, hitField, type FieldMark } from './field-mark';
import {
  findNumberCellRows,
  numberCellFontCorrection,
  numberCellRowMark,
  numberCellText,
  numberCellValues,
  readNumberCells,
  type DateDigitUnit,
  resolveNumberCellRow,
  type NumberCellRow,
} from './number-cell-row';

export { orderFieldMarks } from './field-mark';
export type { FieldMark } from './field-mark';

export type PageProfile = 'screen' | 'print';
export type DocumentFormat = 'hwp' | 'hwpx';
export type FillValue =
  | { mode: 'value' | 'fixed'; text: string }
  | { mode: 'check'; checked: boolean }
  | { mode: 'manual' };

const errorMessages = {
  closed: '문서를 닫았습니다.',
  'open-failed': '양식을 열 수 없습니다.',
  'render-failed': '쪽을 그릴 수 없습니다.',
  'field-not-found': '양식에서 칸을 찾을 수 없습니다.',
  'unsupported-check': '지원하지 않는 체크 표기입니다.',
  'fill-failed': '양식에 값을 넣을 수 없습니다.',
  'export-failed': '문서를 내보낼 수 없습니다.',
};

export type DocumentEngineErrorCode = keyof typeof errorMessages;

export class DocumentEngineError extends Error {
  constructor(readonly code: DocumentEngineErrorCode) {
    super(errorMessages[code]);
    this.name = 'DocumentEngineError';
  }
}

let coreReady: Promise<unknown> | undefined;

/** PDF 렌더러와 같이 앱 누름틀이 있는 바깥 표의 배치만 다시 계산합니다. */
function refreshFilledTables(doc: HwpDocument): void {
  type FieldLocation = {
    name: unknown;
    fieldType: string;
    location?: {
      sectionIndex: number;
      paraIndex: number;
      path?: { type: string; controlIndex: number }[];
    };
  };
  const tables = new Map<string, readonly [section: number, paragraph: number, control: number]>();
  for (const { name, fieldType, location } of JSON.parse(doc.getFieldList()) as FieldLocation[]) {
    if (
      fieldType !== 'clickhere' ||
      typeof name !== 'string' ||
      !name.startsWith('wccm_') ||
      !location
    )
      continue;
    const cell = location.path?.[0];
    if (cell?.type !== 'cell') continue;
    const position = [location.sectionIndex, location.paraIndex, cell.controlIndex] as const;
    tables.set(position.join(':'), position);
  }
  if (tables.size === 0) return;

  // 속성값은 유지하고 뷰에 쓰는 배치만 다시 계산합니다.
  doc.beginBatch();
  try {
    for (const position of tables.values()) {
      const { ok } = JSON.parse(doc.setTableProperties(...position, '{}')) as { ok: boolean };
      if (!ok) throw new Error('표 배치를 다시 계산하지 못했습니다.');
    }
  } finally {
    doc.endBatch();
  }
}

export async function openDocument(
  bytes: Uint8Array,
  { forDisplay = false }: { forDisplay?: boolean } = {},
): Promise<DocumentEngine> {
  let doc: HwpDocument | undefined;
  try {
    coreReady ??= initCore({ module_or_path: wasmUrl }).catch((error: unknown) => {
      coreReady = undefined;
      throw error;
    });
    await coreReady;
    doc = new HwpDocument(bytes);
    const { fontsUsed } = JSON.parse(doc.getDocumentInfo()) as { fontsUsed?: string[] };
    await loadDocumentFonts(fontsUsed);
    if (forDisplay && doc.getSourceFormat() === 'hwp') {
      try {
        refreshFilledTables(doc);
      } catch {
        // 배치 보정에 실패하면 입력 파일을 다시 열어 원래 배치로 표시합니다.
        doc.free();
        doc = undefined;
        doc = new HwpDocument(bytes);
      }
    }
    return new DocumentEngine(doc);
  } catch {
    doc?.free();
    throw new DocumentEngineError('open-failed');
  }
}

const bracketSpaces = /^\[(\p{White_Space}+)\]$/u;
const whitespace = /^\p{White_Space}$/u;

function isEmptySquare(mark: string | undefined): mark is '□' | '☐' {
  return mark === '□' || mark === '☐';
}

interface NamedField {
  fieldId: number;
  name: string;
  value: string;
  guide: string;
}

interface TextReplacement {
  offset: number;
  length: number;
  text: string;
  guide?: string;
}

interface SourceWhitespaceRange {
  end: number;
}

function replaceableSpaces(
  paragraph: string,
  offset: number,
  text: string,
  sourceRange: SourceWhitespaceRange | undefined,
): number {
  if (!text || !paragraph) return 0;

  // 다음 누름틀이 있으면 그 바로 앞의 원래 글자 한 칸은 분리용으로 남깁니다.
  const end = sourceRange ? Math.max(offset, sourceRange.end - 1) : undefined;
  let remainingWidth = fillTextWidth(text);
  let length = 0;
  for (const space of Array.from(paragraph).slice(offset, end)) {
    if (!whitespace.test(space)) break;
    const width = space === '\u3000' ? 2 : 1;
    if (width > remainingWidth) break;
    remainingWidth -= width;
    length++;
  }
  return length;
}

function textReplacement(
  input: Exclude<FillValue, { mode: 'manual' }>,
  paragraph: string,
  length: number,
  charOffset: number | undefined,
  existing: NamedField | undefined,
  sourceRange: SourceWhitespaceRange | undefined,
): TextReplacement {
  if (input.mode !== 'check') {
    if (charOffset === undefined) return { offset: 0, length, text: input.text };
    return {
      offset: charOffset,
      length: replaceableSpaces(paragraph, charOffset, input.text, sourceRange),
      text: input.text,
    };
  }

  const matches = checkMarks(paragraph);
  const match =
    charOffset === undefined
      ? matches.length === 1
        ? matches[0]
        : undefined
      : matches.find(({ offset }) => offset === charOffset);
  const mark = charOffset !== undefined && existing ? existing.value : match?.text;
  if (
    mark === undefined ||
    !isCheckMark(mark) ||
    (charOffset === undefined && existing && existing.value !== mark)
  ) {
    throw new DocumentEngineError('unsupported-check');
  }
  const span = { offset: match?.offset ?? charOffset ?? 0, length: Array.from(mark).length };
  if (isEmptySquare(mark) || mark === '☑' || mark === '■') {
    // 두 빈 네모가 모두 ☑가 되므로 누름틀 안내 값에 원래 글자를 남깁니다.
    const guide = isEmptySquare(mark)
      ? mark
      : isEmptySquare(existing?.guide)
        ? existing.guide
        : mark === '■'
          ? '□'
          : '☐';
    const checked = mark === '■' ? mark : '☑';
    return { ...span, text: input.checked ? checked : guide, guide };
  }

  // 누름틀 안내 값은 HWP와 HWPX에 남습니다. [V]만으로는 원래 공백을 복원할 수 없습니다.
  const savedSpaces = bracketSpaces.exec(existing?.guide ?? '')?.[1];
  const spaces = savedSpaces ?? mark.slice(1, -1).replace('V', ' ');
  const center = Math.floor((spaces.length - 1) / 2);
  const checked =
    spaces.length <= 2
      ? '[V]'
      : '[' + spaces.slice(0, center) + 'V' + spaces.slice(center + 1) + ']';
  const guide = '[' + spaces + ']';
  return { ...span, text: input.checked ? checked : guide, guide };
}

function ensureChanged(result: string): void {
  if ((JSON.parse(result) as { ok?: boolean }).ok !== true) {
    throw new DocumentEngineError('fill-failed');
  }
}

/** 한 문서의 WASM 메모리를 소유합니다. 사용한 뒤 close를 부릅니다. */
export class DocumentEngine {
  #doc: HwpDocument | undefined;
  #numberCellRows: Map<string, NumberCellRow> | undefined;

  constructor(doc: HwpDocument) {
    this.#doc = doc;
  }

  private get doc(): HwpDocument {
    if (!this.#doc) throw new DocumentEngineError('closed');
    return this.#doc;
  }

  get pageCount(): number {
    return this.doc.pageCount();
  }

  close(): void {
    const doc = this.#doc;
    this.#doc = undefined;
    this.#numberCellRows = undefined;
    doc?.free();
  }

  private hasPage(pageNo: number): boolean {
    const count = this.pageCount;
    return Number.isInteger(pageNo) && pageNo >= 1 && pageNo <= count;
  }

  getPageSize(pageNo: number): { width: number; height: number } {
    if (!this.hasPage(pageNo)) throw new DocumentEngineError('render-failed');
    try {
      const { width, height } = JSON.parse(this.doc.getPageInfo(pageNo - 1)) as {
        width: number;
        height: number;
      };
      return { width, height };
    } catch {
      throw new DocumentEngineError('render-failed');
    }
  }

  /** SVG는 이미지로 표시합니다(FR-SE-06). HTML에 그대로 넣지 않습니다. */
  renderPage(
    pageNo: number,
    profile: PageProfile = 'screen',
  ): { svg: string; width: number; height: number } {
    if (!this.hasPage(pageNo)) throw new DocumentEngineError('render-failed');
    try {
      const page = pageNo - 1;
      const { width, height } = this.getPageSize(pageNo);
      return { svg: this.doc.renderPageSvgWithProfile(page, profile), width, height };
    } catch {
      throw new DocumentEngineError('render-failed');
    }
  }

  renderPageToCanvas(
    pageNo: number,
    canvas: HTMLCanvasElement,
    scale = 1,
    profile: PageProfile = 'screen',
  ): void {
    if (!this.hasPage(pageNo) || !Number.isFinite(scale) || scale <= 0)
      throw new DocumentEngineError('render-failed');
    try {
      this.doc.renderPageToCanvasFilteredWithProfile(pageNo - 1, canvas, scale, 'all', profile);
    } catch {
      throw new DocumentEngineError('render-failed');
    }
  }

  hitTest(pageNo: number, x: number, y: number): FieldMark | null {
    const doc = this.doc;
    try {
      if (!this.hasPage(pageNo) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return hitField(doc, pageNo, x, y, (fieldRef) => {
        const row = this.numberCellRow(fieldRef);
        return row && numberCellRowMark(doc, pageNo, row);
      });
    } catch {
      return null;
    }
  }

  getFieldMark(pageNo: number, fieldRef: string): FieldMark | null {
    if (!this.hasPage(pageNo)) return null;
    try {
      const row = this.numberCellRow(fieldRef);
      return row
        ? numberCellRowMark(this.doc, pageNo, row)
        : findFieldMark(this.doc, pageNo, fieldRef);
    } catch {
      return null;
    }
  }

  /** 이름은 화면의 칸 이름이나 환자 값이 아닌 C11의 칸 경로에서 만듭니다. */
  private fieldName(fieldRef: string): string {
    return 'wccm_' + fieldRef;
  }

  private findNamedField(fieldRef: string): NamedField | undefined {
    const name = this.fieldName(fieldRef);
    const fields = JSON.parse(this.doc.getFieldList()) as NamedField[];
    return fields.find((field) => field.name === name);
  }

  private numberCellRow(fieldRef: string): NumberCellRow | undefined {
    if (!isFieldRef(fieldRef)) return undefined;
    this.#numberCellRows ??= findNumberCellRows(this.doc);
    return resolveNumberCellRow(this.#numberCellRows, parseFieldRef(fieldRef));
  }

  numberCellRowRef(fieldRef: string): string | undefined {
    return this.numberCellRow(fieldRef)?.fieldRef;
  }

  numberCellValueKind(fieldRef: string): 'rrn' | 'birth-date' | DateDigitUnit | undefined {
    const row = this.numberCellRow(fieldRef);
    return row?.kind === 'date-part' ? row.dateUnit : row?.kind;
  }

  readField(fieldRef: string): string | null {
    const row = this.numberCellRow(fieldRef);
    if (row) {
      const cells = readNumberCells(this.doc, row);
      return cells && numberCellText(row, cells);
    }
    return this.findNamedField(fieldRef)?.value ?? null;
  }

  /** 저장 문서는 이름으로 찾고, 숫자 칸 줄은 경로에 같은 표 구조가 남아 있을 때만 고칩니다. */
  writeField(fieldRef: string, text: string): boolean {
    const row = this.numberCellRow(fieldRef);
    if (row) return this.writeNumberCellRow(row, text);
    const field = this.findNamedField(fieldRef);
    if (!field) return false;
    try {
      ensureChanged(this.doc.setFieldValueByName(field.name, text));
      return true;
    } catch {
      throw new DocumentEngineError('fill-failed');
    }
  }

  private writeNumberCellRow(row: NumberCellRow, text: string): boolean {
    const doc = this.doc;
    const current = readNumberCells(doc, row);
    if (!current) return false;
    const values = numberCellValues(row, text);
    if (!values) throw new DocumentEngineError('fill-failed');
    const { sectionIndex, paragraphIndex, cellPaths } = row;
    const snapshot = doc.saveSnapshot();
    try {
      for (const [index, before] of current.entries()) {
        const after = values[index]!;
        if (before === after) continue;
        const path = cellPaths[index]!;
        if (before)
          ensureChanged(doc.deleteTextInCellByPath(sectionIndex, paragraphIndex, path, 0, 1));
        if (!after) continue;
        ensureChanged(doc.insertTextInCellByPath(sectionIndex, paragraphIndex, path, 0, after));
        // 빈 칸의 매우 작은 글자 크기를 상속하면 입력한 숫자를 읽기 어렵습니다.
        const fontSize = numberCellFontCorrection(doc, row, path, index);
        if (fontSize !== undefined)
          ensureChanged(
            doc.applyCharFormatInCellByPath(
              sectionIndex,
              paragraphIndex,
              path,
              0,
              1,
              JSON.stringify({ fontSize }),
            ),
          );
      }
      return true;
    } catch {
      doc.restoreSnapshot(snapshot);
      throw new DocumentEngineError('fill-failed');
    } finally {
      doc.discardSnapshot(snapshot);
    }
  }

  private findFieldParagraph(fieldRef: string) {
    try {
      const { sectionIndex, paragraphIndex, cells, charOffset } = parseFieldRef(fieldRef);
      const path = JSON.stringify(cells);
      const length = this.doc.getCellParagraphLengthByPath(sectionIndex, paragraphIndex, path);
      return { sectionIndex, paragraphIndex, path, charOffset, length };
    } catch {
      throw new DocumentEngineError('field-not-found');
    }
  }

  /**
   * 지정한 모드로 칸을 채웁니다. 칸의 모드를 바꿀 때는 원본 바이트로 문서를 다시 열어
   * 이전 모드의 글자와 누름틀 안내 값을 물려받지 않도록 합니다.
   */
  fillField(fieldRef: string, input: FillValue, sourceRange?: SourceWhitespaceRange): void {
    const doc = this.doc;
    if (input.mode === 'manual') return;
    const row = this.numberCellRow(fieldRef);
    if (row) {
      if (input.mode === 'check') throw new DocumentEngineError('unsupported-check');
      if (!this.writeNumberCellRow(row, input.text))
        throw new DocumentEngineError('field-not-found');
      return;
    }
    const { sectionIndex, paragraphIndex, path, length, charOffset } =
      this.findFieldParagraph(fieldRef);
    const existing = this.findNamedField(fieldRef);
    if (!existing && charOffset !== undefined && charOffset > length)
      throw new DocumentEngineError('field-not-found');
    const paragraph =
      (input.mode === 'check' && charOffset === undefined) ||
      (!existing && charOffset !== undefined)
        ? doc.getTextInCellByPath(sectionIndex, paragraphIndex, path, 0, length)
        : '';
    const replacement = textReplacement(
      input,
      paragraph,
      length,
      charOffset,
      existing,
      sourceRange,
    );
    const name = this.fieldName(fieldRef);
    const snapshot = doc.saveSnapshot();
    try {
      if (!existing) {
        if (replacement.length > 0)
          ensureChanged(
            doc.deleteTextInCellByPath(
              sectionIndex,
              paragraphIndex,
              path,
              replacement.offset,
              replacement.length,
            ),
          );
        ensureChanged(
          doc.insertClickHereFieldByPath(
            sectionIndex,
            paragraphIndex,
            path,
            replacement.offset,
            replacement.guide ?? '',
            '',
            name,
            true,
          ),
        );
      } else if (replacement.guide !== undefined && replacement.guide !== existing.guide) {
        ensureChanged(
          doc.updateClickHereProps(existing.fieldId, replacement.guide, '', name, true),
        );
      }
      ensureChanged(doc.setFieldValueByName(name, replacement.text));
    } catch {
      doc.restoreSnapshot(snapshot);
      throw new DocumentEngineError('fill-failed');
    } finally {
      doc.discardSnapshot(snapshot);
    }
  }

  export(format: DocumentFormat): Uint8Array {
    const doc = this.doc;
    try {
      return format === 'hwp' ? doc.exportHwp() : doc.exportHwpx();
    } catch {
      throw new DocumentEngineError('export-failed');
    }
  }
}
