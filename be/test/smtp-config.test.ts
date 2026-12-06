import { describe, expect, it } from 'vitest';
import { loadSmtpConfig } from '../src/config/smtp.js';

describe('SMTP 설정(BR-OP-01)', () => {
  it('개발 기본값은 이 PC의 Mailpit과 시험용 발신 주소다', () => {
    expect(loadSmtpConfig({})).toMatchObject({
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: 1025,
      SMTP_TLS: 'none',
      SMTP_FROM: 'wccm@example.test',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
    });
  });

  it('주소와 포트, 암호화, 인증 정보를 설정으로 바꿀 수 있다', () => {
    expect(
      loadSmtpConfig({
        NODE_ENV: 'production',
        SMTP_HOST: 'smtp.example.test',
        SMTP_PORT: '465',
        SMTP_TLS: 'tls',
        SMTP_FROM: 'sender@example.test',
        SMTP_USER: 'test-user',
        SMTP_PASSWORD: 'test-only-password',
      }),
    ).toMatchObject({ SMTP_PORT: 465, SMTP_TLS: 'tls', SMTP_USER: 'test-user' });
  });

  it('운영에서는 개발 기본값을 쓰지 않고 필수 설정을 요구한다', () => {
    expect(() => loadSmtpConfig({ NODE_ENV: 'production' })).toThrow(/SMTP_HOST/);
  });

  it.each([
    { SMTP_PORT: 'abc' },
    { SMTP_PORT: '0' },
    { SMTP_PORT: '65536' },
    { SMTP_PORT: '1.5' },
    { SMTP_TLS: 'false' },
    { SMTP_FROM: 'not-an-address' },
    { SMTP_FROM: 'a@example.test,b@example.test' },
    { SMTP_HOST: 'smtp://host' },
    { SMTP_USER: 'test-user' },
    { SMTP_PASSWORD: 'test-only-secret' },
    { SMTP_HOST: 'external.example.test', SMTP_TLS: 'none' },
    {
      NODE_ENV: 'production',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1025',
      SMTP_TLS: 'none',
      SMTP_FROM: 'a@example.test',
    },
  ])('잘못된 설정을 거절하고 값은 오류에 넣지 않는다: %j', (source) => {
    let error: unknown;
    try {
      loadSmtpConfig(source);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain('test-only-secret');
    expect((error as Error).message).not.toContain('external.example.test');
  });
});
