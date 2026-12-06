// 안내, 진행 상태 글, 짧은 알림(FR-TE-01 시험 먼저). 기대 결과:
// - 인터랙션 설계 I-2: 빨강(저장되지 않음, 실패, 충돌)은 alert, 나머지(회색, 노랑, 초록, 파랑)는 status. 색만으로 구분하지 않고 문구를 씀
// - I-4: 실패 안내, 노랑 안내로 초점을 옮길 수 있음
// - I-2, I-8: 짧은 알림은 status이고 3.5초 뒤 저절로 사라짐
// - 디자인 시스템 견본 "안내": .notice .notice-{종류}, .notice-mark, .notice-title, 버튼 줄
import { act, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from '../../src/components/Button';
import { Notice } from '../../src/components/Notice';
import { ProgressText } from '../../src/components/ProgressText';
import { TOAST_MS, ToastProvider, useToast } from '../../src/components/Toast';
import { findA11yViolations } from '../helpers/axe';

describe('Notice', () => {
  it('오류 안내는 alert이고 제목과 설명, 버튼을 함께 그린다(I-2)', () => {
    render(
      <Notice
        tone="error"
        title="저장하지 못했습니다. 입력 내용은 유지되어 있습니다."
        actions={<Button size="sm">다시 저장</Button>}
      >
        권한이 바뀌어 저장할 수 없습니다. 문의 번호 E-1032
      </Notice>,
    );
    const notice = screen.getByRole('alert');
    expect(notice).toHaveClass('notice', 'notice-error');
    expect(notice).toHaveTextContent('저장하지 못했습니다. 입력 내용은 유지되어 있습니다.');
    expect(notice).toHaveTextContent('문의 번호 E-1032');
    expect(screen.getByRole('button', { name: '다시 저장' })).toBeInTheDocument();
  });

  it.each(['warning', 'info', 'success', 'neutral'] as const)('%s 안내는 status다(I-2)', (tone) => {
    render(<Notice tone={tone}>안내 문구</Notice>);
    const notice = screen.getByRole('status');
    expect(notice).toHaveClass('notice', `notice-${tone}`);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('초점을 옮길 수 있게 ref를 받으면 tabIndex -1을 둔다(I-4)', () => {
    function Focused() {
      const ref = useRef<HTMLDivElement>(null);
      return (
        <>
          <Notice tone="warning" ref={ref} title="아직 확인하지 못했습니다.">
            다시 저장하지 말고 잠시 뒤 다시 확인하세요.
          </Notice>
          <Button onClick={() => ref.current?.focus()}>안내로</Button>
        </>
      );
    }
    render(<Focused />);
    const notice = screen.getByRole('status');
    expect(notice).toHaveAttribute('tabindex', '-1');
    act(() => screen.getByRole('button', { name: '안내로' }).click());
    expect(notice).toHaveFocus();
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    const { container } = render(
      <>
        <Notice
          tone="error"
          title="저장하지 못했습니다."
          actions={<Button size="sm">다시 저장</Button>}
        >
          문의 번호 E-1032
        </Notice>
        <Notice tone="neutral">완료된 사건은 진행정보를 수정할 수 없습니다.</Notice>
      </>,
    );
    expect(await findA11yViolations(container)).toEqual([]);
  });
});

describe('ProgressText', () => {
  it('진행 상태 글은 status다(I-2)', () => {
    render(<ProgressText>저장 결과를 확인 중입니다.</ProgressText>);
    const status = screen.getByRole('status');
    expect(status).toHaveClass('progress-text');
    expect(status).toHaveTextContent('저장 결과를 확인 중입니다.');
  });
});

describe('Toast', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** 가짜 시계를 앞으로 돌립니다. act에 값을 돌려주지 않는 함수를 넘겨야 동기로 끝납니다. */
  const tick = (ms: number) =>
    act(() => {
      vi.advanceTimersByTime(ms);
    });

  function ShowButton({ message }: { message: string }) {
    const toast = useToast();
    return <Button onClick={() => toast.show(message)}>보이기</Button>;
  }

  it('짧은 알림은 status이고 3.5초 뒤 사라진다(I-2, I-8)', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <ShowButton message="저장했습니다." />
      </ToastProvider>,
    );
    expect(TOAST_MS).toBe(3500);
    // 검토 R6: 화면 읽기 프로그램이 새 내용을 읽도록 status 영역은 처음부터 있고 안의 내용만 바뀝니다.
    const status = screen.getByRole('status');
    expect(status).toBeEmptyDOMElement();
    act(() => screen.getByRole('button', { name: '보이기' }).click());
    expect(status).toHaveTextContent('저장했습니다.');
    tick(TOAST_MS - 1);
    expect(status).toHaveTextContent('저장했습니다.');
    tick(1);
    expect(status).toBeEmptyDOMElement();
  });

  it('새 알림이 오면 앞 알림을 바꾸고 시간을 다시 센다', () => {
    vi.useFakeTimers();
    function Two() {
      const toast = useToast();
      return (
        <>
          <Button onClick={() => toast.show('저장했습니다.')}>첫째</Button>
          <Button onClick={() => toast.show('등록했습니다.')}>둘째</Button>
        </>
      );
    }
    render(
      <ToastProvider>
        <Two />
      </ToastProvider>,
    );
    act(() => screen.getByRole('button', { name: '첫째' }).click());
    tick(3000);
    act(() => screen.getByRole('button', { name: '둘째' }).click());
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('등록했습니다.');
    tick(3000);
    expect(screen.getByRole('status')).toHaveTextContent('등록했습니다.');
    tick(500);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('공급자 밖에서 쓰면 오류를 낸다', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<ShowButton message="x" />)).toThrow();
    spy.mockRestore();
  });
});
