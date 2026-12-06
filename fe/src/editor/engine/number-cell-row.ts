import type { HwpDocument } from '@rhwp/core';
import { formatFieldRef, type FieldRefCell, type FieldRefParts } from '@wccm/shared';
import type { FieldMark } from './field-mark';

const rrnDigits = 13;
const rrnLeadingDigits = 6;
// rhwp는 글자 크기를 1/100pt 단위로 돌려줍니다.
const minimumDigitFontSize = 300;
const fallbackDigitFontSize = 800;
const dateParts = [
  { unit: 'year', label: '년', start: 0, end: 4 },
  { unit: 'month', label: '월', start: 4, end: 6 },
  { unit: 'day', label: '일', start: 6, end: 8 },
  { unit: 'hour', label: '시', start: 8, end: 10 },
  { unit: 'minute', label: '분', start: 10, end: 12 },
] as const;
const dateLayouts = new Map([
  [8, { labels: /^(생년월일\s*)?년\s*월\s*일$/u, units: dateParts.slice(0, 3) }],
  [10, { labels: /^년\s*월\s*일\s*시$/u, units: dateParts.slice(0, 4) }],
  [12, { labels: /^년\s*월\s*일\s*시\s*분$/u, units: dateParts }],
]);

interface CellList {
  listId: number;
  isCell: boolean;
  hostListId: number;
  sectionIndex: number;
  hostPara: number;
  controlIndex: number;
  cellIndex: number;
  paraCount: number;
  cellCount: number;
  rowSpan: number;
  colSpan: number;
}

interface TableControl {
  ctrlId: string;
  list: number;
  para: number;
  controlIndex: number;
  pos: number;
  props: { TreatAsChar?: number };
}

export type DateDigitUnit = (typeof dateParts)[number]['unit'];

type NumberCellRowKind =
  | { kind: 'rrn' }
  | { kind: 'birth-date'; labels: RegExp }
  | { kind: 'date-part'; dateUnit: DateDigitUnit; labels: RegExp };

export type NumberCellRow = NumberCellRowKind & {
  fieldRef: string;
  sectionIndex: number;
  paragraphIndex: number;
  paragraphPath: string;
  paragraphRef: string;
  cellPaths: readonly string[];
  controls: readonly number[];
};

function locateParagraph(
  list: CellList,
  para: number,
  lists: Map<number, CellList>,
): FieldRefParts | undefined {
  const cells: FieldRefCell[] = [];
  let current = list;
  while (current.isCell && cells.length < 8) {
    cells.unshift({
      controlIndex: current.controlIndex,
      cellIndex: current.cellIndex,
      cellParaIndex: para,
    });
    para = current.hostPara;
    if (current.hostListId === 0) {
      return { sectionIndex: current.sectionIndex, paragraphIndex: para, cells };
    }
    const host = lists.get(current.hostListId);
    if (!host) return undefined;
    current = host;
  }
  return undefined;
}

function textInCell(doc: HwpDocument, row: NumberCellRow, path: string): string {
  const { sectionIndex, paragraphIndex } = row;
  const length = doc.getCellParagraphLengthByPath(sectionIndex, paragraphIndex, path);
  return doc.getTextInCellByPath(sectionIndex, paragraphIndex, path, 0, length);
}

function cellFontSize(doc: HwpDocument, row: NumberCellRow, path: string, offset: number) {
  const { fontSize } = JSON.parse(
    doc.getCellCharPropertiesAtByPath(row.sectionIndex, row.paragraphIndex, path, offset),
  ) as { fontSize?: number };
  return fontSize;
}

export function numberCellFontCorrection(
  doc: HwpDocument,
  row: NumberCellRow,
  path: string,
  digitIndex: number,
): number | undefined {
  try {
    const size = cellFontSize(doc, row, path, 0);
    if (size === undefined || size >= minimumDigitFontSize) return undefined;

    const paragraph = textInCell(doc, row, row.paragraphPath);
    let label = '-';
    if (row.kind === 'date-part') {
      label = dateParts.find(({ unit }) => unit === row.dateUnit)!.label;
    } else if (row.kind === 'birth-date') {
      label = dateParts.find(({ end }) => digitIndex < end)!.label;
    }
    for (const offset of [paragraph.lastIndexOf(label), paragraph.search(/\S/u)]) {
      if (offset < 0) continue;
      const reference = cellFontSize(doc, row, row.paragraphPath, offset);
      if (reference !== undefined && reference >= minimumDigitFontSize) return reference;
    }
    return fallbackDigitFontSize;
  } catch {
    // 글자 속성을 읽지 못해도 넣은 숫자는 유지합니다.
    return undefined;
  }
}

function charPosition(doc: HwpDocument, { list, para, pos }: TableControl): number {
  return (JSON.parse(doc.getCharIndexAtStreamPos(list, para, pos)) as { charIndex: number })
    .charIndex;
}

function separatesRrnDigits(doc: HwpDocument, paragraph: string, group: TableControl[]): boolean {
  const dash = paragraph.indexOf('-');
  // 일부 HWP는 하이픈 바로 다음 표의 위치를 하이픈 시작점으로 돌려줍니다.
  return (
    charPosition(doc, group[rrnLeadingDigits - 1]!) <= dash &&
    charPosition(doc, group[rrnLeadingDigits + 1]!) > dash
  );
}

function separatesDateDigits(
  doc: HwpDocument,
  paragraph: string,
  group: TableControl[],
  parts: readonly (typeof dateParts)[number][],
): boolean {
  // 단위 뒤 첫 표의 위치가 단위 글자의 시작으로 나오는 HWP도 있습니다.
  const positions = group.map((control) => charPosition(doc, control));
  return parts.every(({ label, end }) => {
    const unit = paragraph.lastIndexOf(label);
    return (
      positions[end - 1]! <= unit &&
      (end === positions.length || (positions[end]! >= unit && positions[end + 1]! > unit))
    );
  });
}

function digitPath(cells: readonly FieldRefCell[], { controlIndex }: TableControl): FieldRefCell[] {
  return [...cells, { controlIndex, cellIndex: 0, cellParaIndex: 0 }];
}

function isRedDigitCell(doc: HwpDocument, parts: FieldRefParts, control: TableControl): boolean {
  const { sectionIndex, paragraphIndex, cells } = parts;
  const style = JSON.parse(
    doc.getCellPropertiesByPath(
      sectionIndex,
      paragraphIndex,
      JSON.stringify(digitPath(cells, control)),
      0,
    ),
  ) as Record<string, { type: number; color: string } | undefined>;
  return ['borderLeft', 'borderRight', 'borderTop', 'borderBottom'].every((side) => {
    const border = style[side];
    return border && border.type > 0 && border.color.toLowerCase() === '#ff0000';
  });
}

function registerNumberCells(
  rows: Map<string, NumberCellRow>,
  parts: FieldRefParts,
  group: TableControl[],
  rowKind: NumberCellRowKind,
): void {
  const { sectionIndex, paragraphIndex, cells } = parts;
  const { kind } = rowKind;
  const paths = group.map((control) => digitPath(cells, control));
  // 분리한 날짜와 시간은 각 묶음의 첫 칸 경로로 구분합니다.
  const fieldRef = formatFieldRef({ ...parts, cells: kind === 'date-part' ? paths[0]! : cells });
  const row: NumberCellRow = {
    fieldRef,
    sectionIndex,
    paragraphIndex,
    paragraphPath: JSON.stringify(cells),
    paragraphRef: formatFieldRef(parts),
    cellPaths: paths.map((path) => JSON.stringify(path)),
    controls: group.map(({ controlIndex }) => controlIndex),
    ...rowKind,
  };
  rows.set(fieldRef, row);
}

function readTableGroups(doc: HwpDocument) {
  const { lists } = JSON.parse(doc.getCursorModel()) as { lists: CellList[] };
  const byId = new Map(lists.map((list) => [list.listId, list]));
  const singleCells = new Set(
    lists
      .filter(
        (list) =>
          list.isCell &&
          list.cellCount === 1 &&
          list.paraCount === 1 &&
          list.rowSpan === 1 &&
          list.colSpan === 1,
      )
      .map((list) => [list.hostListId, list.hostPara, list.controlIndex].join(':')),
  );
  const groups = new Map<string, TableControl[]>();
  for (const control of JSON.parse(doc.getControls()) as TableControl[]) {
    if (control.ctrlId !== 'tbl' || control.list === 0) continue;
    const key = [control.list, control.para].join(':');
    const group = groups.get(key) ?? [];
    group.push(control);
    groups.set(key, group);
  }

  return { byId, singleCells, groups };
}

/** rhwp의 표 속성과 목록 경로를 함께 확인합니다. 좌표나 양식 이름에 의존하지 않습니다. */
export function findNumberCellRows(doc: HwpDocument): Map<string, NumberCellRow> {
  const rows = new Map<string, NumberCellRow>();
  try {
    const { byId, singleCells, groups } = readTableGroups(doc);
    for (const group of groups.values()) {
      try {
        const dateLayout = dateLayouts.get(group.length);
        if (
          (!dateLayout && group.length !== rrnDigits) ||
          group.some(
            ({ list, para, controlIndex, props }) =>
              props.TreatAsChar !== 1 || !singleCells.has([list, para, controlIndex].join(':')),
          )
        )
          continue;
        group.sort((left, right) => left.pos - right.pos || left.controlIndex - right.controlIndex);
        const { list, para } = group[0]!;
        const owner = byId.get(list);
        const parts = owner && locateParagraph(owner, para, byId);
        if (!parts || parts.cells.length >= 8) continue;
        const { sectionIndex, paragraphIndex, cells } = parts;
        const paragraphPath = JSON.stringify(cells);
        const length = doc.getCellParagraphLengthByPath(
          sectionIndex,
          paragraphIndex,
          paragraphPath,
        );
        const paragraph = doc.getTextInCellByPath(
          sectionIndex,
          paragraphIndex,
          paragraphPath,
          0,
          length,
        );
        const trimmed = paragraph.trim();
        if (!dateLayout) {
          if (
            (trimmed === '-' && separatesRrnDigits(doc, paragraph, group)) ||
            // 이전 저장본의 번호가 작은 표 밖에 남은 경우도 찾아서 덮어쓰기를 막습니다.
            /^(?:-\s*)?\d{6}-?\d{7}(?:\s*-)?$/u.test(trimmed)
          )
            registerNumberCells(rows, parts, group, { kind: 'rrn' });
          continue;
        }

        const { labels, units } = dateLayout;
        const match = labels.exec(trimmed);
        if (
          !match ||
          !separatesDateDigits(doc, paragraph, group, units) ||
          !group.every((control) => isRedDigitCell(doc, parts, control))
        )
          continue;
        if (match[1]) {
          registerNumberCells(rows, parts, group, { kind: 'birth-date', labels });
        } else {
          for (const { unit, start, end } of units) {
            registerNumberCells(rows, parts, group.slice(start, end), {
              kind: 'date-part',
              dateUnit: unit,
              labels,
            });
          }
        }
      } catch {
        // 이 그룹을 읽지 못해도 나머지 줄은 계속 찾습니다.
        continue;
      }
    }
  } catch {
    // 표 목록을 읽지 못하면 탐색 결과를 비워 일반 칸을 계속 처리합니다.
    return new Map();
  }
  return rows;
}

export function resolveNumberCellRow(
  rows: ReadonlyMap<string, NumberCellRow>,
  { charOffset, ...parts }: FieldRefParts,
): NumberCellRow | undefined {
  const direct = rows.get(formatFieldRef(parts));
  const acceptsOffset = (row: NumberCellRow) => charOffset === undefined || row.kind === 'rrn';
  // 날짜 숫자 칸이 생기기 전에 만든 글자 위치는 예전처럼 누름틀로 읽습니다.
  if (direct) return acceptsOffset(direct) ? direct : undefined;
  if (parts.cells.length === 1) return undefined;
  const { controlIndex, cellIndex, cellParaIndex } = parts.cells.at(-1)!;
  if (cellIndex !== 0 || cellParaIndex !== 0) return undefined;
  const paragraphRef = formatFieldRef({ ...parts, cells: parts.cells.slice(0, -1) });
  return [...rows.values()].find(
    (row) =>
      row.paragraphRef === paragraphRef &&
      row.controls.includes(controlIndex) &&
      acceptsOffset(row),
  );
}

export function readNumberCells(doc: HwpDocument, row: NumberCellRow): string[] | null {
  const paragraph = textInCell(doc, row, row.paragraphPath).trim();
  const validLabels = row.kind === 'rrn' ? paragraph === '-' : row.labels.test(paragraph);
  if (!validLabels) return null;
  const values = row.cellPaths.map((path) => textInCell(doc, row, path));
  return values.every((value) => /^\d?$/u.test(value)) ? values : null;
}

export function numberCellText(row: NumberCellRow, cells: readonly string[]): string {
  if (!cells.some(Boolean)) return '';
  if (row.kind === 'rrn')
    return cells.slice(0, rrnLeadingDigits).join('') + '-' + cells.slice(rrnLeadingDigits).join('');
  if (row.kind === 'birth-date')
    return [cells.slice(0, 4), cells.slice(4, 6), cells.slice(6)]
      .map((part) => part.join(''))
      .join('-');
  return cells.join('');
}

export function numberCellValues(row: NumberCellRow, value: string): string[] | null {
  const length = row.cellPaths.length;
  if (value === '') return Array<string>(length).fill('');
  const trimmed = value.trim();
  if (row.kind === 'rrn')
    return /^\d{6}-?\d{7}$/u.test(trimmed) ? [...trimmed.replace('-', '')] : null;
  if (row.kind === 'birth-date' && /^\d{4}-\d{2}-\d{2}$/u.test(trimmed))
    return [...trimmed.replaceAll('-', '')];
  return /^\d+$/u.test(trimmed) && trimmed.length === length ? [...trimmed] : null;
}

export function numberCellRowMark(
  doc: HwpDocument,
  pageNo: number,
  row: NumberCellRow,
): FieldMark | null {
  type Box = { pageIndex: number; x: number; y: number; w: number; h: number };
  const { sectionIndex, paragraphIndex, cellPaths, fieldRef } = row;
  const edge = (path: string) =>
    (JSON.parse(doc.getTableCellBboxesByPath(sectionIndex, paragraphIndex, path)) as Box[]).find(
      ({ pageIndex }) => pageIndex === pageNo - 1,
    );
  const first = edge(cellPaths[0]!);
  const last = edge(cellPaths.at(-1)!);
  if (!first || !last || last.x < first.x) return null;
  const y = Math.min(first.y, last.y);
  return {
    fieldRef,
    pageNo,
    x: first.x,
    y,
    width: last.x + last.w - first.x,
    height: Math.max(first.y + first.h, last.y + last.h) - y,
  };
}
