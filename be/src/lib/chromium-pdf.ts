// 서버 Chromium으로 HWP·HWPX를 PDF로 만듭니다(기술 설계 01 "PDF: 시험과 같은 Playwright Chromium",
// 출력 시험 .dev/spikes/rhwp-output). rhwp가 쪽마다 SVG를 그리고 Chromium 인쇄 엔진이 PDF로 저장합니다.
// 지키는 것(API 04 3절 N5, BR-SE-09, BR-SE-10):
// - 페이지는 바깥 네트워크와 서버 파일에 닿지 못합니다. 세 겹으로 막습니다.
//   1) HTTP: 가짜 출처의 정해진 주소만 응답하고 나머지는 끊습니다. WebSocket은 열자마자 닫습니다.
//   2) CSP: 스크립트는 같은 출처 파일만, 연결도 같은 출처만 받습니다. 문서 SVG에 스크립트가 섞여도 돌지 않습니다.
//   3) 이름 찾기(DNS): 실행 인자 --host-resolver-rules로 Chromium 네트워크 스택의 이름 찾기를 모두 실패하게
//      합니다. WebRTC처럼 이 이름 찾기를 거치지 않을 수 있는 경로가 막히는지는 확인하지 않았습니다(2026-11-20 K6).
// - 글꼴과 rhwp는 서버에 넣어 둔 것만 씁니다. 업무 화면과 편집기가 쓰는 글꼴을 같은 경로로 공급합니다.
// - Chromium은 관리자 권한 없이 격리(sandbox)해 실행합니다. 작업마다 새 문맥(context)을 열고 닫아 남기지 않습니다.
// - 시간 한도는 PdfQueue가 겁니다. 중단 신호를 받으면 어느 단계에서든 문맥을 닫아 작업을 끝냅니다.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
  type Route,
} from 'playwright-core';
import type { PdfRenderer } from './pdf.js';

const ORIGIN = 'https://pdf.wccm.invalid';
/** 문맥이나 Chromium을 닫을 때 기다리는 시간. 문맥이 넘기면 그 Chromium을 끕니다(dispose). */
const CLOSE_WAIT_MS = 5_000;
/** Chromium 켜기 한도. PDF 시간 한도(기본 60초)보다 짧게 둡니다(2026-11-20 지휘 결정 R4). */
const LAUNCH_TIMEOUT_MS = 20_000;
const FONT_FILE = /^[A-Za-z0-9._-]+\.(css|woff2|woff|ttf|otf)$/;
const FONT_TYPES: Record<string, string> = {
  css: 'text/css; charset=utf-8',
  woff2: 'font/woff2',
  woff: 'font/woff',
  ttf: 'font/ttf',
  otf: 'font/otf',
};

/** 문서 SVG가 쓰는 style 속성 때문에 style만 inline을 받습니다. 스크립트는 같은 출처 파일과 WASM만 받습니다. */
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "connect-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// 글꼴 폴더의 fonts.css가 @font-face를 정합니다. 시험에서 폴더를 생략하면 Chromium 기본 글꼴을 씁니다.
const PAGE = `<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/fonts/fonts.css"><link rel="stylesheet" href="/app.css">
<body><div id="v"></div><script type="module" src="/app.js"></script>`;

const STYLE = `@page{margin:0}body{margin:0;background:#fff}.pg{overflow:hidden;break-after:page}
.pg:last-child{break-after:auto}`;

const SCRIPT = `function refreshFilledTables(doc) {
  const tables = new Map();
  for (const { name, fieldType, location } of JSON.parse(doc.getFieldList())) {
    const cell = location?.path?.[0];
    if (fieldType !== 'clickhere' || typeof name !== 'string' ||
        !name.startsWith('wccm_') || cell?.type !== 'cell') continue;
    const position = [location.sectionIndex, location.paraIndex, cell.controlIndex];
    tables.set(position.join(':'), position);
  }
  if (tables.size === 0) return;
  doc.beginBatch();
  try {
    for (const position of tables.values()) {
      if (!JSON.parse(doc.setTableProperties(...position, '{}')).ok) {
        throw new Error('표 배치를 다시 계산하지 못했습니다.');
      }
    }
  } finally {
    doc.endBatch();
  }
}

try {
  const { default: init, HwpDocument } = await import('/rhwp/rhwp.js');
  await init({ module_or_path: '/rhwp/rhwp_bg.wasm' });
  const bytes = new Uint8Array(await (await fetch('/input')).arrayBuffer());
  let doc = new HwpDocument(bytes);
  try {
    if (doc.getSourceFormat() === 'hwp') {
      try {
        // 앱 누름틀을 채운 HWP를 다시 열면 표의 줄 높이가 달라질 수 있습니다.
        refreshFilledTables(doc);
      } catch {
        // 배치 보정에 실패하면 기존 렌더러와 같이 원본을 그립니다.
        doc.free();
        doc = null;
        doc = new HwpDocument(bytes);
      }
    }
    const first = JSON.parse(doc.getPageInfo(0));
    const view = document.getElementById('v');
    for (let i = 0; i < doc.pageCount(); i++) {
      const info = JSON.parse(doc.getPageInfo(i));
      const page = document.createElement('div');
      page.className = 'pg';
      page.style.width = info.width + 'px';
      page.style.height = info.height + 'px';
      // rhwp는 쪽마다 같은 잘림 영역 ID를 만들 수 있습니다. 참조 범위를 각 쪽 안으로 제한합니다.
      const drawing = page.attachShadow({ mode: 'open' });
      drawing.innerHTML = doc.renderPageSvg(i);
      // 세 체크 기호에만 같은 웹 글꼴을 앞세웁니다. 다른 글자는 원래 글꼴을 씁니다.
      for (const text of drawing.querySelectorAll('text[font-family]')) {
        if (/[□☐☑]/u.test(text.textContent)) {
          text.setAttribute('font-family', "'Noto Sans Symbols 2'," + text.getAttribute('font-family'));
        }
      }
      drawing.firstElementChild.style.display = 'block';
      view.append(page);
    }
    // SVG의 글꼴이 필요하다고 Chromium이 판단한 뒤 로드 완료를 기다립니다.
    view.getBoundingClientRect();
    await document.fonts.ready;
    window.__pdf = { width: first.width, height: first.height };
  } finally {
    doc?.free();
  }
} catch {
  window.__pdf = { failed: true };
}`;

export interface ChromiumPdfOptions {
  /** 화면과 같은 무료 대체 글꼴 폴더(PDF_FONT_DIR). 빈 값은 글꼴 없는 시험에 씁니다. */
  fontDir: string;
}

export class ChromiumPdfRenderer implements PdfRenderer {
  private browser: Promise<Browser> | undefined;
  private readonly rhwpJs = fileURLToPath(new URL('rhwp.js', import.meta.resolve('@rhwp/core')));
  private readonly rhwpWasm = fileURLToPath(
    new URL('rhwp_bg.wasm', import.meta.resolve('@rhwp/core')),
  );

  constructor(private readonly options: ChromiumPdfOptions) {}

  /**
   * 중단 신호가 오면 Playwright 호출이 끝나기를 기다리지 않고 바로 거절합니다. 닫히는 문맥 위의 호출이 끝나지 않는
   * 일이 있어서입니다(2026-11-19 실제 Chromium 시험). 문맥 정리는 dispose가 시간 한도를 두고 합니다.
   */
  async render(
    file: { path: string; format: 'hwp' | 'hwpx' },
    signal: AbortSignal,
  ): Promise<Buffer> {
    signal.throwIfAborted();
    const job: { context?: BrowserContext } = {};
    // 처리기를 Chromium을 켜기 전에 답니다. 켜는 동안 시간이 다 돼도 바로 거절합니다.
    let onAbort: () => void = () => undefined;
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error('PDF 만들기를 중단했습니다.'));
      signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([this.draw(file, signal, job), aborted]);
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (job.context) await this.dispose(job.context);
    }
  }

  private async draw(
    file: { path: string; format: 'hwp' | 'hwpx' },
    signal: AbortSignal,
    job: { context?: BrowserContext },
  ): Promise<Buffer> {
    const browser = await this.launch();
    signal.throwIfAborted();
    const context = await browser.newContext({
      javaScriptEnabled: true,
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    // render가 이미 끝났으면(중단) 여기서 만든 문맥을 직접 닫습니다.
    if (signal.aborted) {
      await this.dispose(context);
      throw new Error('PDF 만들기를 중단했습니다.');
    }
    job.context = context;
    const page = await this.sandboxPage(context, file.path);
    await page.goto(`${ORIGIN}/`);
    // 글자 식은 페이지 안에서 eval로 돌아 CSP에 막히므로 함수로 넘깁니다(서버 코드에는 DOM 타입이 없어
    // globalThis를 씀). 여기서는 한도 없이 기다리고, 시간 한도는 PdfQueue의 중단 신호가 겁니다.
    type PdfState = { width?: number; height?: number; failed?: boolean };
    await page.waitForFunction(() => '__pdf' in globalThis, undefined, { timeout: 0 });
    const size = await page.evaluate(() => (globalThis as unknown as { __pdf: PdfState }).__pdf);
    if (size.failed || !size.width || !size.height)
      throw new Error('rhwp가 쪽을 그리지 못했습니다.');
    return page.pdf({
      width: `${size.width}px`,
      height: `${size.height}px`,
      printBackground: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    });
  }

  /** 격리 설정(경로 처리, WebSocket 닫기)을 한 문맥에 페이지를 열고 가짜 출처로 갑니다. */
  private async sandboxPage(context: BrowserContext, inputPath: string): Promise<Page> {
    await context.routeWebSocket(/.*/, (socket) => socket.close());
    await context.route('**/*', (route) => this.serve(route, inputPath));
    const page = await context.newPage();
    await page.goto(`${ORIGIN}/`);
    return page;
  }

  /**
   * PDF와 같은 격리 설정의 페이지를 엽니다. 격리 확인(실제 Chromium 시험, 점검)에만 씁니다. 다 쓴 뒤 close를
   * 꼭 부릅니다.
   */
  async openSandboxPage(inputPath: string): Promise<{ page: Page; close: () => Promise<void> }> {
    const browser = await this.launch();
    const context = await browser.newContext({ javaScriptEnabled: true, serviceWorkers: 'block' });
    try {
      return {
        page: await this.sandboxPage(context, inputPath),
        close: () => this.dispose(context),
      };
    } catch (error) {
      await this.dispose(context);
      throw error;
    }
  }

  /** 지금 열린 문맥 수. 작업이 끝나면 0이어야 합니다(점검과 시험). Chromium이 꺼져 있으면 0입니다. */
  async openContextCount(): Promise<number> {
    const launching = this.browser;
    if (!launching) return 0;
    try {
      return (await launching).contexts().length;
    } catch {
      return 0;
    }
  }

  /**
   * 문맥을 닫습니다. 진행 중인 경로 처리기를 기다리지 않게 먼저 떼어 냅니다. 정해진 시간 안에 닫히지 않으면 그
   * 문맥의 Chromium을 끄고, 다음 요청이 새로 켭니다(남은 문맥이 메모리를 잡고 있지 않게).
   */
  private async dispose(context: BrowserContext): Promise<void> {
    const closing = context
      .unrouteAll({ behavior: 'ignoreErrors' })
      .catch(() => undefined)
      .then(() => context.close())
      .then(
        () => true,
        () => true,
      );
    const closed = await Promise.race([closing, sleep(CLOSE_WAIT_MS).then(() => false)]);
    if (!closed) await this.closeBrowser(context.browser());
  }

  /** 서버를 끌 때 부릅니다. 켜기에 실패했거나 이미 끊겼어도 오류를 내지 않고, 오래 걸리면 기다리지 않습니다. */
  async close(): Promise<void> {
    const launching = this.browser;
    this.browser = undefined;
    if (!launching) return;
    const browser = await launching.catch(() => null);
    await this.closeBrowser(browser);
  }

  /** 정해진 Chromium 하나를 끕니다. 그것이 지금 쓰는 것이면 잊어서 다음 요청이 새로 켜게 합니다. */
  private async closeBrowser(browser: Browser | null): Promise<void> {
    if (!browser) return;
    const current = this.browser ? await this.browser.catch(() => null) : null;
    if (current === browser) this.browser = undefined;
    await Promise.race([browser.close().catch(() => undefined), sleep(CLOSE_WAIT_MS)]);
  }

  private launch(): Promise<Browser> {
    if (this.browser) return this.browser;
    // 처리기는 지금 기억한 켜기가 바로 이것일 때만 지웁니다. 끊긴 옛 Chromium의 알림이 새로 켠 것을 잊게 하지
    // 않기 위해서입니다(2026-11-20 지휘 결정 R1).
    const launching: Promise<Browser> = chromium
      .launch({
        headless: true,
        chromiumSandbox: true,
        timeout: LAUNCH_TIMEOUT_MS,
        args: ['--host-resolver-rules=MAP * ~NOTFOUND'],
      })
      .then(
        (browser) => {
          browser.on('disconnected', () => {
            if (this.browser === launching) this.browser = undefined;
          });
          return browser;
        },
        (error: unknown) => {
          // 실패한 켜기를 기억하지 않습니다. 다음 요청이 다시 켜 봅니다.
          if (this.browser === launching) this.browser = undefined;
          throw error;
        },
      );
    this.browser = launching;
    return launching;
  }

  /** 가짜 출처의 정해진 주소만 응답합니다. 그 밖의 요청(바깥 사이트, 다른 출처)은 모두 끊습니다. */
  private async serve(route: Route, inputPath: string): Promise<void> {
    const url = new URL(route.request().url());
    if (url.origin !== ORIGIN) return route.abort('blockedbyclient');
    const send = (body: string | Buffer, contentType: string, headers?: Record<string, string>) =>
      route.fulfill({ status: 200, body, contentType, ...(headers ? { headers } : {}) });
    try {
      switch (url.pathname) {
        case '/':
          return await send(PAGE, 'text/html; charset=utf-8', { 'Content-Security-Policy': CSP });
        case '/app.js':
          return await send(SCRIPT, 'text/javascript; charset=utf-8');
        case '/app.css':
          return await send(STYLE, 'text/css; charset=utf-8');
        case '/rhwp/rhwp.js':
          return await send(await readFile(this.rhwpJs), 'text/javascript; charset=utf-8');
        case '/rhwp/rhwp_bg.wasm':
          return await send(await readFile(this.rhwpWasm), 'application/wasm');
        case '/input':
          return await send(await readFile(inputPath), 'application/octet-stream');
      }
      const name = url.pathname.startsWith('/fonts/') ? url.pathname.slice('/fonts/'.length) : '';
      if (this.options.fontDir && FONT_FILE.test(name)) {
        const extension = name.slice(name.lastIndexOf('.') + 1);
        return await send(
          await readFile(join(this.options.fontDir, name)),
          FONT_TYPES[extension] ?? 'application/octet-stream',
        );
      }
      if (name === 'fonts.css') return await send('', 'text/css; charset=utf-8');
      return await route.fulfill({ status: 404, body: '' });
    } catch {
      return route.fulfill({ status: 404, body: '' }).catch(() => undefined);
    }
  }
}
