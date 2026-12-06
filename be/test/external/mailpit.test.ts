// 실제 Mailpit과 PostgreSQL로 A9 → A10 → A11 → A12를 연결합니다.
// 시험이 만든 고유 주소만 조회하고 시험 메일만 지웁니다. 외부 수신자는 사용하지 않습니다.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../../src/app.js';
import { createPrisma, type PrismaClient } from '../../src/plugins/db.js';
import { loadSmtpConfig } from '../../src/config/smtp.js';
import { createSmtpMailer } from '../../src/lib/smtp-mailer.js';
import { testDatabaseUrl } from '../helpers/db.js';
import { appRequest, Fixtures, testEnv } from '../helpers/fixtures.js';
import { captureLogs } from '../helpers/log-capture.js';

const mailboxUrl = 'http://127.0.0.1:8025';
const messageIds: string[] = [];
const logs = captureLogs();
let app: AppInstance;
let prisma: PrismaClient;
let fx: Fixtures;

async function mailbox(path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(`${mailboxUrl}${path}`, { ...init, signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`Mailpit 응답 실패: ${res.status}`);
  if (init?.method === 'DELETE') return undefined;
  return res.json();
}

async function mailText(to: string, expectedCount: number): Promise<string[]> {
  let rows: { ID: string }[] = [];
  await expect
    .poll(
      async () => {
        const result = (await mailbox(
          `/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`,
        )) as {
          messages: { ID: string }[];
        };
        rows = result.messages;
        for (const row of rows) if (!messageIds.includes(row.ID)) messageIds.push(row.ID);
        return rows.length;
      },
      { timeout: 3000 },
    )
    .toBe(expectedCount);
  return Promise.all(
    rows.map(async (row) => {
      const detail = (await mailbox(`/api/v1/message/${row.ID}`)) as { Text: string };
      return detail.Text;
    }),
  );
}

beforeAll(async () => {
  // 사용자 .env의 SMTP 설정을 쓰지 않습니다. 항상 이 PC의 시험 Mailpit으로 보냅니다.
  await mailbox('/api/v1/info');
  prisma = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  app = await buildApp({
    env: testEnv('info'),
    prisma,
    logStream: logs.stream,
    mailer: createSmtpMailer(loadSmtpConfig({})),
    mailRetryDelaysMs: [5, 10],
  });
  await app.ready();
});

afterAll(async () => {
  await app?.close();
  await fx?.cleanup();
  await prisma?.$disconnect();
  if (messageIds.length)
    await mailbox('/api/v1/messages', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ IDs: messageIds }),
    });
});

it('실제 수신한 인증번호로 인증하고 재설정 링크를 받아 확인한다', async () => {
  const email = `smtp-${randomUUID()}@example.test`;
  const account = await fx.account({ role: 'admin', emailVerified: false });
  const session = await fx.session(account.id);
  const send = await app.inject(
    appRequest('POST', '/api/v1/me/recovery-email/code', {
      cookie: session.cookie,
      key: randomUUID(),
      payload: { email },
    }),
  );
  expect(send.statusCode).toBe(200);
  const [codeText] = await mailText(email, 1);
  const code = codeText?.match(/\b\d{6}\b/)?.[0];
  expect(code).toBeDefined();
  const verify = await app.inject(
    appRequest('POST', '/api/v1/me/recovery-email/verify', {
      cookie: session.cookie,
      key: randomUUID(),
      payload: { code },
    }),
  );
  expect(verify.statusCode).toBe(200);
  const reset = await app.inject(
    appRequest('POST', '/api/v1/password-resets', { payload: { email } }),
  );
  expect(reset.statusCode).toBe(202);
  await app.mail.drain();
  const texts = await mailText(email, 2);
  const token = texts.join('\n').match(/\/reset#([^\s]+)/)?.[1];
  expect(token).toBeDefined();
  const inspect = await app.inject(
    appRequest('POST', '/api/v1/password-resets/inspect', { payload: { token } }),
  );
  expect(inspect.statusCode).toBe(200);
  expect(inspect.json()).toMatchObject({ usable: true });
  for (const secret of [email, code!, token!]) expect(logs.text()).not.toContain(secret);
});
