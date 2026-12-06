import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { ApiError } from '../src/api/client';
import { onlineManager } from '@tanstack/react-query';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';

const account = {
  id: '00000000-0000-4000-8000-000000000001',
  loginName: '시험 직원(1)',
  baseName: '시험 직원',
  role: 'staff',
  status: 'active',
  setupStep: null,
};
function fail(code: string, status = 400, details = {}) {
  return HttpResponse.json(
    { error: { code, message: '서버 내부 원문', traceId: 'test-trace', details } },
    { status },
  );
}
function start(installed = true, path = '/') {
  server.use(
    http.get('http://wccm.test/api/v1/setup', () => HttpResponse.json({ installed })),
    http.get('http://wccm.test/api/v1/me', () => fail('SESSION_ENDED', 401, { reason: 'logout' })),
  );
  const runtime = new AppRuntime(createQueryClient());
  return {
    runtime,
    user: userEvent.setup(),
    ...render(<App initialPath={path} runtime={runtime} />),
  };
}
async function fill(user: ReturnType<typeof userEvent.setup>, setup = false) {
  await user.type(await screen.findByLabelText('이름'), '시험 직원(1)');
  await user.type(screen.getByLabelText('비밀번호', { exact: true }), '1357');
  if (setup) await user.type(screen.getByLabelText('비밀번호 확인'), '1357');
}
describe('S-00/S-01 계정 진입 (A1~A5, A23)', () => {
  it('로그아웃 연결 실패 뒤 재연결은 자동 전송하지 않고 버튼으로 다시 시도한다', async () => {
    const { user, runtime } = start();
    const sent = vi.fn();
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({ ...account, recoveryEmail: null, recoveryNotice: null }),
      ),
      http.post('http://wccm.test/api/v1/auth/logout', () => {
        sent();
        return HttpResponse.error();
      }),
    );
    await screen.findByRole('heading', { name: '마이페이지' });
    await user.click(screen.getByRole('button', { name: '로그아웃' }));
    await screen.findByRole('button', { name: '다시 시도' });
    await act(async () => {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(sent).toHaveBeenCalledTimes(1);
    await act(() => runtime.forceNavigate('/me'));
    await screen.findByRole('heading', { name: '마이페이지' });
    await act(() => runtime.forceNavigate('/login'));
    await screen.findByRole('button', { name: '다시 시도' });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(sent).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
  });
  it('앱을 다시 켰을 때 A5의 만료 이유를 로그인 이름 칸 설명에 연결한다', async () => {
    start();
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        fail('SESSION_ENDED', 401, { reason: 'idle_timeout' }),
      ),
    );
    const name = await screen.findByLabelText('이름');
    expect(name).toHaveAccessibleDescription(/30분 동안 사용하지 않아 로그아웃되었습니다/);
  });
  it('로그인 중에는 입력과 중복 제출을 막고 버튼 초점을 지킨다', async () => {
    const { user } = start();
    let release!: () => void;
    const sent = vi.fn();
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.post('http://wccm.test/api/v1/auth/login', async () => {
        sent();
        await gate;
        return fail('LOGIN_FAILED');
      }),
    );
    await fill(user);
    await user.click(screen.getByRole('button', { name: '로그인' }));
    const button = await screen.findByRole('button', { name: '로그인 중…' });
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByLabelText('비밀번호', { exact: true })).toHaveAttribute('readonly');
    await user.click(button);
    expect(sent).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
      await gate;
    });
    await screen.findByRole('alert');
  });
  it('저장 응답의 비밀번호 변경 필요는 첫 비밀번호 화면을 유지한다', async () => {
    const { runtime } = start();
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({ ...account, recoveryEmail: null, recoveryNotice: null }),
      ),
    );
    await screen.findByRole('heading', { name: '마이페이지' });
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({
          ...account,
          setupStep: 'change_password',
          recoveryEmail: null,
          recoveryNotice: null,
        }),
      ),
    );
    act(() =>
      runtime.handleGlobalError(
        new ApiError(403, 'SETUP_REQUIRED', '', { step: 'change_password' }),
      ),
    );
    expect(await screen.findByRole('heading', { name: '새 비밀번호 정하기' })).toBeVisible();
  });
  it('직원은 관리자 주소를 직접 열어도 관리자 화면에 들어가지 못한다', async () => {
    start(true, '/admin/accounts');
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({ ...account, recoveryEmail: null, recoveryNotice: null }),
      ),
    );
    expect(await screen.findByText('이 화면을 열 수 없습니다')).toBeVisible();
    expect(screen.queryByRole('heading', { name: '직원 계정' })).toBeNull();
  });
  it('권한 부여 때 열린 화면을 유지하고 다음 이동에서 이메일 인증을 요구한다', async () => {
    const { runtime, user } = start();
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({ ...account, recoveryEmail: null, recoveryNotice: null }),
      ),
    );
    await screen.findByRole('heading', { name: '마이페이지' });
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({
          ...account,
          role: 'admin',
          setupStep: 'verify_email',
          recoveryEmail: null,
          recoveryNotice: null,
        }),
      ),
    );
    await act(() => runtime.queryClient.invalidateQueries({ queryKey: ['account'] }));
    expect(screen.getByRole('heading', { name: '마이페이지' })).toBeVisible();
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
  });
  it('실패한 자동 확인은 화면을 유지하고 창 앞으로 오기에서 다시 확인한다', async () => {
    const { runtime } = start();
    const calls = vi.fn();
    server.use(
      http.get('http://wccm.test/api/v1/me', () => {
        calls();
        return HttpResponse.json({ ...account, recoveryEmail: null, recoveryNotice: null });
      }),
    );
    await screen.findByRole('heading', { name: '마이페이지' });
    await act(() => runtime.queryClient.invalidateQueries({ queryKey: ['account'] }));
    const before = calls.mock.calls.length;
    server.use(
      http.get('http://wccm.test/api/v1/me', () => {
        calls();
        return HttpResponse.error();
      }),
    );
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(calls.mock.calls.length).toBeGreaterThan(before));
    expect(screen.getByRole('heading', { name: '마이페이지' })).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('처음 실행은 설정 화면이며 필수 입력 오류와 첫 초점을 보인다', async () => {
    const { user, container } = start(false);
    await screen.findByRole('heading', { name: '처음 설정: 관리자 계정 만들기' });
    expect(screen.queryByRole('navigation')).toBeNull();
    await user.click(screen.getByRole('button', { name: '관리자 계정 만들기' }));
    expect(screen.getByLabelText('이름')).toHaveFocus();
    expect(screen.getByText('이름을 입력하세요.')).toBeVisible();
    await user.type(screen.getByLabelText('이름'), '가나다');
    expect(screen.queryByText('이름을 입력하세요.')).toBeNull();
    expect(screen.getByLabelText('이름')).toHaveValue('가나다');
    expect(screen.getByLabelText('이름')).toHaveFocus();
    expect(await findA11yViolations(container)).toEqual([]);
  });
  it.each([
    ['change_password', '새 비밀번호 정하기'],
    ['verify_email', '복구 이메일 등록'],
    [null, '마이페이지'],
  ])('로그인 뒤 %s 단계로 이동하고 비밀값을 캐시에 넣지 않는다', async (step, title) => {
    const { user, runtime } = start();
    let body: unknown;
    let headers: Headers | undefined;
    server.use(
      http.post('http://wccm.test/api/v1/auth/login', async ({ request }) => {
        body = await request.json();
        headers = request.headers;
        server.use(
          http.get('http://wccm.test/api/v1/me', () =>
            HttpResponse.json({
              ...account,
              setupStep: step,
              recoveryEmail: null,
              recoveryNotice: null,
            }),
          ),
        );
        return HttpResponse.json({ ...account, setupStep: step });
      }),
    );
    await fill(user);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: title })).toBeVisible();
    // 이동 직후 시작한 A5까지 기다려 다음 시험의 응답 처리기와 섞이지 않게 합니다.
    await waitFor(() =>
      expect(runtime.queryClient.getQueryState(['account', account.id])?.status).toBe('success'),
    );
    expect(body).toEqual({ loginName: '시험 직원(1)', password: '1357' });
    expect(headers?.get('Idempotency-Key')).toBeNull();
    expect(
      JSON.stringify(
        runtime.queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('1357');
    expect(localStorage.length + sessionStorage.length).toBe(0);
    if (step) expect(screen.queryByRole('navigation')).toBeNull();
  });
  it.each(['LOGIN_FAILED', 'LOGIN_LOCKED', 'ACCOUNT_SUSPENDED', 'RATE_LIMITED'])(
    '%s에서 입력을 유지하고 다시 로그인할 수 있다',
    async (code) => {
      const { user } = start();
      server.use(
        http.post('http://wccm.test/api/v1/auth/login', () =>
          fail(code, 429, { retryAfterSeconds: 900 }),
        ),
      );
      await fill(user);
      await user.click(screen.getByRole('button', { name: '로그인' }));
      expect(await screen.findByRole('alert')).toBeVisible();
      expect(screen.queryByText('서버 내부 원문')).toBeNull();
      expect(screen.getByLabelText('비밀번호', { exact: true })).toHaveValue('1357');
      expect(screen.getByRole('button', { name: '로그인' })).not.toBeDisabled();
      await user.clear(screen.getByLabelText('비밀번호', { exact: true }));
      await user.type(screen.getByLabelText('비밀번호', { exact: true }), '2468');
      expect(screen.getByLabelText('비밀번호', { exact: true })).toHaveValue('2468');
      expect(screen.getByLabelText('비밀번호', { exact: true })).toHaveFocus();
    },
  );
  it('연결이 끊긴 로그인은 자동으로 다시 보내지 않는다', async () => {
    const { user } = start();
    const sent = vi.fn();
    server.use(
      http.post('http://wccm.test/api/v1/auth/login', () => {
        sent();
        return HttpResponse.error();
      }),
    );
    await fill(user);
    await user.keyboard('{Enter}');
    expect(await screen.findByText(/로그인하지 못했습니다/)).toBeVisible();
    expect(sent).toHaveBeenCalledTimes(1);
  });
  it('관리자 만들기 성공은 이메일 인증으로 이동한다', async () => {
    const { user } = start(false);
    server.use(
      http.post('http://wccm.test/api/v1/setup', () =>
        HttpResponse.json(
          { ...account, role: 'admin', setupStep: 'verify_email' },
          { status: 201 },
        ),
      ),
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({
          ...account,
          role: 'admin',
          setupStep: 'verify_email',
          recoveryEmail: null,
          recoveryNotice: null,
        }),
      ),
    );
    await fill(user, true);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
  });
  it('설정 응답 끊김 뒤 A1이 true이면 로그인 안내로 이동한다', async () => {
    const { user } = start(false);
    server.use(
      http.post('http://wccm.test/api/v1/setup', () => {
        server.use(
          http.get('http://wccm.test/api/v1/setup', () => HttpResponse.json({ installed: true })),
        );
        return HttpResponse.error();
      }),
    );
    await fill(user, true);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();
    expect(
      screen.getByText('최초 설정이 끝났습니다. 정한 이름과 비밀번호로 로그인하세요.'),
    ).toBeVisible();
  });
  it('설정 결과를 모르면 다시 만들기를 막고 A1만 다시 확인한다', async () => {
    const { user } = start(false);
    const sent = vi.fn();
    server.use(
      http.post('http://wccm.test/api/v1/setup', () => {
        sent();
        server.use(http.get('http://wccm.test/api/v1/setup', () => HttpResponse.error()));
        return HttpResponse.error();
      }),
    );
    await fill(user, true);
    await user.keyboard('{Enter}');
    await screen.findByRole('button', { name: '다시 확인' });
    expect(screen.getByRole('button', { name: '관리자 계정 만들기' })).toBeDisabled();
    server.use(
      http.get('http://wccm.test/api/v1/setup', () => HttpResponse.json({ installed: false })),
    );
    await user.click(screen.getByRole('button', { name: '다시 확인' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '관리자 계정 만들기' })).not.toBeDisabled(),
    );
    expect(screen.getByLabelText('비밀번호', { exact: true })).toHaveValue('1357');
    expect(sent).toHaveBeenCalledTimes(1);
  });
  it('처음 요청의 이미 설정됨은 안내를 보이며 로그인 링크로 이동한다', async () => {
    const { user } = start(false);
    server.use(http.post('http://wccm.test/api/v1/setup', () => fail('ALREADY_INSTALLED', 409)));
    await fill(user, true);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('link', { name: '로그인 화면으로' })).toBeVisible();
  });
  it('복구 안내는 닫을 때 한 번만 A23을 보내고 실패해도 반복하지 않는다', async () => {
    const { user, runtime } = start();
    const seen = vi.fn();
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({
          ...account,
          recoveryEmail: null,
          recoveryNotice: {
            restoredTo: '2026-11-13T01:20:00Z',
            recoveredAt: '2026-11-14T00:00:00Z',
          },
        }),
      ),
      http.post('http://wccm.test/api/v1/me/recovery-notice/seen', () => {
        seen();
        return HttpResponse.error();
      }),
    );
    expect(await screen.findByRole('dialog')).toHaveTextContent('11월 13일 10시 20분');
    await user.click(screen.getByRole('button', { name: '확인했습니다' }));
    await act(() => runtime.queryClient.invalidateQueries());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(seen).toHaveBeenCalledTimes(1);
  });
  it('로그아웃 성공 뒤 계정과 캐시를 지운다', async () => {
    const { user, runtime } = start();
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({ ...account, recoveryEmail: null, recoveryNotice: null }),
      ),
      http.post(
        'http://wccm.test/api/v1/auth/logout',
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    await screen.findByRole('heading', { name: '마이페이지' });
    runtime.queryClient.setQueryData(['private-test'], 'private');
    await user.click(screen.getByRole('button', { name: '로그아웃' }));
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();
    expect(runtime.getSnapshot().account).toBeNull();
    expect(runtime.queryClient.getQueryData(['private-test'])).toBeUndefined();
  });
});
