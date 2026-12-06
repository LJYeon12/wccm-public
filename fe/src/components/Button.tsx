// 버튼(부품과 화면 나누기 3절, 디자인 시스템 "버튼").
// 처리 중(busy)과 이유를 보이는 막힘(blocked)은 disabled 대신 aria-disabled로 막아 초점을 지킵니다(I-1, FR-UI-10).
// 결과 모름이나 충돌로 막을 때는 disabled를 그대로 넘깁니다(F04 2절).
import type { ButtonHTMLAttributes, MouseEvent, Ref } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'quiet' | 'danger';

interface BaseProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'> {
  // 선택 속성은 undefined도 받습니다. 부모의 선택 값을 그대로 넘길 수 있게 합니다(exactOptionalPropertyTypes).
  variant?: ButtonVariant | undefined;
  size?: 'md' | 'sm' | undefined;
  /** 권한이나 상태로 막고 이유를 보일 때(FR-UI-09). DisabledReason이 넘깁니다. */
  blocked?: boolean | undefined;
  ref?: Ref<HTMLButtonElement>;
}

/** 처리 중 글자는 처리 중을 쓸 때 반드시 함께 넘깁니다. I-1은 처리 중이면 글자를 바꾸라고 정합니다(검토 R9). */
type BusyProps =
  | { busy?: false | undefined; busyLabel?: undefined }
  | {
      /** 요청을 보내고 기다리는 중(I-1). 글자를 busyLabel로 바꾸고 누름을 무시합니다. */
      busy: boolean;
      /** 처리 중 글자. 예: "저장하는 중…" */
      busyLabel: string;
    };

export type ButtonProps = BaseProps & BusyProps;

const variantClass: Record<ButtonVariant, string> = {
  primary: 'btn-primary',
  secondary: 'btn-secondary',
  ghost: 'btn-ghost',
  quiet: 'btn-ghost btn-quiet',
  danger: 'btn-danger',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  busy = false,
  busyLabel,
  blocked = false,
  type = 'button',
  onClick,
  children,
  ref,
  ...rest
}: ButtonProps) {
  const held = busy || blocked;
  const className = ['btn', variantClass[variant], size === 'sm' ? 'btn-sm' : null]
    .filter(Boolean)
    .join(' ');

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (held) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={className}
      aria-disabled={held ? true : undefined}
      aria-busy={busy ? true : undefined}
      onClick={handleClick}
    >
      {busy ? busyLabel : children}
    </button>
  );
}
