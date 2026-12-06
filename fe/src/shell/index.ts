// 앱 껍데기 기능 window.wccmShell을 감쌉니다. 화면은 이 파일을 거쳐서만 씁니다.
// 근거: docs/design/frontend/01-stack-and-structure.md "껍데기 기능"

export interface WccmShell {
  version: string;
  features: readonly string[];
  openExternal?: (url: string) => void;
}

declare global {
  interface Window {
    wccmShell?: WccmShell;
  }
}

/** 껍데기가 없으면(예: 브라우저의 /reset) null입니다. */
export function getShell(): WccmShell | null {
  return typeof window !== 'undefined' && window.wccmShell ? window.wccmShell : null;
}

export function hasFeature(name: string): boolean {
  return getShell()?.features.includes(name) ?? false;
}

/** 서버 밖 주소를 기본 브라우저로 엽니다. https:// 주소만 받습니다. 껍데기 기능이 없으면 false. */
export function openExternal(url: string): boolean {
  const shell = getShell();
  if (!shell?.openExternal || !hasFeature('open-external')) return false;
  if (!url.startsWith('https://')) return false;
  shell.openExternal(url);
  return true;
}
