import { randomInt } from 'node:crypto';
import { ChromiumPdfRenderer } from '../../../be/src/lib/chromium-pdf';
import { startOutputServer } from '../fixtures/live-document-server';
import { createManualServerShutdown } from './manual-server-shutdown';

const origin = 'http://127.0.0.1:5173';
const password = randomInt(1000, 10_000).toString();
const render = new ChromiumPdfRenderer({ fontDir: '' });
const shutdown = createManualServerShutdown(process.stdin, process);
try {
  const server = await startOutputServer({
    render,
    origin,
    password,
    minAppVersion: '0.0.0',
    role: 'admin',
    withSetupDraft: true,
  });
  try {
    process.stdout.write(
      [
        '가짜 자료를 사용하는 시험 서버를 열었습니다.',
        '로그인 이름  ' + server.loginName,
        '이번 실행의 시험 비밀번호  ' + password,
        '시험 사건  시험 출력 사건',
        '공용 폼 설정에 사용할 양식  ' + server.forms[0]?.formName,
        '앱과 화면 서버를 닫은 뒤 여기서 Enter를 누르면 시험 자료를 정리하고 서버를 닫습니다.',
      ].join('\n') + '\n',
    );
    await shutdown.wait();
  } finally {
    await server.close();
  }
} finally {
  try {
    await render.close();
  } finally {
    shutdown.dispose();
  }
}
