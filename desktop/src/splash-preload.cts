// 샌드박스 preload는 Electron의 제한된 CommonJS 로더를 씁니다.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import electron = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  const failure = document.querySelector<HTMLElement>('#failure');
  const message = document.querySelector<HTMLElement>('#connection-message');
  const announcement = document.querySelector<HTMLElement>('#startup-announcement');
  const retry = document.querySelector<HTMLButtonElement>('#retry');
  const close = document.querySelector<HTMLButtonElement>('#close');
  if (!failure || !message || !announcement || !retry || !close) return;

  const failureMessage = message.textContent?.trim() ?? '';
  let announcementFrame = 0;
  const clearAnnouncement = () => {
    window.cancelAnimationFrame(announcementFrame);
    announcement.textContent = '';
  };

  electron.ipcRenderer.on('splash:play', () => {
    document.body.dataset['startup'] = 'playing';
  });
  electron.ipcRenderer.on('splash:failed', () => {
    document.body.dataset['startup'] = 'failed';
    failure.hidden = false;
    retry.removeAttribute('aria-disabled');
    retry.removeAttribute('aria-busy');
    retry.focus();
    clearAnnouncement();
    // 같은 안내도 빈 알림 영역이 화면에 반영된 뒤 다시 넣어 읽게 합니다.
    announcementFrame = window.requestAnimationFrame(() => {
      announcementFrame = window.requestAnimationFrame(() => {
        announcement.textContent = failureMessage;
      });
    });
  });
  electron.ipcRenderer.on('splash:retrying', () => {
    clearAnnouncement();
    retry.setAttribute('aria-disabled', 'true');
    retry.setAttribute('aria-busy', 'true');
  });
  retry.addEventListener('click', () => {
    if (retry.getAttribute('aria-disabled') === 'true') return;
    electron.ipcRenderer.send('splash:retry');
  });
  close.addEventListener('click', () => electron.ipcRenderer.send('splash:close'));
});
