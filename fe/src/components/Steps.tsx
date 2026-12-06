// 단계 표시(부품과 화면 나누기 3절 Steps, 디자인 시스템 "단계 표시"). 지금 단계는 aria-current="step"입니다.
import type { ReactNode } from 'react';

export interface StepItem {
  label: string;
  link?: ReactNode;
  state: 'done' | 'current' | 'todo';
}

export function Steps({ items, label = '단계' }: { items: StepItem[]; label?: string }) {
  return (
    <ol className="steps" aria-label={label}>
      {items.map((item) => (
        <li
          key={item.label}
          className={item.state === 'done' ? 'step is-done' : 'step'}
          aria-current={item.state === 'current' ? 'step' : undefined}
        >
          {item.state === 'done' && (
            <svg className="step-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <path d="M6.5 10.6 3.9 8 3 8.9l3.5 3.5L13 5.9 12.1 5z" />
            </svg>
          )}
          {item.link ?? item.label}
          {item.state === 'done' && <span className="sr-only"> (마침)</span>}
        </li>
      ))}
    </ol>
  );
}
