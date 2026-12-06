import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Type } from 'typebox';
import type { AppInstance } from '../../app.js';
import { clientOf } from '../../lib/access-log.js';
import { contentDisposition } from '../../lib/download-name.js';
import { AppError } from '../../lib/errors.js';
import type { DocumentStorage } from '../../lib/object-storage.js';
import type { PdfQueue } from '../../lib/pdf.js';
import { prepareDocumentExport, readStoredFile, removeDownloadDirectory } from './download.js';
import * as schemas from './schemas.js';
import { documentDb } from './service.js';

const binary = { schema: { type: 'string', format: 'binary' } };
const attachment = Type.String({ description: '내려받기 이름 (UTF-8 filename*)' });

function reader(req: FastifyRequest) {
  return { account: req.account!, client: clientOf(req), log: req.log };
}

function disconnectSignal(reply: FastifyReply) {
  const controller = new AbortController();
  const onClose = () => {
    if (!reply.raw.writableFinished) controller.abort();
  };
  reply.raw.once('close', onClose);
  return {
    signal: controller.signal,
    cleanup: () => reply.raw.off('close', onClose),
  };
}

/** 전체 한도는 본문을 읽는 동안에도 적용하고, 전송이 끝날 때 해제합니다. */
function exportDeadline(reply: FastifyReply, timeoutMs: number) {
  const client = disconnectSignal(reply);
  const deadline = new AbortController();
  const signal = AbortSignal.any([client.signal, deadline.signal]);
  let preparing = false;
  const expire = () => {
    if (reply.raw.writableFinished || reply.raw.destroyed) return;
    const error = new AppError('SERVER_BUSY');
    deadline.abort(error);
    if (reply.raw.headersSent) {
      reply.raw.destroy();
    } else if (!preparing) {
      // 본문을 받는 중에는 처리 함수가 없으므로 여기서 오류를 보냅니다.
      reply.header('Connection', 'close').send(error);
    }
  };
  // 공통 앱·세션 검사에 쓴 시간도 포함합니다.
  const remaining = timeoutMs - reply.elapsedTime;
  const timer = setTimeout(expire, Math.max(0, remaining)).unref();
  const complete = () => {
    clearTimeout(timer);
    client.cleanup();
    reply.raw.off('finish', complete);
    reply.raw.off('close', complete);
  };
  reply.raw.once('finish', complete);
  reply.raw.once('close', complete);
  if (remaining <= 0) expire();

  return {
    client: client.signal,
    begin: () => {
      preparing = true;
      return signal;
    },
  };
}

async function sendZip(
  reply: FastifyReply,
  file: Awaited<ReturnType<typeof prepareDocumentExport>>,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const source = createReadStream(file.path, { signal });
  const done = finished(source, { cleanup: true }).catch(() => undefined);
  const headers = {
    'Content-Type': 'application/zip',
    'Content-Disposition': contentDisposition(file.filename),
    'Content-Length': String(file.size),
    ...(file.excluded ? { 'X-Wccm-Export-Excluded': file.excluded } : {}),
  };
  async function* read() {
    try {
      yield* source as AsyncIterable<Buffer>;
    } catch {
      if (!reply.raw.headersSent && !reply.raw.destroyed) {
        for (const header of Object.keys(headers)) {
          reply.removeHeader(header);
          reply.raw.removeHeader(header);
        }
      }
      throw new AppError('SERVER_BUSY');
    }
  }

  try {
    reply.headers(headers).send(Readable.from(read(), { objectMode: false }));
    await reply;
  } finally {
    source.destroy();
    await done;
  }
}

export function documentDownloadRoutes(
  app: AppInstance,
  storage: DocumentStorage | undefined,
  pdf: PdfQueue,
  limits: { maxDocuments: number; timeoutMs: number },
) {
  app.get(
    '/documents/:documentId/file',
    {
      config: {
        requestCode: 'C22',
        accessAction: 'view',
      },
      schema: {
        params: schemas.DocumentParams,
        querystring: schemas.DocumentFileQuery,
        response: {
          200: {
            content: {
              'application/x-hwp': binary,
              'application/hwp+zip': binary,
              'application/pdf': binary,
            },
            headers: {
              'X-Wccm-Version': Type.Integer({ minimum: 1, description: '받은 문서의 버전' }),
              'Content-Disposition': attachment,
            },
          },
        },
      },
    },
    async (req, reply) => {
      const client = disconnectSignal(reply);
      try {
        const file = await readStoredFile(
          documentDb(app),
          storage,
          pdf,
          reader(req),
          req.params.documentId,
          req.query,
          client.signal,
        );
        if (file.filename) reply.header('Content-Disposition', contentDisposition(file.filename));
        return reply.header('X-Wccm-Version', file.version).type(file.contentType).send(file.bytes);
      } catch (error) {
        if (client.signal.aborted) return reply;
        throw error;
      } finally {
        client.cleanup();
      }
    },
  );

  const deadlines = new WeakMap<FastifyRequest, ReturnType<typeof exportDeadline>>();
  app.post(
    '/documents/export',
    {
      config: { requestCode: 'C27', accessAction: 'download' },
      onRequest: (req, reply, done) => {
        deadlines.set(req, exportDeadline(reply, limits.timeoutMs));
        done();
      },
      schema: {
        body: schemas.documentExportInput(limits.maxDocuments),
        response: {
          200: {
            content: { 'application/zip': binary },
            headers: {
              'Content-Disposition': attachment,
              'Content-Length': Type.Integer({ minimum: 1, description: '완성한 ZIP의 바이트 수' }),
              'X-Wccm-Export-Excluded': Type.String({
                description: '부분 성공에서 제외한 문서 UUID 목록 (쉼표로 구분)',
              }),
            },
          },
        },
      },
    },
    async (req, reply) => {
      const deadline = deadlines.get(req)!;
      const signal = deadline.begin();
      let directory: string | undefined;
      try {
        signal.throwIfAborted();
        const file = await prepareDocumentExport(
          documentDb(app),
          storage,
          pdf,
          reader(req),
          req.body,
          signal,
        );
        directory = file.directory;
        await sendZip(reply, file, signal);
        return reply;
      } catch (error) {
        if (deadline.client.aborted || reply.raw.destroyed) return reply;
        signal.throwIfAborted();
        throw error;
      } finally {
        if (directory) await removeDownloadDirectory(directory, req.log);
      }
    },
  );
}
