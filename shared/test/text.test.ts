// 글자 수 세기(FR-TE-12). 기대 결과: 환자·사건 API 2절 "글자 수", Frontend 설계 04 8절.
import { describe, expect, it } from 'vitest';
import { countChars } from '../src/text.js';

describe('countChars', () => {
  it('한글은 한 글자씩 센다', () => {
    expect(countChars('홍길동')).toBe(3);
  });

  it('앞뒤 공백은 세지 않고 가운데 공백은 센다', () => {
    expect(countChars('  홍 길동  ')).toBe(4);
  });

  it('\\r\\n은 한 글자로 센다', () => {
    expect(countChars('가\r\n나')).toBe(3);
    expect(countChars('가\n나')).toBe(3);
  });

  it('이모지처럼 두 단위로 된 글자도 한 글자로 센다', () => {
    expect(countChars('😀')).toBe(1);
    expect('😀'.length).toBe(2);
  });

  it('비어 있으면 0이다', () => {
    expect(countChars('')).toBe(0);
    expect(countChars('   ')).toBe(0);
  });
});
