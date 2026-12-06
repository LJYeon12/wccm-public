// 민감값 공통 시험 도구(BR-TE-07). 응답, 오류, 충돌 응답, 저장 요청 기록의 결과, 로그를 같은 방법으로 봅니다.
// 시험 자료에는 실제 환자 자료를 쓰지 않습니다. 아래 값은 지어낸 가짜 값입니다.

export const FAKE_SENSITIVE = {
  rrn: '900101-1234567',
  phone: '010-0000-0000',
  password: '0000',
  token: 'fake-token-for-test',
} as const;

/** 응답이나 기록에 나오면 안 되는 필드 이름(N6, BR-SE-04~06). */
export const FORBIDDEN_KEYS = [
  'password',
  'currentPassword',
  'newPassword',
  'initialPassword',
  // 확인 칸도 이름으로 잡습니다(검토 R8).
  'passwordConfirm',
  'newPasswordConfirm',
  'initialPasswordConfirm',
  'rrnCipher',
  'rrnHash',
  'fileKey',
  'fileSha256',
  'sessionId',
  'file_key',
  'file_sha256',
  'session_id',
] as const;

/** 값 안 어디에든 금지 필드 이름이나 주어진 민감값 글자가 있으면 그 위치를 돌려줍니다. */
export function findSensitive(value: unknown, secrets: readonly string[] = []): string[] {
  const found: string[] = [];
  const walk = (v: unknown, path: string): void => {
    if (typeof v === 'string') {
      for (const s of secrets) if (s.length > 0 && v.includes(s)) found.push(`${path} (값)`);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    if (v !== null && typeof v === 'object') {
      for (const [k, child] of Object.entries(v)) {
        if ((FORBIDDEN_KEYS as readonly string[]).includes(k)) found.push(`${path}.${k} (이름)`);
        walk(child, `${path}.${k}`);
      }
    }
  };
  walk(value, '$');
  return found;
}

/** 글 한 덩어리(로그 등)에 민감값 글자가 있는지 봅니다. */
export function findSecretsInText(text: string, secrets: readonly string[]): string[] {
  return secrets.filter((s) => s.length > 0 && text.includes(s));
}
