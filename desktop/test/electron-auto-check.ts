import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { app, type BrowserWindow } from 'electron';

const origin = process.env['WCCM_APP_URL'];
const profile = process.env['WCCM_AUTO_CHECK_PROFILE'];
const caseId = process.env['WCCM_AUTO_CHECK_CASE_ID'];
const loginName = process.env['WCCM_AUTO_CHECK_LOGIN'];
const password = process.env['WCCM_AUTO_CHECK_PASSWORD'];
if (!origin || !profile || !caseId || !loginName || !password)
  throw new Error('자동 확인 시험 설정이 빠졌습니다.');

app.setPath('userData', profile);
app.setPath('sessionData', profile);

async function until(check: () => boolean | Promise<boolean>, description: string) {
  const end = Date.now() + 12_000;
  do {
    if (await check()) return;
    await wait(60);
  } while (Date.now() < end);
  throw new Error(description);
}

const accountPath = '/api/v1/me';
const casePath = '/cases/' + caseId;
const headerPath = '/api/v1' + casePath;

type Observed = { path: string; autoCheck: string | undefined; status: number };

function observeChecks(window: BrowserWindow, serverOrigin: string) {
  const checks: Observed[] = [];
  const pending = new Map<number, string | undefined>();
  const filter = { urls: [serverOrigin + accountPath, serverOrigin + headerPath] };
  const request = window.webContents.session.webRequest;
  request.onSendHeaders(filter, ({ id, requestHeaders }) => {
    const autoCheck = Object.entries(requestHeaders).find(
      ([name]) => name.toLowerCase() === 'x-wccm-auto-check',
    );
    pending.set(id, autoCheck?.[1]);
  });
  request.onCompleted(filter, ({ id, url, statusCode }) => {
    checks.push({ path: new URL(url).pathname, autoCheck: pending.get(id), status: statusCode });
    pending.delete(id);
  });
  return checks;
}

async function expectChecks(checks: Observed[], from: number, label: string) {
  const seen = (path: string) => checks.slice(from).some((item) => item.path === path);
  await until(
    () => seen(accountPath) && seen(headerPath),
    label + '에서 A5와 B11을 받지 못했습니다.',
  );
  for (const { path, autoCheck, status } of checks.slice(from)) {
    assert.equal(status, 200, label + ' ' + path);
    assert.equal(autoCheck, path === headerPath ? '1' : undefined, label + ' ' + path);
  }
}

async function checkWindow(
  serverOrigin: string,
  credentials: { loginName: string; password: string },
) {
  // Renderer DevTools emulates visibility. Observe the real application without attaching it.
  const loaded = new Promise<BrowserWindow>((resolve) => {
    const observeWindow = (_event: Electron.Event, window: BrowserWindow) => {
      window.webContents.once('did-finish-load', () => {
        if (new URL(window.webContents.getURL()).origin !== new URL(serverOrigin).origin) return;
        app.removeListener('browser-window-created', observeWindow);
        if (window.isVisible()) resolve(window);
        else window.once('show', () => resolve(window));
      });
    };
    app.on('browser-window-created', observeWindow);
  });
  await import('../src/main.js');
  const window = await loaded;
  const contents = window.webContents;
  const evaluate = async (script: string): Promise<unknown> => contents.executeJavaScript(script);
  const signedIn = await evaluate(
    'fetch("/api/v1/auth/login", {method: "POST", headers: {"Content-Type": "application/json"}, body:' +
      JSON.stringify(JSON.stringify(credentials)) +
      '}).then(response => response.status)',
  );
  assert.equal(signedIn, 200, '가짜 시험 계정 로그인');

  const checks = observeChecks(window, serverOrigin);
  await window.loadURL(serverOrigin + casePath + '/basic');
  await until(
    () => checks.some((item) => item.path === headerPath && item.status === 200),
    '첫 B11을 받지 못했습니다.',
  );
  assert.equal(checks.find((item) => item.path === headerPath)?.autoCheck, undefined);
  await until(
    () => checks.some((item) => item.path === accountPath && item.status === 200),
    '첫 A5를 받지 못했습니다.',
  );

  await evaluate(`window.wccmAutoCheckEvents = [];
    document.addEventListener('visibilitychange', event =>
      window.wccmAutoCheckEvents.push([document.visibilityState, event.isTrusted]));`);

  window.hide();
  await until(
    async () => (await evaluate('document.visibilityState')) === 'hidden',
    '창이 숨김으로 바뀌지 않았습니다.',
  );
  const beforeVisible = checks.length;
  window.showInactive();
  await expectChecks(checks, beforeVisible, 'visibilitychange');
  assert.equal(await evaluate('document.hasFocus()'), false);
  assert.deepEqual(await evaluate('window.wccmAutoCheckEvents'), [
    ['hidden', true],
    ['visible', true],
  ]);
}

void checkWindow(origin, { loginName, password })
  .then(() => {
    process.stdout.write('WCCM native visibility checks passed\n');
    app.exit(0);
  })
  .catch((error: unknown) => {
    process.stderr.write(String(error instanceof Error ? error.stack : error) + '\n');
    app.exit(1);
  });
