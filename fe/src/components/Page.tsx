// 업무 화면 본문을 --size-page-max까지 넓히고 가운데에 둡니다(부품과 화면 나누기 2절).
import type { ReactNode } from 'react';

export function Page({ children }: { children: ReactNode }) {
  return <div className="page">{children}</div>;
}

/** 화면 제목을 찾는 선택자. 확인 창을 연 버튼이 사라졌을 때 초점이 이 제목으로 옵니다(I-4). */
export const PAGE_TITLE_SELECTOR = '[data-page-title]';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="page-head">
      {/* tabIndex -1: 초점은 받지만 Tab 순서에는 들지 않습니다(I-4, FR-UI-12). */}
      <h1 className="t-page-title" tabIndex={-1} data-page-title="">
        {title}
      </h1>
      {actions && <div className="btn-row">{actions}</div>}
    </div>
  );
}
