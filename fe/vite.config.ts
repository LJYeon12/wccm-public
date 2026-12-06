import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { Connect, Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const here = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

// 메일 링크는 /reset#<링크 값>입니다(설치형 앱 구조와 배포). Vite 개발·미리보기 서버는 /reset/만 비밀번호 정하기
// 진입으로 내주고 /reset은 업무 앱으로 보내므로, 같은 진입이 되게 주소를 고쳐 넘깁니다. # 뒤는 서버로 오지 않습니다.
// 운영 서버의 /reset 제공은 서버 설정이 맡습니다(ROOT8.2.4.3 실제 메일 확인에서 찾음).
const resetEntry: Connect.NextHandleFunction = (req, _res, next) => {
  if (req.url === '/reset' || req.url?.startsWith('/reset?'))
    req.url = '/reset/' + req.url.slice('/reset'.length);
  next();
};
const resetPath: Plugin = {
  name: 'wccm-reset-entry',
  configureServer: (server) => void server.middlewares.use(resetEntry),
  configurePreviewServer: (server) => void server.middlewares.use(resetEntry),
};

const editorEntry =
  (index: string): Connect.NextHandleFunction =>
  (req, res, next) => {
    const url = req.url;
    if (url === '/editor/' || url?.startsWith('/editor/?')) {
      req.url = '/editor/index.html' + url.slice('/editor/'.length);
    }
    if (req.url?.startsWith('/editor/') && !existsSync(index)) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.end('편집기를 먼저 빌드하세요. npm run build:editor --workspace fe');
      return;
    }
    next();
  };

const editorPath: Plugin = {
  name: 'wccm-editor-entry',
  configureServer: (server) =>
    void server.middlewares.use(editorEntry(here('public/editor/index.html'))),
  configurePreviewServer: (server) =>
    void server.middlewares.use(editorEntry(here('dist/editor/index.html'))),
};

// 진입 화면 두 개: 업무 앱(/)과 비밀번호 정하기(/reset). 화면 기술과 전체 구조 "진입 화면".
export default defineConfig({
  plugins: [react(), resetPath, editorPath],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // 개발 중에는 /api를 로컬 서버(be)로 넘깁니다.
    proxy: { '/api': 'http://127.0.0.1:3000' },
  },
  build: {
    rollupOptions: {
      input: {
        app: here('index.html'),
        reset: here('reset/index.html'),
      },
    },
    // FR-SE-11: 운영 빌드에는 소스맵을 싣지 않습니다.
    sourcemap: false,
  },
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    // 2026-11-28 단독 화면 시험에서 기본 작업자 7개는 436초에 19건 실패,
    // 작업자 2개는 548초에 895건을 모두 통과했습니다. 최대 작업자 수를 낮춰 재실행을 줄입니다.
    maxWorkers: 2,
    // 시험 화면의 주소. 개발 서버(127.0.0.1:3000)와 겹치지 않게 해 흉내 내지 않은 요청이 실제 서버에 닿지 않게 합니다(검토 R2).
    environmentOptions: { jsdom: { url: 'http://wccm.test/' } },
    // 서버 흉내(MSW), 화면 검사 도구, 시험마다 정리. frontend-rules FR-TE-05.
    setupFiles: ['test/setup.ts'],
    // 화면 시험 범위 비율 하한은 두지 않습니다(2026-11-10 사용자 결정).
  },
});
