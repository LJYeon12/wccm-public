// Fastify 앱을 만들고 플러그인과 모듈을 등록합니다. listen하지 않습니다(BR-ST 폴더 배치).
import { randomUUID } from 'node:crypto';
import { createPatientCrypto, type PatientCrypto } from './lib/patient-crypto.js';
import { patientRoutes } from './modules/patients/routes.js';
import { caseRoutes } from './modules/cases/routes.js';
import { documentRoutes, writtenDocumentRoutes } from './modules/documents/routes.js';
import { documentDownloadRoutes } from './modules/documents/download-routes.js';
import { formRoutes } from './modules/forms/routes.js';
import swagger from '@fastify/swagger';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyServerOptions,
  type RawReplyDefaultExpression,
  type RawRequestDefaultExpression,
  type RawServerDefault,
} from 'fastify';
import { ENV_DEFAULTS, trustProxyOption, type Env } from './config/env.js';
import {
  MAIL_RETRY_DELAYS_MS,
  MailOutbox,
  unconfiguredMailer,
  withTimeout,
  type Mailer,
} from './lib/mail.js';
import { createPasswordHasher, type PasswordHasher } from './lib/password.js';
import type { DocumentDiskCopy, DocumentStorage, ObjectStorage } from './lib/object-storage.js';
import { PdfQueue, type PdfRenderer } from './lib/pdf.js';
import { createAuthKit, type AuthKit } from './modules/accounts/auth-kit.js';
import { LoginIpLimiter } from './modules/accounts/ip-limit.js';
import { accountRoutes } from './modules/accounts/routes.js';
import { staffRoutes } from './modules/accounts/staff-routes.js';
import { healthRoutes } from './modules/health/routes.js';
import { requestRoutes } from './modules/requests/routes.js';
import { BODY_LIMITS } from './config/limits.js';
import type { PrismaClient } from './plugins/db.js';
import { errorHandler } from './plugins/error-handler.js';
import { loggerOptions } from './plugins/logger.js';
import { securityPlugin } from './plugins/security.js';
import { sessionPlugin } from './plugins/session.js';
import { schemaController } from './plugins/validation.js';

// 서비스와 저장소가 쓰는 DB 연결입니다. 라우트에서는 쓰지 않습니다(BR-ST-01, 린트로 막음).
// OpenAPI 명세를 뽑을 때는 DB 없이 만들어 이 값이 없습니다.
declare module 'fastify' {
  interface FastifyInstance {
    prisma: PrismaClient;
    /** 비밀번호 해시와 확인(인증·권한 설계 2절). 키는 메모리에만 둡니다(BR-SE-08). */
    passwords: PasswordHasher;
    /** 접속 주소별 로그인 실패 제한. 앱 프로세스 하나의 메모리에 둡니다(인증·권한 설계 4절). */
    loginIpLimiter: LoginIpLimiter;
    /** 인증 메일 발송과 응답 뒤 발송(lib/mail.ts) */
    mail: MailOutbox;
    /** 인증 메일과 계정 요청이 쓰는 비밀 키와 제한(modules/accounts/auth-kit.ts) */
    authKit: AuthKit;
    patientCrypto: PatientCrypto;
  }
}

export interface BuildAppOptions {
  /** PASSWORD_PEPPER, VERIFICATION_CODE_KEY는 DB와 함께 만들 때 반드시 넣습니다. OpenAPI 명세 뽑기에는 필요 없습니다. */
  env: Pick<Env, 'LOG_LEVEL' | 'TRUST_PROXY'> &
    Partial<
      Pick<
        Env,
        | 'APP_ORIGIN'
        | 'MIN_APP_VERSION'
        | 'PASSWORD_PEPPER'
        | 'VERIFICATION_CODE_KEY'
        | 'RRN_ENCRYPTION_KEY'
        | 'RRN_COMPARISON_KEY'
        | 'PDF_CONCURRENCY'
        | 'PDF_QUEUE_MAX'
        | 'PDF_TIMEOUT_MS'
        | 'DOCUMENT_EXPORT_MAX_DOCUMENTS'
        | 'DOCUMENT_EXPORT_TIMEOUT_MS'
      >
    >;
  /** 없으면 DB 없이 만듭니다(OpenAPI 명세 뽑기용). */
  prisma?: PrismaClient;
  /** 시험에서 로그를 받아 볼 때 씁니다. */
  logStream?: NodeJS.WritableStream;
  /** 메일 어댑터. server.ts가 SMTP를 연결합니다. 생략하면 발송 실패입니다(OpenAPI·시험용). */
  mailer?: Mailer;
  /** 공용 양식 파일의 객체 저장소 연결입니다. */
  formStorage?: ObjectStorage;
  documentStorage?: DocumentStorage;
  documentDiskCopy?: DocumentDiskCopy;
  /** C13, C22, C27의 PDF를 만드는 Chromium 연결입니다. 생략하면 변환은 SERVER_BUSY입니다. */
  pdfRenderer?: PdfRenderer;
  /** 링크와 알림 메일의 재시도 간격. 시험에서 짧게 둡니다. 기본은 1분, 5분입니다. */
  mailRetryDelaysMs?: readonly number[];
}

export type AppInstance = FastifyInstance<
  RawServerDefault,
  RawRequestDefaultExpression,
  RawReplyDefaultExpression,
  FastifyBaseLogger,
  TypeBoxTypeProvider
>;

export async function buildApp(options: BuildAppOptions): Promise<AppInstance> {
  const logger = loggerOptions(options.env.LOG_LEVEL, options.logStream);
  const serverOptions: FastifyServerOptions = {
    logger,
    // 문의 번호(X-Wccm-Trace-Id, API 2절). 서버가 UUID로 만들고, 클라이언트가 보낸 값은 믿지 않습니다.
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    bodyLimit: BODY_LIMITS.jsonBytes,
    trustProxy: trustProxyOption(options.env.TRUST_PROXY),
    // 요청 검사기. querystring과 params만 형을 바꿉니다(plugins/validation.ts, 7.4.2 검토 R3).
    schemaController: schemaController(),
  };
  const app = Fastify(serverOptions).withTypeProvider<TypeBoxTypeProvider>();

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'wccm API', version: '1.0.0' },
      servers: [{ url: '/' }],
    },
  });
  await app.register(securityPlugin);
  await app.register(errorHandler);

  if (options.prisma) {
    const prisma = options.prisma;
    app.decorate('prisma', prisma);
    const pepper = options.env.PASSWORD_PEPPER;
    if (!pepper) throw new Error('DB와 함께 만들 때는 PASSWORD_PEPPER가 필요합니다.');
    app.decorate('passwords', createPasswordHasher(pepper));
    app.decorate('loginIpLimiter', new LoginIpLimiter());
    const codeKey = options.env.VERIFICATION_CODE_KEY;
    if (!codeKey) throw new Error('DB와 함께 만들 때는 VERIFICATION_CODE_KEY가 필요합니다.');
    const encryptionKey = options.env.RRN_ENCRYPTION_KEY;
    const comparisonKey = options.env.RRN_COMPARISON_KEY;
    if (!encryptionKey || !comparisonKey)
      throw new Error('RRN_ENCRYPTION_KEY and RRN_COMPARISON_KEY are required');
    app.decorate('patientCrypto', createPatientCrypto(encryptionKey, comparisonKey));
    const appOrigin = options.env.APP_ORIGIN ?? ENV_DEFAULTS.APP_ORIGIN;
    app.decorate('authKit', createAuthKit({ codeKey, appOrigin }));
    const mail = new MailOutbox(
      withTimeout(options.mailer ?? unconfiguredMailer),
      app.log,
      options.mailRetryDelaysMs ?? MAIL_RETRY_DELAYS_MS,
    );
    app.decorate('mail', mail);
    // 시작 코드의 SMTP 연결을 생략한 호출자에게만 알립니다(검토 R9).
    if (!options.mailer) app.log.warn('메일 발송 설정이 없습니다. 인증 메일을 보내지 않습니다.');
    app.addHook('onClose', () => mail.close());
  }

  // 공통 검사: 앱 버전, CSRF, 세션 ①~③과 역할 ④(plugins/session.ts). /api/ 아래 경로에만 겁니다.
  await app.register(sessionPlugin, {
    appOrigin: options.env.APP_ORIGIN ?? ENV_DEFAULTS.APP_ORIGIN,
    minAppVersion: options.env.MIN_APP_VERSION ?? ENV_DEFAULTS.MIN_APP_VERSION,
  });

  // 서버 PDF의 동시 수, 기다리는 수, 시간 한도(API 04 570행, 2026-11-19 지휘 결정 Q3, Q5).
  const pdf = new PdfQueue(options.pdfRenderer, {
    concurrency: options.env.PDF_CONCURRENCY ?? Number(ENV_DEFAULTS.PDF_CONCURRENCY),
    queueMax: options.env.PDF_QUEUE_MAX ?? Number(ENV_DEFAULTS.PDF_QUEUE_MAX),
    timeoutMs: options.env.PDF_TIMEOUT_MS ?? Number(ENV_DEFAULTS.PDF_TIMEOUT_MS),
  });

  // 영역 모듈(modules/<영역>/routes.ts). 제품 경로는 모두 /api/v1/ 아래에 둡니다(공통 검사 범위).
  await app.register(
    (api, _opts, done) => {
      healthRoutes(api);
      accountRoutes(api);
      staffRoutes(api);
      requestRoutes(api);
      patientRoutes(api);
      caseRoutes(api);
      documentRoutes(api, options.formStorage);
      documentDownloadRoutes(api, options.documentStorage, pdf, {
        maxDocuments:
          options.env.DOCUMENT_EXPORT_MAX_DOCUMENTS ??
          Number(ENV_DEFAULTS.DOCUMENT_EXPORT_MAX_DOCUMENTS),
        timeoutMs:
          options.env.DOCUMENT_EXPORT_TIMEOUT_MS ?? Number(ENV_DEFAULTS.DOCUMENT_EXPORT_TIMEOUT_MS),
      });
      api.register((scope) =>
        writtenDocumentRoutes(
          scope.withTypeProvider<TypeBoxTypeProvider>(),
          options.documentStorage,
          options.documentDiskCopy,
        ),
      );
      api.register((scope) =>
        formRoutes(scope.withTypeProvider<TypeBoxTypeProvider>(), options.formStorage, pdf),
      );
      done();
    },
    { prefix: '/api/v1' },
  );

  return app;
}
