export type StudioFormat = 'hwp' | 'hwpx';

export interface StudioDocumentState {
  dirty: boolean;
  changeSeq: number;
  documentEpoch: number;
  documentSha256: string;
}

export interface StudioLoadOptions {
  skipUnsavedGuard?: boolean;
}

interface StudioClient {
  element: HTMLIFrameElement;
  loadFile(
    bytes: Uint8Array,
    name: string,
    options?: StudioLoadOptions,
  ): Promise<{ pageCount: number }>;
  getDocumentState(): Promise<StudioDocumentState>;
  exportHwp(): Promise<Uint8Array>;
  exportHwpx(): Promise<Uint8Array>;
  notifySaved(name: string): Promise<unknown>;
  destroy(): void;
}

interface StudioSdk {
  createEditor(container: HTMLElement, options: { studioUrl: string }): Promise<StudioClient>;
}

export async function loadStudioSdk(): Promise<StudioSdk> {
  // SDK는 고정한 rhwp 커밋에서 빌드한 정적 파일과 함께 제공합니다(FR-ED-01).
  const entry = location.origin + '/editor/sdk/index.js';
  return (await import(/* @vite-ignore */ entry)) as StudioSdk;
}
