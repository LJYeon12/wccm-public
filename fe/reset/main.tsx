// 비밀번호 정하기(/reset). 메일 링크로 브라우저에서 엽니다. 업무 앱 코드를 싣지 않습니다.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/styles/global.css';
import { ResetPage } from './ResetPage';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ResetPage />
    </StrictMode>,
  );
}
