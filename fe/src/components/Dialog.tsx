// 확인 창(부품과 화면 나누기 3절, 디자인 시스템 "확인 창", UI 시안의 확인 창 모양 D4).
// - 열리면 initialFocusRef(위험하지 않은 버튼)에 초점을 둡니다. 없으면 본문과 버튼 줄의 첫 조작 요소입니다(I-4).
// - 닫히면 returnFocusRef(예: "돌아가서 수정"이면 첫 번째 덜 입력한 칸), 없으면 창을 연 요소로 초점을 되돌리고,
//   그 요소가 사라졌으면 화면 제목으로 옮깁니다(I-4, 검토 R3).
// - 창이 닫히는 같은 때에 다른 창을 곧바로 연다면(예: 확인 뒤 결과 창), 부모가 처음 연 요소를 opener로 넘깁니다.
//   넘기지 않으면 새 창이 이전 창의 버튼을 연 요소로 기억합니다(8.1 최종 검토 R5).
// - S-50의 편집 창 위에 미저장 이동 창이 열릴 수 있습니다. 최상위 창만 Esc를 처리하고,
//   창이 닫히는 순서와 관계없이 최상위 창 밖을 가립니다.
// - Esc와 닫기(X)는 onCancel입니다. 열린 동안 Tab은 창 안에서만 돌고, 창 밖은 inert와 aria-hidden으로 가립니다(I-5).
// 창은 열 때 그리고 닫을 때 빼는 방식으로 씁니다. open 속성은 두지 않습니다.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { PAGE_TITLE_SELECTOR } from './Page';

export interface DialogProps {
  title: string;
  /** 제목 위의 작은 위치 글자. 예: "환자 등록" */
  kicker?: string | undefined;
  /** 본문 */
  children: ReactNode;
  /** 아래 버튼 줄 */
  actions: ReactNode;
  /** Esc와 닫기(X) */
  onCancel: () => void;
  /** 처리 중에 닫기를 막을 때 설명 요소의 ID입니다. */
  cancelDisabledBy?: string | undefined;
  /** 열릴 때 초점을 둘 위험하지 않은 버튼(I-4) */
  initialFocusRef?: RefObject<HTMLElement | null> | undefined;
  /** 버튼으로 닫힌 뒤 초점을 둘 곳. 없거나 Esc, X로 취소했으면 창을 연 요소입니다(I-4). */
  returnFocusRef?: RefObject<HTMLElement | null> | undefined;
  /** 비교 보기처럼 넓은 창 */
  wide?: boolean | undefined;
  /**
   * 창을 연 요소를 부모가 이미 알 때 넘깁니다. 창을 바꿔 그릴 때(예: 미저장 이동 창의 종류가 바뀜) 새 창이
   * 이전 창의 버튼을 연 요소로 잘못 기억하지 않게 합니다(I-4, 8.1 재검토 R2).
   */
  opener?: HTMLElement | null | undefined;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Tab이 도는 요소. 음수 tabindex와 숨긴 요소는 뺍니다(I-5, 검토 R16). */
function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    const style = getComputedStyle(el);
    return (
      el.tabIndex >= 0 &&
      !el.closest('[hidden], [inert]') &&
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.visibility !== 'collapse' &&
      // 부모가 숨겨진 경우까지 봅니다. jsdom에는 이 함수가 없어 위 검사만 씁니다(검토 R14).
      (typeof el.checkVisibility === 'function'
        ? el.checkVisibility({ visibilityProperty: true })
        : true)
    );
  });
}

const modalStack: HTMLElement[] = [];
const originalVisibility = new Map<HTMLElement, { inert: boolean; ariaHidden: string | null }>();
function syncModals() {
  const top = modalStack.at(-1);
  for (const child of Array.from(document.body.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (!originalVisibility.has(child))
      originalVisibility.set(child, {
        inert: child.inert,
        ariaHidden: child.getAttribute('aria-hidden'),
      });
    const original = originalVisibility.get(child)!;
    child.inert = top ? child !== top : original.inert;
    if (top && child !== top) child.setAttribute('aria-hidden', 'true');
    else if (original.ariaHidden === null) child.removeAttribute('aria-hidden');
    else child.setAttribute('aria-hidden', original.ariaHidden);
  }
  if (!top) originalVisibility.clear();
}
/** 창이 겹쳐도 원래 속성은 한 번만 보관합니다. */
function hideOutside(keep: HTMLElement): () => void {
  modalStack.push(keep);
  syncModals();
  return () => {
    const index = modalStack.indexOf(keep);
    if (index !== -1) modalStack.splice(index, 1);
    syncModals();
  };
}

export function Dialog({
  title,
  kicker,
  children,
  actions,
  onCancel,
  cancelDisabledBy,
  initialFocusRef,
  returnFocusRef,
  wide = false,
  opener: givenOpener,
}: DialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  // 창이 붙을 자리. 처음 그릴 때 한 번 만들어 body에 붙입니다. body는 .ds 밖이므로 이 자리에 ds를 줘서
  // 디자인 시스템의 글꼴, 크기, 자간, box-sizing을 받게 합니다(FR-UI-01, 8.1 통합 검토 F-R1).
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.className = 'ds';
    return el;
  });
  // 창을 연 요소. 처음 그릴 때(효과보다 먼저) 한 번만 읽습니다. 개발 모드에서 효과가 두 번 돌아도 바뀌지 않습니다.
  const [opener] = useState(() =>
    givenOpener !== undefined
      ? givenOpener
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null,
  );
  // 처리기와 ref는 최신 값을 담아 두고 효과의 의존값에서 뺍니다. 그릴 때마다 새 ref를 넘겨도
  // 창 밖 가리기와 첫 초점이 다시 돌지 않습니다(검토 R8).
  const latest = useRef({ onCancel, initialFocusRef, returnFocusRef, cancelDisabledBy });
  useLayoutEffect(() => {
    latest.current = { onCancel, initialFocusRef, returnFocusRef, cancelDisabledBy };
  });
  // Esc나 X로 취소했는지. 취소면 returnFocusRef 대신 창을 연 요소로 돌아갑니다(I-4, 검토 R12).
  const cancelled = useRef(false);
  const cancel = () => {
    if (latest.current.cancelDisabledBy) return;
    cancelled.current = true;
    latest.current.onCancel();
  };

  // 붙이기, 창 밖 가리기, 첫 초점, 닫힐 때 초점 되돌리기. 바깥(DOM)과 맞추는 효과입니다(FR-SY-05).
  useLayoutEffect(() => {
    document.body.appendChild(host);
    const restore = hideOutside(host);

    const dialog = dialogRef.current;
    const first =
      latest.current.initialFocusRef?.current ??
      (dialog
        ? focusables(dialog).find((el) => !el.classList.contains('dialog-close'))
        : undefined);
    first?.focus();

    return () => {
      restore();
      host.remove();
      // 닫힌 뒤 화면이 다시 그려진 다음에 초점을 옮깁니다. 연 버튼이 그 사이 사라질 수 있습니다.
      queueMicrotask(() => {
        // 개발 모드처럼 곧바로 다시 붙었으면 창이 아직 열려 있는 것입니다.
        if (host.isConnected) return;
        const target =
          (cancelled.current ? null : latest.current.returnFocusRef?.current) ?? opener;
        const top = modalStack.at(-1);
        if (top) {
          // 위 창을 닫으면 아래 창의 연 요소로 복귀합니다. 새 창 밖으로는 옮기지 않습니다.
          if (target?.isConnected && top.contains(target)) target.focus();
          return;
        }
        if (target?.isConnected && target !== document.body) {
          target.focus();
          return;
        }
        document.querySelector<HTMLElement>(PAGE_TITLE_SELECTOR)?.focus();
      });
    };
  }, [host, opener]);

  // Esc는 문서 어디에서 눌러도 취소입니다(I-5).
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && modalStack.at(-1) === host) {
        event.preventDefault();
        cancel();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [host]);

  const trapTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const items = focusables(dialogRef.current);
    if (items.length === 0) return;
    const firstItem = items[0];
    const lastItem = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === firstItem || !dialogRef.current.contains(active))) {
      event.preventDefault();
      lastItem?.focus();
    } else if (!event.shiftKey && (active === lastItem || !dialogRef.current.contains(active))) {
      event.preventDefault();
      firstItem?.focus();
    }
  };

  return createPortal(
    <div className="dialog-backdrop">
      <div
        ref={dialogRef}
        className={wide ? 'dialog dialog-wide' : 'dialog'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={trapTab}
      >
        <button
          type="button"
          className="dialog-close"
          aria-label="닫기"
          aria-disabled={cancelDisabledBy ? true : undefined}
          aria-describedby={cancelDisabledBy}
          onClick={cancel}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path d="M12 4.7 11.3 4 8 7.3 4.7 4 4 4.7 7.3 8 4 11.3l.7.7L8 8.7l3.3 3.3.7-.7L8.7 8z" />
          </svg>
        </button>
        <div className="dialog-head">
          {kicker && <span className="dialog-kicker">{kicker}</span>}
          <h2 className="t-page-title" id={titleId}>
            {title}
          </h2>
        </div>
        <div className="dialog-body">{children}</div>
        <div className="dialog-foot">{actions}</div>
      </div>
    </div>,
    host,
  );
}
