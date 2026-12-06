import { describe, expect, it } from 'vitest';
import { REDACT_PATHS, serializeError } from '../src/plugins/logger.js';

describe('로그 가림 목록(BR-SE-06)', () => {
  it('비밀번호 확인 칸도 가린다(8.2.1 검토 R6)', () => {
    for (const f of ['passwordConfirm', 'newPasswordConfirm']) {
      expect(REDACT_PATHS).toContain(f);
      expect(REDACT_PATHS).toContain(`*.*.${f}`);
    }
  });
});

describe('오류 기록 모양', () => {
  it('서버 오류는 문구와 스택을 남긴다', () => {
    const err = Object.assign(new Error('db down'), { code: 'P1001' });
    const out = serializeError(err);
    expect(out).toMatchObject({ type: 'Error', errorCode: 'P1001', message: 'db down' });
    expect(out.stack).toContain('db down');
    expect(out).not.toHaveProperty('code');
  });

  it('클라이언트 오류는 문구와 스택을 비운다', () => {
    const out = serializeError({
      name: 'FastifyError',
      code: 'FST_ERR_X',
      statusCode: 400,
      message: '입력값',
      stack: 's',
    });
    expect(out).toEqual({
      type: 'FastifyError',
      errorCode: 'FST_ERR_X',
      statusCode: 400,
      message: '',
      stack: '',
    });
  });

  it('모양이 낯선 값도 안전하게 바꾼다', () => {
    expect(serializeError({ code: 40001, statusCode: 503 })).toEqual({
      type: 'Error',
      errorCode: '40001',
      statusCode: 503,
      message: '',
      stack: '',
    });
    expect(serializeError({ code: { x: 1 }, message: 1 })).toEqual({
      type: 'Error',
      message: '',
      stack: '',
    });
  });
});
