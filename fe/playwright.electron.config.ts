import { defineConfig } from '@playwright/test';

// 실제 껍데기를 쓰므로 브라우저 대역 서버와 동시에 돌리지 않습니다.
export default defineConfig({
  testDir: 'e2e/electron',
  outputDir: 'e2e/.results/electron',
  workers: 1,
  reporter: 'list',
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 5173 --strictPort',
    url: 'http://127.0.0.1:5173/editor/',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
