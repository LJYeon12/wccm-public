import type { FastifyRequest } from 'fastify';
import type { TSchema, Static } from 'typebox';
import { Value } from 'typebox/value';
import { BODY_LIMITS } from '../config/limits.js';
import { AppError } from './errors.js';

export function badUploadPart(field: string) {
  return new AppError('VALIDATION_FAILED', { fields: [{ field, reason: 'format' }] });
}

export function uploadTooLarge(maxBytes: number) {
  return new AppError('FILE_TOO_LARGE', { maxBytes });
}

export async function nextUploadPart(parts: ReturnType<FastifyRequest['parts']>, maxBytes: number) {
  try {
    const part = await parts.next();
    return part.done ? undefined : part.value;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'FST_REQ_FILE_TOO_LARGE') {
      throw uploadTooLarge(maxBytes);
    }
    throw badUploadPart('file');
  }
}

export async function openMultipart<S extends TSchema>(
  req: FastifyRequest,
  schema: S,
  maxBytes: number,
  metaError: (value: unknown) => AppError = () => badUploadPart('meta'),
): Promise<{ meta: Static<S>; parts: ReturnType<FastifyRequest['parts']> }> {
  if (!req.isMultipart()) throw badUploadPart('file');
  const parts = req.parts({
    limits: {
      fileSize: maxBytes + 1,
      fieldSize: BODY_LIMITS.jsonBytes,
      files: 2,
      fields: 2,
      parts: 3,
    },
  });
  const first = await nextUploadPart(parts, maxBytes);
  if (
    first?.type !== 'field' ||
    first.fieldname !== 'meta' ||
    first.valueTruncated ||
    first.fieldnameTruncated
  ) {
    if (first?.type === 'file') first.file.resume();
    throw badUploadPart('meta');
  }
  let meta: unknown = first.value;
  if (typeof meta === 'string') {
    try {
      meta = JSON.parse(meta) as unknown;
    } catch {
      throw badUploadPart('meta');
    }
  }
  if (!Value.Check(schema, meta)) throw metaError(meta);
  return { meta, parts };
}
