// 표 부품과 이동 경로 부품(FR-TE-01 시험 먼저).
// 근거: 부품과 화면 나누기 2절·3절(DataTable, TableLink, Pager, TableState, Crumbs), S-20·S-21 시안.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Crumbs } from '../../src/components/Crumbs';
import { DataTable, Pager, TableLink, TableState } from '../../src/components/DataTable';
import { Button } from '../../src/components/Button';
import { findA11yViolations } from '../helpers/axe';
import { renderWithProviders } from '../helpers/render';

describe('DataTable, TableLink, Pager, TableState', () => {
  it('표 제목, 머리 줄, 상태, 본문과 쪽 넘김을 그린다', async () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const { user, container } = renderWithProviders(
      <DataTable
        title="검색 결과 25명"
        meta="이름순"
        status="검색 결과 25명, 1 / 2 페이지"
        busy={false}
        actions={<Button size="sm">새로 고침</Button>}
        footer={<Pager page={1} pageSize={20} total={25} onPrev={onPrev} onNext={onNext} />}
      >
        <div role="table" aria-label="환자 검색 결과">
          <div role="row" className="grid-row grid-head">
            <span role="columnheader">이름</span>
          </div>
          <div role="row" className="grid-row">
            <span role="cell">
              <TableLink to="/patients/p1">김민수</TableLink>
            </span>
          </div>
        </div>
      </DataTable>,
    );

    const region = screen.getByRole('region', { name: '검색 결과 25명' });
    expect(region).toHaveClass('data-table');
    expect(within(region).getByText('이름순')).toBeInTheDocument();
    expect(within(region).getByRole('status')).toHaveTextContent('검색 결과 25명, 1 / 2 페이지');
    const link = within(region).getByRole('link', { name: '김민수' });
    expect(link).toHaveClass('link', 'link-table');
    expect(link).toHaveAttribute('href', '/patients/p1');

    const nav = within(region).getByRole('navigation', { name: '페이지' });
    expect(within(nav).getByText('1–20번째 · 1 / 2 페이지')).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: '‹ 이전' })).toBeDisabled();
    await user.click(within(nav).getByRole('button', { name: '다음 ›' }));
    expect(onNext).toHaveBeenCalledOnce();
    expect(onPrev).not.toHaveBeenCalled();

    expect(await findA11yViolations(container)).toEqual([]);
  });

  it('흐린 표 링크(stale)는 tabIndex -1과 aria-disabled를 두고 이동을 막는다', async () => {
    const onClick = vi.fn();
    const { user } = renderWithProviders(
      <div role="table" aria-label="결과">
        <div role="row" className="grid-row">
          <span role="cell">
            <TableLink to="/patients/p1" disabled onClick={onClick}>
              김민수
            </TableLink>
          </span>
        </div>
      </div>,
    );
    const link = screen.getByRole('link', { name: '김민수' });
    expect(link).toHaveAttribute('tabindex', '-1');
    expect(link).toHaveAttribute('aria-disabled', 'true');
    await user.click(link);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('TableState는 빈 상태나 안내를 그린다', () => {
    renderWithProviders(
      <TableState role="status">
        <span>등록된 자료가 없습니다.</span>
      </TableState>,
    );
    expect(screen.getByRole('status')).toHaveTextContent('등록된 자료가 없습니다.');
  });

  it('status가 비어 있어도 role="status" DOM 노드를 유지하고 문구만 바꾼다(R4)', () => {
    const { rerender } = render(
      <DataTable title="검색 결과" status="">
        <div>내용</div>
      </DataTable>,
    );
    const statusNode = screen.getByRole('status');
    expect(statusNode).toHaveTextContent('');

    rerender(
      <DataTable title="검색 결과" status="검색 중입니다…" busy>
        <div>내용</div>
      </DataTable>,
    );
    expect(screen.getByRole('status')).toBe(statusNode);
    expect(statusNode).toHaveTextContent('검색 중입니다…');
  });

  it('Pager는 처리 중(busy)에 aria-disabled로 막아 초점을 잃지 않고 처음·끝 쪽에서만 disabled다(R3)', async () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(
      <Pager page={2} pageSize={20} total={60} busy={false} onPrev={onPrev} onNext={onNext} />,
    );
    const nextBtn = screen.getByRole('button', { name: '다음 ›' });
    nextBtn.focus();
    expect(nextBtn).toHaveFocus();

    rerender(<Pager page={2} pageSize={20} total={60} busy onPrev={onPrev} onNext={onNext} />);
    const prevBtn = screen.getByRole('button', { name: '‹ 이전' });
    expect(prevBtn).not.toBeDisabled();
    expect(prevBtn).toHaveAttribute('aria-disabled', 'true');
    expect(nextBtn).not.toBeDisabled();
    expect(nextBtn).toHaveAttribute('aria-disabled', 'true');
    expect(nextBtn).toHaveFocus();

    await user.click(nextBtn);
    await user.click(prevBtn);
    expect(onNext).not.toHaveBeenCalled();
    expect(onPrev).not.toHaveBeenCalled();

    rerender(<Pager page={1} pageSize={20} total={60} busy onPrev={onPrev} onNext={onNext} />);
    expect(screen.getByRole('button', { name: '‹ 이전' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '다음 ›' })).not.toBeDisabled();
  });
});

describe('Crumbs', () => {
  it('이동 경로 링크와 현재 위치를 그린다', async () => {
    const { container } = renderWithProviders(
      <Crumbs items={[{ to: '/patients', label: '환자 찾기' }, { label: '환자 상세' }]} />,
    );
    const nav = screen.getByRole('navigation', { name: '이동 경로' });
    expect(within(nav).getByRole('link', { name: '환자 찾기' })).toHaveAttribute(
      'href',
      '/patients',
    );
    expect(within(nav).getByText('환자 상세')).toBeInTheDocument();
    expect(await findA11yViolations(container)).toEqual([]);
  });
});
