import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { buildApp } from '../src/app.js';
import { ConfigError, loadEnv } from '../src/config/env.js';
import { loadSmtpConfig } from '../src/config/smtp.js';
import { ChromiumPdfRenderer } from '../src/lib/chromium-pdf.js';
import { configuredStorage } from '../src/lib/local-storage.js';
import { createSmtpMailer } from '../src/lib/smtp-mailer.js';
import { createPool, createPrisma } from '../src/plugins/db.js';
import { SESSION_COOKIE } from '../src/plugins/session.js';
import { seedDemo, type DemoRequest, type DemoSession } from './demo-seed.js';
import {
  assertDemoEnvironment,
  demoDatabase,
  demoDatabaseUrl,
  DemoError,
  demoStoragePath,
  prepareDemoStorage,
} from './demo-target.js';

const webOrigin = 'http://localhost:5173';

async function demoConfig() {
  const file = new URL('../.env.demo', import.meta.url);
  const contents = await readFile(file, 'utf8').catch(() => {
    throw new DemoError('be/.env.demo 파일을 준비하세요.');
  });
  return parseEnv(contents.replace(/^\uFEFF/u, ''));
}

async function migrate(databaseUrl: string): Promise<void> {
  const prisma = fileURLToPath(import.meta.resolve('prisma/build/index.js'));
  const child = spawn(process.execPath, [prisma, 'migrate', 'deploy'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else reject(new DemoError('시연 DB에 이전 파일을 적용하지 못했습니다.'));
    });
  });
}

function demoRequest(base: string) {
  const cookies = new Map<DemoSession, string>();
  return async ({
    action,
    path,
    body,
    method = body ? 'POST' : 'GET',
    session = 'admin',
    status = 200,
    save,
  }: DemoRequest): Promise<unknown> => {
    const headers = new Headers({ 'X-Wccm-App-Version': '0.0.0' });
    if (method !== 'GET') {
      headers.set('Origin', webOrigin);
      headers.set('X-Wccm-Client', 'app');
    }
    if (save) headers.set('Idempotency-Key', randomUUID());
    const cookie = cookies.get(session);
    if (cookie) headers.set('Cookie', cookie);
    const data =
      body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body);
    if (typeof data === 'string') headers.set('Content-Type', 'application/json');
    const response = await fetch(`${base}/api/v1${path}`, {
      method,
      headers,
      ...(data === undefined ? {} : { body: data }),
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    }).catch(() => {
      throw new DemoError(`${action} 요청에 응답이 없습니다. 시연 DB의 저장 상태를 확인하세요.`);
    });
    const payload: unknown =
      response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (response.status !== status) {
      const error = (payload as { error?: { code?: unknown } } | undefined)?.error?.code;
      const code = typeof error === 'string' && /^[A-Z_]+$/u.test(error) ? ` ${error}` : '';
      throw new DemoError(`${action} 요청 실패 (HTTP ${response.status}${code}).`);
    }
    const nextCookie = response.headers
      .getSetCookie()
      .find((value) => value.startsWith(`${SESSION_COOKIE}=`))
      ?.split(';', 1)[0];
    if (nextCookie) cookies.set(session, nextCookie);
    return payload;
  };
}

async function waitForStop(): Promise<void> {
  await new Promise<void>((resolve) => {
    const stop = () => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      resolve();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
}

async function main(): Promise<void> {
  assertDemoEnvironment();
  const command = process.argv[2];
  if (command !== 'migrate' && command !== 'seed' && command !== 'serve') {
    throw new DemoError('시연 명령은 demo:migrate, demo:seed, demo:server 중에서 고르세요.');
  }
  const config = await demoConfig();
  const databaseUrl = demoDatabaseUrl(config['WCCM_DEMO_DATABASE_URL']);
  if (command === 'migrate') return migrate(databaseUrl);

  const seeding = command === 'seed';
  const password = config['WCCM_DEMO_PASSWORD'] ?? '';
  if (seeding && !/^\d{4}$/u.test(password))
    throw new DemoError('WCCM_DEMO_PASSWORD에 숫자 네 자리를 지정하세요.');
  const env = loadEnv({
    DATABASE_URL: databaseUrl,
    NODE_ENV: 'development',
    APP_ORIGIN: webOrigin,
    STORAGE_MODE: 'local',
    LOCAL_STORAGE_DIR: demoStoragePath,
    LOG_LEVEL: 'warn',
    PASSWORD_PEPPER: config['PASSWORD_PEPPER'],
    VERIFICATION_CODE_KEY: config['VERIFICATION_CODE_KEY'],
    RRN_ENCRYPTION_KEY: config['RRN_ENCRYPTION_KEY'],
    RRN_COMPARISON_KEY: config['RRN_COMPARISON_KEY'],
    PDF_FONT_DIR: config['PDF_FONT_DIR'],
  });
  const pool = createPool(env.DATABASE_URL);
  const prisma = createPrisma(env.DATABASE_URL, pool);
  try {
    await prisma.$connect();
    const {
      rows: [database],
    } = await pool.query<{ name: string }>('SELECT current_database() AS name');
    if (database?.name !== demoDatabase)
      throw new DemoError('연결한 DB 이름이 wccm_mvp_demo와 다릅니다.');
    if (!seeding) await prepareDemoStorage(false, demoStoragePath);

    let code: string | undefined;
    const mailer = seeding
      ? {
          send(message: { kind: string; text: string }) {
            if (message.kind === 'verification_code') code = /\b\d{6}\b/u.exec(message.text)?.[0];
            return Promise.resolve();
          },
        }
      : createSmtpMailer(loadSmtpConfig({}));
    const pdfRenderer = new ChromiumPdfRenderer({ fontDir: env.PDF_FONT_DIR });
    const app = await buildApp({ env, prisma, mailer, pdfRenderer, ...configuredStorage(env) });
    app.addHook('onClose', () => pdfRenderer.close());
    try {
      const base = await app
        .listen({ host: '127.0.0.1', port: seeding ? 0 : 3000 })
        .catch((error: unknown) => {
          if (error instanceof Error && 'code' in error && error.code === 'EADDRINUSE') {
            throw new DemoError('3000 포트를 쓰는 기존 서버를 끈 뒤 시연 API 서버를 다시 켜세요.');
          }
          throw error;
        });
      if (seeding) {
        const result = await seedDemo({
          request: demoRequest(base),
          readCode: () => code,
          password,
          reserveStorage: () => prepareDemoStorage(true, demoStoragePath),
        });
        process.stdout.write(`시연 자료 준비 완료 ${JSON.stringify(result)}\n`);
      } else {
        process.stdout.write(`시연 API 서버 ${base} · 화면 ${webOrigin}\n`);
        await waitForStop();
      }
    } finally {
      await app.close();
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // DB 연결 문자열과 API 실패 본문은 출력하지 않습니다.
  const message =
    error instanceof DemoError || error instanceof ConfigError
      ? error.message
      : '시연 설정, DB 연결 또는 파일을 확인하세요.';
  process.stderr.write(`시연 명령 실패. ${message}\n`);
  process.exitCode = 1;
});
