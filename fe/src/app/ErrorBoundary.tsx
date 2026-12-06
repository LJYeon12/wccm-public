import { Component, type ReactNode } from 'react';
import { Notice } from '../components/Notice';

export function SafeErrorScreen() {
  return (
    <main>
      <Notice tone="error" title="화면을 표시하지 못했습니다.">
        프로그램을 다시 열어 주세요. 저장하지 않은 입력은 남지 않습니다.
      </Notice>
    </main>
  );
}

// FR-SY-07: 렌더 오류만 잡으며, 입력과 오류 원문을 로그에 남기지 않습니다.
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <SafeErrorScreen /> : this.props.children;
  }
}
