// 서버 PDF 만들기(API 04 C13, C22, C27). PDF는 서버에서만 만듭니다(기술 설계 2026-11-04 사용자 선택).
// 동시 수와 기다리는 수, 시간 한도를 둡니다(API 04 570행, 2026-11-19 지휘 결정 Q3, Q5).
// - 기다릴 자리가 없으면 SERVER_BUSY입니다.
// - 시간 한도는 요청을 받은 때부터 셉니다. 기다린 시간도 들어가며, 기다리다 넘기면 대기열에서 빠집니다. 넘기면
//   CONVERT_FAILED(timeout, 다시 해 볼 수 있음)입니다. 화면이 60초 뒤 끊김으로 보는 것과 맞춥니다
//   (API 04 97행, 2026-11-20 지휘 결정 R2).
// - 요청한 쪽 연결이 끊기면 대기열에서 빼거나 렌더를 중단합니다(같은 결정).
// - 그 밖의 렌더 실패는 CONVERT_FAILED(render)입니다.
import { AppError } from './errors.js';

/** PDF 만들기 계약. 서버 설정은 Playwright Chromium 구현을 넣고, 시험은 같은 계약으로 대신합니다. */
export interface PdfRenderer {
  render(file: { path: string; format: 'hwp' | 'hwpx' }, signal: AbortSignal): Promise<Buffer>;
}

export interface PdfLimits {
  concurrency: number;
  queueMax: number;
  timeoutMs: number;
}

export interface PdfRequestOptions {
  /** 저장 문서 번호. 저장 문서가 아닌 PDF(C13)는 비웁니다(API 04 211행). */
  documentId?: string | null;
  /** 시간 한도를 세기 시작한 때(Date.now()). 없으면 지금입니다. */
  startedAt?: number;
  /** 요청한 쪽 연결이 끊기면 중단되는 신호 */
  signal?: AbortSignal;
}

export class PdfConversionError extends AppError {
  readonly failure: { documentId: string | null; reason: 'render' | 'timeout'; retryable: boolean };

  constructor(documentId: string | null, reason: 'render' | 'timeout') {
    const failure = { documentId, reason, retryable: reason === 'timeout' };
    super('CONVERT_FAILED', { failures: [failure] });
    this.failure = failure;
  }
}

interface Waiter {
  grant: () => void;
}

export class PdfQueue {
  private running = 0;
  private readonly waiting: Waiter[] = [];

  constructor(
    private readonly renderer: PdfRenderer | undefined,
    private readonly limits: PdfLimits,
  ) {}

  async render(
    file: { path: string; format: 'hwp' | 'hwpx' },
    options: PdfRequestOptions = {},
  ): Promise<Buffer> {
    const renderer = this.renderer;
    if (!renderer) throw new AppError('SERVER_BUSY');
    const documentId = options.documentId ?? null;
    const client = options.signal;
    client?.throwIfAborted();
    const deadline = (options.startedAt ?? Date.now()) + this.limits.timeoutMs;
    if (deadline <= Date.now()) throw new PdfConversionError(documentId, 'timeout');

    // 끝나는 경우 세 가지(시간 한도, 연결 끊김, 렌더 끝)를 한 곳에서 기다립니다.
    let timer: NodeJS.Timeout | undefined;
    let onClientAbort: (() => void) | undefined;
    const stopped = new Promise<'timeout' | 'client'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), Math.max(0, deadline - Date.now()));
      if (client) {
        onClientAbort = () => resolve('client');
        client.addEventListener('abort', onClientAbort, { once: true });
      }
    });
    const cleanup = () => {
      clearTimeout(timer);
      if (client && onClientAbort) client.removeEventListener('abort', onClientAbort);
    };

    try {
      const granted = await this.acquire(stopped);
      if (granted !== 'granted') throw this.stopError(granted, documentId);

      const controller = new AbortController();
      // 동기로 던지는 렌더러도 거절된 약속으로 바꿔, 아래에서 자리를 꼭 돌려줍니다(지휘 결정 R4).
      const work = Promise.resolve().then(() => renderer.render(file, controller.signal));
      // 자리는 실제 작업이 끝난 뒤에 돌려줍니다. 시간을 넘겨 먼저 답해도 Chromium이 일하는 동안 자리를 잡고 있습니다.
      work.then(
        () => this.release(),
        () => this.release(),
      );
      const result = await Promise.race([work, stopped]);
      if (result === 'timeout' || result === 'client') {
        controller.abort();
        throw this.stopError(result, documentId);
      }
      return result;
    } catch (error) {
      if (error instanceof AppError || client?.aborted) throw error;
      throw new PdfConversionError(documentId, 'render');
    } finally {
      cleanup();
    }
  }

  private stopError(reason: 'timeout' | 'client', documentId: string | null): Error {
    if (reason === 'timeout') return new PdfConversionError(documentId, 'timeout');
    // 연결이 끊겨 응답을 받을 곳이 없습니다. 어떤 오류든 전달되지 않습니다.
    return new Error('요청한 쪽 연결이 끊겨 PDF 만들기를 그만뒀습니다.');
  }

  /** 자리를 얻으면 'granted'. 기다리다 시간이 다 되거나 연결이 끊기면 대기열에서 빠지고 그 이유를 돌려줍니다. */
  private acquire(
    stopped: Promise<'timeout' | 'client'>,
  ): Promise<'granted' | 'timeout' | 'client'> {
    if (this.running < this.limits.concurrency) {
      this.running += 1;
      return Promise.resolve('granted');
    }
    if (this.waiting.length >= this.limits.queueMax) throw new AppError('SERVER_BUSY');
    // 자리는 release가 기다리는 요청에 바로 넘깁니다(running 수는 그대로).
    let waiter: Waiter | undefined;
    const granted = new Promise<'granted'>((resolve) => {
      waiter = { grant: () => resolve('granted') };
      this.waiting.push(waiter);
    });
    return Promise.race([granted, stopped]).then((result) => {
      if (result !== 'granted') {
        const index = waiter ? this.waiting.indexOf(waiter) : -1;
        if (index >= 0) this.waiting.splice(index, 1);
        // 같은 때에 자리를 넘겨받았으면(대기열에 없음) 그 자리를 다음 요청에 돌려줍니다.
        else this.release();
      }
      return result;
    });
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next.grant();
    else this.running -= 1;
  }
}
