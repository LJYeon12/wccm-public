import type { HwpDocument } from '@rhwp/core';
import { formatFieldRef, parseFieldRef, type FieldRefCell } from '@wccm/shared';
import { checkMarks } from './check-marks';

export interface FieldMark {
  fieldRef: string;
  /** C11 쪽 번호. 첫 쪽은 1입니다. */
  pageNo: number;
  /** 배율을 적용하기 전 쪽의 좌표와 크기입니다. */
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CellHit {
  sectionIndex: number;
  parentParaIndex?: number;
  cellPath?: FieldRefCell[];
  charOffset?: number;
}

interface CellBox {
  cellIdx: number;
  pageIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

type MarkBox = Pick<FieldMark, 'x' | 'y' | 'width' | 'height'>;
type Point = Pick<FieldMark, 'x' | 'y'>;
type PageRect = MarkBox & { pageIndex: number };

function includesPoint(box: MarkBox, { x, y }: Point) {
  return x >= box.x && y >= box.y && x <= box.x + box.width && y <= box.y + box.height;
}

function distanceToCenter(box: MarkBox, { x, y }: Point) {
  return Math.hypot(x - (box.x + box.width / 2), y - (box.y + box.height / 2));
}

function positionMark(
  doc: HwpDocument,
  pageNo: number,
  fieldRef: string,
  charOffset: number,
  cell: FieldMark,
  point?: Point,
): FieldMark | null {
  const parts = parseFieldRef(fieldRef);
  const { sectionIndex, paragraphIndex, cells } = parts;
  const path = JSON.stringify(cells);
  const para = cells.at(-1)!.cellParaIndex;
  const pageIndex = pageNo - 1;
  const length = doc.getCellParagraphLengthByPath(sectionIndex, paragraphIndex, path);
  if (charOffset > length) return null;

  const paragraph = doc.getTextInCellByPath(sectionIndex, paragraphIndex, path, 0, length);
  let closest: { distance: number; mark: FieldMark } | undefined;
  for (const check of checkMarks(paragraph)) {
    if (
      point
        ? charOffset < check.offset || charOffset > check.offset + check.length
        : charOffset !== check.offset
    )
      continue;
    const rects = JSON.parse(
      doc.getSelectionRectsInCellByPath(
        sectionIndex,
        paragraphIndex,
        path,
        para,
        check.offset,
        para,
        check.offset + check.length,
      ),
    ) as PageRect[];
    for (const rect of rects) {
      if (rect.pageIndex !== pageIndex || (point && !includesPoint(rect, point))) continue;
      const distance = point ? distanceToCenter(rect, point) : 0;
      if (closest && closest.distance <= distance) continue;
      const { x, y, width, height } = rect;
      closest = {
        distance,
        mark: {
          fieldRef: formatFieldRef({ ...parts, charOffset: check.offset }),
          pageNo,
          x,
          y,
          width,
          height,
        },
      };
    }
  }
  if (closest) return closest.mark;

  const caret = JSON.parse(
    doc.getCursorRectByPathNear(sectionIndex, paragraphIndex, path, charOffset, pageIndex),
  ) as Omit<PageRect, 'width'>;
  if (caret.pageIndex !== pageIndex || caret.height <= 0) return null;
  const width = Math.min(caret.height / 2, cell.width);
  const x = Math.max(cell.x, Math.min(caret.x, cell.x + cell.width - width));
  return {
    fieldRef: formatFieldRef({ ...parts, charOffset }),
    pageNo,
    x,
    y: caret.y,
    width,
    height: caret.height,
  };
}

function findCellMark(doc: HwpDocument, pageNo: number, fieldRef: string): FieldMark | null {
  const { sectionIndex, paragraphIndex, cells } = parseFieldRef(fieldRef);
  const last = cells.at(-1)!;
  const boxes = JSON.parse(
    cells.length === 1
      ? doc.getTableCellBboxes(sectionIndex, paragraphIndex, last.controlIndex, pageNo - 1)
      : doc.getTableCellBboxesByPath(sectionIndex, paragraphIndex, JSON.stringify(cells)),
  ) as CellBox[];
  const box = boxes.find(
    ({ cellIdx, pageIndex }) => cellIdx === last.cellIndex && pageIndex === pageNo - 1,
  );
  if (!box) return null;
  // 바운딩 박스는 칸 안 문단 번호가 잘못돼도 나올 수 있습니다.
  doc.getCellParagraphLengthByPath(sectionIndex, paragraphIndex, JSON.stringify(cells));
  return { fieldRef, pageNo, x: box.x, y: box.y, width: box.w, height: box.h };
}

export function findFieldMark(
  doc: HwpDocument,
  pageNo: number,
  fieldRef: string,
): FieldMark | null {
  const { charOffset, ...parts } = parseFieldRef(fieldRef);
  if (charOffset === undefined) return findCellMark(doc, pageNo, fieldRef);
  const paragraphRef = formatFieldRef(parts);
  const cell = findCellMark(doc, pageNo, paragraphRef);
  return cell && positionMark(doc, pageNo, paragraphRef, charOffset, cell);
}

export function hitField(
  doc: HwpDocument,
  pageNo: number,
  x: number,
  y: number,
  numberRowMark: (fieldRef: string) => FieldMark | null | undefined,
): FieldMark | null {
  const { sectionIndex, parentParaIndex, cellPath, charOffset } = JSON.parse(
    doc.hitTest(pageNo - 1, x, y),
  ) as CellHit;
  if (parentParaIndex === undefined || !cellPath) return null;
  // rhwp는 문서 여백에서도 가까운 커서를 돌려줍니다. 누른 점이 실제 칸에 들어 있어야 합니다.
  for (let depth = Math.min(cellPath.length, 8); depth > 0; depth--) {
    try {
      const fieldRef = formatFieldRef({
        sectionIndex,
        paragraphIndex: parentParaIndex,
        cells: cellPath.slice(0, depth),
      });
      const row = numberRowMark(fieldRef);
      if (row !== undefined) {
        if (row && includesPoint(row, { x, y })) return row;
        continue;
      }
      const mark = findCellMark(doc, pageNo, fieldRef);
      if (!mark || !includesPoint(mark, { x, y })) continue;
      if (charOffset === undefined || depth !== cellPath.length) return mark;
      return positionMark(doc, pageNo, fieldRef, charOffset, mark, { x, y });
    } catch {
      // 글상자나 공용 형식을 벗어난 경로가 오면 바깥 칸을 확인합니다.
      continue;
    }
  }
  return null;
}

/** S-53 C11. 쪽별로 위쪽, 왼쪽 순서로 정렬해 0부터 번호를 붙입니다. */
export function orderFieldMarks(
  marks: readonly FieldMark[],
): (FieldMark & { sortOrder: number })[] {
  const ordered = [...marks].sort(
    (left, right) =>
      left.pageNo - right.pageNo ||
      left.y - right.y ||
      left.x - right.x ||
      left.fieldRef.localeCompare(right.fieldRef),
  );
  let pageNo = 0;
  let sortOrder = 0;
  return ordered.map((mark) => {
    if (mark.pageNo !== pageNo) {
      pageNo = mark.pageNo;
      sortOrder = 0;
    }
    return { ...mark, sortOrder: sortOrder++ };
  });
}
