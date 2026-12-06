// 인증 메일 발송 어댑터(인증·권한 설계 10절, 기술 설계의 "감시, 알림, 메일").
// ROOT8.2.4.1에서 SMTP 전송기를 연결합니다. 개발은 Mailpit, 실제 Oracle 서비스 연결은 묶음 7입니다.
// 시험에서는 가짜 전송기도 주입할 수 있습니다(ROOT8.2.2).
// 메일은 트랜잭션 밖에서 보냅니다(BR-DI-06, BR-ER-06).
// - 인증번호: 요청 안에서 한 번만 보냅니다. 실패하면 다시 보내지 않습니다(sendNow).
// - 비밀번호 찾기 링크와 주소 변경 알림: 응답 뒤에 보내고, 일시 오류이면 1분, 5분 뒤 최대 두 번 다시 보냅니다.
//   다시 보내기 전에 아직 보낼 일인지 확인합니다(later, BR-ER-08).
// 서버 기록에는 받는 주소와 본문을 남기지 않습니다(BR-SE-06). 인증번호와 링크 값이 본문에 있기 때문입니다.
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';

export type MailKind = 'verification_code' | 'reset_link' | 'email_changed_notice';

export interface MailMessage {
  to: string;
  kind: MailKind;
  subject: string;
  text: string;
}

export interface Mailer {
  /** 실패하면 MailSendError를 던집니다. */
  send(message: MailMessage): Promise<void>;
}

/** 메일 서비스가 실패를 알림. transient이면 일시 오류라 다시 보내 볼 수 있습니다. */
export class MailSendError extends Error {
  override readonly name = 'MailSendError';

  constructor(
    message: string,
    readonly transient: boolean,
  ) {
    super(message);
  }
}

/** 메일 서비스 시간 한도(BR-ER-09, 제안). 수치는 개발 환경 단계에서 고칩니다. */
export const MAIL_TIMEOUT_MS = 10_000;
/** 링크와 알림을 다시 보내는 간격(감시, 알림, 메일의 "다시 시도하는 방법", BR-ER-08) */
export const MAIL_RETRY_DELAYS_MS: readonly number[] = [60_000, 300_000];

/** 시간 한도를 넘으면 일시 오류로 봅니다. 요청은 보냈지만 답이 없으므로 성공으로 단정하지 않습니다(BR-ER-10). */
export function withTimeout(mailer: Mailer, ms: number = MAIL_TIMEOUT_MS): Mailer {
  return {
    async send(message) {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new MailSendError('메일 서비스 시간 한도 초과', true));
        }, ms);
      });
      try {
        await Promise.race([mailer.send(message), timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * 메일 서비스가 정해지지 않았을 때 쓰는 어댑터. 언제나 다시 보내지 않는 실패입니다.
 * 운영 연결(Oracle Email Delivery)은 묶음 7에서 만듭니다.
 */
export const unconfiguredMailer: Mailer = {
  send: () => Promise.reject(new MailSendError('메일 발송 설정이 없습니다.', false)),
};

/** 응답 뒤에 보낼 메일. 보낼 일이 없으면(계정이 없거나 상한을 넘음) undefined를 돌려줍니다. */
export interface LaterMail {
  message: MailMessage;
  /** 다시 보내기 전에 부릅니다. false이면 그만둡니다(예: 링크를 이미 썼거나 바뀜). */
  stillValid?: () => Promise<boolean>;
}

/** 오류의 종류와 코드만 남깁니다. Prisma 오류 문구에는 주소 같은 인자 값이 들어 있습니다(BR-SE-06). */
function safeError(err: unknown): { type: string; errorCode?: string } {
  const e = err as { name?: unknown; code?: unknown };
  return {
    type: typeof e.name === 'string' ? e.name : 'Error',
    ...(typeof e.code === 'string' ? { errorCode: e.code } : {}),
  };
}

function asSendError(err: unknown): MailSendError {
  if (err instanceof MailSendError) return err;
  // 어댑터가 정하지 않은 오류(연결 끊김 등)는 일시 오류로 봅니다.
  return new MailSendError('메일 발송 오류', true);
}

/** 메일 발송과 응답 뒤 작업. 앱 하나에 하나 둡니다. */
export class MailOutbox {
  private readonly pending = new Set<Promise<void>>();
  private readonly abort = new AbortController();

  constructor(
    private readonly mailer: Mailer,
    private readonly log: FastifyBaseLogger,
    private readonly retryDelaysMs: readonly number[] = MAIL_RETRY_DELAYS_MS,
  ) {}

  /** 요청 안에서 한 번 보냅니다. 실패는 기록하고 MailSendError로 던집니다. */
  async sendNow(message: MailMessage): Promise<void> {
    try {
      await this.mailer.send(message);
    } catch (err) {
      const e = asSendError(err);
      this.log.warn(
        { errorCode: 'MAIL_SEND_FAILED', kind: message.kind, transient: e.transient },
        '메일 발송 실패',
      );
      throw e;
    }
  }

  /**
   * 응답 뒤에 할 일을 맡깁니다. prepare는 DB 처리(링크 만들기 등)를 하고 보낼 메일을 돌려줍니다.
   * 일시 오류이면 정한 간격으로 다시 보냅니다. 실패는 기록만 하고 요청에는 알리지 않습니다.
   */
  later(prepare: () => Promise<LaterMail | undefined>): void {
    const task = this.runLater(prepare).finally(() => {
      this.pending.delete(task);
    });
    this.pending.add(task);
  }

  /** 맡긴 일이 모두 끝날 때까지 기다립니다(시험과 종료). */
  async drain(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  /** 서버를 끌 때: 기다리던 재시도를 그만두고 진행 중인 일이 끝나기를 기다립니다. */
  async close(): Promise<void> {
    this.abort.abort();
    await this.drain();
  }

  private async runLater(prepare: () => Promise<LaterMail | undefined>): Promise<void> {
    let job: LaterMail | undefined;
    try {
      job = await prepare();
    } catch (err) {
      this.log.error(safeError(err), '응답 뒤 메일 준비 실패');
      return;
    }
    if (!job) return;
    const { message } = job;
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.mailer.send(message);
        return;
      } catch (err) {
        const e = asSendError(err);
        const delay = this.retryDelaysMs[attempt - 1];
        const retry = e.transient && delay !== undefined && !this.abort.signal.aborted;
        this.log.warn(
          { errorCode: 'MAIL_SEND_FAILED', kind: message.kind, attempt, willRetry: retry },
          '메일 발송 실패',
        );
        if (!retry) return;
        try {
          await sleep(delay, undefined, { signal: this.abort.signal });
          if (job.stillValid && !(await job.stillValid())) return;
        } catch (waitErr) {
          if (!this.abort.signal.aborted)
            this.log.error(safeError(waitErr), '메일 재시도 확인 실패');
          return;
        }
      }
    }
  }
}
