import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

const run = promisify(execFile);

it.each(['start', 'reduced', 'retry', 'close', 'close-loading', 'close-wait', 'timeout'] as const)(
  '실제 Electron에서 시작 창 시나리오를 확인합니다 (%s)',
  async (scenario) => {
    const electron: unknown = createRequire(import.meta.url)('electron');
    if (typeof electron !== 'string') throw new Error('Electron 실행 파일을 찾을 수 없습니다.');

    const dist = new URL('../dist/', import.meta.url);
    const entry = fileURLToPath(new URL('test/electron-splash.js', dist));
    const profile = await mkdtemp(fileURLToPath(new URL('splash-test-', dist)));
    try {
      const { stdout, stderr } = await run(electron, [entry, scenario], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, WCCM_SPLASH_TEST_PROFILE: profile },
        timeout: 27_000,
      });
      expect(stdout).toContain('WCCM splash passed ' + scenario);
      expect(stderr).not.toMatch(/https?:\/\/127\.0\.0\.1:\d+\/work/);
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    }
  },
  31_000,
);
