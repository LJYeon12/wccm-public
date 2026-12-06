import { existsSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// 시험 DB 주소(TEST_DATABASE_URL)는 be/.env나 환경 변수에서만 읽습니다. 저장소에 값을 두지 않습니다.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // 시험 DB에 이전 파일을 적용합니다(test/global-setup.ts).
    globalSetup: ['test/global-setup.ts'],
    // 실제 PostgreSQL을 함께 쓰는 시험이 서로 섞이지 않게 파일을 하나씩 돌립니다.
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // 시작 코드와 생성 파일은 범위 계산에서 뺍니다(BR-TE-19).
      exclude: ['src/server.ts', 'src/generated/**'],
      // 2026-11-10 사용자 결정: 서버 코드만 80% 하한.
      thresholds: { lines: 80, branches: 80, functions: 80, statements: 80 },
    },
  },
});
