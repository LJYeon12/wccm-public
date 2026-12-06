// 공용 폼 설정(S-53, C11)의 칸 경로 `fieldRef` 글자 모양. 화면이 만들고 서버가 형식을 검사합니다.
// 근거: rhwp 편집기 넣기 2절(가장 안쪽 칸 경로, hitTest의 controlIndex, cellIndex, cellParaIndex와 cellPath),
// 2026-11-19 지휘 결정 Q4(모양과 정규식, 이 파일에 둠). 설계 05와 API 04 반영은 merge 뒤 지휘가 합니다.
//
// 모양: `s{구역}.p{문단}` 뒤에 바깥 표부터 가장 안쪽 칸까지 `.t{표 컨트롤}.c{칸}.p{칸 안 문단}`을 1~8번.
// 예: `s0.p3.t0.c12.p0.t0.c2.p0`. 숫자는 앞자리 0 없이 적어 같은 칸이 늘 같은 글자가 되게 합니다.
//
// 2026-11-26 사용자 결정(안 A, 칸 안의 글자 위치까지 고르기): 가장 안쪽 칸 문단 뒤에 선택적으로 `.o{글자 위치}`를
// 붙입니다. 예: `s0.p0.t2.c5.p1.o4`. 위치가 있으면 그 문단의 그 글자 자리(값 칸은 입력칸을 만들 자리, 체크는 그
// 자리의 체크 표기 하나), 없으면 지금처럼 그 문단 전체입니다. 위치는 rhwp hitTest가 주는 글자 위치입니다(단위는 구현 때 확인).
// 이전 문장: "모양: `s{구역}.p{문단}` 뒤에 … 1~8번."까지만 있었습니다.

const n4 = '(?:0|[1-9]\\d{0,3})';
const n5 = '(?:0|[1-9]\\d{0,4})';
const n6 = '(?:0|[1-9]\\d{0,5})';

/** 칸 경로 정규식. 길이는 이 모양으로 181자를 넘지 않습니다(글자 위치 포함, 이전 173자). */
export const FIELD_REF_PATTERN = new RegExp(
  `^s${n4}\\.p${n6}(?:\\.t${n4}\\.c${n5}\\.p${n5}){1,8}(?:\\.o${n6})?$`,
);

export interface FieldRefCell {
  /** 바깥 문단(또는 바깥 칸의 문단) 안의 표 컨트롤 번호 */
  controlIndex: number;
  /** 표 안의 칸 번호 */
  cellIndex: number;
  /** 칸 안의 문단 번호 */
  cellParaIndex: number;
}

export interface FieldRefParts {
  sectionIndex: number;
  paragraphIndex: number;
  /** 바깥 표부터 가장 안쪽 칸까지. 하나 이상 */
  cells: readonly FieldRefCell[];
  /** 가장 안쪽 칸 문단 안의 글자 위치. 없으면 그 문단 전체입니다(2026-11-26 안 A). */
  charOffset?: number;
}

/** 서버가 받는 칸 경로인지 봅니다(C11의 `field_ref_invalid`). */
export function isFieldRef(value: string): boolean {
  return FIELD_REF_PATTERN.test(value);
}

/** 문서 엔진이 준 위치로 칸 경로 글자를 만듭니다. 받을 수 없는 값이면 RangeError를 던집니다. */
export function formatFieldRef(parts: FieldRefParts): string {
  const cells = parts.cells
    .map((cell) => `.t${cell.controlIndex}.c${cell.cellIndex}.p${cell.cellParaIndex}`)
    .join('');
  const offset = parts.charOffset === undefined ? '' : `.o${parts.charOffset}`;
  const value = `s${parts.sectionIndex}.p${parts.paragraphIndex}${cells}${offset}`;
  if (!isFieldRef(value)) throw new RangeError('칸 경로로 적을 수 없는 위치입니다.');
  return value;
}

/** 칸 경로 글자를 위치로 나눕니다. 형식이 맞지 않으면 RangeError를 던집니다. */
export function parseFieldRef(fieldRef: string): FieldRefParts {
  if (!isFieldRef(fieldRef)) throw new RangeError('칸 경로가 올바르지 않습니다.');
  const [base, offset] = fieldRef.split('.o');
  const [sectionIndex = 0, paragraphIndex = 0, ...path] = (base!.match(/\d+/g) ?? []).map(Number);
  const cells: FieldRefCell[] = [];
  for (let i = 0; i < path.length; i += 3) {
    cells.push({ controlIndex: path[i]!, cellIndex: path[i + 1]!, cellParaIndex: path[i + 2]! });
  }
  return offset === undefined
    ? { sectionIndex, paragraphIndex, cells }
    : { sectionIndex, paragraphIndex, cells, charOffset: Number(offset) };
}
