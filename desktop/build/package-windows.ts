import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'electron-builder';

import {
  verifyWindowsFuses,
  windowsBuildOptions,
  windowsOutputDirectory,
  windowsProductName,
} from './windows-config.js';

const projectDir = fileURLToPath(new URL('../../', import.meta.url));
await build(windowsBuildOptions(projectDir, process.env['WCCM_PACKAGED_APP_URL']));

// 리소스 편집과 설치 파일 생성이 끝난 실행 파일을 확인합니다.
await verifyWindowsFuses(
  join(projectDir, windowsOutputDirectory, 'win-unpacked', windowsProductName + '.exe'),
);
