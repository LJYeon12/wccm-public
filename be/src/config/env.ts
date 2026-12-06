// 시작할 때 설정값(환경 변수)을 스키마로 검사합니다. 틀리거나 빠지면 서버를 켜지 않습니다(BR-OP-01).
// 비밀값은 운영에서 Parameter Store로 받습니다(BR-SE-08). 여기에는 값의 모양만 둡니다.
import { constants, accessSync, lstatSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

const S3Settings = Type.Object({
  S3_BUCKET: Type.String({ pattern: '^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$' }),
  AWS_REGION: Type.String({ pattern: '^[a-z]{2}(?:-[a-z]+)+-[0-9]+$' }),
  DOCUMENT_COPY_DIR: Type.String({ minLength: 1 }),
  AWS_ACCESS_KEY_ID: Type.String({ pattern: '^\\S+$' }),
  AWS_SECRET_ACCESS_KEY: Type.String({ pattern: '^\\S+$' }),
});

const S3_REQUIRED = Object.keys(S3Settings.properties);

const EnvSchema = Type.Object({
  NODE_ENV: Type.Union([
    Type.Literal('development'),
    Type.Literal('test'),
    Type.Literal('production'),
  ]),
  HOST: Type.String({ minLength: 1 }),
  PORT: Type.Integer({ minimum: 1, maximum: 65535 }),
  DATABASE_URL: Type.String({ pattern: '^postgres(ql)?://' }),
  LOG_LEVEL: Type.Union([
    Type.Literal('fatal'),
    Type.Literal('error'),
    Type.Literal('warn'),
    Type.Literal('info'),
    Type.Literal('debug'),
    Type.Literal('trace'),
  ]),
  // Caddy가 넘긴 접속 IP를 믿을 프록시 주소. 쉼표로 여럿. 비우면 믿지 않습니다.
  TRUST_PROXY: Type.String(),
  // 서버 자신의 출처. 자료를 바꾸는 요청의 Origin과 비교합니다(CSRF 막기, 설치형 앱 구조와 배포 K10).
  APP_ORIGIN: Type.String({ pattern: '^https?://[^/]+$' }),
  // 최소 지원 앱 버전(주.부.수). 낮으면 APP_UPDATE_REQUIRED(설치형 앱 구조와 배포의 버전과 호환 규칙).
  MIN_APP_VERSION: Type.String({ pattern: '^\\d+\\.\\d+\\.\\d+$' }),
  // 비밀번호 HMAC 키(pepper, 인증·권한 설계 2절). 운영은 Vault에서 받고, 개발은 be/.env에 이 PC 전용 값을 둡니다.
  // 기본값이 없어 빠지면 서버를 켜지 않습니다(BR-SE-08).
  PASSWORD_PEPPER: Type.String({ minLength: 32 }),
  // 복구 이메일 인증번호의 HMAC 키(인증·권한 설계 10절). 비밀번호 키와 따로 둡니다. 보관은 PASSWORD_PEPPER와 같습니다.
  VERIFICATION_CODE_KEY: Type.String({ minLength: 32 }),
  // 서로 다른 32바이트 난수의 표준 base64. 개발은 로컬 .env, 운영은 기존 Vault 정책을 따릅니다.
  RRN_ENCRYPTION_KEY: Type.String({ pattern: '^[A-Za-z0-9+/]{43}=$' }),
  RRN_COMPARISON_KEY: Type.String({ pattern: '^[A-Za-z0-9+/]{43}=$' }),
  STORAGE_MODE: Type.Optional(Type.Union([Type.Literal('local'), Type.Literal('s3')])),
  ...Type.Partial(S3Settings).properties,
  LOCAL_STORAGE_DIR: Type.String({ minLength: 1 }),
  // 서버 PDF(C13, C22, C27). 기본은 API 04 570행의 제안(동시 2개, 문서마다 60초)과 2026-11-19 지휘 결정
  // Q3, Q5(기다릴 수 있는 수 4). 넘치면 SERVER_BUSY, 시간을 넘기면 CONVERT_FAILED(timeout)입니다.
  PDF_CONCURRENCY: Type.Integer({ minimum: 1, maximum: 16 }),
  PDF_QUEUE_MAX: Type.Integer({ minimum: 0, maximum: 64 }),
  PDF_TIMEOUT_MS: Type.Integer({ minimum: 100, maximum: 600_000 }),
  // PDF용 글꼴 폴더. 화면의 /fonts/와 같은 파일을 씁니다.
  PDF_FONT_DIR: Type.String(),
  // C27 사용자 결정(2026-11-21). 전체 시간에는 ZIP을 보내는 시간도 들어갑니다.
  DOCUMENT_EXPORT_MAX_DOCUMENTS: Type.Integer({ minimum: 2 }),
  DOCUMENT_EXPORT_TIMEOUT_MS: Type.Integer({ minimum: 1, maximum: 2_147_483_647 }),
});

export type Env = Static<typeof EnvSchema> &
  ({ STORAGE_MODE?: 'local' } | ({ STORAGE_MODE: 's3' } & Static<typeof S3Settings>));

export const ENV_DEFAULTS = {
  NODE_ENV: 'development',
  HOST: '127.0.0.1',
  PORT: '3000',
  LOG_LEVEL: 'info',
  TRUST_PROXY: '',
  // 개발 화면 서버(Vite)의 출처입니다. 운영에서는 https://<도메인>을 넣습니다.
  APP_ORIGIN: 'http://localhost:5173',
  MIN_APP_VERSION: '0.0.0',
  LOCAL_STORAGE_DIR: '.local-storage',
  PDF_CONCURRENCY: '2',
  PDF_QUEUE_MAX: '4',
  PDF_TIMEOUT_MS: '60000',
  PDF_FONT_DIR: fileURLToPath(new URL('../../../fe/public/fonts/', import.meta.url)),
  DOCUMENT_EXPORT_MAX_DOCUMENTS: '50',
  DOCUMENT_EXPORT_TIMEOUT_MS: '180000',
} as const;

/** 운영(NODE_ENV=production)에서 기본값 없이 반드시 넣어야 하는 설정 */
const PRODUCTION_REQUIRED = ['APP_ORIGIN', 'MIN_APP_VERSION', 'STORAGE_MODE'] as const;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

function hasPdfFontStylesheet(directory: string): boolean {
  const path = join(directory, 'fonts.css');
  try {
    accessSync(path, constants.R_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function hasWritableDirectory(path: string): boolean {
  if (!isAbsolute(path)) return false;
  try {
    accessSync(path, constants.W_OK | constants.X_OK);
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** 환경 변수를 읽어 검사합니다. 실패하면 어떤 이름이 틀렸는지만 알려 주고 값은 적지 않습니다. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const raw: Record<string, unknown> = { ...ENV_DEFAULTS };
  for (const key of Object.keys(EnvSchema.properties)) {
    if (source['STORAGE_MODE'] !== 's3' && S3_REQUIRED.includes(key)) continue;
    const value = source[key];
    if (value !== undefined && value !== '') raw[key] = value;
  }
  if (raw['NODE_ENV'] !== 'production') raw['STORAGE_MODE'] ??= 'local';
  const converted = Value.Convert(EnvSchema, raw);
  const valid = Value.Check(EnvSchema, converted);
  // 빠진 필수값의 오류는 위치가 비어 있어(instancePath ''), 빠진 이름을 따로 모읍니다.
  const missing = (EnvSchema.required ?? [])
    .filter((key) => converted === null || typeof converted !== 'object' || !(key in converted))
    .map((key) => `/${key}`);
  const names = valid
    ? []
    : [
        ...new Set([
          ...missing,
          ...Value.Errors(EnvSchema, converted)
            .map((e) => e.instancePath)
            .filter((p) => p !== ''),
        ]),
      ];
  // 운영에서는 개발용 기본값을 쓰지 않습니다. 빠뜨리면 앱 버전 검사가 꺼지거나 저장이 모두 막힙니다(8.1.2 검토 R6).
  if (raw['NODE_ENV'] === 'production') {
    if (raw['STORAGE_MODE'] === 'local') names.push('/STORAGE_MODE');
    for (const key of PRODUCTION_REQUIRED) {
      if (source[key] === undefined || source[key] === '') names.push(`/${key}`);
    }
  }
  if (raw['STORAGE_MODE'] === 's3') {
    for (const key of S3_REQUIRED) {
      if (!(key in raw)) names.push('/' + key);
    }
    const copyDir = raw['DOCUMENT_COPY_DIR'];
    if (typeof copyDir === 'string' && !hasWritableDirectory(copyDir)) {
      names.push('/DOCUMENT_COPY_DIR');
    }
  }
  if (valid && !hasPdfFontStylesheet(converted.PDF_FONT_DIR)) names.push('/PDF_FONT_DIR');
  if (!valid || names.length > 0) {
    throw new ConfigError(`설정값이 틀리거나 빠졌습니다: ${names.join(', ')}`);
  }
  // S3 모드에서 필수 값이 빠지거나 틀리면 위에서 거절합니다.
  return converted as Env;
}

/** TRUST_PROXY 값을 Fastify trustProxy 설정으로 바꿉니다. */
export function trustProxyOption(value: string): false | string[] {
  const list = value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return list.length === 0 ? false : list;
}
