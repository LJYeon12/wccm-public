// 상단 메뉴(부품과 화면 나누기 2절, 3절. 디자인 시스템 "상단 메뉴", 2026-11-08 결정 1의 어두운 띠).
// - 이동은 링크(NavLink)이고 지금 화면의 메뉴에 aria-current="page"가 붙습니다. 하위 주소도 같은 메뉴입니다.
// - 관리자 메뉴는 관리자가 아니면 숨깁니다(FR-UI-09 예외, 시나리오 F01).
// - 로그아웃은 요청이라 버튼입니다(FR-UI-14). 메뉴 항목과 로그아웃 처리는 공통 틀(8.1.4)이 넘깁니다.
import { Link, NavLink, useMatch } from 'react-router';
import { BrandMark } from './BrandMark';
import { Button } from './Button';

export interface TopNavItem {
  to: string;
  label: string;
  adminOnly?: boolean | undefined;
  activeUnder?: string;
  state?: unknown;
}

export interface TopNavProps {
  items: TopNavItem[];
  isAdmin: boolean;
  userName: string;
  /** 예: "직원", "관리자" */
  roleLabel: string;
  onLogout: () => void;
}

// 시안의 로그아웃에는 처리 중 상태가 없어 두지 않습니다(검토 R5). 필요해지면 문구와 함께 사용자 확인을 받습니다.
function MenuLink({ item }: { item: TopNavItem }) {
  const match = useMatch({ path: item.activeUnder ?? item.to, end: false });
  if (!item.activeUnder)
    return (
      <NavLink className="top-nav-link" to={item.to} state={item.state}>
        {item.label}
      </NavLink>
    );
  return (
    <Link
      className="top-nav-link"
      to={item.to}
      state={item.state}
      aria-current={match ? 'page' : undefined}
    >
      {item.label}
    </Link>
  );
}

export function TopNav({ items, isAdmin, userName, roleLabel, onLogout }: TopNavProps) {
  const visible = items.filter((item) => isAdmin || !item.adminOnly);
  return (
    <nav className="top-nav" aria-label="상단 메뉴">
      <span className="top-nav-brand">
        <BrandMark />
        <span>한결</span>
      </span>
      <ul className="top-nav-menu">
        {visible.map((item) => (
          <li key={item.to}>
            <MenuLink item={item} />
          </li>
        ))}
      </ul>
      <span className="top-nav-spacer" />
      <span className="top-nav-user">
        <span>{`${userName} · ${roleLabel}`}</span>
        <Button variant="ghost" size="sm" onClick={onLogout}>
          로그아웃
        </Button>
      </span>
    </nav>
  );
}
