import { afterEach, expect, it, vi } from 'vitest';
import { downloadFile, pdfFileName, printSample } from '../../src/editor/output/sampleOutput';
import { printDocument } from '../../src/editor/output/documentOutput';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('내려받기는 지정한 파일과 이름으로 Blob 주소를 열고 사용한 주소를 지웁니다', () => {
  vi.useFakeTimers();
  const file = new Blob(['PDF'], { type: 'application/pdf' });
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    expect(this.href).toBe('blob:test');
    expect(this.download).toBe('가상.pdf');
    expect(revoke).not.toHaveBeenCalled();
  });
  downloadFile(file, '가상.pdf');
  expect(create).toHaveBeenCalledWith(file);
  expect(click).toHaveBeenCalledOnce();
  vi.runAllTimers();
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:test');
});

it('S-53 파일 이름의 기존 읽기와 대체 이름을 유지합니다', () => {
  expect(pdfFileName("attachment; filename*=UTF-8''%EA%B0%80.pdf", '가상값.pdf')).toBe('가.pdf');
  expect(pdfFileName("attachment; filename*=UTF-8''%ZZ", '가상값.pdf')).toBe('가상값.pdf');
});

const printable = () => ({
  pageCount: 2,
  getPageSize: () => ({ width: 10.2, height: 20.2 }),
  renderPageToCanvas:
    vi.fn<
      (page: number, canvas: HTMLCanvasElement, scale: number, profile: 'screen' | 'print') => void
    >(),
});

it('모든 쪽을 인쇄 영역에 그리고 창이 닫히면 영역을 지웁니다', () => {
  const documentEngine = printable();
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    const pages = document.querySelectorAll('body > .document-print > canvas');
    expect(pages).toHaveLength(2);
    expect(pages[0]).toMatchObject({ width: 11, height: 21 });
  });
  printDocument(documentEngine);
  expect(
    documentEngine.renderPageToCanvas.mock.calls.map(([page, , scale, profile]) => [
      page,
      scale,
      profile,
    ]),
  ).toEqual([
    [1, 1, 'print'],
    [2, 1, 'print'],
  ]);
  expect(print).toHaveBeenCalledOnce();
  expect(document.querySelector('.document-print')).toBeInTheDocument();
  window.dispatchEvent(new Event('afterprint'));
  expect(document.querySelector('.document-print')).toBeNull();
});

it('인쇄 호출에 실패해도 인쇄 영역을 지우고 S-53 호출을 유지합니다', () => {
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    expect(document.querySelectorAll('body > .document-print > canvas')).toHaveLength(2);
    throw new Error('가상 인쇄 오류');
  });
  expect(() => printSample(printable())).toThrow('가상 인쇄 오류');
  expect(print).toHaveBeenCalledOnce();
  expect(document.querySelector('.document-print')).toBeNull();
});

it('R5: afterprint가 오지 않아도 사용한 인쇄 영역을 정리합니다', () => {
  vi.useFakeTimers();
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  printDocument(printable());
  expect(print).toHaveBeenCalledOnce();
  expect(document.querySelector('.document-print')).toBeInTheDocument();
  vi.runAllTimers();
  expect(document.querySelector('.document-print')).toBeNull();
});

it('검토 보완 R11: 인쇄 매체가 켜져 있을 때는 정리 시각을 다시 잡습니다', () => {
  vi.useFakeTimers();
  let active = true;
  const media = new EventTarget();
  Object.defineProperty(media, 'matches', { get: () => active });
  vi.stubGlobal('matchMedia', () => media);
  vi.spyOn(window, 'print').mockImplementation(() => {});
  try {
    printDocument(printable());
    vi.advanceTimersByTime(60_000);
    expect(document.querySelector('.document-print')).toBeInTheDocument();
    active = false;
    vi.advanceTimersByTime(60_000);
    expect(document.querySelector('.document-print')).toBeNull();
  } finally {
    window.dispatchEvent(new Event('afterprint'));
    vi.unstubAllGlobals();
  }
});
