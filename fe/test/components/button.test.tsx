// 버튼과 막힘 이유(FR-TE-01 시험 먼저). 기대 결과:
// - 인터랙션 설계 I-1: 처리 중 버튼은 disabled 대신 aria-disabled와 aria-busy, 글자를 "저장하는 중…"처럼 바꾸고 다시 누를 수 없음. 초점을 잃지 않음
// - F04 2절: 결과 모름, 충돌로 막힐 때는 disabled 그대로
// - FR-UI-09, FR-UI-10: 권한이나 상태로 막은 행동은 숨기지 않고 aria-disabled로 막고 이유를 설명으로 연결(디자인 시스템 견본 "비활성과 이유")
// - F03 2절: quiet는 .btn.btn-ghost.btn-quiet
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../../src/components/Button';
import { DisabledReason } from '../../src/components/DisabledReason';
import { findA11yViolations } from '../helpers/axe';

describe('Button', () => {
  it('기본은 type="button"이고 디자인 시스템 이름을 붙인다', () => {
    render(<Button variant="primary">저장</Button>);
    const button = screen.getByRole('button', { name: '저장' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('btn', 'btn-primary');
  });

  it('조용한 글자 버튼은 글자 버튼 위에 quiet를 더하고, 작은 크기를 붙인다', () => {
    render(
      <Button variant="quiet" size="sm">
        열기
      </Button>,
    );
    expect(screen.getByRole('button', { name: '열기' })).toHaveClass(
      'btn',
      'btn-ghost',
      'btn-quiet',
      'btn-sm',
    );
  });

  it('variant를 주지 않으면 보조 버튼이다', () => {
    render(<Button>취소</Button>);
    expect(screen.getByRole('button', { name: '취소' })).toHaveClass('btn', 'btn-secondary');
  });

  it('처리 중이면 aria-disabled와 aria-busy이고 글자를 바꾸며 누름을 무시한다(I-1)', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button variant="primary" busy busyLabel="저장하는 중…" onClick={onClick}>
        저장
      </Button>,
    );
    const button = screen.getByRole('button', { name: '저장하는 중…' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).not.toBeDisabled();
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('처리 중으로 바뀌어도 초점이 버튼에 남는다(I-1)', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Button variant="primary">저장</Button>);
    await user.tab();
    expect(screen.getByRole('button', { name: '저장' })).toHaveFocus();
    rerender(
      <Button variant="primary" busy busyLabel="저장하는 중…">
        저장
      </Button>,
    );
    expect(screen.getByRole('button', { name: '저장하는 중…' })).toHaveFocus();
  });

  it('처리 중에 Enter를 눌러도 누름을 무시한다', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button variant="primary" busy busyLabel="저장하는 중…" onClick={onClick}>
        저장
      </Button>,
    );
    await user.tab();
    await user.keyboard('{Enter}');
    expect(onClick).not.toHaveBeenCalled();
  });

  it('결과 모름이나 충돌로 막을 때는 disabled를 그대로 쓴다(F04 2절)', () => {
    render(
      <Button variant="primary" disabled>
        저장
      </Button>,
    );
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    const { container } = render(
      <>
        <Button variant="primary">저장</Button>
        <Button variant="danger">삭제</Button>
        <Button variant="ghost" busy busyLabel="불러오는 중…">
          다시 불러오기
        </Button>
      </>,
    );
    expect(await findA11yViolations(container)).toEqual([]);
  });
});

describe('DisabledReason', () => {
  it('막힌 버튼을 aria-disabled로 두고 이유를 설명으로 연결한다(FR-UI-09, FR-UI-10)', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <DisabledReason reason="현재 담당자와 관리자만 할 수 있습니다.">
        {(blocked) => (
          <>
            <Button {...blocked} onClick={onClick}>
              사건 완료
            </Button>
            <Button {...blocked}>담당 변경</Button>
          </>
        )}
      </DisabledReason>,
    );
    for (const name of ['사건 완료', '담당 변경']) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).not.toBeDisabled();
      expect(button).toHaveAccessibleDescription('현재 담당자와 관리자만 할 수 있습니다.');
    }
    await user.click(screen.getByRole('button', { name: '사건 완료' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('막힌 버튼도 Tab으로 초점을 받아 이유를 들을 수 있다', async () => {
    const user = userEvent.setup();
    render(
      <DisabledReason reason="완료된 사건입니다.">
        {(blocked) => <Button {...blocked}>재해일지 추가</Button>}
      </DisabledReason>,
    );
    await user.tab();
    expect(screen.getByRole('button', { name: '재해일지 추가' })).toHaveFocus();
  });

  it('이유가 없으면 막지 않고 이유 글도 그리지 않는다', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <DisabledReason reason={null}>
        {(blocked) => (
          <Button {...blocked} onClick={onClick}>
            사건 완료
          </Button>
        )}
      </DisabledReason>,
    );
    const button = screen.getByRole('button', { name: '사건 완료' });
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).not.toHaveAttribute('aria-describedby');
    await user.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    const { container } = render(
      <DisabledReason reason="현재 담당자와 관리자만 할 수 있습니다.">
        {(blocked) => <Button {...blocked}>사건 완료</Button>}
      </DisabledReason>,
    );
    expect(await findA11yViolations(container)).toEqual([]);
  });
});
