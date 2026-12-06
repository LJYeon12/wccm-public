import { downloadFileName } from '../../api/downloadResponse';

export { downloadFile, printDocument as printSample } from './documentOutput';

export function pdfFileName(disposition: string | null, fallback: string): string {
  return downloadFileName(disposition) ?? fallback;
}
