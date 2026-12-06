import { createTransport } from 'nodemailer';
import type { SmtpConfig } from '../config/smtp.js';
import { MAIL_TIMEOUT_MS, MailSendError, type Mailer } from './mail.js';

/** SMTP 원문에는 주소와 서버 응답이 들어 있으므로 오류 종류만 사용합니다(BR-SE-06). */
function transientFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return true;
  const e = error as { responseCode?: unknown; code?: unknown };
  if (typeof e.responseCode === 'number') return e.responseCode >= 400 && e.responseCode < 500;
  return !['EAUTH', 'ETLS', 'EENVELOPE', 'EMESSAGE', 'ENOTFOUND'].includes(String(e.code));
}

/** 전송만 담당합니다. 재시도와 업무 오류 응답은 기존 MailOutbox와 서비스에서 처리합니다. */
export function createSmtpMailer(config: SmtpConfig, timeoutMs = MAIL_TIMEOUT_MS): Mailer {
  return {
    async send(message) {
      // 발송마다 연결을 따로 만들어 시간 초과가 다른 발송을 끊지 않게 합니다.
      const transport = createTransport({
        host: config.SMTP_HOST,
        port: config.SMTP_PORT,
        secure: config.SMTP_TLS === 'tls',
        requireTLS: config.SMTP_TLS === 'starttls',
        ignoreTLS: config.SMTP_TLS === 'none',
        ...(config.SMTP_USER
          ? { auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD } }
          : {}),
        connectionTimeout: timeoutMs,
        greetingTimeout: timeoutMs,
        socketTimeout: timeoutMs,
        dnsTimeout: timeoutMs,
        logger: false,
        debug: false,
        transactionLog: false,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      const abort = new AbortController();
      // 연결 단계별 한도에 더해 전체 전송에도 한도를 둡니다(BR-ER-09).
      const timer = setTimeout(() => abort.abort(), timeoutMs);
      try {
        await transport.sendMail({
          from: { address: config.SMTP_FROM, name: '' },
          to: { address: message.to, name: '' },
          subject: message.subject,
          text: message.text,
          signal: abort.signal,
        });
      } catch (error) {
        throw new MailSendError(
          'SMTP 메일 발송 실패',
          abort.signal.aborted || transientFailure(error),
        );
      } finally {
        clearTimeout(timer);
        transport.close();
      }
    },
  };
}
