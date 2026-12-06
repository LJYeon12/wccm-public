import type { Session, WebContents } from 'electron';

const developmentAppUrl = 'http://localhost:5173';
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

function parseHttpUrl(value: string): URL | null {
  const url = URL.parse(value);
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return null;
  if (url.username || url.password) return null;
  return url;
}

export function resolveAppUrl(
  configuredUrl: string | undefined,
  isPackaged: boolean,
  packagedUrl?: string,
): URL {
  const value = isPackaged ? packagedUrl : (configuredUrl ?? developmentAppUrl);
  const url = value === undefined ? null : parseHttpUrl(value);
  if (url?.protocol === 'https:') return url;
  if (!isPackaged && url && loopbackHosts.has(url.hostname)) return url;
  if (isPackaged) throw new Error('설치본에 HTTPS 서버 주소를 지정해야 합니다.');
  throw new Error('WCCM_APP_URL에 HTTPS 또는 로컬 HTTP 서버 주소를 지정하세요.');
}

export function isServerUrl(value: string, serverOrigin: string): boolean {
  return parseHttpUrl(value)?.origin === serverOrigin;
}

export function validateExternalUrl(value: unknown): string | null {
  // eslint-disable-next-line no-control-regex -- 외부 브라우저로 넘기기 전에 원문의 C0 제어문자와 DEL을 거절합니다.
  const invalidCharacters = /[\s\\\x00-\x1f\x7f]/;
  if (
    typeof value !== 'string' ||
    !/^https:\/\/[^/?#\\]/.test(value) ||
    invalidCharacters.test(value)
  ) {
    return null;
  }
  return parseHttpUrl(value)?.href ?? null;
}

export function headersForRequest(
  url: string,
  headers: Record<string, string>,
  serverOrigin: string,
  version: string,
): Record<string, string> {
  // 화면 요청 또는 리디렉션이 머리글을 이미 갖고 있어도 출처를 다시 확인합니다.
  const result = Object.fromEntries(
    Object.entries(headers).filter(([name]) => {
      const lower = name.toLowerCase();
      return lower !== 'x-wccm-client' && lower !== 'x-wccm-app-version';
    }),
  );
  if (isServerUrl(url, serverOrigin)) {
    result['X-Wccm-Client'] = 'app';
    result['X-Wccm-App-Version'] = version;
  }
  return result;
}

type NavigationTarget = Pick<WebContents, 'on' | 'setWindowOpenHandler'>;

export function applyNavigationPolicy(contents: NavigationTarget, serverOrigin: string): void {
  const preventOutside = (event: { url: string; preventDefault: () => void }) => {
    if (!isServerUrl(event.url, serverOrigin)) event.preventDefault();
  };

  contents.on('will-navigate', preventOutside);
  contents.on('will-frame-navigate', preventOutside);
  contents.on('will-redirect', preventOutside);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

type SessionTarget = Pick<
  Session,
  | 'setPermissionCheckHandler'
  | 'setPermissionRequestHandler'
  | 'setSpellCheckerDictionaryDownloadURL'
  | 'setSpellCheckerEnabled'
  | 'setSpellCheckerLanguages'
> & { webRequest: Pick<Session['webRequest'], 'onBeforeSendHeaders'> };

export function applySessionPolicy(
  session: SessionTarget,
  serverOrigin: string,
  version: string,
): void {
  session.setPermissionCheckHandler(() => false);
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  session.setSpellCheckerEnabled(false);
  session.setSpellCheckerDictionaryDownloadURL(serverOrigin + '/');
  session.setSpellCheckerLanguages([]);

  session.webRequest.onBeforeSendHeaders(({ url, requestHeaders }, callback) => {
    callback({ requestHeaders: headersForRequest(url, requestHeaders, serverOrigin, version) });
  });
}
