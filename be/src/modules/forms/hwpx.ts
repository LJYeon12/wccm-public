import { addAbortSignal } from 'node:stream';
import { fromBufferPromise } from 'yauzl';
import { FORM_ARCHIVE_LIMITS } from '../../config/limits.js';
import { AppError } from '../../lib/errors.js';

const HWPX_MIME = Buffer.from('application/hwp+zip');

interface ArchiveLimits {
  expandedBytes: number;
  entries: number;
}

function unsupported(reason: 'format' | 'encrypted' | 'unreadable') {
  return new AppError('FILE_UNSUPPORTED', { reason });
}

/** rhwp에 넘기기 전에 항목 수와 실제 압축 해제 크기를 확인합니다. 디스크에는 압축을 풀지 않습니다. */
export async function validateHwpx(
  bytes: Buffer,
  limits: ArchiveLimits = FORM_ARCHIVE_LIMITS,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  try {
    const archive = await fromBufferPromise(bytes, { autoClose: false, validateEntrySizes: true });
    try {
      if (archive.entryCount > limits.entries) throw unsupported('unreadable');
      let declared = 0;
      let expanded = 0;
      let entries = 0;
      let encrypted = false;
      let mime: Buffer | undefined;

      for await (const entry of archive.eachEntry()) {
        signal?.throwIfAborted();
        entries += 1;
        declared += entry.uncompressedSize;
        if (entries > limits.entries || declared > limits.expandedBytes)
          throw unsupported('unreadable');

        const isMime = entry.fileName === 'mimetype';
        if (isMime && entry.uncompressedSize !== HWPX_MIME.length) throw unsupported('format');
        if (entry.isEncrypted()) {
          if (isMime) throw unsupported('encrypted');
          encrypted = true;
          continue;
        }

        const stream = await archive.openReadStreamPromise(entry);
        if (signal) addAbortSignal(signal, stream);
        const mimeChunks: Buffer[] = [];
        for await (const chunk of stream as AsyncIterable<Buffer>) {
          expanded += chunk.length;
          if (expanded > limits.expandedBytes) throw unsupported('unreadable');
          if (isMime) mimeChunks.push(chunk);
        }
        if (isMime) {
          if (mime) throw unsupported('unreadable');
          mime = Buffer.concat(mimeChunks);
        }
      }

      if (!mime?.equals(HWPX_MIME)) throw unsupported('format');
      if (encrypted) throw unsupported('encrypted');
    } finally {
      archive.close();
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof AppError) throw error;
    throw unsupported('unreadable');
  }
}
