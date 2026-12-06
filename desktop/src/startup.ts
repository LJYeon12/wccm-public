import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { app, BrowserWindow, Menu, session } from 'electron';

import { createMainWindow } from './window.js';

const splashDirectory = new URL('./splash/', import.meta.url);
const splashUrl = new URL('index.html', splashDirectory);
const minimumSplashMs = 1000;
const workWindowTimeoutMs = 20_000;

export async function startDesktop(
  appUrl: URL,
  version: string,
  loadTimeoutMs = workWindowTimeoutMs,
): Promise<void> {
  Menu.setApplicationMenu(null);
  const splashSession = session.fromPartition('wccm-splash');
  splashSession.setPermissionCheckHandler(() => false);
  splashSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  splashSession.setSpellCheckerEnabled(false);
  splashSession.setSpellCheckerLanguages([]);
  splashSession.webRequest.onBeforeRequest(({ url }, reply) => {
    reply({ cancel: !url.startsWith(splashDirectory.href) });
  });

  const splash = new BrowserWindow({
    width: 448,
    height: 320,
    frame: false,
    thickFrame: false,
    resizable: false,
    show: false,
    backgroundColor: '#ffffff', // 디자인 시스템의 canvas 토큰과 같습니다.
    webPreferences: {
      session: splashSession,
      preload: fileURLToPath(new URL('./splash-preload.cjs', import.meta.url)),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: false,
    },
  });
  const contents = splash.webContents;
  const blockNavigation = (event: { preventDefault: () => void }) => event.preventDefault();
  contents.on('will-navigate', blockNavigation);
  contents.on('will-frame-navigate', blockNavigation);
  contents.on('will-redirect', blockNavigation);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));

  let handedOff = false;
  let canRetry = false;
  let work: BrowserWindow | undefined;
  const lifetime = new AbortController();
  splash.once('closed', () => {
    if (handedOff) return;
    lifetime.abort();
    if (work && !work.isDestroyed()) work.destroy();
    app.quit();
  });

  const isSplashFrame = (frame: typeof contents.mainFrame | null) =>
    frame === contents.mainFrame && frame?.url === splashUrl.href;

  async function connect(showUntil: number): Promise<void> {
    try {
      work = await createMainWindow(appUrl, version, false, {
        signal: lifetime.signal,
        timeoutMs: loadTimeoutMs,
      });
      const remaining = showUntil - performance.now();
      if (remaining > 0) await wait(Math.ceil(remaining), undefined, { signal: lifetime.signal });
      lifetime.signal.throwIfAborted();
      if (work.isDestroyed()) throw new Error('업무 창을 열 수 없습니다.');
      work.show();
      handedOff = true;
      splash.close();
    } catch {
      // 연결 주소는 로고 화면과 기록에 넘기지 않습니다.
      if (work && !work.isDestroyed()) work.destroy();
      work = undefined;
      if (lifetime.signal.aborted) return;
      canRetry = true;
      contents.send('splash:failed');
    }
  }

  contents.ipc.on('splash:retry', (event) => {
    if (!canRetry || !isSplashFrame(event.senderFrame)) return;
    canRetry = false;
    contents.send('splash:retrying');
    void connect(0);
  });
  contents.ipc.on('splash:close', (event) => {
    if (isSplashFrame(event.senderFrame)) splash.close();
  });

  await splash.loadFile(fileURLToPath(splashUrl));
  splash.show();
  contents.send('splash:play');
  await connect(performance.now() + minimumSplashMs);
}
