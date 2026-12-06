// 할 수 없는 행동을 숨기지 않고 막은 뒤 이유를 보입니다(FR-UI-09, 디자인 시스템 "비활성과 이유").
// 버튼은 aria-disabled로 막아 키보드로 초점을 받고 이유를 들을 수 있게 합니다(FR-UI-10).
import { useId, type ReactNode } from 'react';

export interface BlockedProps {
  blocked?: boolean;
  'aria-describedby'?: string;
}

export function DisabledReason({
  reason,
  children,
}: {
  /** 막는 이유. null이면 막지 않습니다. */
  reason: string | null;
  /** 받은 속성을 막을 버튼에 펼칩니다. 버튼 여러 개가 이유 하나를 함께 쓸 수 있습니다. */
  children: (blocked: BlockedProps) => ReactNode;
}) {
  const reasonId = useId();
  const blocked: BlockedProps = reason ? { blocked: true, 'aria-describedby': reasonId } : {};
  return (
    <div className="btn-row">
      {children(blocked)}
      {reason && (
        <span className="reason" id={reasonId}>
          {reason}
        </span>
      )}
    </div>
  );
}
