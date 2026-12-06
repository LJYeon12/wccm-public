// 이름 정리(인증·권한 설계 2절의 "로그인 이름 비교", 별도 검토 B5).
// 입력값과 저장값을 같은 방식으로 정리합니다. login_name에는 정리한 값을 저장하므로 중복 금지가 정리 후 값에 걸립니다.

/** 기본 이름(base_name): 유니코드 정규화(NFC)와 앞뒤 공백 제거. DB 검사는 1~50자입니다. */
export function normalizeBaseName(name: string): string {
  return name.normalize('NFC').trim();
}

/**
 * 로그인 이름 비교와 저장에 쓰는 값(login_throttles.name_key와 같음).
 * NFC, 전각 괄호를 반각으로, 앞뒤 공백 제거, 이름과 `(` 사이 공백 제거.
 */
export function loginNameKey(name: string): string {
  return name
    .normalize('NFC')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .trim()
    .replace(/\s+\(/g, '(');
}

/**
 * 동명이인 번호 붙이기(인증·권한 설계 2절). nameKey는 새 기본 이름의 loginNameKey입니다. taken은 로그인 이름이
 * nameKey이거나 `nameKey(`로 시작하는 다른 계정입니다(저장소의 namesLike).
 * - 같은 기본 이름이 없고 번호 없는 이름이 비어 있으면 번호 없이 만듭니다.
 * - 아니면 비어 있는 가장 작은 번호를 붙입니다. 이미 쓰인 로그인 이름은 건너뜁니다(이름 끝의 (숫자)를 막지 않음).
 */
export function pickLoginName(
  nameKey: string,
  taken: readonly { loginName: string; baseName: string }[],
): string {
  const used = new Set(taken.map((t) => t.loginName));
  const sameBase = taken.some((t) => loginNameKey(t.baseName) === nameKey);
  if (!sameBase && !used.has(nameKey)) return nameKey;
  for (let n = 1; ; n += 1) {
    const candidate = `${nameKey}(${n})`;
    if (!used.has(candidate)) return candidate;
  }
}
