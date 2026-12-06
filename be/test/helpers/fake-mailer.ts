// 시험용 가짜 메일 어댑터(2026-11-12 사용자 결정: 메일은 설치 없이 가짜 어댑터로 시험합니다).
// 보낸 메일을 메모리에 모으고, 정한 횟수만큼 실패를 흉내 냅니다(BR-TE-16).
import { MailSendError, type Mailer, type MailMessage } from '../../src/lib/mail.js';

export class FakeMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  /** 보내려고 한 모든 메일(실패 포함) */
  readonly attempts: MailMessage[] = [];
  private failures: { transient: boolean }[] = [];

  /** 다음 n번의 발송을 실패시킵니다. transient이면 일시 오류(다시 보낼 수 있음)입니다. */
  failNext(n: number, transient = true): void {
    for (let i = 0; i < n; i += 1) this.failures.push({ transient });
  }

  send(message: MailMessage): Promise<void> {
    this.attempts.push(message);
    const failure = this.failures.shift();
    if (failure) return Promise.reject(new MailSendError('가짜 발송 실패', failure.transient));
    this.sent.push(message);
    return Promise.resolve();
  }

  /** 받는 주소로 보낸 메일(오래된 것부터) */
  to(address: string): MailMessage[] {
    return this.sent.filter((m) => m.to === address);
  }

  clear(): void {
    this.sent.length = 0;
    this.attempts.length = 0;
    this.failures = [];
  }
}

/** 인증번호 메일에서 6자리 번호를 꺼냅니다. */
export function codeOf(message: MailMessage | undefined): string {
  const m = /\b(\d{6})\b/.exec(message?.text ?? '');
  if (!m?.[1]) throw new Error('인증번호 메일이 아닙니다.');
  return m[1];
}

/** 비밀번호 찾기 메일에서 링크 값(# 뒤)을 꺼냅니다. */
export function tokenOf(message: MailMessage | undefined): string {
  const m = /\/reset#([A-Za-z0-9_-]+)/.exec(message?.text ?? '');
  if (!m?.[1]) throw new Error('비밀번호 찾기 메일이 아닙니다.');
  return m[1];
}
