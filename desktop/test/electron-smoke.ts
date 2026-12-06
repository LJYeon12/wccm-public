import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { RequestListener, Server } from 'node:http';

import { app, BrowserWindow, shell } from 'electron';
import type { WebContents } from 'electron';

import { createMainWindow } from '../src/window.js';

const profile = process.env['WCCM_SMOKE_PROFILE'];
if (!profile) throw new Error('시험용 프로필이 필요합니다.');
app.setPath('userData', profile);
app.setPath('sessionData', profile);

async function listen(servers: Server[], handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  assert.notEqual(address.port, 5173);
  return 'http://127.0.0.1:' + String(address.port);
}

function blockedNavigation(
  contents: WebContents,
  name: 'will-frame-navigate' | 'will-redirect',
  target: string,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const listener = (event: { url: string; defaultPrevented: boolean }) => {
      if (event.url !== target) {
        reject(new Error('예상한 주소로의 이동과 다릅니다.'));
        return;
      }
      resolve(event.defaultPrevented);
    };
    if (name === 'will-frame-navigate') contents.once('will-frame-navigate', listener);
    else contents.once('will-redirect', listener);
  });
}

async function assertShell(contents: WebContents, version: string): Promise<void> {
  const result: unknown = await contents.executeJavaScript(`({
    keys: Object.keys(window.wccmShell).sort(),
    frozen: Object.isFrozen(window.wccmShell),
    featuresFrozen: Object.isFrozen(window.wccmShell.features),
    version: window.wccmShell.version,
    features: window.wccmShell.features,
    openExternal: typeof window.wccmShell.openExternal,
    require: typeof window.require,
    process: typeof window.process
  })`);
  assert.deepEqual(result, {
    keys: ['features', 'openExternal', 'version'],
    frozen: true,
    featuresFrozen: true,
    version,
    features: ['open-external'],
    openExternal: 'function',
    require: 'undefined',
    process: 'undefined',
  });
}

async function assertExternalLink(contents: WebContents): Promise<void> {
  const opened: string[] = [];
  const openExternal = shell.openExternal.bind(shell);
  shell.openExternal = (url) => {
    opened.push(url);
    return Promise.resolve();
  };
  try {
    for (const url of ['http://example.test/update', 'https://example.test/update']) {
      const received = new Promise<void>((resolve) => {
        contents.ipc.once('wccm:open-external', () => resolve());
      });
      await contents.executeJavaScript(`window.wccmShell.openExternal(${JSON.stringify(url)})`);
      await received;
    }
    assert.deepEqual(opened, ['https://example.test/update']);
  } finally {
    shell.openExternal = openExternal;
  }
}

async function verifyWindow(
  win: BrowserWindow,
  origin: string,
  outside: string,
  version: string,
): Promise<void> {
  const contents = win.webContents;
  // 2026-11-28 사용자 답 "1024×600 (권장)"의 뜻(125% 배율 노트북에서 최대화)에 맞춰 높이는 540(ROOT8.7.2.4.14).
  assert.deepEqual(win.getMinimumSize(), [1024, 540]);
  win.setContentSize(800, 400);
  const [width = 0, height = 0] = win.getSize();
  assert.ok(width >= 1024 && height >= 540, `줄인 창 크기 ${width}×${height}`);
  assert.equal(contents.session.isSpellCheckerEnabled(), false);
  assert.deepEqual(contents.session.getSpellCheckerLanguages(), []);
  await assertShell(contents, version);
  await assertExternalLink(contents);

  const status: unknown = await contents.executeJavaScript(
    'fetch("/api/v1/smoke").then((response) => response.status)',
  );
  assert.equal(status, 200);

  const startUrl = contents.getURL();
  const target = outside + '/outside';
  const prevented = blockedNavigation(contents, 'will-frame-navigate', target);
  await contents.executeJavaScript(`void (location.href = ${JSON.stringify(target)})`);
  assert.equal(await prevented, true);

  const loaded = once(contents, 'did-finish-load');
  await contents.executeJavaScript(`void (location.href = "/next")`);
  await loaded;
  assert.equal(contents.getURL(), origin + '/next');
  assert.notEqual(contents.getURL(), startUrl);

  const redirected = blockedNavigation(contents, 'will-redirect', target);
  const aborted = assert.rejects(contents.loadURL(origin + '/redirect'));
  assert.equal(await redirected, true);
  await aborted;
  assert.equal(contents.getURL(), origin + '/next');

  const popup: unknown = await contents.executeJavaScript(
    `window.open(${JSON.stringify(target)}, '_blank') === null`,
    true,
  );
  assert.equal(popup, true);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
}

async function smoke(): Promise<string> {
  await app.whenReady();
  const version = '1.2.3';
  const servers: Server[] = [];
  let outsideRequests = 0;
  let win: BrowserWindow | undefined;
  const observations = new Map<
    string,
    [string | string[] | undefined, string | string[] | undefined]
  >();

  try {
    const outside = await listen(servers, (_request, response) => {
      outsideRequests += 1;
      response.end('outside');
    });
    const origin = await listen(servers, (request, response) => {
      const path = request.url ?? '';
      observations.set(path, [
        request.headers['x-wccm-client'],
        request.headers['x-wccm-app-version'],
      ]);

      if (path === '/redirect') {
        response.writeHead(302, { Location: outside + '/outside' });
        response.end();
      } else if (path === '/asset.css') {
        response.writeHead(200, { 'Content-Type': 'text/css' });
        response.end('body { margin: 0 }');
      } else if (path === '/api/v1/smoke') {
        response.end('ok');
      } else {
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        response.end(
          '<!doctype html><link rel="stylesheet" href="/asset.css"><textarea spellcheck="true"></textarea>',
        );
      }
    });

    win = await createMainWindow(new URL(origin), version, false);
    await verifyWindow(win, origin, outside, version);

    for (const path of ['/', '/asset.css', '/api/v1/smoke', '/next', '/redirect']) {
      assert.deepEqual(observations.get(path), ['app', version], path);
    }
    assert.equal(outsideRequests, 0);

    return origin;
  } finally {
    win?.destroy();
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  }
}

void smoke()
  .then((origin) => {
    process.stdout.write('WCCM desktop smoke passed ' + origin + '\n');
    app.exit(0);
  })
  .catch((error: unknown) => {
    process.stderr.write(String(error instanceof Error ? error.stack : error) + '\n');
    app.exit(1);
  });
