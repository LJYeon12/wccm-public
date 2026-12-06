// 저장 확인 정보(API 공통 규칙 7절)와 시각 모양(API 1절, BR-SY-11). 2026-11-12 사용자 결정 U-g.
import { Type } from 'typebox';
import { Value } from 'typebox/value';
import { describe, expect, it } from 'vitest';
import { formatKst, saveConfirmation, SaveConfirmation } from '../src/lib/save-info.js';

describe('한국 시간 시각(API 1절)', () => {
  it('한국 시간대를 붙여 초까지 보낸다', () => {
    expect(formatKst(new Date('2026-11-05T05:03:27.999Z'))).toBe('2026-11-05T14:03:27+09:00');
  });

  it('한국 시간으로 날짜가 넘어가는 시각도 맞게 바꾼다', () => {
    expect(formatKst(new Date('2026-12-31T15:00:00Z'))).toBe('2027-01-01T00:00:00+09:00');
  });
});

describe('저장 확인 정보(API 7절)', () => {
  it('행의 저장 기록 열로 id, version, savedAt, savedByName을 만든다', () => {
    const info = saveConfirmation({
      id: '0190a0b0-0000-7000-8000-000000000001',
      version: 3,
      lastSavedAt: new Date('2026-11-05T05:03:27Z'),
      lastSavedByName: '홍길동(1)',
    });
    expect(info).toEqual({
      id: '0190a0b0-0000-7000-8000-000000000001',
      version: 3,
      savedAt: '2026-11-05T14:03:27+09:00',
      savedByName: '홍길동(1)',
    });
    expect(Value.Check(SaveConfirmation, info)).toBe(true);
  });

  it('응답 스키마는 네 필드만 받는다(BR-ST-05)', () => {
    const extra = {
      id: '0190a0b0-0000-7000-8000-000000000001',
      version: 1,
      savedAt: '2026-11-05T14:03:27+09:00',
      savedByName: '가',
      rrn: 'x',
    };
    expect(Value.Check(SaveConfirmation, extra)).toBe(false);
    expect(Value.Check(Type.Object({ a: SaveConfirmation }), { a: extra })).toBe(false);
  });
});
