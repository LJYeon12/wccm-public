// 검색어 강조(부품과 화면 나누기 5절, FR-SE-06).
// - 이름: 띄어쓰기(\s)를 무시하고 일치하므로(환자·사건 API B3), 공백을 뺀 이름에서 찾은 범위를 원래 글자 위치로 되돌립니다.
//   대소문자는 서버 LIKE와 같이 구분합니다(H2).
// - 연락처 뒤 4자리: 숫자 4자리가 끝 4자리와 같으면 뒤 4숫자 범위(사이 기호 포함)를 강조합니다(S-20 시안).
// - 생년월일 6자리: 가린 주민번호 앞 6자리가 같으면 앞 6자리를 강조합니다(S-20 시안).
// HTML 문자열을 끼워 넣지 않고 글자를 나눠 그립니다(M2).

import { Fragment } from 'react';

export interface HighlightSegment {
  text: string;
  hit: boolean;
  /** 원래 글자에서 이 조각이 시작하는 위치(코드 포인트). 목록 키로 씁니다(FR-SY-08). */
  start: number;
}

const isSpace = (ch: string): boolean => /\s/.test(ch);

function buildSegments(chars: string[], isHit: (index: number) => boolean): HighlightSegment[] {
  const segments: HighlightSegment[] = [];
  chars.forEach((ch, i) => {
    const hit = isHit(i);
    const prev = segments[segments.length - 1];
    if (prev && prev.hit === hit) prev.text += ch;
    else segments.push({ text: ch, hit, start: i });
  });
  return segments;
}

/** 이름 강조 조각을 돌려줍니다. 맞지 않거나 검색어가 비면 null입니다. 글자는 코드 포인트 단위로 다룹니다. */
export function nameHighlightSegments(name: string, query: string): HighlightSegment[] | null {
  const key = Array.from(query.replace(/\s+/g, ''));
  if (key.length === 0) return null;

  const chars = Array.from(name);
  const positions: number[] = [];
  const compact: string[] = [];
  chars.forEach((ch, i) => {
    if (!isSpace(ch)) {
      positions.push(i);
      compact.push(ch);
    }
  });

  const at = compact.join('').indexOf(key.join(''));
  if (at < 0) return null;
  // indexOf는 UTF-16 단위 위치라, 코드 포인트 위치로 바꿉니다.
  const start = Array.from(compact.join('').slice(0, at)).length;
  const first = positions[start];
  const last = positions[start + key.length - 1];
  if (first === undefined || last === undefined) return null;

  return buildSegments(chars, (i) => i >= first && i <= last);
}

/** 연락처 끝 4자리 강조 조각을 돌려줍니다(S-20 시안 phoneHit). */
export function phoneHighlightSegments(phone: string, query: string): HighlightSegment[] | null {
  const key = query.replace(/[\s-]/gu, '');
  if (!/^\d{4}$/.test(key)) return null;

  const chars = Array.from(phone);
  const digitPositions: number[] = [];
  let digits = '';
  chars.forEach((ch, i) => {
    if (/^\d$/.test(ch)) {
      digitPositions.push(i);
      digits += ch;
    }
  });
  if (digits.length < 4 || digits.slice(-4) !== key) return null;

  const first = digitPositions[digitPositions.length - 4]!;
  const last = digitPositions[digitPositions.length - 1]!;
  return buildSegments(chars, (i) => i >= first && i <= last);
}

/** 가린 주민번호 앞 6자리(생년월일) 강조 조각을 돌려줍니다(S-20 시안). */
export function birthHighlightSegments(
  rrnMasked: string,
  query: string,
): HighlightSegment[] | null {
  const key = query.replace(/[\s-]/gu, '');
  if (!/^\d{6}$/.test(key)) return null;

  const chars = Array.from(rrnMasked);
  if (chars.slice(0, 6).join('') !== key) return null;
  return buildSegments(chars, (i) => i < 6);
}

export type HighlightMode = 'name' | 'phone_last4' | 'birth6';

export function Highlight({
  text,
  query,
  mode = 'name',
}: {
  text: string;
  query: string;
  mode?: HighlightMode;
}) {
  const segments =
    mode === 'phone_last4'
      ? phoneHighlightSegments(text, query)
      : mode === 'birth6'
        ? birthHighlightSegments(text, query)
        : nameHighlightSegments(text, query);
  if (!segments) return <>{text}</>;
  return (
    <>
      {segments.map((s) =>
        s.hit ? (
          <mark key={s.start} className="hit">
            {s.text}
          </mark>
        ) : (
          <Fragment key={s.start}>{s.text}</Fragment>
        ),
      )}
    </>
  );
}
