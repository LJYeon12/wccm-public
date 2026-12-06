// 이동 경로(부품과 화면 나누기 3절 Crumbs, UI 시안 S-21).
import { Fragment } from 'react';
import { Link } from 'react-router';

export interface CrumbItem {
  to?: string | undefined;
  label: string;
}

export function Crumbs({ items }: { items: CrumbItem[] }) {
  return (
    <nav className="crumbs" aria-label="이동 경로">
      {items.map((item, index) => (
        <Fragment key={`${item.to ?? 'current'}-${item.label}`}>
          {index > 0 && <span aria-hidden="true">/</span>}
          {item.to ? <Link to={item.to}>{item.label}</Link> : <span>{item.label}</span>}
        </Fragment>
      ))}
    </nav>
  );
}
