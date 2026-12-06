// 확인 창과 미저장 이동 창(FR-TE-01 시험 먼저, FR-TE-15). 기대 결과:
// - 인터랙션 설계 I-4: 열리면 위험하지 않은 버튼(미저장 이동 창은 "저장하고 나가기"), 닫히면 연 버튼, 그 버튼이 사라졌으면 화면 제목
// - I-5: Esc와 X는 취소, 열린 동안 Tab은 창 안에서만 돎
// - F04 4절 "확인 중에 다른 화면으로 가기": 제목 "{행동} 결과를 아직 확인하지 못했습니다", 본문 문구, 버튼 "결과 확인하기"(초점)와
//   "확인하지 않고 나가기"만. "저장하고 나가기" 없음. 다른 수정이 있으면 "저장하지 않은 수정도 함께 사라집니다."
// - UI 시안 S-22, S-53 확인 창: 위치 글자(kicker), 제목, 닫기(X), 도움말 "닫기(X)나 Esc를 누르면 …", 버튼 "그냥 나가기", "저장하고 나가기"
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../../src/components/Button';
import { Dialog } from '../../src/components/Dialog';
import { PageHeader } from '../../src/components/Page';
import { UnsavedDialog } from '../../src/components/UnsavedDialog';
import { findA11yViolations } from '../helpers/axe';

function DeleteFlow({ onDelete = () => undefined }: { onDelete?: () => void }) {
  const [open, setOpen] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <PageHeader title="사건 상세" />
      <Button onClick={() => setOpen(true)}>사건 삭제</Button>
      <Button>다른 버튼</Button>
      {open && (
        <Dialog
          title="사건 삭제"
          onCancel={() => setOpen(false)}
          initialFocusRef={cancelRef}
          actions={
            <>
              <Button ref={cancelRef} onClick={() => setOpen(false)}>
                취소
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  onDelete();
                  setOpen(false);
                }}
              >
                삭제
              </Button>
            </>
          }
        >
          <p>삭제하면 복구할 수 없습니다.</p>
        </Dialog>
      )}
    </>
  );
}

describe('Dialog', () => {
  it('body에 붙는 창도 디자인 시스템 범위(.ds) 안에 있다(FR-UI-01, 8.1 통합 검토 F-R1)', async () => {
    const user = userEvent.setup();
    render(<DeleteFlow />);
    await user.click(screen.getByRole('button', { name: '사건 삭제' }));
    expect(screen.getByRole('dialog').closest('.ds')).not.toBeNull();
  });

  it('제목으로 이름이 붙은 모달 창을 그리고 위험하지 않은 버튼에 초점을 둔다(I-4)', async () => {
    const user = userEvent.setup();
    render(<DeleteFlow />);
    await user.click(screen.getByRole('button', { name: '사건 삭제' }));
    const dialog = screen.getByRole('dialog', { name: '사건 삭제' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus();
  });

  it('Esc는 취소이고, 닫히면 창을 연 버튼으로 초점이 돌아간다(I-4, I-5)', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<DeleteFlow onDelete={onDelete} />);
    await user.click(screen.getByRole('button', { name: '사건 삭제' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '사건 삭제' })).toHaveFocus();
  });

  it('닫기(X)도 취소다(I-5)', async () => {
    const user = userEvent.setup();
    render(<DeleteFlow />);
    await user.click(screen.getByRole('button', { name: '사건 삭제' }));
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '사건 삭제' })).toHaveFocus();
  });

  it('열린 동안 Tab과 Shift+Tab은 창 안에서만 돈다(I-5)', async () => {
    const user = userEvent.setup();
    render(<DeleteFlow />);
    await user.click(screen.getByRole('button', { name: '사건 삭제' }));
    const dialog = screen.getByRole('dialog');
    const close = within(dialog).getByRole('button', { name: '닫기' });
    const cancel = within(dialog).getByRole('button', { name: '취소' });
    const remove = within(dialog).getByRole('button', { name: '삭제' });

    expect(cancel).toHaveFocus();
    await user.tab();
    expect(remove).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab();
    expect(cancel).toHaveFocus();
    await user.tab({ shift: true });
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(remove).toHaveFocus();
  });

  it('창이 열린 동안 창 밖은 보조 기술에서 가려진다', async () => {
    const user = userEvent.setup();
    render(<DeleteFlow />);
    await user.click(screen.getByRole('button', { name: '사건 삭제' }));
    expect(screen.queryByRole('button', { name: '다른 버튼' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '다른 버튼' })).toBeInTheDocument();
  });

  it('창을 연 버튼이 사라졌으면 화면 제목으로 초점을 옮긴다(I-4)', async () => {
    const user = userEvent.setup();
    function RemovingFlow() {
      const [open, setOpen] = useState(false);
      const [gone, setGone] = useState(false);
      return (
        <>
          <PageHeader title="환자 상세" />
          {!gone && <Button onClick={() => setOpen(true)}>환자 삭제</Button>}
          {open && (
            <Dialog
              title="환자 삭제"
              onCancel={() => setOpen(false)}
              actions={
                <Button
                  variant="danger"
                  onClick={() => {
                    setGone(true);
                    setOpen(false);
                  }}
                >
                  삭제
                </Button>
              }
            >
              <p>삭제하면 복구할 수 없습니다.</p>
            </Dialog>
          )}
        </>
      );
    }
    render(<RemovingFlow />);
    await user.click(screen.getByRole('button', { name: '환자 삭제' }));
    await user.click(screen.getByRole('button', { name: '삭제' }));
    expect(screen.getByRole('heading', { level: 1, name: '환자 상세' })).toHaveFocus();
  });

  it('"돌아가서 수정"처럼 화면이 정한 칸으로 닫힌 뒤 초점을 옮길 수 있다(I-4, 검토 R3)', async () => {
    const user = userEvent.setup();
    function BackToEdit() {
      const [open, setOpen] = useState(false);
      const fieldRef = useRef<HTMLInputElement>(null);
      return (
        <>
          <label htmlFor="dx">진단명</label>
          <input id="dx" ref={fieldRef} />
          <Button onClick={() => setOpen(true)}>등록</Button>
          {open && (
            <Dialog
              title="덜 입력한 행이 있습니다"
              onCancel={() => setOpen(false)}
              returnFocusRef={fieldRef}
              actions={<Button onClick={() => setOpen(false)}>돌아가서 수정</Button>}
            >
              <p>진단명을 입력하세요.</p>
            </Dialog>
          )}
        </>
      );
    }
    render(<BackToEdit />);
    await user.click(screen.getByRole('button', { name: '등록' }));
    await user.click(screen.getByRole('button', { name: '돌아가서 수정' }));
    expect(screen.getByRole('textbox', { name: '진단명' })).toHaveFocus();
  });

  it('returnFocusRef가 있어도 Esc나 X로 취소하면 창을 연 버튼으로 돌아간다(I-4, 검토 R12)', async () => {
    const user = userEvent.setup();
    function CancelFlow() {
      const [open, setOpen] = useState(false);
      const fieldRef = useRef<HTMLInputElement>(null);
      return (
        <>
          <label htmlFor="dx2">진단명</label>
          <input id="dx2" ref={fieldRef} />
          <Button onClick={() => setOpen(true)}>등록</Button>
          {open && (
            <Dialog
              title="덜 입력한 행이 있습니다"
              onCancel={() => setOpen(false)}
              returnFocusRef={fieldRef}
              actions={<Button onClick={() => setOpen(false)}>돌아가서 수정</Button>}
            >
              <p>진단명을 입력하세요.</p>
            </Dialog>
          )}
        </>
      );
    }
    render(<CancelFlow />);
    await user.click(screen.getByRole('button', { name: '등록' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '등록' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '등록' }));
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.getByRole('button', { name: '등록' })).toHaveFocus();
  });

  it('위치 글자를 제목 위에 보인다', async () => {
    const user = userEvent.setup();
    function KickerFlow() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>열기</Button>
          {open && (
            <Dialog
              kicker="환자 등록"
              title="등록하지 않고 나갈까요?"
              onCancel={() => setOpen(false)}
              actions={<Button onClick={() => setOpen(false)}>확인</Button>}
            >
              <p>그냥 나가면 입력한 내용은 남지 않습니다.</p>
            </Dialog>
          )}
        </>
      );
    }
    render(<KickerFlow />);
    await user.click(screen.getByRole('button', { name: '열기' }));
    const dialog = screen.getByRole('dialog', { name: '등록하지 않고 나갈까요?' });
    expect(within(dialog).getByText('환자 등록')).toBeInTheDocument();
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    const user = userEvent.setup();
    render(<DeleteFlow />);
    await user.click(screen.getByRole('button', { name: '사건 삭제' }));
    expect(await findA11yViolations(screen.getByRole('dialog'))).toEqual([]);
  });
});

describe('UnsavedDialog 미저장 이동 창', () => {
  it('"저장하고 나가기"에 초점을 두고, 그냥 나가기와 저장하고 나가기를 부른다(I-4, S-22)', async () => {
    const user = userEvent.setup();
    const onSaveAndLeave = vi.fn();
    const onLeave = vi.fn();
    render(
      <UnsavedDialog
        kind="unsaved"
        kicker="환자 등록"
        onSaveAndLeave={onSaveAndLeave}
        onLeave={onLeave}
        onCancel={() => undefined}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '저장하지 않은 수정이 있습니다' });
    expect(
      within(dialog).getByText('그냥 나가면 입력한 내용은 남지 않습니다.'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('닫기(X)나 Esc를 누르면 이동하지 않고 입력을 계속합니다.'),
    ).toBeInTheDocument();
    const save = within(dialog).getByRole('button', { name: '저장하고 나가기' });
    expect(save).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: '그냥 나가기' }));
    expect(onLeave).toHaveBeenCalledOnce();
    await user.click(save);
    expect(onSaveAndLeave).toHaveBeenCalledOnce();
  });

  it('화면이 정한 제목과 본문을 쓸 수 있다(S-53)', () => {
    render(
      <UnsavedDialog
        kind="unsaved"
        kicker="공용 폼 설정"
        title="저장하지 않은 설정이 있습니다"
        message="이 양식의 설정을 저장하고 나갈까요?"
        onSaveAndLeave={() => undefined}
        onLeave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '저장하지 않은 설정이 있습니다' });
    expect(within(dialog).getByText('이 양식의 설정을 저장하고 나갈까요?')).toBeInTheDocument();
  });

  it('Esc는 이동을 취소한다(I-5)', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onLeave = vi.fn();
    render(
      <UnsavedDialog
        kind="unsaved"
        onSaveAndLeave={() => undefined}
        onLeave={onLeave}
        onCancel={onCancel}
      />,
    );
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onLeave).not.toHaveBeenCalled();
  });

  // 검토 R2: 시안(S-22 leaveSave, S-23)은 "저장하고 나가기"를 누르면 창을 먼저 닫고 저장합니다. 창 안의 처리 중 상태는 두지 않습니다.

  it('화면이 정한 도움말과 덧붙는 본문을 쓸 수 있다(검토 R4, S-23)', () => {
    render(
      <UnsavedDialog
        kind="unsaved"
        help="닫기(X)나 Esc를 누르면 이동하지 않고 편집을 계속합니다."
        onSaveAndLeave={() => undefined}
        onLeave={() => undefined}
        onCancel={() => undefined}
      >
        <p>내 입력은 남지 않습니다.</p>
      </UnsavedDialog>,
    );
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText('닫기(X)나 Esc를 누르면 이동하지 않고 편집을 계속합니다.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('내 입력은 남지 않습니다.')).toBeInTheDocument();
  });

  it('도움말을 null로 주면 도움말 줄을 그리지 않는다(검토 R15, S-51, S-53)', () => {
    const { baseElement } = render(
      <UnsavedDialog
        kind="unsaved"
        help={null}
        onSaveAndLeave={() => undefined}
        onLeave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(baseElement.querySelector('.dialog .field-help')).toBeNull();
  });

  it('저장할 수 없으면 "저장하고 나가기"를 숨기고 "그냥 나가기"에 초점을 둔다(검토 R4, S-23 dlgCanSave)', () => {
    render(
      <UnsavedDialog
        kind="unsaved"
        canSave={false}
        onSaveAndLeave={() => undefined}
        onLeave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(screen.queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
    expect(screen.getByRole('button', { name: '그냥 나가기' })).toHaveFocus();
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    render(
      <UnsavedDialog
        kind="unsaved"
        kicker="환자 등록"
        onSaveAndLeave={() => undefined}
        onLeave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(await findA11yViolations(screen.getByRole('dialog'))).toEqual([]);
  });
});

describe('UnsavedDialog 결과 확인 중 이동 창', () => {
  // 검토 R1: 본문도 행동 이름을 따릅니다(I-3, 시안 S-31 351줄, S-23 452줄).
  const tail = (action: string) =>
    `이미 ${action}됐을 수 있으니 결과를 확인한 뒤 나가세요. 지금 나가면 결과 확인을 멈추고, 다시 열었을 때 보이는 내용이 실제로 저장된 내용입니다.`;

  it('결과를 모를 때 F04 4절의 제목, 본문, 두 버튼만 두고 "결과 확인하기"에 초점을 둔다', async () => {
    const user = userEvent.setup();
    const onCheck = vi.fn();
    const onLeave = vi.fn();
    render(
      <UnsavedDialog
        kind="pending"
        action="등록"
        phase="unknown"
        kicker="환자 등록"
        onCheck={onCheck}
        onLeave={onLeave}
        onCancel={() => undefined}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '등록 결과를 아직 확인하지 못했습니다' });
    expect(
      within(dialog).getByText(`응답이 끊겨 등록됐는지 아직 모릅니다. ${tail('등록')}`),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('닫기(X)나 Esc를 누르면 이동하지 않고 이 화면에 남습니다.'),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
    const check = within(dialog).getByRole('button', { name: '결과 확인하기' });
    expect(check).toHaveFocus();
    await user.click(check);
    expect(onCheck).toHaveBeenCalledOnce();
    await user.click(within(dialog).getByRole('button', { name: '확인하지 않고 나가기' }));
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it('저장 중이면 기다리는 중이라는 본문을 쓴다', () => {
    render(
      <UnsavedDialog
        kind="pending"
        action="저장"
        phase="saving"
        onCheck={() => undefined}
        onLeave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: '저장 결과를 아직 확인하지 못했습니다' });
    expect(
      within(dialog).getByText(`저장 요청을 보냈고 결과를 기다리는 중입니다. ${tail('저장')}`),
    ).toBeInTheDocument();
  });

  it('다른 저장 단위에 수정이 있으면 함께 사라진다고 더한다', () => {
    render(
      <UnsavedDialog
        kind="pending"
        action="저장"
        phase="unknown"
        alsoDirty
        onCheck={() => undefined}
        onLeave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(screen.getByText('저장하지 않은 수정도 함께 사라집니다.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
  });

  it('Esc와 X는 이 화면에 머무르기다(FR-SV-17)', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onLeave = vi.fn();
    render(
      <UnsavedDialog
        kind="pending"
        action="저장"
        phase="unknown"
        onCheck={() => undefined}
        onLeave={onLeave}
        onCancel={onCancel}
      />,
    );
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '닫기' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    render(
      <UnsavedDialog
        kind="pending"
        action="저장"
        phase="unknown"
        onCheck={() => undefined}
        onLeave={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(await findA11yViolations(screen.getByRole('dialog'))).toEqual([]);
  });
});
