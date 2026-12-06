// 접속 주소별 로그인 실패 제한의 시간 창(인증·권한 설계 4절, 제안: 10분에 30회 넘으면 15분).
import { describe, expect, it } from 'vitest';
import { LoginIpLimiter } from '../src/modules/accounts/ip-limit.js';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('LoginIpLimiter', () => {
  it('10분 안에 30회까지는 막지 않고, 31회째에 15분 막는다', () => {
    const c = clock();
    const lim = new LoginIpLimiter(c.now);
    for (let i = 0; i < 30; i += 1) lim.recordFailure('1.1.1.1');
    expect(lim.blockedFor('1.1.1.1')).toBeUndefined();
    lim.recordFailure('1.1.1.1');
    expect(lim.blockedFor('1.1.1.1')).toBe(900);
    c.advance(15 * 60 * 1000);
    expect(lim.blockedFor('1.1.1.1')).toBeUndefined();
  });

  it('막힌 동안의 요청 수를 세고, 새 막힘이면 다시 1부터 센다(검토 R5)', () => {
    const c = clock();
    const lim = new LoginIpLimiter(c.now);
    expect(lim.noteBlocked('5.5.5.5')).toBe(0);
    for (let i = 0; i < 31; i += 1) lim.recordFailure('5.5.5.5');
    expect([lim.noteBlocked('5.5.5.5'), lim.noteBlocked('5.5.5.5')]).toEqual([1, 2]);
    c.advance(15 * 60 * 1000);
    expect(lim.noteBlocked('5.5.5.5')).toBe(0);
    for (let i = 0; i < 31; i += 1) lim.recordFailure('5.5.5.5');
    expect(lim.noteBlocked('5.5.5.5')).toBe(1);
  });

  it('10분이 지난 실패는 세지 않는다', () => {
    const c = clock();
    const lim = new LoginIpLimiter(c.now);
    for (let i = 0; i < 30; i += 1) lim.recordFailure('2.2.2.2');
    c.advance(10 * 60 * 1000 + 1);
    lim.recordFailure('2.2.2.2');
    expect(lim.blockedFor('2.2.2.2')).toBeUndefined();
  });

  it('주소마다 따로 센다', () => {
    const lim = new LoginIpLimiter();
    for (let i = 0; i < 31; i += 1) lim.recordFailure('3.3.3.3');
    expect(lim.blockedFor('3.3.3.3')).toBeGreaterThan(0);
    expect(lim.blockedFor('4.4.4.4')).toBeUndefined();
  });

  it('기록이 1만 개를 넘으면 오래된 주소부터 정리하되 막힌 주소는 먼저 남긴다', () => {
    const c = clock();
    const lim = new LoginIpLimiter(c.now);
    for (let i = 0; i < 31; i += 1) lim.recordFailure('9.9.9.9');
    c.advance(11 * 60 * 1000);
    for (let i = 0; i < 10_001; i += 1) lim.recordFailure(`10.0.${Math.floor(i / 256)}.${i % 256}`);
    expect(lim.blockedFor('9.9.9.9')).toBeGreaterThan(0);
  });
});
