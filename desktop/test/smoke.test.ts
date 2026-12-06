import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

const run = promisify(execFile);

it('실제 Electron 창에서 앱 계약과 외부 연결 차단을 확인합니다', async () => {
  const electron: unknown = createRequire(import.meta.url)('electron');
  if (typeof electron !== 'string') throw new Error('Electron 실행 파일을 찾을 수 없습니다.');

  const dist = new URL('../dist/', import.meta.url);
  const entry = fileURLToPath(new URL('test/electron-smoke.js', dist));
  const profile = await mkdtemp(fileURLToPath(new URL('smoke-', dist)));
  try {
    // The netLog API would create the default session before the desktop policy is applied.
    const logPath = join(profile, 'net-log.json');
    const { stdout } = await run(electron, ['--log-net-log=' + logPath, entry], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, WCCM_SMOKE_PROFILE: profile },
      timeout: 25_000,
      windowsHide: true,
    });
    const origin = /^WCCM desktop smoke passed (http:\/\/127\.0\.0\.1:\d+)\r?$/m.exec(stdout)?.[1];
    expect(origin).toBeDefined();

    const log = await readFile(logPath, 'utf8');
    const requestUrls = [...log.matchAll(/"url"\s*:\s*"(https?:\/\/[^"]+)"/g)].map(
      (match) => match[1] ?? '',
    );
    expect(requestUrls).toContain(origin + '/api/v1/smoke');
    expect([...new Set(requestUrls.filter((url) => new URL(url).origin !== origin))]).toEqual([]);
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
  }
}, 30_000);
