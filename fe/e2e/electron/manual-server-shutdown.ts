import type { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

export function createManualServerShutdown(
  input: Readable,
  signals: Pick<EventEmitter, 'on' | 'off'> &
    Pick<NodeJS.Process, 'exitCode'> & {
      exit(code: number): void;
    },
) {
  const interruptExitCode = 130;
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  const stopped = new Promise<void>((resolve) => {
    shutdown.signal.addEventListener('abort', () => resolve(), { once: true });
  });
  let interrupted = false;
  function interrupt() {
    if (interrupted) {
      signals.exit(interruptExitCode);
      return;
    }
    interrupted = true;
    signals.exitCode = interruptExitCode;
    stop();
  }
  signals.on('SIGINT', interrupt);

  return {
    async wait() {
      if (shutdown.signal.aborted) return;
      const terminal = createInterface({ input });
      terminal.once('line', stop);
      terminal.once('close', stop);
      terminal.on('SIGINT', interrupt);
      try {
        await stopped;
      } finally {
        terminal.close();
      }
    },
    dispose() {
      signals.off('SIGINT', interrupt);
    },
  };
}
