// 시험 도구가 규칙대로 동작하는지 확인합니다(frontend-rules FR-TE-05, FR-TE-15).
import { render, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { ResetPage } from '../reset/ResetPage';
import { findA11yViolations } from './helpers/axe';
import { renderWithProviders } from './helpers/render';
import { server, takeUnhandledRequests } from './msw/server';

describe('서버 흉내(MSW)', () => {
  it('흉내 낸 요청에는 정한 응답을 준다', async () => {
    server.use(http.get('/api/v1/__tooling', () => HttpResponse.json({ ok: true })));
    const res = await fetch('/api/v1/__tooling');
    expect(await res.json()).toEqual({ ok: true });
  });

  it('흉내 내지 않은 요청은 기록되고 거절된다', async () => {
    await expect(fetch('/api/v1/__not-mocked')).rejects.toThrow();
    const recorded = takeUnhandledRequests();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toContain('/api/v1/__not-mocked');
    // 이 시험은 일부러 보낸 요청이라 목록을 꺼내 비웠습니다. 다른 시험에서는 setup.ts가 실패시킵니다.
  });

  it('시험 화면의 주소는 실제 서버와 겹치지 않는다', () => {
    expect(window.location.origin).toBe('http://wccm.test');
  });
});

describe('접근성 자동 검사', () => {
  it('비밀번호 정하기 화면에 걸리는 것이 없다', async () => {
    const { container } = render(<ResetPage />);
    expect(await findA11yViolations(container)).toEqual([]);
  });

  it('라벨 없는 입력 칸을 찾아낸다', async () => {
    const { container } = render(<input type="text" />);
    const ids = (await findA11yViolations(container)).map((v) => v.id);
    expect(ids).toContain('label');
  });
});

describe('공급자와 사용자 동작', () => {
  it('라우터와 QueryClient 안에서 그리고 userEvent로 누른다', async () => {
    let clicked = 0;
    const { user } = renderWithProviders(
      <button type="button" onClick={() => (clicked += 1)}>
        저장
      </button>,
    );
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(clicked).toBe(1);
  });
});
