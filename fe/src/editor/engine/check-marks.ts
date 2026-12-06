const checkPattern = /[□■☐☑]|\[(?:\p{White_Space}+|\p{White_Space}*V\p{White_Space}*)\]/gu;
export function isCheckMark(text: string): boolean {
  return text.match(checkPattern)?.[0] === text;
}

export function checkMarks(paragraph: string) {
  return Array.from(paragraph.matchAll(checkPattern), (match) => ({
    // rhwp는 UTF-16 코드 유닛 대신 유니코드 코드 포인트를 셉니다.
    offset: Array.from(paragraph.slice(0, match.index)).length,
    length: Array.from(match[0]).length,
    text: match[0],
  }));
}
