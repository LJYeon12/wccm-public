import { Writable } from 'node:stream';

/** 앱 로그를 메모리에 모읍니다. */
export function captureLogs(): { stream: Writable; text: () => string; clear: () => void } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      chunks.push(chunk.toString('utf8'));
      cb();
    },
  });
  return {
    stream,
    text: () => chunks.join(''),
    clear: () => {
      chunks.length = 0;
    },
  };
}
