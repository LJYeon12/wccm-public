// 상단 메뉴와 화면 틀(FR-TE-01 시험 먼저). 기대 결과:
// - 디자인 시스템 견본 "상단 메뉴": nav.top-nav, 로고(.brand-mark)와 "한결", 메뉴 링크 .top-nav-link, 지금 화면은 aria-current="page",
//   오른쪽에 "이름 · 역할"과 로그아웃 글자 버튼
// - FR-UI-09 예외, 시나리오 F01: 관리자 메뉴는 관리자가 아니면 숨김
// - FR-UI-14: 이동은 링크, 로그아웃은 버튼
// - F03 2절: Page는 .page, PageHeader는 화면 제목(h1). I-4: 화면 제목으로 초점을 옮길 수 있음
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BrandMark } from '../../src/components/BrandMark';
import { Button } from '../../src/components/Button';
import { Page, PageHeader } from '../../src/components/Page';
import { TopNav, type TopNavItem } from '../../src/components/TopNav';
import { findA11yViolations } from '../helpers/axe';
import { renderWithProviders } from '../helpers/render';

const items: TopNavItem[] = [
  { to: '/me', label: '마이페이지' },
  { to: '/patients', label: '환자' },
  { to: '/cases', label: '사건 검색' },
  { to: '/admin/accounts', label: '관리자', adminOnly: true },
];

describe('TopNav', () => {
  it('로고, 메뉴 링크, 사용자와 로그아웃 버튼을 그린다', () => {
    renderWithProviders(
      <TopNav
        items={items}
        isAdmin={false}
        userName="박지현"
        roleLabel="직원"
        onLogout={() => undefined}
      />,
      { path: '/me' },
    );
    const nav = screen.getByRole('navigation', { name: '상단 메뉴' });
    expect(nav).toHaveClass('top-nav');
    expect(within(nav).getByText('한결')).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: '마이페이지' })).toHaveAttribute('href', '/me');
    expect(within(nav).getByRole('link', { name: '환자' })).toHaveClass('top-nav-link');
    expect(within(nav).getByText('박지현 · 직원')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: '로그아웃' })).toHaveClass('btn-ghost');
  });

  it('지금 화면의 메뉴에 aria-current="page"를 둔다. 하위 주소도 같은 메뉴다', () => {
    renderWithProviders(
      <TopNav
        items={items}
        isAdmin={false}
        userName="박지현"
        roleLabel="직원"
        onLogout={() => undefined}
      />,
      { path: '/patients/0b6c3f4e-0000-4000-8000-000000000001' },
    );
    expect(screen.getByRole('link', { name: '환자' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '마이페이지' })).not.toHaveAttribute('aria-current');
  });

  it('관리자가 아니면 관리자 메뉴를 숨긴다(F01)', () => {
    renderWithProviders(
      <TopNav
        items={items}
        isAdmin={false}
        userName="박지현"
        roleLabel="직원"
        onLogout={() => undefined}
      />,
    );
    expect(screen.queryByRole('link', { name: '관리자' })).toBeNull();
  });

  it('관리자에게는 관리자 메뉴를 보인다', () => {
    renderWithProviders(
      <TopNav
        items={items}
        isAdmin
        userName="김민수"
        roleLabel="관리자"
        onLogout={() => undefined}
      />,
    );
    expect(screen.getByRole('link', { name: '관리자' })).toHaveAttribute('href', '/admin/accounts');
  });

  // 검토 R5: 시안의 로그아웃에는 처리 중 상태와 문구가 없어 두지 않습니다.
  it('로그아웃을 누르면 처리기를 부른다', async () => {
    const onLogout = vi.fn();
    const { user } = renderWithProviders(
      <TopNav
        items={items}
        isAdmin={false}
        userName="박지현"
        roleLabel="직원"
        onLogout={onLogout}
      />,
    );
    await user.click(screen.getByRole('button', { name: '로그아웃' }));
    expect(onLogout).toHaveBeenCalledOnce();
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    const { container } = renderWithProviders(
      <TopNav
        items={items}
        isAdmin
        userName="김민수"
        roleLabel="관리자"
        onLogout={() => undefined}
      />,
      { path: '/patients' },
    );
    expect(await findA11yViolations(container)).toEqual([]);
  });
});

describe('BrandMark', () => {
  it('꾸밈 그림이라 보조 기술에서 숨긴다', () => {
    const { container } = renderWithProviders(<BrandMark />);
    const svg = container.querySelector('svg.brand-mark');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
  });
});

describe('Page와 PageHeader', () => {
  it('화면 제목을 h1로 그리고 버튼 줄을 오른쪽에 둔다', () => {
    const { container } = renderWithProviders(
      <Page>
        <PageHeader title="환자 찾기" actions={<Button>환자 등록</Button>} />
      </Page>,
    );
    expect(container.querySelector('.page')).not.toBeNull();
    const heading = screen.getByRole('heading', { level: 1, name: '환자 찾기' });
    expect(heading).toHaveClass('t-page-title');
    expect(heading.closest('.page-head')?.querySelector('.btn-row')).toHaveTextContent('환자 등록');
  });

  it('화면 제목은 초점을 받을 수 있지만 Tab 순서에는 들지 않는다(I-4)', () => {
    renderWithProviders(<PageHeader title="환자 찾기" />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveAttribute('tabindex', '-1');
  });
});
