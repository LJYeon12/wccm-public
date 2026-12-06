// F04 3·4절의 현재 설계값. 실제 네트워크의 시간 검증은 배포 단계에서 합니다.
export const apiTiming = {
  readMs: 15_000,
  saveMs: 30_000,
  uploadResponseMs: 60_000,
  // PDF 변환과 ZIP 생성의 서버 기본 한도에 응답을 받는 시간을 더합니다(F04 3절).
  pdfPerDocumentMs: 60_000,
  documentExportMs: 180_000,
  checkMs: 10_000,
  checkDelaysMs: [2_000, 4_000, 8_000],
} as const;
