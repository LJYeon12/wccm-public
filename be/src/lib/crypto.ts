// 해시 도구. 세션 값은 DB에 SHA-256 해시만 둡니다(인증·권한 설계 3절의 세션 값).
import { createHash } from 'node:crypto';

/** 쿠키로 보낸 세션 값의 해시. sessions.token_hash와 비교합니다. */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
