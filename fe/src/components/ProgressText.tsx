// 진행 상태 글: 불러오는 중, 저장 중, 결과 확인 중. 회색 안내이고 화면 읽기 역할은 status입니다(I-2).
import type { ReactNode } from 'react';

export function ProgressText({ children }: { children: ReactNode }) {
  return (
    <span className="progress-text" role="status">
      {children}
    </span>
  );
}
