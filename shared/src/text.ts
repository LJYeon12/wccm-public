// 서버와 화면이 같은 규칙으로 세는 글자 수(환자·사건 API 2절, Frontend 설계 04 8절, FR-ST-08).
// \r\n을 \n으로 바꾸고, 앞뒤 공백을 지우고, 코드 포인트로 셉니다(PostgreSQL char_length와 같음).
export function countChars(value: string): number {
  const normalized = value.replace(/\r\n/g, '\n').trim();
  return Array.from(normalized).length;
}
