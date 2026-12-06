// 영역 위 고정 안내(부품과 화면 나누기 3절, 디자인 시스템 "안내").
// 색과 역할은 I-2로 고정합니다. 빨강(저장되지 않음, 실패, 충돌)만 alert이고 나머지는 status입니다(FR-UI-06).
// 저장 흐름이 초점을 옮길 수 있게 ref를 받으면 tabIndex -1을 둡니다(I-4).
import type { ReactNode, Ref } from 'react';

export type NoticeTone = 'error' | 'warning' | 'info' | 'success' | 'neutral';

export interface NoticeProps {
  tone: NoticeTone;
  /** 굵은 첫 줄. 무슨 일이 있었는지 */
  title?: string | undefined;
  /** 이유, 문의 번호, 할 일 */
  children?: ReactNode;
  /** 안내 아래의 비교표처럼 한 줄에 담을 수 없는 내용입니다. */
  details?: ReactNode;
  /** 안내 오른쪽 버튼 줄 */
  actions?: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

export function Notice({ tone, title, children, details, actions, ref }: NoticeProps) {
  return (
    <div
      ref={ref}
      className={`notice notice-${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
      tabIndex={ref ? -1 : undefined}
    >
      <span className="notice-mark" aria-hidden="true" />
      <div className="notice-text">
        {title && <span className="notice-title">{title}</span>}
        {children && <span>{children}</span>}
        {details}
      </div>
      {actions && <div className="btn-row">{actions}</div>}
    </div>
  );
}
