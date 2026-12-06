// 데이터 표 부품 묶음(부품과 화면 나누기 2절·3절: DataTable, TableLink, Pager, TableState).
// - TableLink는 .link.link-table(먹색 굵은 글자)을 씁니다.
// - 흐린 이전 결과(stale)에서는 tabIndex -1, aria-disabled="true"로 열기를 막습니다(S-20 시안).
import { useId, type MouseEvent, type ReactNode, type Ref } from 'react';
import { Link, type LinkProps } from 'react-router';
import { Button } from './Button';

export interface DataTableProps {
  title: string;
  titleRef?: Ref<HTMLHeadingElement> | undefined;
  className?: string | undefined;
  meta?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
  busy?: boolean | undefined;
  footer?: ReactNode;
  children: ReactNode;
}

export function DataTable({
  title,
  titleRef,
  className,
  meta,
  status,
  actions,
  busy = false,
  footer,
  children,
}: DataTableProps) {
  const titleId = useId();
  return (
    <section
      className={className ? `data-table ${className}` : 'data-table'}
      aria-labelledby={titleId}
      aria-busy={busy ? true : undefined}
    >
      <div className="data-table-bar">
        <h2
          className="data-table-title"
          id={titleId}
          ref={titleRef}
          tabIndex={titleRef ? -1 : undefined}
        >
          {title}
        </h2>
        {meta && <span className="field-help">{meta}</span>}
        <span
          className={busy && status ? 'progress-text' : 'sr-only'}
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {status ?? ''}
        </span>
        {actions && <div className="btn-row bar-end">{actions}</div>}
      </div>
      {children}
      {footer}
    </section>
  );
}

export interface TableLinkProps extends Omit<LinkProps, 'className'> {
  disabled?: boolean | undefined;
  ref?: Ref<HTMLAnchorElement> | undefined;
}

export function TableLink({ disabled = false, onClick, ref, ...rest }: TableLinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (disabled) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return (
    <Link
      {...rest}
      ref={ref}
      className="link link-table"
      tabIndex={disabled ? -1 : undefined}
      aria-disabled={disabled ? true : undefined}
      onClick={handleClick}
    />
  );
}

export interface PagerProps {
  page: number;
  pageSize: number;
  total: number;
  busy?: boolean | undefined;
  info?: ReactNode;
  legend?: ReactNode;
  onPrev: () => void;
  onNext: () => void;
}

export function Pager({
  page,
  pageSize,
  total,
  busy = false,
  info,
  legend,
  onPrev,
  onNext,
}: PagerProps) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const start = (current - 1) * pageSize + 1;
  const end = Math.min(current * pageSize, total);

  return (
    <nav className="pager" aria-label="페이지">
      <span className="pager-info">
        {info ?? `${start}–${end}번째 · ${current} / ${pages} 페이지`}
      </span>
      {legend}
      <div className="btn-row">
        <Button variant="ghost" size="sm" disabled={current <= 1} blocked={busy} onClick={onPrev}>
          ‹ 이전
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={current >= pages}
          blocked={busy}
          onClick={onNext}
        >
          다음 ›
        </Button>
      </div>
    </nav>
  );
}

export function TableState({
  role = 'status',
  children,
}: {
  role?: 'status' | 'alert' | undefined;
  children: ReactNode;
}) {
  return (
    <div className="table-state" role={role}>
      {children}
    </div>
  );
}
