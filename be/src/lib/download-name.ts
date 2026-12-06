// 양식·문서 API 04, C22와 C27의 내려받기 이름.
const reservedWindowsName = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9]) *(?:\.|$)/i;

export function windowsFileStem(name: string): string {
  const stem = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, '_').replace(/[. ]+$/, '') || '_';
  return reservedWindowsName.test(stem) ? '_' + stem : stem;
}

// RFC 8187 filename*: encodeURIComponent가 남기는 특수 문자도 인코딩합니다.
export function contentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase(),
  );
  return "attachment; filename*=UTF-8''" + encoded;
}
