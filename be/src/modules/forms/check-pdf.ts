// C13 가상값 PDF(API 04 6절). 앱이 가상값으로 채운 HWP·HWPX를 받아 서버 Chromium이 PDF로 만들어 돌려줍니다.
// 자료를 바꾸지 않아 요청 번호를 붙이지 않습니다(API 04 2절). 올린 파일과 PDF는 남기지 않습니다(1절 A8, BR-SE-10).
import type { FastifyRequest } from 'fastify';
import { BODY_LIMITS } from '../../config/limits.js';
import { AppError } from '../../lib/errors.js';
import type { PdfQueue } from '../../lib/pdf.js';
import type { PrismaClient } from '../../plugins/db.js';
import { liveFormRevisions } from './repo.js';
import { CheckPdfMeta } from './schemas.js';
import { compareBasis, requireDraft } from './settings.js';
import { receiveUpload } from './upload.js';

/**
 * client는 요청한 쪽 연결이 끊기면 중단되는 신호입니다. 시간 한도(60초)는 파일을 다 받은 때부터 셉니다.
 * 화면이 "파일을 다 올린 뒤 60초"를 끊김으로 보기 때문입니다(API 04 97행, 2026-11-20 지휘 결정 R2).
 */
export function checkPdf(
  req: FastifyRequest,
  db: PrismaClient,
  pdf: PdfQueue,
  formId: string,
  client: AbortSignal,
): Promise<Buffer> {
  return receiveUpload(
    req,
    {
      maxBytes: BODY_LIMITS.documentFileBytes,
      metaSchema: CheckPdfMeta,
      // 지금 고치는 중인 판과 같은지 파일을 받기 전에 확인합니다. 저장하지 않으므로 락은 잡지 않습니다.
      beforeFile: async (meta) => {
        const form = await liveFormRevisions(db, formId);
        if (!form) throw new AppError('TARGET_DELETED', { target: 'form' });
        requireDraft(await compareBasis(db, form, meta.basis));
      },
    },
    async (_meta, file) => {
      const startedAt = Date.now();
      // 종류, HWPX 압축 한도, 암호와 손상을 Chromium에 넘기기 전에 확인합니다(API 04 3절 N5). C5와 같이 rhwp는 처음
      // 쓸 때 불러옵니다.
      const { inspectFormFile } = await import('./inspect-file.js');
      const { format } = await inspectFormFile(file.path);
      return pdf.render({ path: file.path, format }, { startedAt, signal: client });
    },
  );
}
