import { readFile } from 'node:fs/promises';
import init, { HwpDocument } from '@rhwp/core';
import { AppError } from '../../lib/errors.js';
import { validateHwpx } from './hwpx.js';
import type { FormFileFormat } from './registration.js';

const HWP_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
let initialized: Promise<unknown> | undefined;

async function fileFormat(bytes: Buffer): Promise<FormFileFormat> {
  if (bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) {
    throw new AppError('FILE_UNSUPPORTED', { reason: 'pdf' });
  }
  if (bytes.subarray(0, HWP_SIGNATURE.length).equals(HWP_SIGNATURE)) return 'hwp';
  if (bytes.subarray(0, ZIP_SIGNATURE.length).equals(ZIP_SIGNATURE)) {
    await validateHwpx(bytes);
    return 'hwpx';
  }
  throw new AppError('FILE_UNSUPPORTED', { reason: 'format' });
}

export async function inspectFormFile(path: string) {
  const bytes = await readFile(path);
  const format = await fileFormat(bytes);
  initialized ??= readFile(new URL('rhwp_bg.wasm', import.meta.resolve('@rhwp/core'))).then(
    (module_or_path) => init({ module_or_path }),
  );
  await initialized;

  let pageCount;
  try {
    const document = new HwpDocument(bytes);
    try {
      pageCount = document.pageCount();
    } finally {
      document.free();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // rhwp 0.8.7의 암호 오류 문구입니다. 버전을 올리면 암호 HWP·HWPX 거절 시험도 다시 실행합니다.
    const reason = /비밀번호가 필요한 암호 문서/.test(message) ? 'encrypted' : 'unreadable';
    throw new AppError('FILE_UNSUPPORTED', { reason });
  }
  if (pageCount < 1) throw new AppError('FILE_UNSUPPORTED', { reason: 'unreadable' });
  return { format, pageCount };
}
