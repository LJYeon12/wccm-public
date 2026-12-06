import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import { app, BrowserWindow } from 'electron';

const profile = process.env['WCCM_SPLASH_TEST_PROFILE'];
if (!profile) throw new Error('시험용 프로필이 필요합니다.');
app.setPath('userData', profile);
app.setPath('sessionData', profile);

const scenario = process.argv.at(-1);
const captureDir = process.env['WCCM_SPLASH_CAPTURE_DIR'];
const closesDuringStartup = scenario === 'close-loading' || scenario === 'close-wait';
const startsOnline = scenario === 'start' || scenario === 'reduced';
const failureMessage = '서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요.';
if (scenario === 'reduced') app.commandLine.appendSwitch('force-prefers-reduced-motion');

async function until<T>(
  read: () => T | undefined | Promise<T | undefined>,
  description: string,
  timeoutMs = 6_000,
) {
  const deadline = performance.now() + timeoutMs;
  do {
    const result = await read();
    if (result !== undefined) return result;
    await wait(20);
  } while (performance.now() < deadline);
  throw new Error(description);
}

async function capture(window: BrowserWindow, name: string) {
  if (captureDir) {
    const image = await window.webContents.capturePage();
    assert(!image.isEmpty());
    await writeFile(join(captureDir, name + '.png'), image.toPNG());
  }
}

async function expectFailure(splash: BrowserWindow) {
  await until(async () => {
    const notice: unknown = await splash.webContents.executeJavaScript(
      'document.querySelector("[role=alert]").textContent.trim()',
    );
    return notice === failureMessage &&
      (await splash.webContents.executeJavaScript(
        '!document.querySelector("#failure").hidden && !document.querySelector("#retry").hasAttribute("aria-busy")',
      )) === true
      ? true
      : undefined;
  }, '연결 실패 안내를 표시하지 않았습니다.');
  assert.deepEqual(
    BrowserWindow.getAllWindows().map((window) => window.id),
    [splash.id],
  );
}

async function checkStartup() {
  await app.whenReady();
  let requests = 0;
  const server = createServer((request, response) => {
    requests += Number(request.url === '/work');
    if (
      request.url === '/work' &&
      (scenario === 'close-loading' || (scenario === 'timeout' && requests <= 2))
    )
      return;
    const send = () => {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end('<!doctype html><meta charset="utf-8"><h1>업무 창 연결 확인</h1>');
    };
    // 캡처할 때는 로고가 완성된 뒤에도 업무 창을 잠시 기다리게 합니다.
    if (captureDir && scenario === 'start') setTimeout(send, 1500).unref();
    else send();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  assert(![3000, 5173].includes(address.port));

  const url = `http://127.0.0.1:${address.port}/work`;
  if (!startsOnline && !closesDuringStartup && scenario !== 'timeout') {
    server.close();
    await once(server, 'close');
  }
  process.env['WCCM_APP_URL'] = url;

  const windows: BrowserWindow[] = [];
  let splashShownAt = 0;
  let mainShownAt = 0;
  let workLoaded = false;
  let workPainted = false;
  app.on('browser-window-created', (_event, window) => {
    windows.push(window);
    if (windows.length === 1) window.once('show', () => (splashShownAt = performance.now()));
    else {
      window.once('show', () => (mainShownAt = performance.now()));
      window.webContents.once('did-finish-load', () => (workLoaded = true));
      window.once('ready-to-show', () => (workPainted = true));
    }
  });
  if (scenario === 'timeout') {
    const { startDesktop } = await import('../src/startup.js');
    const startWithTimeout: (url: URL, version: string, timeoutMs: number) => Promise<void> =
      startDesktop;
    void startWithTimeout(new URL(url), app.getVersion(), 750).catch(fail);
  } else {
    await import('../src/main.js');
  }

  const splash = await until(() => windows[0], '시작 창을 만들지 않았습니다.');
  // 부하가 큰 Windows에서 로고 파일 로드가 6초를 넘을 수 있습니다.
  await until(() => splash.isVisible() || undefined, '로고 창을 표시하지 않았습니다.', 15_000);
  const contents = splash.webContents;
  assert.equal(new URL(contents.getURL()).protocol, 'file:');
  assert.deepEqual(
    await contents.executeJavaScript('[innerWidth, innerHeight]'),
    [448, 320],
    `로고 창의 표시 영역. 바깥 ${String(splash.getSize())}, 안 ${String(splash.getContentSize())}`,
  );
  assert.equal(await contents.executeJavaScript('typeof require'), 'undefined');
  assert.equal(await contents.executeJavaScript('typeof process'), 'undefined');
  assert.equal(
    await contents.executeJavaScript(`document.fonts.ready.then(() =>
      [...document.fonts].some(font => font.family === 'IBM Plex Sans KR' &&
        font.weight === '600' && font.status === 'loaded'))`),
    true,
  );

  try {
    if (closesDuringStartup) {
      const work = await until(() => windows[1], '숨은 업무 창을 만들지 않았습니다.');
      if (scenario === 'close-loading') {
        await until(() => requests === 1 || undefined, '업무 창의 요청이 시작되지 않았습니다.');
        assert.equal(work.webContents.isLoading(), true);
      } else {
        await until(
          () => (workLoaded && workPainted) || undefined,
          '업무 창이 준비되지 않았습니다.',
        );
        await work.webContents.executeJavaScript('window.onbeforeunload = () => false; void 0');
      }
      assert.equal(work.isVisible(), false);
      splash.close();
      return;
    } else if (startsOnline) {
      assert.equal(await contents.executeJavaScript('document.body.innerText.trim()'), '한결');
      assert.deepEqual(
        await contents.executeJavaScript(`document.getAnimations().map(animation => {
          const {duration, delay} = animation.effect.getTiming();
          return [Math.round(duration), Math.round(delay)];
        })`),
        scenario === 'reduced'
          ? []
          : [
              [340, 0],
              [340, 0],
              [340, 460],
            ],
      );
      await capture(splash, scenario === 'reduced' ? 'electron-reduced' : 'electron-start');
      if (captureDir && scenario === 'start') {
        await contents.executeJavaScript(
          'Promise.all(document.getAnimations().map(a => a.finished))',
        );
        await capture(splash, 'electron-logo');
      }
    } else {
      await expectFailure(splash);
      assert.equal(await contents.executeJavaScript('document.getAnimations().length'), 0);
      assert.equal(
        await contents.executeJavaScript('document.activeElement.textContent.trim()'),
        '다시 시도',
      );
      assert.equal(
        await contents.executeJavaScript(
          `document.body.innerText.includes(${JSON.stringify(url)})`,
        ),
        false,
      );
      if (scenario === 'close') {
        await contents.executeJavaScript('document.querySelector("#close").click()');
        return;
      }

      assert.equal(
        await contents.executeJavaScript(
          'getComputedStyle(document.querySelector("#connection-message")).color',
        ),
        'rgb(218, 30, 40)',
      );
      await capture(splash, scenario === 'timeout' ? 'electron-timeout' : 'electron-failure');

      if (scenario === 'timeout') assert.equal(requests, 1);
      const repeatedAlert = contents.executeJavaScript(`new Promise(resolve => {
        const region = document.querySelector('[role=alert]');
        const observer = new MutationObserver(records => {
          if (records.some(record => [...record.addedNodes].some(node =>
            node.textContent.trim() === ${JSON.stringify(failureMessage)}))) {
            observer.disconnect();
            resolve(true);
          }
        });
        observer.observe(region, {childList: true, subtree: true});
        document.querySelector('#retry').click();
        setTimeout(() => { observer.disconnect(); resolve(false); }, 3000);
      })`);
      const announced: unknown = await repeatedAlert;
      const busy: unknown = await contents.executeJavaScript(
        'document.querySelector("#retry").getAttribute("aria-busy")',
      );
      assert.equal(
        announced,
        true,
        `재시도 실패 문구를 다시 알리지 않았습니다. 요청 ${requests}, 열린 창 ${BrowserWindow.getAllWindows().length}, 재시도 중 ${String(busy)}`,
      );
      await expectFailure(splash);
      if (scenario === 'timeout') assert.equal(requests, 2);

      if (scenario !== 'timeout') {
        server.listen(address.port, '127.0.0.1');
        await once(server, 'listening');
      }
      await contents.executeJavaScript(`{
        const retry = document.querySelector('#retry');
        retry.click();
        retry.click();
      }`);
    }

    const business = await until(
      () =>
        BrowserWindow.getAllWindows().find(
          (window) => window.isVisible() && window.webContents.getURL() === url,
        ),
      '업무 창을 표시하지 않았습니다.',
    );
    await until(
      () => splash.isDestroyed() || undefined,
      '업무 창으로 전환한 뒤 시작 창을 닫지 않았습니다.',
    );
    assert.equal(requests, scenario === 'timeout' ? 3 : 1);
    if (startsOnline)
      assert(mainShownAt - splashShownAt >= 995, '로고 창을 1000ms 전에 닫았습니다.');
    if (scenario === 'start' || scenario === 'retry') {
      await capture(business, scenario === 'start' ? 'electron-work' : 'electron-retry-work');
    }
    process.stdout.write('WCCM splash passed ' + scenario + '\n');
    business.close();
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

if (scenario === 'close' || closesDuringStartup) {
  app.once('will-quit', () => {
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    assert.equal(BrowserWindow.getFocusedWindow(), null);
    process.stdout.write('WCCM splash passed ' + scenario + '\n');
  });
}

function fail(error: unknown) {
  process.stderr.write(String(error instanceof Error ? error.stack : error) + '\n');
  app.exit(1);
}

void checkStartup().catch(fail);
