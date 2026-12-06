import { lstat, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const demoDatabase = 'wccm_mvp_demo';
export const demoStoragePath = fileURLToPath(
  new URL(`../.local-storage/${demoDatabase}`, import.meta.url),
);

export class DemoError extends Error {}

export function assertDemoEnvironment(): void {
  if (process.env['NODE_ENV'] === 'production')
    throw new DemoError('운영 모드에서는 시연 명령을 실행할 수 없습니다.');
}

export function demoDatabaseUrl(value: string | undefined): string {
  const url = URL.parse(value ?? '');
  if (
    !url ||
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    !url.username ||
    !url.password ||
    url.pathname !== `/${demoDatabase}` ||
    /[?#]/u.test(value ?? '')
  ) {
    throw new DemoError(
      'WCCM_DEMO_DATABASE_URL에 127.0.0.1의 시연 전용 DB(wccm_mvp_demo)를 지정하세요.',
    );
  }
  return url.href;
}

export async function prepareDemoStorage(create: boolean, storagePath: string): Promise<void> {
  const parent = dirname(storagePath);
  if (create) await mkdir(parent, { recursive: true, mode: 0o700 });
  if (!(await lstat(parent)).isDirectory()) {
    throw new DemoError('로컬 저장소의 상위 경로가 일반 폴더여야 합니다.');
  }
  if (create) {
    // 실행이 겹치거나 이전 실행의 파일이 있을 때 기존 폴더를 재사용하지 않습니다.
    try {
      await mkdir(storagePath, { mode: 0o700 });
    } catch {
      throw new DemoError('시연 저장소를 새로 만들 수 없습니다. 기존 폴더와 권한을 확인하세요.');
    }
  }
  if (!(await lstat(storagePath)).isDirectory()) {
    throw new DemoError('시연 저장소가 일반 폴더여야 합니다.');
  }
}
