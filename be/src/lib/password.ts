// 비밀번호 보관(인증·권한 설계 2절, 제안). 두 겹입니다.
// 1. 서버 비밀 키(pepper)로 비밀번호의 HMAC-SHA256 값을 만듭니다. 이 키는 DB에 두지 않습니다(BR-SE-08).
// 2. 그 값을 Argon2id로 해시해 password_hash에 둡니다. 수치는 OWASP 최소 권장(19MiB, 2회, 병렬 1)이고,
//    Arm 서버 측정은 개발 환경 단계의 일입니다(인증·권한 설계 14절). 2026-11-12 사용자 결정: @node-rs/argon2.
import { createHmac } from 'node:crypto';
import { hash, verify, type Options } from '@node-rs/argon2';

// Algorithm.Argon2id(값 2). 패키지가 const enum으로 내보내 verbatimModuleSyntax에서는 값으로 읽을 수 없습니다.
// 해시 앞머리가 $argon2id$인지 test/password-names.test.ts가 확인합니다.
const ARGON2ID = 2 as NonNullable<Options['algorithm']>;

const OPTIONS: Options = {
  algorithm: ARGON2ID,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

const MIN_PEPPER_LENGTH = 32;

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  /** 해시 모양이 아니면 틀림으로 봅니다. */
  verify(passwordHash: string, password: string): Promise<boolean>;
  /** 없는 이름에도 같은 시간이 걸리게 하는 가짜 확인. 언제나 틀림입니다(인증·권한 설계 2절의 실패 안내). */
  verifyDummy(password: string): Promise<boolean>;
}

export function createPasswordHasher(pepper: string): PasswordHasher {
  if (pepper.length < MIN_PEPPER_LENGTH) {
    throw new Error(`PASSWORD_PEPPER는 ${MIN_PEPPER_LENGTH}자 이상이어야 합니다.`);
  }
  // @node-rs/argon2의 verify는 UTF-8 글자만 받으므로 HMAC 값을 base64 글자로 넘깁니다.
  const peppered = (password: string): string =>
    createHmac('sha256', pepper).update(password, 'utf8').digest('base64');

  // 가짜 확인에 쓸 해시. 아무도 모르는 값으로 만들 때 미리 만듭니다. 첫 "없는 이름" 로그인만 느려지는
  // 시간 차이를 없애기 위해서입니다(검토 R9). 실패하면 처음 쓸 때 다시 만듭니다.
  let dummy: Promise<string> | undefined;
  const dummyHash = (): Promise<string> => {
    dummy ??= hash(peppered(`dummy:${pepper}`), OPTIONS).catch((err: unknown) => {
      dummy = undefined;
      throw err;
    });
    return dummy;
  };
  dummyHash().catch(() => undefined);

  const check = async (passwordHash: string, password: string): Promise<boolean> => {
    if (!passwordHash.startsWith('$argon2')) return false;
    try {
      return await verify(passwordHash, peppered(password));
    } catch {
      return false;
    }
  };

  return {
    hash: (password) => hash(peppered(password), OPTIONS),
    verify: check,
    async verifyDummy(password) {
      await check(await dummyHash(), password);
      return false;
    },
  };
}
