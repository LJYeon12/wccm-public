// 설정 읽기, listen, 종료 처리(BR-OP-01~03).
import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { SHUTDOWN_GRACE_MS } from './config/limits.js';
import { createPrisma } from './plugins/db.js';
import { loadSmtpConfig } from './config/smtp.js';
import { createSmtpMailer } from './lib/smtp-mailer.js';
import { ChromiumPdfRenderer } from './lib/chromium-pdf.js';
import { configuredStorage } from './lib/local-storage.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const mailer = createSmtpMailer(loadSmtpConfig());
  const prisma = createPrisma(env.DATABASE_URL);
  // 서버 PDF(C13). Chromium은 처음 PDF를 만들 때 켭니다.
  const pdfRenderer = new ChromiumPdfRenderer({ fontDir: env.PDF_FONT_DIR });
  const { closeStorage, ...storage } = configuredStorage(env);
  const app = await buildApp({ env, prisma, mailer, pdfRenderer, ...storage });
  app.addHook('onClose', async () => {
    closeStorage?.();
    await pdfRenderer.close();
  });

  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, '종료 시작');
    const timer = setTimeout(() => {
      app.log.error('종료 대기 시간 초과');
      process.exit(1);
    }, SHUTDOWN_GRACE_MS);
    timer.unref();
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  // 처리하지 못한 예외는 기록하고 끝냅니다. Docker 재시작 정책이 다시 켭니다(BR-OP-03).
  const crash = (err: unknown): void => {
    app.log.fatal({ err }, '처리하지 못한 예외');
    process.exit(1);
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);

  await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((err: unknown) => {
  // 로거가 생기기 전의 실패(설정 오류 등)입니다. 값은 적지 않고 이유만 적습니다.
  process.stderr.write(
    `서버를 켜지 못했습니다: ${err instanceof Error ? err.message : '알 수 없는 오류'}\n`,
  );
  process.exit(1);
});
