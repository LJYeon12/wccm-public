// Sandboxed preloads use Electron's limited CommonJS loader.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import electron = require('electron');

const argumentPrefix = '--wccm-app-version=';
const version = process.argv
  .find((argument) => argument.startsWith(argumentPrefix))
  ?.slice(argumentPrefix.length);
if (!version) throw new Error('앱 버전을 찾을 수 없습니다.');

electron.contextBridge.exposeInMainWorld('wccmShell', {
  version,
  features: ['open-external'],
  openExternal(url: string): void {
    electron.ipcRenderer.send('wccm:open-external', url);
  },
});
