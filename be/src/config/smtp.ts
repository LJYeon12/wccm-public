// SMTP 설정은 시작할 때 검사합니다(BR-OP-01). 운영 메일 서비스 연결은 묶음 7입니다.
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';
import { ConfigError } from './env.js';

const SmtpSchema = Type.Object({
  SMTP_HOST: Type.String({ pattern: '^[a-zA-Z0-9.-]+$' }),
  SMTP_PORT: Type.Integer({ minimum: 1, maximum: 65535 }),
  SMTP_TLS: Type.Union([Type.Literal('none'), Type.Literal('starttls'), Type.Literal('tls')]),
  SMTP_FROM: Type.String({ pattern: '^[^\\s<>@,;]+@[^\\s<>@,;]+$' }),
  SMTP_USER: Type.String(),
  SMTP_PASSWORD: Type.String(),
});

export type SmtpConfig = Static<typeof SmtpSchema>;

const localDefaults = {
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1025',
  SMTP_TLS: 'none',
  SMTP_FROM: 'wccm@example.test',
};

export function loadSmtpConfig(
  source: Record<string, string | undefined> = process.env,
): SmtpConfig {
  const production = source['NODE_ENV'] === 'production';
  const raw: Record<string, unknown> = {
    ...(production ? {} : localDefaults),
    SMTP_USER: '',
    SMTP_PASSWORD: '',
  };
  for (const key of Object.keys(SmtpSchema.properties)) {
    // 명시적으로 비운 설정은 기본값으로 감추지 않습니다. 인증 두 값만 빈 문자열을 허용합니다.
    if (source[key] !== undefined) raw[key] = source[key];
  }
  // 일반 형 변환은 소수 포트를 정수로 잘라낼 수 있어 숫자 문자열만 직접 바꿉니다.
  const port = raw['SMTP_PORT'];
  if (typeof port === 'string' && /^\d+$/.test(port)) raw['SMTP_PORT'] = Number(port);
  const value = raw;
  if (!Value.Check(SmtpSchema, value)) {
    const missing = Object.keys(SmtpSchema.properties).filter((key) => !(key in raw));
    const fields = [...missing, ...Value.Errors(SmtpSchema, value).map((e) => e.instancePath)];
    throw new ConfigError(`SMTP 설정값이 틀리거나 빠졌습니다: ${fields.join(', ')}`);
  }
  if (Boolean(value.SMTP_USER) !== Boolean(value.SMTP_PASSWORD))
    throw new ConfigError('SMTP_USER와 SMTP_PASSWORD를 함께 설정하십시오.');
  // 암호화 없는 연결은 개발용 Mailpit의 루프백 주소에서만 허용합니다.
  if (
    value.SMTP_TLS === 'none' &&
    (production || !['127.0.0.1', 'localhost'].includes(value.SMTP_HOST))
  )
    throw new ConfigError('SMTP_TLS: 외부 또는 운영 메일 연결에는 암호화가 필요합니다.');
  return value;
}
