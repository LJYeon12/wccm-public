import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { app } from 'electron';

import { hasUnsafePackagedSwitch, readPackagedAppUrl } from './packaged-launch.js';
import { resolveAppUrl } from './policy.js';
import { startDesktop } from './startup.js';

// Electron은 연결 실패를 Node 경고 이벤트로 보내며 주소를 넣습니다. 출력 전에 지웁니다.
process.prependListener('warning', (warning) => {
  if (warning.name !== 'electron' || !warning.message.startsWith('Failed to load URL: ')) return;
  warning.message = '앱 페이지를 불러오지 못했습니다.';
  warning.stack = `${warning.name}: ${warning.message}`;
});

app.on('window-all-closed', () => app.quit());

if (
  hasUnsafePackagedSwitch(app.isPackaged, (switchName) => app.commandLine.hasSwitch(switchName))
) {
  process.stderr.write('보안 설정을 바꾸는 실행 옵션을 제거하고 WCCM을 다시 실행하세요.\n');
  app.exit(1);
} else {
  void app
    .whenReady()
    .then(async () => {
      const packagedAppUrl = app.isPackaged
        ? readPackagedAppUrl(await readFile(join(app.getAppPath(), 'package.json'), 'utf8'))
        : undefined;
      const appUrl = resolveAppUrl(process.env['WCCM_APP_URL'], app.isPackaged, packagedAppUrl);
      await startDesktop(appUrl, app.getVersion());
    })
    .catch(() => {
      // 접속 URL에 들어 있는 값은 로그에 쓰지 않습니다.
      process.stderr.write('WCCM 앱을 시작하지 못했습니다. 서버 주소와 연결을 확인하세요.\n');
      app.exit(1);
    });
}
