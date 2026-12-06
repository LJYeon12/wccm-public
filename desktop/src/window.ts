import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

import { BrowserWindow, Menu, session, shell } from 'electron';

import {
  applyNavigationPolicy,
  applySessionPolicy,
  isServerUrl,
  validateExternalUrl,
} from './policy.js';

export async function createMainWindow(
  appUrl: URL,
  version: string,
  show = true,
  limits?: { signal: AbortSignal; timeoutMs: number },
): Promise<BrowserWindow> {
  limits?.signal.throwIfAborted();
  applySessionPolicy(session.defaultSession, appUrl.origin, version);
  Menu.setApplicationMenu(null);

  const window = new BrowserWindow({
    show,
    // 2026-11-28 사용자 결정(ROOT8.7.2.4.14): 이보다 작게 줄이지 못합니다. 1366×768 화면의 125% 배율은
    // 약 1093×614이고 작업 표시줄(약 48)을 빼면 높이가 약 566이라, 그 안에서 최대화되도록 높이는 540입니다.
    // 그 위에서는 화면이 지금처럼 다시 배치됩니다.
    minWidth: 1024,
    minHeight: 540,
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      additionalArguments: ['--wccm-app-version=' + version],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: false,
    },
  });
  const contents = window.webContents;

  applyNavigationPolicy(contents, appUrl.origin);
  contents.ipc.on('wccm:open-external', (event, url: unknown) => {
    const frame = event.senderFrame;
    if (!frame || frame !== contents.mainFrame || !isServerUrl(frame.url, appUrl.origin)) return;

    const target = validateExternalUrl(url);
    if (target) void shell.openExternal(target).catch(() => undefined);
  });

  const lifetime = new AbortController();
  const onClosed = () => lifetime.abort();
  const stopLoading = () => {
    if (window.isDestroyed()) return;
    contents.stop();
    window.destroy();
  };
  window.once('closed', onClosed);
  limits?.signal.addEventListener('abort', stopLoading, { once: true });
  const deadline = limits && setTimeout(stopLoading, limits.timeoutMs).unref();
  try {
    const painted = show ? undefined : once(window, 'ready-to-show', { signal: lifetime.signal });
    await Promise.all([painted, window.loadURL(appUrl.href)]);
    limits?.signal.throwIfAborted();
    return window;
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    throw error;
  } finally {
    clearTimeout(deadline);
    limits?.signal.removeEventListener('abort', stopLoading);
    window.removeListener('closed', onClosed);
    lifetime.abort();
  }
}
