import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addAbortSignal, Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipFile } from 'yazl';
import { windowsFileStem } from '../../lib/download-name.js';
import { AppError } from '../../lib/errors.js';
import { objectStorageTimeout, type DocumentStorage } from '../../lib/object-storage.js';
import { PdfConversionError, type PdfQueue } from '../../lib/pdf.js';
import { formatKst } from '../../lib/save-info.js';
import { runTx } from '../../lib/tx.js';
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import { validateHwpx } from '../forms/hwpx.js';
import { fileFormatOf } from '../forms/settings.js';
import { findDocumentFiles } from './repo.js';
import type { DocumentExportInput, DocumentFileQuery } from './schemas.js';
import { recordRead, type JobReader } from './service.js';

type StoredFile = Awaited<ReturnType<typeof findDocumentFiles>>[number];
type FileFormat = 'hwp' | 'hwpx' | 'pdf';

const contentTypes = {
  hwp: 'application/x-hwp',
  hwpx: 'application/hwp+zip',
  pdf: 'application/pdf',
};

function unavailable() {
  return new AppError('SERVER_BUSY');
}

function invalidDocuments(): never {
  throw new AppError('VALIDATION_FAILED', {
    fields: [{ field: 'documents', reason: 'invalid_value' }],
  });
}

function latestSaved(row: StoredFile) {
  return {
    latestVersion: row.version,
    savedByName: row.lastSavedByName,
    savedAt: formatKst(row.lastSavedAt),
  };
}

/** 외부 호출이 중단 신호를 늦게 처리해도 응답은 시간 안에 끝냅니다. */
async function untilAborted<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  const controller = new AbortController();
  try {
    const stopped = new Promise<never>((_, reject) => {
      const stop = () => {
        const reason: unknown = signal.reason;
        reject(reason instanceof Error ? reason : unavailable());
      };
      signal.addEventListener('abort', stop, { once: true, signal: controller.signal });
    });
    return await Promise.race([work(), stopped]);
  } finally {
    controller.abort();
  }
}

function savedFiles(db: PrismaClient, reader: JobReader, ids: string[], signal: AbortSignal) {
  return untilAborted(signal, () =>
    runTx(db, (tx) => findDocumentFiles(tx, ids), {
      log: reader.log,
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    }),
  );
}

async function openOriginal(
  storage: DocumentStorage | undefined,
  row: StoredFile,
  request: AbortSignal,
): Promise<Readable> {
  if (!storage) throw unavailable();
  const signal = AbortSignal.any([request, objectStorageTimeout()]);
  try {
    return await untilAborted(signal, async () => {
      const stream = await storage.get(row.fileKey, signal);
      if (signal.aborted) {
        stream.destroy();
        signal.throwIfAborted();
      }
      return addAbortSignal(signal, stream);
    });
  } catch {
    throw unavailable();
  }
}

/** 저장한 크기와 맞는지 확인합니다. 짧게 끝났거나 늘어난 바이트를 성공으로 내보내지 않습니다. */
function checkSize(expected: number) {
  let length = 0;
  return new Transform({
    transform(bytes: Buffer, _encoding, done) {
      length += bytes.length;
      if (length > expected) return done(unavailable());
      done(null, bytes);
    },
    flush(done) {
      done(length === expected ? null : unavailable());
    },
  });
}

async function readOriginal(
  storage: DocumentStorage | undefined,
  row: StoredFile,
  signal: AbortSignal,
) {
  const source = await openOriginal(storage, row, signal);
  try {
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const bytes of source as AsyncIterable<Buffer>) {
      length += bytes.length;
      if (length > row.fileSize) throw unavailable();
      chunks.push(bytes);
    }
    if (length !== row.fileSize) throw unavailable();
    return Buffer.concat(chunks, length);
  } catch {
    throw unavailable();
  } finally {
    source.destroy();
  }
}

async function renderStoredPdf(
  storage: DocumentStorage | undefined,
  pdf: PdfQueue,
  row: StoredFile,
  path: string,
  signal: AbortSignal,
) {
  const startedAt = Date.now();
  const format = fileFormatOf(row.fileFormat);
  try {
    const original = await openOriginal(storage, row, signal);
    await pipeline(
      original,
      checkSize(row.fileSize),
      createWriteStream(path, { flags: 'wx', mode: 0o600 }),
      { signal },
    );
  } catch {
    throw unavailable();
  }
  // 저장할 때는 종류만 검사합니다. Chromium에 보내기 전 실제 압축 해제 크기와 항목 수를 제한합니다.
  if (format === 'hwpx') {
    try {
      await validateHwpx(await readFile(path, { signal }), undefined, signal);
    } catch {
      signal.throwIfAborted();
      throw new PdfConversionError(row.id, 'render');
    }
  }
  return pdf.render({ path, format }, { documentId: row.id, startedAt, signal });
}

async function downloadDirectory() {
  try {
    return await mkdtemp(join(tmpdir(), 'wccm-document-download-'));
  } catch {
    throw unavailable();
  }
}

export async function removeDownloadDirectory(directory: string, log: JobReader['log']) {
  try {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    log?.warn('문서 내려받기 임시 파일을 지우지 못했습니다.');
  }
}

export async function readStoredFile(
  db: PrismaClient,
  storage: DocumentStorage | undefined,
  pdf: PdfQueue,
  reader: JobReader,
  documentId: string,
  query: DocumentFileQuery,
  signal: AbortSignal,
) {
  const [row] = await savedFiles(db, reader, [documentId], signal);
  if (!row) throw new AppError('TARGET_DELETED', { target: 'document' });
  if (row.version !== query.version) throw new AppError('VERSION_CONFLICT', latestSaved(row));
  const format = query.format === 'pdf' ? 'pdf' : fileFormatOf(row.fileFormat);
  let bytes: Buffer;
  if (format === 'pdf') {
    const directory = await downloadDirectory();
    try {
      bytes = await renderStoredPdf(storage, pdf, row, join(directory, 'input'), signal);
    } finally {
      await removeDownloadDirectory(directory, reader.log);
    }
  } else {
    bytes = await readOriginal(storage, row, signal);
  }

  const action = query.download ? 'download' : format === 'pdf' ? 'output' : 'view';
  signal.throwIfAborted();
  await recordRead(db, reader, 'C22', row.caseId, row.case.patientId, row.id, action);
  return {
    bytes,
    version: row.version,
    contentType: contentTypes[format],
    filename: query.download ? windowsFileStem(row.name) + '.' + format : undefined,
  };
}

async function exportRows(
  db: PrismaClient,
  reader: JobReader,
  input: DocumentExportInput,
  signal: AbortSignal,
) {
  const ids = input.documents.map(({ id }) => id.toLowerCase());
  if (new Set(ids).size !== ids.length) invalidDocuments();

  const caseId = input.caseId.toLowerCase();
  const found = await savedFiles(db, reader, ids, signal);
  if (found.some((row) => row.caseId !== caseId)) invalidDocuments();
  const byId = new Map(found.map((row) => [row.id, row]));
  const deleted = input.documents
    .filter(({ id }) => !byId.has(id.toLowerCase()))
    .map(({ id }) => id);
  if (deleted.length > 0) {
    throw new AppError('TARGET_DELETED', { target: 'document', documentIds: deleted });
  }
  const conflicts = [];
  const rows = [];
  for (const item of input.documents) {
    const row = byId.get(item.id.toLowerCase())!;
    if (row.version !== item.version) {
      conflicts.push({ documentId: row.id, ...latestSaved(row) });
    }
    rows.push(row);
  }
  if (conflicts.length > 0) throw new AppError('VERSION_CONFLICT', { conflicts });
  return rows;
}

interface ZipEntry {
  stem: string;
  extension: FileFormat;
  size: number;
  open(signal: AbortSignal): Promise<Readable>;
}

async function exportEntries(
  storage: DocumentStorage | undefined,
  pdf: PdfQueue,
  rows: StoredFile[],
  input: DocumentExportInput,
  directory: string,
  signal: AbortSignal,
) {
  const entries: ZipEntry[] = [];
  const failures: PdfConversionError['failure'][] = [];
  for (const [index, row] of rows.entries()) {
    signal.throwIfAborted();
    const stem = windowsFileStem(row.name);
    if (input.format === 'original') {
      entries.push({
        stem,
        extension: fileFormatOf(row.fileFormat),
        size: row.fileSize,
        open: (entrySignal) => openOriginal(storage, row, entrySignal),
      });
      continue;
    }
    const source = join(directory, 'input-' + index);
    const path = join(directory, 'pdf-' + index);
    try {
      const bytes = await renderStoredPdf(storage, pdf, row, source, signal);
      await writeFile(path, bytes, { signal, flag: 'wx', mode: 0o600 });
      entries.push({
        stem,
        extension: 'pdf',
        size: bytes.length,
        open: (entrySignal) => Promise.resolve(createReadStream(path, { signal: entrySignal })),
      });
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof PdfConversionError)) throw error;
      failures.push(error.failure);
    }
  }
  if (failures.length > 0 && (!input.allowPartial || entries.length === 0)) {
    throw new AppError('CONVERT_FAILED', { failures });
  }
  return { entries, failures };
}

function uniqueZipName(entry: ZipEntry, used: Set<string>) {
  const { stem, extension } = entry;
  let candidate = stem + '.' + extension;
  for (let suffix = 2; used.has(candidate.toLowerCase()); suffix += 1) {
    candidate = stem + ' (' + suffix + ').' + extension;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

async function writeZip(path: string, entries: ZipEntry[], signal: AbortSignal) {
  const zip = new ZipFile();
  // yazl의 출력은 PassThrough입니다. 패키지 타입에는 읽기 인터페이스만 적혀 있습니다.
  const output = zip.outputStream as Readable;
  const controller = new AbortController();
  const entrySignal = AbortSignal.any([signal, controller.signal]);
  const fail = () => output.destroy(unavailable());
  zip.on('error', fail);
  const writing = pipeline(output, createWriteStream(path, { flags: 'wx', mode: 0o600 }), {
    signal,
  });
  try {
    const used = new Set<string>();
    for (const entry of entries) {
      zip.addReadStreamLazy(
        uniqueZipName(entry, used),
        { size: entry.size, compress: false },
        (callback) => {
          void entry.open(entrySignal).then((source) => {
            const body = checkSize(entry.size);
            body.once('error', fail);
            void pipeline(source, body, { signal: entrySignal }).catch(fail);
            callback(null, body);
          }, fail);
        },
      );
    }
    zip.end();
    await writing;
  } finally {
    // 디스크에 쓰는 쪽이 먼저 실패해도 파일 읽기를 멈춥니다.
    controller.abort();
    output.destroy();
    await writing.catch(() => undefined);
  }
}

function zipFilename(caseName: string, date: Date) {
  const masked = caseName.replace(/(?<!\d)\d{6}-?\d{7}(?!\d)/g, '[가림]');
  const stem = windowsFileStem(masked.trim() || '이름 없는 사건');
  return stem + '_' + formatKst(date).slice(0, 10) + '.zip';
}

export async function prepareDocumentExport(
  db: PrismaClient,
  storage: DocumentStorage | undefined,
  pdf: PdfQueue,
  reader: JobReader,
  input: DocumentExportInput,
  signal: AbortSignal,
) {
  const rows = await exportRows(db, reader, input, signal);
  const target = rows[0]!;
  const directory = await downloadDirectory();
  const path = join(directory, 'export.zip');
  try {
    const { entries, failures } = await exportEntries(storage, pdf, rows, input, directory, signal);
    await writeZip(path, entries, signal);
    const { size } = await stat(path);
    await untilAborted(signal, () =>
      recordRead(db, reader, 'C27', target.caseId, target.case.patientId, undefined, 'download'),
    );
    return {
      directory,
      path,
      size,
      filename: zipFilename(target.case.name, new Date()),
      excluded: failures.map(({ documentId }) => documentId).join(','),
    };
  } catch (error) {
    await removeDownloadDirectory(directory, reader.log);
    if (error instanceof AppError) throw error;
    throw unavailable();
  }
}
