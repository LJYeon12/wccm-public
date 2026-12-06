// 실제 TCP 연결로 SMTP 오류와 전체 시간 한도를 확인합니다(BR-ER-08~10, BR-SE-06).
import { createServer, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSmtpConfig } from '../../src/config/smtp.js';
import { createSmtpMailer } from '../../src/lib/smtp-mailer.js';
import { MailSendError, type MailMessage } from '../../src/lib/mail.js';

const message: MailMessage = {
  kind: 'verification_code',
  to: 'test-recipient@example.test',
  subject: '시험 메일',
  text: '시험용 본문',
};
const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function smtpServer(mode: number | 'hang' | 'hang-after-data' = 250) {
  const sockets = new Set<Socket>();
  const data: string[] = [];
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    if (mode === 'hang') return;
    socket.write('220 test.example.test ESMTP\r\n');
    let buffer = '';
    let body = false;
    socket.on('data', (chunk) => {
      buffer += chunk.toString();
      while (buffer.includes('\r\n')) {
        const at = buffer.indexOf('\r\n');
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        if (body) {
          if (line !== '.') {
            data.push(line);
            continue;
          }
          body = false;
          if (mode !== 'hang-after-data') socket.write('250 accepted\r\n');
        } else if (/^EHLO|^HELO/.test(line)) socket.write('250 test.example.test\r\n');
        else if (/^MAIL/.test(line) && typeof mode === 'number' && mode !== 250)
          socket.write(`${mode} test-recipient@example.test secret-response\r\n`);
        else if (/^STARTTLS/.test(line)) socket.write('502 TLS unavailable\r\n');
        else if (/^DATA/.test(line)) {
          body = true;
          socket.write('354 send data\r\n');
        } else if (/^QUIT/.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('시험 SMTP 포트 없음');
  return { port: addr.port, sockets, data };
}

describe('SMTP 전송기', () => {
  it('SMTP 서버가 수락한 메일만 성공하고 받는 주소와 본문을 전달한다', async () => {
    const server = await smtpServer();
    const mailer = createSmtpMailer(loadSmtpConfig({ SMTP_PORT: String(server.port) }));
    await expect(mailer.send(message)).resolves.toBeUndefined();
    expect(server.data.join('\n')).toContain('To: test-recipient@example.test');
  });

  it.each([421, 450, 550, 535])(
    '%i 응답은 안전한 실패로 바꾸고 일시 오류를 구분한다',
    async (code) => {
      const server = await smtpServer(code);
      const mailer = createSmtpMailer(loadSmtpConfig({ SMTP_PORT: String(server.port) }));
      const error: unknown = await mailer.send(message).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(MailSendError);
      expect((error as MailSendError).transient).toBe(code < 500);
      expect(String(error)).not.toContain(message.to);
      expect(String(error)).not.toContain('secret-response');
    },
  );

  it.each(['hang', 'hang-after-data'] as const)(
    '%s에서 전체 한도가 지나면 실패하고 연결도 닫는다',
    async (mode) => {
      const server = await smtpServer(mode);
      const mailer = createSmtpMailer(loadSmtpConfig({ SMTP_PORT: String(server.port) }), 150);
      await expect(mailer.send(message)).rejects.toMatchObject({
        name: 'MailSendError',
        transient: true,
      });
      await expect.poll(() => server.sockets.size).toBe(0);
    },
  );

  it('TLS가 필수인데 서버가 지원하지 않으면 평문 발송하지 않는다', async () => {
    const server = await smtpServer();
    const mailer = createSmtpMailer(
      loadSmtpConfig({ SMTP_PORT: String(server.port), SMTP_TLS: 'starttls' }),
    );
    await expect(mailer.send(message)).rejects.toBeInstanceOf(MailSendError);
    expect(server.data).toHaveLength(0);
  });
});
