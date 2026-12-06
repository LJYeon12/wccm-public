// 서버 PDF의 동시 수와 기다리는 수(API 04 570행, 2026-11-19 지휘 결정 Q3, Q5).
import { describe, expect, it } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { PdfQueue, type PdfRenderer } from '../src/lib/pdf.js';

function controlledRenderer() {
  const pending: { resolve: (pdf: Buffer) => void; reject: (error: Error) => void }[] = [];
  let started = 0;
  const renderer: PdfRenderer = {
    render: () =>
      new Promise<Buffer>((resolve, reject) => {
        started += 1;
        pending.push({ resolve, reject });
      }),
  };
  return { renderer, pending, started: () => started };
}

const file = { path: 'unused', format: 'hwp' as const };

describe('PdfQueue', () => {
  it('lets one request wait, rejects the next as busy, and hands the slot over in order', async () => {
    const { renderer, pending, started } = controlledRenderer();
    const queue = new PdfQueue(renderer, { concurrency: 1, queueMax: 1, timeoutMs: 10_000 });
    const first = queue.render(file);
    const second = queue.render(file);
    await expect(queue.render(file)).rejects.toMatchObject({ errorCode: 'SERVER_BUSY' });
    expect(started()).toBe(1);

    pending[0]!.resolve(Buffer.from('first'));
    expect((await first).toString()).toBe('first');
    await expect.poll(started).toBe(2);
    pending[1]!.reject(new Error('rhwp 실패'));
    await expect(second).rejects.toMatchObject({
      errorCode: 'CONVERT_FAILED',
      details: { failures: [{ documentId: null, reason: 'render', retryable: false }] },
    });

    // 자리가 모두 돌아왔으면 다시 바로 시작합니다.
    const third = queue.render(file, { documentId: 'doc-1' });
    await expect.poll(started).toBe(3);
    pending[2]!.resolve(Buffer.from('third'));
    expect((await third).toString()).toBe('third');
  });

  it('keeps the slot until a timed-out render actually stops', async () => {
    const { renderer, pending, started } = controlledRenderer();
    const queue = new PdfQueue(renderer, { concurrency: 1, queueMax: 0, timeoutMs: 20 });
    await expect(queue.render(file)).rejects.toMatchObject({
      errorCode: 'CONVERT_FAILED',
      details: { failures: [{ reason: 'timeout', retryable: true }] },
    });
    // 시간을 넘겨 답했지만 렌더가 아직 돌고 있어 자리가 없습니다.
    await expect(queue.render(file)).rejects.toBeInstanceOf(AppError);
    pending[0]!.reject(new Error('aborted'));
    // 렌더가 끝난 뒤 자리를 돌려주는 처리는 다음 차례에 돕니다.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const next = queue.render(file);
    await expect.poll(started).toBe(2);
    pending[1]!.resolve(Buffer.from('ok'));
    expect((await next).toString()).toBe('ok');
  });

  it('counts the limit from the start including the wait and leaves the queue on timeout (R2)', async () => {
    const { renderer, pending, started } = controlledRenderer();
    const queue = new PdfQueue(renderer, { concurrency: 1, queueMax: 1, timeoutMs: 60 });
    const first = queue.render(file).catch((error: unknown) => error);
    const waiting = queue.render(file);
    await expect(waiting).rejects.toMatchObject({
      errorCode: 'CONVERT_FAILED',
      details: { failures: [{ reason: 'timeout', retryable: true }] },
    });
    expect(started()).toBe(1);
    expect(await first).toMatchObject({ errorCode: 'CONVERT_FAILED' });
    // 시간을 넘긴 요청은 대기열에서 빠져서 다음 요청이 기다릴 수 있습니다(SERVER_BUSY가 아님).
    const next = queue.render(file);
    pending[0]!.resolve(Buffer.from('late'));
    await expect.poll(started).toBe(2);
    pending[1]!.resolve(Buffer.from('next'));
    expect((await next).toString()).toBe('next');
  });

  it('uses the given start time so time spent before the queue counts', async () => {
    const { renderer, started } = controlledRenderer();
    const queue = new PdfQueue(renderer, { concurrency: 1, queueMax: 0, timeoutMs: 10_000 });
    const at = Date.now();
    await expect(queue.render(file, { startedAt: at - 9_960 })).rejects.toMatchObject({
      errorCode: 'CONVERT_FAILED',
      details: { failures: [{ reason: 'timeout' }] },
    });
    expect(Date.now() - at).toBeLessThan(2_000);
    expect(started()).toBe(1);
  });

  it('drops a waiting request and aborts a running render when the client goes away', async () => {
    const signals: AbortSignal[] = [];
    let started = 0;
    const renderer: PdfRenderer = {
      render: (_file, signal) => {
        started += 1;
        signals.push(signal);
        return new Promise<Buffer>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      },
    };
    const queue = new PdfQueue(renderer, { concurrency: 1, queueMax: 1, timeoutMs: 10_000 });
    const runningClient = new AbortController();
    const waitingClient = new AbortController();
    const running = queue.render(file, { signal: runningClient.signal });
    const waiting = queue.render(file, { signal: waitingClient.signal });
    waitingClient.abort();
    await expect(waiting).rejects.toThrow();
    expect(started).toBe(1);
    runningClient.abort();
    await expect(running).rejects.toThrow();
    expect(signals[0]!.aborted).toBe(true);
    // 자리가 돌아와 다음 요청이 바로 시작합니다.
    void queue.render(file).catch(() => undefined);
    await expect.poll(() => started).toBe(2);
  });

  it('releases the slot when the renderer throws synchronously (R4)', async () => {
    let calls = 0;
    const renderer: PdfRenderer = {
      render: () => {
        calls += 1;
        if (calls === 1) throw new Error('동기 실패');
        return Promise.resolve(Buffer.from('ok'));
      },
    };
    const queue = new PdfQueue(renderer, { concurrency: 1, queueMax: 0, timeoutMs: 1_000 });
    await expect(queue.render(file)).rejects.toMatchObject({
      errorCode: 'CONVERT_FAILED',
      details: { failures: [{ reason: 'render' }] },
    });
    expect((await queue.render(file)).toString()).toBe('ok');
  });

  it('answers SERVER_BUSY when no renderer is configured', async () => {
    const queue = new PdfQueue(undefined, { concurrency: 2, queueMax: 4, timeoutMs: 1000 });
    await expect(queue.render(file)).rejects.toMatchObject({ errorCode: 'SERVER_BUSY' });
  });
});
