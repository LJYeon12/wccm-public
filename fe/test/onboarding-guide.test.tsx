import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

const seenKey = 'wccm-onboarding-seen';
const api = 'http://wccm.test/api/v1';
const first = '환자와 사건 관리';
const second = '문서 자동 작성과 출력';
const third = '관리자 기능';

function unauthorized() {
  return HttpResponse.json(
    {
      error: { code: 'SESSION_ENDED', message: '', traceId: 'test', details: { reason: 'logout' } },
    },
    { status: 401 },
  );
}

function account(role: 'staff' | 'admin', switched = false) {
  return {
    id: switched ? '00000000-0000-4000-8000-000000000002' : '00000000-0000-4000-8000-000000000001',
    loginName: switched ? '새 시연 계정' : '시연 계정',
    baseName: switched ? '새 시연 계정' : '시연 계정',
    role,
    status: 'active',
    setupStep: null,
    recoveryEmail: null,
    recoveryNotice: null,
  };
}

function mockSession(installed = true, role: 'staff' | 'admin' | null = null) {
  let activeAccount = role ? account(role) : null;
  const setup = vi.fn(() => HttpResponse.json({ installed }));
  server.use(
    http.get(api + '/setup', setup),
    http.get(api + '/me', () =>
      activeAccount ? HttpResponse.json(activeAccount) : unauthorized(),
    ),
    http.post(api + '/auth/logout', () => {
      activeAccount = null;
      return HttpResponse.json({ loggedOut: true });
    }),
    http.post(api + '/auth/login', () => {
      activeAccount = account('admin', true);
      return HttpResponse.json(activeAccount);
    }),
  );
  return setup;
}

function openApp() {
  return render(<App initialPath="/" />);
}

function button(name: string) {
  return screen.getByRole('button', { name });
}

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(seenKey);
});

describe('S-05 첫 실행 기능 소개 (FS-09-10, 기존 A1·A5)', () => {
  it('소개 세 단계에 접근성 위반이 없다', async () => {
    mockSession();
    const user = userEvent.setup();
    const { container } = openApp();
    expect(screen.getByRole('heading', { name: first })).toBeVisible();
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(button('다음'));
    expect(screen.getByRole('heading', { name: second })).toBeVisible();
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(button('다음'));
    expect(screen.getByRole('heading', { name: third })).toBeVisible();
    expect(await findA11yViolations(container)).toEqual([]);
  });

  it.each([0, 1, 2] as const)(
    '단계 %i에서 건너뛰면 로그인으로 가고 봤음만 남긴다',
    async (step) => {
      const setup = mockSession();
      const user = userEvent.setup();
      const app = openApp();
      expect(await screen.findByRole('heading', { name: first })).toHaveFocus();
      expect(setup).not.toHaveBeenCalled();
      for (let index = 0; index < step; index++) await user.click(button('다음'));
      const titles = [first, second, third] as const;
      expect(screen.getByRole('heading', { name: titles[step] })).toHaveFocus();

      await user.click(button('건너뛰기'));
      expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();
      expect({ ...localStorage }).toEqual({ [seenKey]: '1' });
      expect(sessionStorage.length).toBe(0);

      app.unmount();
      openApp();
      expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();
      expect(screen.queryByRole('heading', { name: '기능 소개' })).toBeNull();
    },
  );

  it('미완료 뒤 첫 단계부터 시작하고, 이전과 다음으로 이동한 뒤 최초 설정을 연다', async () => {
    mockSession(false);
    const user = userEvent.setup();
    const app = openApp();
    expect(await screen.findByRole('heading', { name: first })).toBeVisible();
    expect(screen.queryByRole('button', { name: '이전' })).toBeNull();
    await user.click(button('다음'));
    expect(screen.getByRole('heading', { name: second })).toHaveFocus();
    expect(localStorage.getItem(seenKey)).toBeNull();
    app.unmount();

    openApp();
    expect(await screen.findByRole('heading', { name: first })).toHaveFocus();
    await user.click(button('다음'));
    await user.click(button('이전'));
    expect(screen.getByRole('heading', { name: first })).toHaveFocus();
    await user.click(button('다음'));
    await user.click(button('다음'));
    expect(screen.getByRole('heading', { name: third })).toHaveFocus();
    expect(screen.getByText(/가상값으로 문서를 대조/)).toBeVisible();
    expect(screen.getByText('공용 폼 가상값 미리보기')).toBeVisible();
    await user.click(button('시작하기'));
    expect(
      await screen.findByRole('heading', { name: '처음 설정: 관리자 계정 만들기' }),
    ).toBeVisible();
    expect({ ...localStorage }).toEqual({ [seenKey]: '1' });
  });

  it('로그아웃과 계정 전환 뒤 같은 프로필에 다시 표시하지 않는다', async () => {
    mockSession(true, 'staff');
    const user = userEvent.setup();
    const app = openApp();
    await user.click(await screen.findByRole('button', { name: '건너뛰기' }));
    await screen.findByText(/지금 담당 중인 사건이 없습니다/);
    await user.click(button('로그아웃'));
    await screen.findByRole('heading', { name: '로그인' });
    expect(localStorage.getItem(seenKey)).toBe('1');

    await user.type(screen.getByLabelText('이름', { exact: true }), '새 시연 계정');
    await user.type(screen.getByLabelText('비밀번호', { exact: true }), '2468');
    await user.click(button('로그인'));
    expect(await screen.findByText('새 시연 계정 · 관리자')).toBeVisible();
    await screen.findByText(/지금 담당 중인 사건이 없습니다/);
    app.unmount();
    openApp();
    expect(await screen.findByText('새 시연 계정 · 관리자')).toBeVisible();
    await screen.findByText(/지금 담당 중인 사건이 없습니다/);
    expect({ ...localStorage }).toEqual({ [seenKey]: '1' });
  });
});

async function openGuide(role: 'admin' | 'staff') {
  localStorage.setItem(seenKey, '1');
  mockSession(true, role);
  const user = userEvent.setup();
  openApp();
  await user.click(await screen.findByRole('link', { name: '사용 가이드' }));
  expect(screen.getByRole('heading', { name: '사용 가이드' })).toBeVisible();
  return user;
}

function topic(name: string) {
  return within(screen.getByRole('navigation', { name: '업무별 따라하기' })).getByRole('link', {
    name,
  });
}

describe('S-11 사용 가이드와 S-05 다시 보기 (FS-03-07)', () => {
  it('비밀번호를 저장하고 나가면 사용 가이드를 연다', async () => {
    localStorage.setItem(seenKey, '1');
    mockSession(true, 'staff');
    const save = vi.fn(() => new HttpResponse(null, { status: 204 }));
    server.use(http.put(api + '/me/password', save));
    const user = userEvent.setup();
    openApp();
    const guide = await screen.findByRole('link', { name: '사용 가이드' });
    await user.click(button('비밀번호 변경'));
    await user.type(screen.getByLabelText('현재 비밀번호'), '1357');
    await user.type(screen.getByLabelText('새 비밀번호', { exact: true }), '2468');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
    await user.click(guide);
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '저장하고 나가기' }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('heading', { name: '사용 가이드' })).toBeVisible();
  });

  it.each(['staff', 'admin'] as const)('%s 가이드에 접근성 위반이 없다', async (role) => {
    const user = await openGuide(role);
    if (role === 'admin') await user.click(topic('관리자 작업'));
    expect(await findA11yViolations(document.body)).toEqual([]);
  });

  it('상위 모달에서 Esc를 누르면 모달만 닫고 다시 보기는 유지한다', async () => {
    const user = await openGuide('admin');
    await user.click(topic('관리자 작업'));
    await user.click(button('기능 소개 다시 보기'));
    await user.click(button('다음'));

    server.use(
      http.get(api + '/me', () =>
        HttpResponse.json({
          ...account('admin'),
          recoveryNotice: {
            restoredTo: '2026-11-28T00:00:00.000Z',
            recoveredAt: '2026-11-28T01:00:00.000Z',
          },
        }),
      ),
      http.post(api + '/me/recovery-notice/seen', () => new HttpResponse(null, { status: 204 })),
    );
    fireEvent.focus(window);
    expect(await screen.findByRole('dialog', { name: '시스템 복구 안내' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: second })).toBeVisible();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('heading', { name: '관리자 작업' })).toBeVisible();
    expect(button('기능 소개 다시 보기')).toHaveFocus();
  });

  it('마이페이지에서 수정 중이면 사용 가이드를 열기 전에 확인한다', async () => {
    localStorage.setItem(seenKey, '1');
    mockSession(true, 'staff');
    const user = userEvent.setup();
    openApp();
    const guide = await screen.findByRole('link', { name: '사용 가이드' });
    await user.click(button('비밀번호 변경'));
    await user.type(screen.getByLabelText('현재 비밀번호'), '2468');
    await user.click(guide);
    expect(await screen.findByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.getByLabelText('현재 비밀번호')).toHaveValue('2468');
    await user.click(guide);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '그냥 나가기' }),
    );
    expect(screen.getByRole('heading', { name: '사용 가이드' })).toBeVisible();
  });

  it('직원에게 공통 업무 네 개를 보이고 소개에서는 관리자 기능도 설명한다', async () => {
    const user = await openGuide('staff');
    const navigation = screen.getByRole('navigation', { name: '업무별 따라하기' });
    expect(within(navigation).getAllByRole('link')).toHaveLength(4);
    for (const name of ['환자 등록', '사건 등록', '문서 만들기', '출력']) {
      await user.click(topic(name));
      expect(screen.getByRole('heading', { name })).toBeVisible();
      expect(topic(name)).toHaveAttribute('aria-current', 'page');
    }
    expect(screen.queryByText('공용 폼 설정', { exact: true })).toBeNull();
    await user.click(button('기능 소개 다시 보기'));
    await user.click(button('다음'));
    await user.click(button('다음'));
    expect(screen.getByRole('heading', { name: third })).toBeVisible();
    await user.click(button('사용 가이드로 돌아가기'));
    expect(screen.getByRole('heading', { name: '출력' })).toBeVisible();
    expect(button('기능 소개 다시 보기')).toHaveFocus();
  });

  it('관리자에게 공용 폼 설정까지 보이고 Esc와 건너뛰기로 읽던 곳에 복귀한다', async () => {
    const user = await openGuide('admin');
    await user.click(topic('관리자 작업'));
    expect(screen.getByRole('heading', { name: '공용 폼 설정' })).toBeVisible();
    expect(screen.getByRole('region', { name: '공용 폼 설정' })).toBeVisible();
    expect(screen.getByText('대조를 마쳤습니다')).toBeVisible();
    await user.click(button('기능 소개 다시 보기'));
    expect(screen.getByRole('heading', { name: first })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('heading', { name: '관리자 작업' })).toBeVisible();
    expect(button('기능 소개 다시 보기')).toHaveFocus();
    await user.click(button('기능 소개 다시 보기'));
    await user.click(button('건너뛰기'));
    expect(screen.getByRole('heading', { name: '관리자 작업' })).toBeVisible();
    expect(button('기능 소개 다시 보기')).toHaveFocus();
    expect({ ...localStorage }).toEqual({ [seenKey]: '1' });
  });

  it('다른 업무 메뉴를 고르면 소개를 닫고 이동하며 다시 열 때는 첫 단계다', async () => {
    const user = await openGuide('staff');
    await user.click(button('기능 소개 다시 보기'));
    await user.click(button('다음'));
    const menu = screen.getByRole('navigation', { name: '상단 메뉴' });
    await user.click(within(menu).getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('heading', { name: '환자 찾기' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: '기능 소개' })).toBeNull();
    await user.click(within(menu).getByRole('link', { name: '마이페이지' }));
    await user.click(await screen.findByRole('link', { name: '사용 가이드' }));
    await user.click(button('기능 소개 다시 보기'));
    expect(screen.getByRole('heading', { name: first })).toBeVisible();
    expect(localStorage.getItem(seenKey)).toBe('1');
  });
});
