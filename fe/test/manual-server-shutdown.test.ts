import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { createManualServerShutdown } from '../e2e/electron/manual-server-shutdown';

function fakeProcess() {
  return Object.assign(new EventEmitter(), { exitCode: 0, exit: vi.fn() });
}

it('Enter를 누르면 시험 서버 종료 대기를 마칩니다', async () => {
  const input = new PassThrough();
  const signals = fakeProcess();
  const shutdown = createManualServerShutdown(input, signals);
  try {
    const waiting = shutdown.wait();
    input.write('\n');
    await waiting;
  } finally {
    shutdown.dispose();
    input.destroy();
  }
  expect(signals.exitCode).toBe(0);
  expect(signals.exit).not.toHaveBeenCalled();
  expect(signals.listenerCount('SIGINT')).toBe(0);
});

it.each([true, false])(
  '시험 서버 시작 전후 SIGINT를 놓치지 않습니다 (시작 전: %s)',
  async (beforeReady) => {
    const input = new PassThrough();
    const signals = fakeProcess();
    const shutdown = createManualServerShutdown(input, signals);
    try {
      expect(signals.listenerCount('SIGINT')).toBe(1);
      if (beforeReady) signals.emit('SIGINT');
      const waiting = shutdown.wait();
      if (!beforeReady) signals.emit('SIGINT');
      await waiting;
      expect(signals.exitCode).toBe(130);
      expect(signals.exit).not.toHaveBeenCalled();
      signals.emit('SIGINT');
      expect(signals.exit).toHaveBeenCalledExactlyOnceWith(130);
    } finally {
      shutdown.dispose();
      input.destroy();
    }
    expect(signals.listenerCount('SIGINT')).toBe(0);
  },
);
