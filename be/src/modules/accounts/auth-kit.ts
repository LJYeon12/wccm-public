// 인증번호와 비밀번호 찾기 링크의 도구(인증·권한 설계 10절).
// - 인증번호: 무작위 숫자 6자리. 서버 비밀 키로 만든 HMAC-SHA256(계정 번호 + 번호)만 둡니다. 키는 비밀번호 키와 따로
//   둡니다. 비교는 시간이 일정한 함수로 합니다.
// - 링크 값: 무작위 32바이트. SHA-256 해시만 둡니다(세션 값과 같음).
// - 접속 주소별 발송 상한(제안): 인증번호 1시간 20회, 링크 1시간 10회. 서버 메모리에 둡니다(4절의 IP 제한과 같음).
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { hashToken } from '../../lib/crypto.js';

const HOUR_MS = 60 * 60 * 1000;
const MIN_KEY_LENGTH = 32;
/** 기록이 한없이 늘지 않도록 이 수를 넘으면 오래된 주소부터 정리합니다. */
const MAX_TRACKED = 10_000;

/** 한 시간 창 안의 횟수를 세는 접속 주소별 상한. 앱 프로세스 하나의 메모리에 둡니다(BR-ST-08). */
export class IpHourlyLimit {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** 한 번 셉니다. 상한을 넘었으면 세지 않고 다시 할 수 있을 때까지 남은 초를 돌려줍니다. */
  take(ip: string): number | undefined {
    const wait = this.wait(ip);
    if (wait === undefined) this.record(ip);
    return wait;
  }

  /** 세지 않고 상한만 봅니다. 넘었으면 남은 초, 아니면 undefined입니다. */
  wait(ip: string): number | undefined {
    const t = this.now();
    const list = (this.hits.get(ip) ?? []).filter((at) => at > t - HOUR_MS);
    if (list.length < this.max) return undefined;
    const oldest = list[0] ?? t;
    return Math.max(1, Math.ceil((oldest + HOUR_MS - t) / 1000));
  }

  /** 한 번 셉니다(실제로 보낸 때만 세는 A9, 2026-11-14 8.2.2 검토 R5). */
  record(ip: string): void {
    const t = this.now();
    const list = (this.hits.get(ip) ?? []).filter((at) => at > t - HOUR_MS);
    list.push(t);
    this.hits.delete(ip);
    this.hits.set(ip, list);
    this.prune(t);
  }

  private prune(t: number): void {
    if (this.hits.size <= MAX_TRACKED) return;
    for (const [ip, list] of this.hits) {
      if (this.hits.size <= MAX_TRACKED) break;
      if (!list.some((at) => at > t - HOUR_MS)) this.hits.delete(ip);
    }
    for (const ip of this.hits.keys()) {
      if (this.hits.size <= MAX_TRACKED) break;
      this.hits.delete(ip);
    }
  }
}

export interface AuthKit {
  /** 새 인증번호(숫자 6자리) */
  newCode(): string;
  codeHash(accountId: string, code: string): Buffer;
  codeMatches(stored: Buffer, accountId: string, code: string): boolean;
  /** 새 링크 값과 그 해시 */
  newResetToken(): { token: string; hash: Buffer };
  /** 메일에 넣을 링크. https://<도메인>/reset#<링크 값>(설치형 앱 구조와 배포, 2026-11-09 사용자 결정) */
  resetLink(token: string): string;
  codeIpLimit: IpHourlyLimit;
  linkIpLimit: IpHourlyLimit;
}

export function createAuthKit(opts: { codeKey: string; appOrigin: string }): AuthKit {
  if (opts.codeKey.length < MIN_KEY_LENGTH) {
    throw new Error(`VERIFICATION_CODE_KEY는 ${MIN_KEY_LENGTH}자 이상이어야 합니다.`);
  }
  const codeHash = (accountId: string, code: string): Buffer =>
    createHmac('sha256', opts.codeKey).update(`${accountId}:${code}`, 'utf8').digest();
  return {
    newCode: () => String(randomInt(0, 1_000_000)).padStart(6, '0'),
    codeHash,
    codeMatches(stored, accountId, code) {
      const given = codeHash(accountId, code);
      return stored.length === given.length && timingSafeEqual(stored, given);
    },
    newResetToken() {
      const token = randomBytes(32).toString('base64url');
      return { token, hash: hashToken(token) };
    },
    resetLink: (token) => `${opts.appOrigin}/reset#${token}`,
    codeIpLimit: new IpHourlyLimit(20),
    linkIpLimit: new IpHourlyLimit(10),
  };
}
