// 시험 전에 시험 DB에 이전 파일을 적용합니다. 운영과 같은 migrate deploy를 씁니다(BR-SY-10).
// 이름이 _test로 끝나지 않는 DB이면 testDatabaseUrl()이 멈춥니다.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { testDatabaseUrl } from './helpers/db.js';

export default function setup(): void {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const url = testDatabaseUrl();
  execFileSync('npm', ['exec', '--', 'prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
}
