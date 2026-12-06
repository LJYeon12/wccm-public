// 환자 입력 검사(서버와 화면 공용, FR-ST-08). 기대 결과: 환자·사건 API 4절 "입력 검사 (B5, B8)",
// "연락처 정리", "주민번호 검사"와 2026-11-08, 2026-11-14 사용자 결정. 2026-11-15 8.3.1 통합 검토 R4.
import { describe, expect, it } from 'vitest';
import {
  birthDateFromRrn,
  checkPhone,
  checkRrn,
  formatPhoneForDisplay,
  hasControlChars,
} from '../src/patient-input.js';

describe('checkRrn', () => {
  it('공백과 하이픈을 빼고 숫자 13자리를 돌려준다', () => {
    expect(checkRrn('800101-1234567')).toEqual({ ok: true, value: '8001011234567' });
    expect(checkRrn(' 800101 1234567 ')).toEqual({ ok: true, value: '8001011234567' });
  });

  it.each(['1', '2', '3', '4', '5', '6', '7', '8'])('세기 표시 %s를 받는다', (marker) => {
    expect(checkRrn(`000101${marker}123456`)).toEqual({
      ok: true,
      value: `000101${marker}123456`,
    });
  });

  it.each([
    ['', 'required'],
    [' - ', 'required'],
    ['80010112345', 'length'],
    ['800101123456a', 'length'],
    ['8001019123456', 'birth'],
    ['8001010123456', 'birth'],
    ['0002291123456', 'birth'],
    ['8013011234567', 'birth'],
    ['800101\u00001234567', 'invalid_char'],
  ])('%j는 %s로 거절한다', (raw, reason) => {
    expect(checkRrn(raw)).toEqual({ ok: false, reason });
  });

  it('윤일을 받고, 오늘 이후는 한국 날짜로 판단한다', () => {
    expect(checkRrn('000229-3123456').ok).toBe(true);
    expect(checkRrn('2611143123456', new Date('2026-11-13T15:00:00Z')).ok).toBe(true);
    expect(checkRrn('2611143123456', new Date('2026-11-13T14:59:59Z'))).toEqual({
      ok: false,
      reason: 'future',
    });
  });
});

describe('birthDateFromRrn', () => {
  it.each([
    ['800101-1234567', '1980-01-01'],
    [' 800101 2234567 ', '1980-01-01'],
    ['9512315234567', '1995-12-31'],
    ['990505-6234567', '1999-05-05'],
    ['000229-3123456', '2000-02-29'],
    ['0507084123456', '2005-07-08'],
    ['100304-7123456', '2010-03-04'],
    ['121122-8123456', '2012-11-22'],
  ])('%s에서 %s를 구한다', (rrn, expected) => {
    expect(birthDateFromRrn(rrn, new Date('2026-11-22T00:00:00Z'))).toBe(expected);
  });

  it('유효하지 않거나 한국 날짜로 미래인 주민번호는 null을 돌려준다', () => {
    expect(birthDateFromRrn('')).toBeNull();
    expect(birthDateFromRrn('800101-9234567')).toBeNull();
    expect(birthDateFromRrn('000229-1123456')).toBeNull();
    expect(birthDateFromRrn('2611143123456', new Date('2026-11-13T14:59:59Z'))).toBeNull();
    expect(birthDateFromRrn('2611143123456', new Date('2026-11-13T15:00:00Z'))).toBe('2026-11-14');
  });
});

describe('checkPhone', () => {
  it.each([
    ['+82', '010-1234-5678', '+821012345678'],
    ['+84', '091-234-5678', '+84912345678'],
    ['+86', '138-0012-3456', '+8613800123456'],
    ['+39', '02 36618 300', '+390236618300'],
  ])('%s %s를 %s로 정리한다', (phoneCountry, national, phone) => {
    expect(checkPhone(phoneCountry, national)).toEqual({ ok: true, phoneCountry, phone });
  });

  it.each([
    ['82', '01012345678'],
    ['+1234', '01012345678'],
    ['+999', '01012345678'],
  ])('국가번호 %s는 phoneCountry format이다', (phoneCountry, national) => {
    expect(checkPhone(phoneCountry, national)).toEqual({
      ok: false,
      field: 'phoneCountry',
      reason: 'format',
    });
  });

  // 2026-11-18 검토 R1: 나라에 속하지 않는 국가번호(+800, +882 등)도 옛 서버처럼 받습니다.
  it.each([
    ['+800', '12345678', '+80012345678'],
    ['+882', '34567890', '+88234567890'],
  ])('나라에 속하지 않는 국가번호 %s도 받는다', (phoneCountry, national, phone) => {
    expect(checkPhone(phoneCountry, national)).toEqual({ ok: true, phoneCountry, phone });
  });

  // 2026-11-18 검토 R2: 옛 서버처럼 전화번호 글자 검사를 국가번호 목록 확인보다 먼저 합니다.
  it('없는 국가번호와 허용하지 않는 글자가 함께 있으면 phoneNumber format이다', () => {
    expect(checkPhone('+999', 'a123')).toEqual({
      ok: false,
      field: 'phoneNumber',
      reason: 'format',
    });
  });

  it.each([
    ['()', '숫자 없음'],
    ['-', '숫자 없음'],
    ['1', '너무 짧음'],
    ['123', '너무 짧음'],
    ['a123456789', '허용하지 않는 글자'],
    ['+821012345678', '허용하지 않는 글자'],
    ['1'.repeat(17), '너무 긺'],
  ])('국가번호가 맞으면 전화번호 %j(%s)는 phoneNumber format이다', (national) => {
    expect(checkPhone('+82', national)).toEqual({
      ok: false,
      field: 'phoneNumber',
      reason: 'format',
    });
  });
});

describe('hasControlChars', () => {
  it('탭을 뺀 제어 문자를 찾는다', () => {
    expect(hasControlChars('가\t나')).toBe(false);
    expect(hasControlChars('가\n나')).toBe(true);
    expect(hasControlChars('가\u0085나')).toBe(true);
    expect(hasControlChars('가나')).toBe(false);
  });
});

// 화면 표시용 연락처 모양(2026-11-18 사용자 결정, lane e 검토 R5): 한국 번호는 국내 형식, 다른 나라는 국제 형식.
// 저장 형식(E.164)은 바꾸지 않고 화면에서만 씁니다.
describe('formatPhoneForDisplay', () => {
  it.each([
    ['+821027415583', '010-2741-5583'],
    ['+8221234567', '02-123-4567'],
    // 다른 나라 번호는 S20 보드 179·185행처럼 국가번호 뒤를 하이픈으로 잇습니다.
    ['+12025550123', '+1 202-555-0123'],
    ['+84912345678', '+84 912-345-678'],
    ['+80012345678', '+800 1234-5678'],
  ])('%s를 %s로 보인다', (stored, shown) => {
    expect(formatPhoneForDisplay(stored)).toBe(shown);
  });

  // 국가번호만 맞고 길이가 맞지 않으면 국가번호가 떨어져 나가지 않게 그대로 둡니다(검토 권장).
  it.each(['+999123', '', '+82123', '+829999999999999', '010-1234-5678', 'invalid'])(
    '해석하지 못하거나 가능한 번호가 아닌 %j는 받은 그대로 보인다',
    (stored) => {
      expect(formatPhoneForDisplay(stored)).toBe(stored);
    },
  );
});
