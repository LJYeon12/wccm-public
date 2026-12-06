import { existsSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectDir = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const outputDirectory = join(projectDir, 'dist');
if (existsSync(outputDirectory)) {
  if (realpathSync(outputDirectory) !== outputDirectory) {
    throw new Error('Windows 패키징 전에 정리할 앱 출력이 프로젝트 밖을 가리킵니다.');
  }
  rmSync(outputDirectory, { recursive: true });
}
