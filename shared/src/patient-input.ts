// 환자 입력 검사. 서버(B4, B5, B8)와 화면(S-22, S-23)이 같은 규칙으로 검사합니다(FR-ST-08).
// 근거: 환자·사건 API 4절 "입력 검사 (B5, B8)", "연락처 정리", "주민번호 검사", 2026-11-08 사용자 결정(하이픈과
// 공백은 서버가 뺌), 2026-11-14 사용자 결정(libphonenumber-js, 엄격한 번호 대역 검사로 막지 않음).
// 2026-11-15 be/src/modules/patients/input.ts에서 옮김(사용자 승인, 동작 유지).
// 2026-11-18 사용자 결정: 8.3.1 통합 검토 R4 고침을 함께 넣음. 국가번호는 맞는데 전화번호를 해석하지 못하면
// phoneCountry가 아니라 phoneNumber의 format입니다. 화면도 기본(min) 메타데이터 판을 그대로 씁니다.
import { parsePhoneNumberFromString } from 'libphonenumber-js';
// parsePhoneNumberFromString이 쓰는 것과 같은 기본(min) 메타데이터입니다.
import metadata from 'libphonenumber-js/min/metadata';

/** 탭을 뺀 제어 문자(C0, DEL, C1)가 있는지. 있으면 칸의 `invalid_char`입니다(API 03 2절, M1). */
export function hasControlChars(raw: string): boolean {
  return [...raw].some((char) => {
    const code = char.codePointAt(0)!;
    return (code < 32 && code !== 9) || (code >= 127 && code <= 159);
  });
}

export type RrnCheck =
  | { ok: true; value: string }
  | { ok: false; reason: 'invalid_char' | 'required' | 'length' | 'birth' | 'future' };

/**
 * 주민번호 검사. 공백과 하이픈을 뺀 숫자 13자리, 7번째 숫자로 읽은 생년월일이 실제 날짜이고 한국 날짜로
 * 오늘 이후가 아닌지 봅니다. 마지막 자리의 옛 검증 공식은 쓰지 않습니다(FS-01-02).
 */
export function checkRrn(raw: string, now = new Date()): RrnCheck {
  if (hasControlChars(raw)) return { ok: false, reason: 'invalid_char' };
  const value = raw.replace(/[\s-]/gu, '');
  if (!value) return { ok: false, reason: 'required' };
  if (!/^\d{13}$/.test(value)) return { ok: false, reason: 'length' };
  const marker = value[6]!;
  const century = '1256'.includes(marker) ? 1900 : '3478'.includes(marker) ? 2000 : 0;
  if (!century) return { ok: false, reason: 'birth' };
  const year = century + Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return { ok: false, reason: 'birth' };
  const today = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
  if (date.toISOString().slice(0, 10) > today) return { ok: false, reason: 'future' };
  return { ok: true, value };
}

/**
 * 주민번호에서 생년월일(`YYYY-MM-DD`)을 구합니다. `checkRrn`을 통과하지 못하면 `null`입니다.
 * 근거: 양식·문서 API C17·C23, Frontend 설계 04 8절, 2026-11-22 사용자 결정(BE·FE 공용).
 */
export function birthDateFromRrn(rrn: string, now = new Date()): string | null {
  const checked = checkRrn(rrn, now);
  if (!checked.ok) return null;
  const value = checked.value;
  const century = '1256'.includes(value.charAt(6)) ? '19' : '20';
  return `${century}${value.slice(0, 2)}-${value.slice(2, 4)}-${value.slice(4, 6)}`;
}

/**
 * libphonenumber-js가 아는 국가번호인지(앞의 + 없이). 나라에 속하지 않는 번호(+800, +882 등)는
 * `nonGeographic`에만 있어 함께 봅니다(2026-11-18 검토 R1. 나라 목록만 보면 옛 서버가 받던 입력을 거절합니다).
 */
function isKnownCallingCode(code: string): boolean {
  return (
    Object.hasOwn(metadata.country_calling_codes, code) ||
    Object.hasOwn(metadata.nonGeographic, code)
  );
}

export type PhoneCheck =
  | { ok: true; phoneCountry: string; phone: string }
  | { ok: false; field: 'phoneCountry' | 'phoneNumber'; reason: 'format' };

/**
 * 연락처 검사와 정리. 앞뒤 공백을 지우고 빈 값과 글자 수를 본 뒤의 값을 받습니다(그 검사는 부르는 쪽).
 * 숫자만 모아 국가 규칙대로 정리하고 + 를 붙인 번호(E.164)를 돌려줍니다. 15자리를 넘거나 가능한 길이가
 * 아니면 phoneNumber의 format입니다.
 */
export function checkPhone(phoneCountry: string, national: string): PhoneCheck {
  const badCountry = { ok: false, field: 'phoneCountry', reason: 'format' } as const;
  const badNumber = { ok: false, field: 'phoneNumber', reason: 'format' } as const;
  if (!/^\+\d{1,3}$/.test(phoneCountry)) return badCountry;
  // 옛 서버 순서대로 전화번호 글자를 국가번호 목록 확인보다 먼저 봅니다(2026-11-18 검토 R2).
  if (!/^[\d ()-]+$/.test(national)) return badNumber;
  if (!isKnownCallingCode(phoneCountry.slice(1))) return badCountry;
  const parsed = parsePhoneNumberFromString(phoneCountry + national.replace(/\D/g, ''));
  if (
    !parsed ||
    `+${parsed.countryCallingCode}` !== phoneCountry ||
    !parsed.isPossible() ||
    parsed.number.length > 16
  )
    return badNumber;
  return { ok: true, phoneCountry, phone: parsed.number };
}

/**
 * 화면에 보일 연락처 모양. 한국(+82) 번호는 국내 형식(010-2741-5583), 다른 나라 번호는 국제 형식으로 보입니다.
 * 저장 형식(E.164)은 바꾸지 않습니다. 해석하지 못하면 받은 값을 그대로 돌려줍니다.
 * 근거: 2026-11-18 사용자 결정(lane e 검토 R5, S20 보드 177-187행, S21 보드 109행).
 */
export function formatPhoneForDisplay(stored: string): string {
  const parsed = stored.startsWith('+') ? parsePhoneNumberFromString(stored) : undefined;
  // 가능한 번호가 아니면 맞는 모양이 없어 국가번호가 떨어져 나갈 수 있으므로 그대로 둡니다(검토 권장).
  if (!parsed?.isPossible()) return stored;
  if (parsed.countryCallingCode === '82') {
    const national = parsed.formatNational();
    // 맞는 모양이 없으면 국가번호 없는 숫자만 나옵니다. 그때도 그대로 둡니다.
    return national === parsed.nationalNumber ? stored : national;
  }
  // 시안(S20 보드 179·185행)처럼 국가번호 뒤의 묶음은 하이픈으로 잇습니다.
  const [code, ...groups] = parsed.formatInternational().split(' ');
  return `${code} ${groups.join('-')}`;
}
