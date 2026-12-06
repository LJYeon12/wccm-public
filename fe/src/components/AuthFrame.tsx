// 로그인 화면과 같은 가운데 틀(F03 7절, UI 시안 S00~S04). 업무 앱과 /reset 진입이 함께 씁니다(FR-ST-01).
import type { ReactNode } from 'react';
import { BrandMark } from './BrandMark';

/** 업무 진입 전 화면(S-02, S-03)의 위쪽 띠. 업무 메뉴 대신 안내와 사용자, 로그아웃만 둡니다(UI 시안 S02·S03). */
export interface AuthBar {
  hint: string;
  user: string;
  onLogout: () => void;
}

export function AuthFrame({ children, bar }: { children: ReactNode; bar?: AuthBar | undefined }) {
  return (
    <div className="auth-screen">
      <header className={bar ? 'app-system-brand auth-bar' : 'app-system-brand'}>
        <BrandMark />
        <span>한결</span>
        {bar && (
          <>
            <span className="field-help auth-bar-hint">{bar.hint}</span>
            <span className="auth-bar-user">{bar.user}</span>
            <button type="button" className="link link-btn" onClick={bar.onLogout}>
              로그아웃
            </button>
          </>
        )}
      </header>
      <main className="app-system-body">
        <div className="auth-form">{children}</div>
      </main>
    </div>
  );
}
