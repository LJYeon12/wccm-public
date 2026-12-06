// Playwright 설정(ROOT8.1.3 D3, D5). 지금은 디자인 시스템 부품의 캡처 비교(FR-TE-02)만 둡니다.
// 시나리오 시험(FR-TE-16, 17)은 시험 계획 README의 fe/e2e/ 위치에 이어 씁니다.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  testIgnore: '**/electron/**',
  // 캡처 파일은 시험 결과가 아니라 비교 기록이라 시험 출력 폴더와 나눕니다. 위치는 spec이 정합니다.
  outputDir: 'e2e/.results',
  fullyParallel: false,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    // FR-UI-17: 1366×768에서 가로 스크롤 없이 보여야 합니다.
    viewport: { width: 1366, height: 768 },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:5173/ds-sample/index.html',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
