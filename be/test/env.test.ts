import { describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ConfigError, loadEnv, trustProxyOption } from '../src/config/env.js';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  PASSWORD_PEPPER: 'x'.repeat(32),
  VERIFICATION_CODE_KEY: 'y'.repeat(32),
  RRN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  RRN_COMPARISON_KEY: randomBytes(32).toString('base64'),
};

const s3Settings = {
  STORAGE_MODE: 's3',
  S3_BUCKET: 'wccm-documents-test',
  AWS_REGION: 'ap-northeast-2',
  DOCUMENT_COPY_DIR: import.meta.dirname,
  AWS_ACCESS_KEY_ID: 'test-access-key',
  AWS_SECRET_ACCESS_KEY: 'test-secret-key',
};

describe('설정값 검사(BR-OP-01)', () => {
  it('빠진 값은 기본값으로 채우고 숫자는 숫자로 바꾼다', () => {
    const env = loadEnv({ ...valid, PORT: '8080' });
    expect(env.PORT).toBe(8080);
    expect(env.NODE_ENV).toBe('development');
    expect(env.TRUST_PROXY).toBe('');
  });

  it('DB 주소가 없으면 켜지 않는다', () => {
    expect(() => loadEnv({})).toThrow(ConfigError);
  });

  it('PDF 글꼴 폴더에 fonts.css가 없으면 설정 오류로 켜지 않는다', () => {
    expect(() => loadEnv({ ...valid, PDF_FONT_DIR: join(import.meta.dirname, 'helpers') })).toThrow(
      new ConfigError('설정값이 틀리거나 빠졌습니다: /PDF_FONT_DIR'),
    );
  });

  it('틀린 값은 이름만 알리고 값은 적지 않는다', () => {
    const secretUrl = 'mysql://user:very-secret@host/db';
    let message = '';
    try {
      loadEnv({ DATABASE_URL: secretUrl, PORT: 'abc' });
    } catch (e) {
      message = e instanceof Error ? e.message : '';
    }
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('PORT');
    expect(message).not.toContain('very-secret');
  });

  it('운영에서는 APP_ORIGIN과 MIN_APP_VERSION을 반드시 넣어야 한다(검토 R6)', () => {
    let message = '';
    try {
      loadEnv({ ...valid, NODE_ENV: 'production' });
    } catch (e) {
      message = e instanceof Error ? e.message : '';
    }
    expect(message).toContain('APP_ORIGIN');
    expect(message).toContain('MIN_APP_VERSION');
    const env = loadEnv({
      ...valid,
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://wccm.example',
      MIN_APP_VERSION: '1.0.0',
      ...s3Settings,
    });
    expect(env.APP_ORIGIN).toBe('https://wccm.example');
    expect(env.STORAGE_MODE).toBe('s3');
  });

  it('비밀번호 키(PASSWORD_PEPPER)가 없거나 32자보다 짧으면 켜지 않고 값을 적지 않는다', () => {
    expect(() => loadEnv({ DATABASE_URL: valid.DATABASE_URL })).toThrow(/PASSWORD_PEPPER/);
    let message = '';
    try {
      loadEnv({ ...valid, PASSWORD_PEPPER: 'short-secret-value' });
    } catch (e) {
      message = e instanceof Error ? e.message : '';
    }
    expect(message).toContain('PASSWORD_PEPPER');
    expect(message).not.toContain('short-secret-value');
  });

  it('인증번호 키(VERIFICATION_CODE_KEY)가 없거나 32자보다 짧으면 켜지 않고 값을 적지 않는다', () => {
    expect(() =>
      loadEnv({ DATABASE_URL: valid.DATABASE_URL, PASSWORD_PEPPER: valid.PASSWORD_PEPPER }),
    ).toThrow(/VERIFICATION_CODE_KEY/);
    let message = '';
    try {
      loadEnv({ ...valid, VERIFICATION_CODE_KEY: 'short-code-key' });
    } catch (e) {
      message = e instanceof Error ? e.message : '';
    }
    expect(message).toContain('VERIFICATION_CODE_KEY');
    expect(message).not.toContain('short-code-key');
  });

  it('개발에서는 로컬 저장소와 기본 폴더를 사용합니다', () => {
    expect(loadEnv(valid)).toMatchObject({
      STORAGE_MODE: 'local',
      LOCAL_STORAGE_DIR: '.local-storage',
    });
    expect(loadEnv({ ...valid, LOCAL_STORAGE_DIR: 'store' }).LOCAL_STORAGE_DIR).toBe('store');
  });

  it('운영에서 로컬 저장소를 거절하고 설정 경로를 노출하지 않습니다', () => {
    expect(() =>
      loadEnv({
        ...valid,
        NODE_ENV: 'production',
        STORAGE_MODE: 'local',
        APP_ORIGIN: 'https://wccm.example',
        MIN_APP_VERSION: '1.0.0',
        LOCAL_STORAGE_DIR: 'secret-local-path',
      }),
    ).toThrow(/^설정값이 틀리거나 빠졌습니다: \/STORAGE_MODE$/);
  });

  it('운영에서 저장소 모드를 생략하면 기동을 거절합니다', () => {
    expect(() =>
      loadEnv({
        ...valid,
        NODE_ENV: 'production',
        APP_ORIGIN: 'https://wccm.example',
        MIN_APP_VERSION: '1.0.0',
      }),
    ).toThrow(/^설정값이 틀리거나 빠졌습니다: \/STORAGE_MODE$/);
  });

  it('연결되지 않은 저장소 이름을 거절합니다', () => {
    expect(() => loadEnv({ ...valid, STORAGE_MODE: 'oci' })).toThrow(/STORAGE_MODE/);
  });

  it('알 수 없는 NODE_ENV는 거절한다', () => {
    expect(() => loadEnv({ ...valid, NODE_ENV: 'staging' })).toThrow(ConfigError);
  });
});

describe('S3 저장소 설정(운영 준비 9.4, BR-OP-01)', () => {
  const s3 = {
    ...valid,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://wccm.example',
    MIN_APP_VERSION: '1.0.0',
    ...s3Settings,
  };

  it('로컬 모드에서는 S3 설정을 읽지 않습니다', () => {
    expect(loadEnv({ ...valid, AWS_REGION: 'invalid' }).STORAGE_MODE).toBe('local');
  });

  it('운영에서 S3와 별도 디스크 사본 경로를 사용합니다', () => {
    expect(loadEnv(s3)).toMatchObject({
      STORAGE_MODE: 's3',
      S3_BUCKET: s3.S3_BUCKET,
      AWS_REGION: s3.AWS_REGION,
      DOCUMENT_COPY_DIR: s3.DOCUMENT_COPY_DIR,
    });
  });

  it.each([
    'S3_BUCKET',
    'AWS_REGION',
    'DOCUMENT_COPY_DIR',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
  ] as const)('S3 모드에서 %s 값이 없으면 기동을 거절합니다', (key) => {
    expect(() => loadEnv({ ...s3, [key]: '' })).toThrow(
      new ConfigError('설정값이 틀리거나 빠졌습니다: /' + key),
    );
  });

  it('디스크 사본 경로가 준비되지 않으면 기동을 거절합니다', () => {
    expect(() =>
      loadEnv({ ...s3, DOCUMENT_COPY_DIR: join(import.meta.dirname, randomUUID()) }),
    ).toThrow(new ConfigError('설정값이 틀리거나 빠졌습니다: /DOCUMENT_COPY_DIR'));
  });

  it('S3의 잘못된 리전과 상대 사본 경로는 설정 이름만 알립니다', () => {
    expect(() =>
      loadEnv({ ...s3, AWS_REGION: 'private.example', DOCUMENT_COPY_DIR: 'relative-private-path' }),
    ).toThrow(new ConfigError('설정값이 틀리거나 빠졌습니다: /AWS_REGION, /DOCUMENT_COPY_DIR'));
  });
});

describe('신뢰 프록시 설정', () => {
  it('비우면 프록시를 믿지 않는다', () => {
    expect(trustProxyOption('')).toBe(false);
    expect(trustProxyOption(' , ')).toBe(false);
  });

  it('쉼표로 여럿을 받는다', () => {
    expect(trustProxyOption('127.0.0.1, 10.0.0.2')).toEqual(['127.0.0.1', '10.0.0.2']);
  });
});
