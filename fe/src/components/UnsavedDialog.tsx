// 미저장 이동 창과 결과 확인 중 이동 창(부품과 화면 나누기 3절, FR-SV-16, FR-SV-17).
// - unsaved: UI 시안 S-22, S-23, S-53의 미저장 이동 창. "저장하고 나가기"에 초점(I-4). X와 Esc는 이동 취소(I-5).
//   시안처럼 "저장하고 나가기"를 누르면 화면이 창을 닫고 저장합니다. 창 안에 처리 중 상태는 두지 않습니다(검토 R2).
//   결과 모름이나 충돌로 저장할 수 없으면 canSave=false로 저장 버튼을 숨기고 "그냥 나가기"에 초점을 둡니다(S-23 dlgCanSave).
// - pending: F04 4절 "확인 중에 다른 화면으로 가기". "결과 확인하기"(초점)와 "확인하지 않고 나가기"만 두고
//   "저장하고 나가기"는 두지 않습니다. X와 Esc는 머무르기입니다. 본문도 행동 이름을 따릅니다(I-3, S-31, S-23, 검토 R1).
// 문구는 시안과 F04를 그대로 씁니다. 화면마다 다른 제목, 본문, 도움말(S-23, S-53 등)은 속성으로 받습니다.
import { useRef, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Dialog } from './Dialog';

interface Common {
  /** 제목 위의 위치 글자. 예: "환자 등록" */
  kicker?: string | undefined;
  /** X, Esc: 이동하지 않고 이 화면에 남음 */
  onCancel: () => void;
  /** 그냥 나가기, 확인하지 않고 나가기 */
  onLeave: () => void;
  /** 겹친 창을 함께 닫을 때 나가기 뒤 돌아갈 원래 버튼(I-4). */
  leaveFocusTarget?: HTMLElement | null | undefined;
  /** 도움말 줄. 화면마다 다릅니다(S-23 "편집을 계속합니다" 등). null이면 그리지 않습니다(S-51, S-53). */
  help?: string | null | undefined;
  /** 본문 아래 덧붙는 문단(S-23 dlgMine, S-53 leaveMerged 등) */
  children?: ReactNode;
}

export interface UnsavedLeaveProps extends Common {
  kind: 'unsaved';
  title?: string | undefined;
  message?: string | undefined;
  onSaveAndLeave: () => void;
  /** 거짓이면 "저장하고 나가기"를 숨깁니다. 기본은 참입니다. */
  canSave?: boolean | undefined;
  focusLeave?: boolean | undefined;
  continueLabel?: string | undefined;
  /** "저장하고 나가기" 대신 쓸 이름. 예: 인증번호 단계의 "인증하고 나가기"(ROOT8.7.2.4.13). */
  saveLabel?: string | undefined;
}

export interface PendingLeaveProps extends Common {
  kind: 'pending';
  /** 행동 이름. 예: "저장", "등록", "삭제" */
  action: string;
  /** saving: 응답을 기다리는 중, unknown: 결과 확인 중이거나 아직 확인하지 못함 */
  phase: 'saving' | 'unknown';
  /** 같은 화면에 저장하지 않은 수정이 있는 다른 저장 단위가 있음 */
  alsoDirty?: boolean | undefined;
  onCheck: () => void;
}

export type UnsavedDialogProps = UnsavedLeaveProps | PendingLeaveProps;

const UNSAVED_TITLE = '저장하지 않은 수정이 있습니다';
const UNSAVED_MESSAGE = '그냥 나가면 입력한 내용은 남지 않습니다.';
const UNSAVED_HELP = '닫기(X)나 Esc를 누르면 이동하지 않고 입력을 계속합니다.';
const PENDING_DIRTY = '저장하지 않은 수정도 함께 사라집니다.';
const PENDING_HELP = '닫기(X)나 Esc를 누르면 이동하지 않고 이 화면에 남습니다.';

/** F04 4절과 시안 S-31, S-23의 본문. 행동 이름을 넣습니다. */
export function pendingMessage(action: string, phase: 'saving' | 'unknown'): string {
  const lead =
    phase === 'saving'
      ? `${action} 요청을 보냈고 결과를 기다리는 중입니다.`
      : `응답이 끊겨 ${action}됐는지 아직 모릅니다.`;
  return `${lead} 이미 ${action}됐을 수 있으니 결과를 확인한 뒤 나가세요. 지금 나가면 결과 확인을 멈추고, 다시 열었을 때 보이는 내용이 실제로 저장된 내용입니다.`;
}

/** 도움말 줄. 주지 않으면 기본 문구, null이면 그리지 않습니다. */
function Help({ text, fallback }: { text: string | null | undefined; fallback: string }) {
  if (text === null) return null;
  return <p className="field-help">{text ?? fallback}</p>;
}

export function UnsavedDialog(props: UnsavedDialogProps) {
  const primaryRef = useRef<HTMLButtonElement>(null);
  const leaveRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  function leave() {
    returnFocusRef.current = props.leaveFocusTarget ?? null;
    props.onLeave();
  }
  // 창을 연 요소는 이 부품이 처음 그려질 때 한 번만 읽습니다. 두 종류는 Dialog의 key로 나눠, 창이 열린 동안
  // 종류가 바뀌면 새 창으로 다시 엽니다. 제목을 다시 읽히고 첫 초점을 다시 잡기 위해서입니다(FR-SV-16, 17,
  // 8.1 통합 검토 F-R3). 새 창도 처음 창을 연 요소로 돌아갑니다(재검토 R2).
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  if (props.kind === 'unsaved') {
    const canSave = props.canSave ?? true;
    return (
      <Dialog
        key="unsaved"
        opener={opener}
        returnFocusRef={returnFocusRef}
        kicker={props.kicker}
        title={props.title ?? UNSAVED_TITLE}
        onCancel={props.onCancel}
        initialFocusRef={
          (canSave || props.continueLabel) && !props.focusLeave ? primaryRef : leaveRef
        }
        actions={
          <>
            {props.continueLabel && (
              <Button ref={primaryRef} onClick={props.onCancel}>
                {props.continueLabel}
              </Button>
            )}
            <Button ref={leaveRef} onClick={leave}>
              그냥 나가기
            </Button>
            {canSave && (
              <Button ref={primaryRef} variant="primary" onClick={props.onSaveAndLeave}>
                {props.saveLabel ?? '저장하고 나가기'}
              </Button>
            )}
          </>
        }
      >
        <p>{props.message ?? UNSAVED_MESSAGE}</p>
        {props.children}
        <Help text={props.help} fallback={UNSAVED_HELP} />
      </Dialog>
    );
  }

  return (
    <Dialog
      key="pending"
      opener={opener}
      returnFocusRef={returnFocusRef}
      kicker={props.kicker}
      title={`${props.action} 결과를 아직 확인하지 못했습니다`}
      onCancel={props.onCancel}
      initialFocusRef={primaryRef}
      actions={
        <>
          <Button onClick={leave}>확인하지 않고 나가기</Button>
          <Button ref={primaryRef} variant="primary" onClick={props.onCheck}>
            결과 확인하기
          </Button>
        </>
      }
    >
      <p>{pendingMessage(props.action, props.phase)}</p>
      {props.alsoDirty && <p>{PENDING_DIRTY}</p>}
      {props.children}
      <Help text={props.help} fallback={PENDING_HELP} />
    </Dialog>
  );
}
