import { ConnectionError } from './client';

export class DownloadLengthError extends ConnectionError {
  constructor() {
    super();
    this.name = 'DownloadLengthError';
  }
}

/** 서버 Content-Disposition의 UTF-8 파일 이름을 읽습니다(FR-ED-08). */
export function downloadFileName(disposition: string | null): string | undefined {
  const encoded = disposition?.match(/(?:^|;)\s*filename\*=UTF-8'[^']*'([^;]+)/i)?.[1];
  if (!encoded) return undefined;
  try {
    return decodeURIComponent(encoded.trim()).replace(/[\\/]/g, '_');
  } catch {
    return undefined;
  }
}
