// 비밀번호 보관과 로그인 이름 정리의 시험(ROOT8.2.1).
// 근거: 인증·권한 설계 2절의 "비밀번호 보관"(pepper HMAC 뒤 Argon2id)과 "로그인 입력"(이름 정리).
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPasswordHasher } from '../src/lib/password.js';
import { loginNameKey, normalizeBaseName } from '../src/modules/accounts/names.js';

const pepper = () => randomBytes(32).toString('base64url');

describe('비밀번호 보관', () => {
  it('Argon2id 해시를 만들고, 같은 키로만 맞다고 본다', async () => {
    const key = pepper();
    const a = createPasswordHasher(key);
    const hash = await a.hash('1234');
    expect(hash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(hash).not.toContain('1234');
    expect(await a.verify(hash, '1234')).toBe(true);
    expect(await a.verify(hash, '1235')).toBe(false);
    // 키가 다르면(DB만 유출된 경우) 맞추지 못합니다.
    expect(await createPasswordHasher(pepper()).verify(hash, '1234')).toBe(false);
  });

  it('같은 비밀번호도 해시가 매번 다르다(솔트)', async () => {
    const a = createPasswordHasher(pepper());
    expect(await a.hash('1234')).not.toBe(await a.hash('1234'));
  });

  it('없는 이름용 가짜 확인은 언제나 틀림이다', async () => {
    const a = createPasswordHasher(pepper());
    expect(await a.verifyDummy('1234')).toBe(false);
  });

  it('해시 모양이 아니면 틀림으로 본다', async () => {
    const a = createPasswordHasher(pepper());
    expect(await a.verify('hash', '1234')).toBe(false);
  });

  it('키가 32자보다 짧으면 만들지 않는다', () => {
    expect(() => createPasswordHasher('short')).toThrow();
  });
});

describe('로그인 이름 정리', () => {
  it('NFC, 앞뒤 공백, 전각 괄호, 이름과 괄호 사이 공백을 정리한다', () => {
    expect(loginNameKey('  홍길동 ')).toBe('홍길동');
    expect(loginNameKey('홍길동 （1）')).toBe('홍길동(1)');
    expect(loginNameKey('홍길동  (2)')).toBe('홍길동(2)');
    // 한글 자모를 나눈 모양(NFD)도 같은 이름입니다.
    expect(loginNameKey('홍길동'.normalize('NFD'))).toBe('홍길동');
  });

  it('기본 이름은 NFC와 앞뒤 공백만 정리한다', () => {
    expect(normalizeBaseName('  김 철수 ')).toBe('김 철수');
    expect(normalizeBaseName('철수'.normalize('NFD'))).toBe('철수');
  });
});
