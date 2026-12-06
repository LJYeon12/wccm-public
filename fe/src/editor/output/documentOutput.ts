import type { DocumentEngine } from '../engine/document-engine';
import './document-output.css';

export function downloadFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

type PrintableDocument = Pick<DocumentEngine, 'pageCount' | 'getPageSize' | 'renderPageToCanvas'>;
const printCleanupDelayMs = 60_000;

export class PrintAlreadyOpenError extends Error {
  constructor() {
    super('인쇄 창이 열려 있습니다.');
    this.name = 'PrintAlreadyOpenError';
  }
}

export class PrintInvocationError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : '인쇄 호출 오류', { cause });
    this.name = 'PrintInvocationError';
  }
}

export function printDocument(doc: PrintableDocument, signal?: AbortSignal): void {
  signal?.throwIfAborted();
  if (document.querySelector('body > .document-print')) throw new PrintAlreadyOpenError();
  const printout = document.createElement('div');
  printout.className = 'document-print';
  for (let page = 1; page <= doc.pageCount; page++) {
    const canvas = document.createElement('canvas');
    const { width, height } = doc.getPageSize(page);
    canvas.width = Math.ceil(width);
    canvas.height = Math.ceil(height);
    doc.renderPageToCanvas(page, canvas, 1, 'print');
    printout.append(canvas);
  }
  const printMedia = window.matchMedia?.('print');
  let cleanupTimer: number | undefined;

  function clear() {
    printout.remove();
    window.clearTimeout(cleanupTimer);
    window.removeEventListener('afterprint', clear);
    printMedia?.removeEventListener('change', onPrintMediaChange);
    signal?.removeEventListener('abort', clear);
  }

  function onPrintMediaChange(event: MediaQueryListEvent) {
    if (!event.matches) clear();
  }

  function cleanUpWhenInactive() {
    // 일부 환경은 인쇄가 끝나도 이벤트를 내지 않습니다.
    if (printMedia?.matches) {
      cleanupTimer = window.setTimeout(cleanUpWhenInactive, printCleanupDelayMs);
    } else {
      clear();
    }
  }

  document.body.append(printout);
  window.addEventListener('afterprint', clear, { once: true });
  printMedia?.addEventListener('change', onPrintMediaChange);
  signal?.addEventListener('abort', clear, { once: true });
  try {
    window.print();
  } catch (error) {
    clear();
    throw new PrintInvocationError(error);
  }

  if (printout.isConnected)
    cleanupTimer = window.setTimeout(cleanUpWhenInactive, printCleanupDelayMs);
}
