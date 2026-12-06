// S-10 / A5, A7, A9, A10. UI 시안 S10와 FS-09-06·08의 동작을 구현 전에 옮깁니다.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import type { MyAccount } from '../src/api/accounts';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';

const API = 'http://wccm.test/api/v1';
const admin: MyAccount = {
  id: '00000000-0000-4000-8000-000000000003',
  loginName: '이서준(1)',
  baseName: '이서준',
  role: 'admin',
  status: 'active',
  setupStep: null,
  recoveryEmail: 'old@example.com',
  recoveryNotice: null,
};
function fail(code: string, details = {}, status = 400) {
  return HttpResponse.json(
    { error: { code, message: '서버 내부 원문', traceId: 'test-trace', details } },
    { status },
  );
}
function start(account: MyAccount = admin) {
  server.use(
    http.get(`${API}/setup`, () => HttpResponse.json({ installed: true })),
    http.get(`${API}/me`, () => HttpResponse.json(account)),
  );
  const runtime = new AppRuntime(createQueryClient());
  return {
    runtime,
    user: userEvent.setup(),
    ...render(<App initialPath="/me" runtime={runtime} />),
  };
}
async function openPassword(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '비밀번호 변경' }));
}
async function password(user: ReturnType<typeof userEvent.setup>) {
  await openPassword(user);
  await user.type(screen.getByLabelText('현재 비밀번호'), '1357');
  await user.type(screen.getByLabelText('새 비밀번호'), '2468');
  await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
}
async function email(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '복구 이메일 변경' }));
  await user.type(screen.getByLabelText('현재 비밀번호'), '1357');
  await user.type(screen.getByLabelText('새 복구 이메일'), 'NEW@example.com');
}
function sent() {
  return HttpResponse.json({
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    resendAvailableAt: new Date(Date.now() + 60000).toISOString(),
  });
}

describe('S-10 본인 계정', () => {
  it('취소 확인 창에 not_done이 도착한 뒤 다시 변경해도 창이 다시 열리지 않는다', async () => {
    const { user } = start();
    let finish: (() => void) | undefined;
    let sends = 0;
    server.use(
      http.put(`${API}/me/password`, () => {
        sends++;
        return HttpResponse.error();
      }),
      http.post(`${API}/requests/:id/check`, async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return HttpResponse.json({ status: 'not_done' });
      }),
    );
    await password(user);
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    await waitFor(() => expect(finish).toBeDefined(), { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(await screen.findByRole('dialog')).toBeVisible();
    act(() => {
      finish?.();
    });
    await screen.findByText(/확인해 보니 비밀번호가 바뀌지 않았습니다/);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: '다시 변경' }));
    await waitFor(() => expect(sends).toBe(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 10000);
  it.each([{}, { fields: [] }, { fields: [{ field: 'other', reason: 'format' }] }])(
    'A9 처리할 칸이 없는 입력 오류는 발송 실패 안내를 보인다: %j',
    async (details) => {
      const { user } = start();
      server.use(
        http.post(`${API}/me/recovery-email/code`, () => fail('VALIDATION_FAILED', details)),
      );
      await email(user);
      await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
      expect(
        await screen.findByText(/인증번호를 보내지 못했습니다. 잠시 뒤 다시 보내세요./),
      ).toBeVisible();
    },
  );
  it('A9 이메일 오류의 구체적인 문구를 보인다', async () => {
    const { user } = start();
    server.use(
      http.post(`${API}/me/recovery-email/code`, () =>
        fail('VALIDATION_FAILED', { fields: [{ field: 'email', reason: 'format' }] }),
      ),
    );
    await email(user);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    expect(
      await screen.findByText('이메일 주소 형식이 맞지 않습니다. 예: name@example.com'),
    ).toBeVisible();
  });
  it('S10 비밀번호 형식과 확인 오류는 시안 문구를 보인다', async () => {
    const { user } = start();
    await password(user);
    await user.type(screen.getByLabelText('새 비밀번호'), 'a');
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    expect(screen.getByText('숫자 4~10자리로 입력하세요.')).toBeVisible();
    await user.clear(screen.getByLabelText('새 비밀번호'));
    await user.type(screen.getByLabelText('새 비밀번호'), '5678');
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    expect(
      screen.getByText('새 비밀번호와 확인이 다릅니다. 같은 번호를 입력하세요.'),
    ).toBeVisible();
  });
  it('A10 인증번호만 고쳐 다시 보내면 새 요청 번호를 쓴다', async () => {
    const { user } = start();
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${API}/me/recovery-email/code`, sent),
      http.post(`${API}/me/recovery-email/verify`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return fail('CODE_INCORRECT', { remainingAttempts: 4 });
      }),
    );
    await email(user);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    await user.type(await screen.findByLabelText('인증번호 6자리'), '123456');
    await user.click(screen.getByRole('button', { name: '인증' }));
    await screen.findByText(/남은 시도 4회/);
    await user.clear(screen.getByLabelText('인증번호 6자리'));
    await user.type(screen.getByLabelText('인증번호 6자리'), '654321');
    await user.click(screen.getByRole('button', { name: '인증' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).not.toBe(keys[1]);
  });
  it('A9 확인 중 바꾼 주소는 이전 발송 성공 뒤에도 입력 단계에 남는다', async () => {
    const { user } = start();
    let finish: (() => void) | undefined;
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.error()),
      http.post(`${API}/requests/:id/check`, async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return HttpResponse.json({
          status: 'done',
          resultStatus: 200,
          result: {
            expiresAt: new Date(Date.now() + 600000).toISOString(),
            resendAvailableAt: new Date(Date.now() + 60000).toISOString(),
          },
        });
      }),
    );
    await email(user);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    await waitFor(() => expect(finish).toBeDefined(), { timeout: 5000 });
    await user.clear(screen.getByLabelText('새 복구 이메일'));
    await user.type(screen.getByLabelText('새 복구 이메일'), 'later@example.com');
    act(() => {
      finish?.();
    });
    await waitFor(() => expect(screen.queryByText(/인증번호 발송 결과를 확인 중/)).toBeNull());
    expect(screen.queryByLabelText('인증번호 6자리')).toBeNull();
    expect(screen.getByLabelText('새 복구 이메일')).toHaveValue('later@example.com');
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('button', { name: '저장하고 나가기' })).toBeVisible();
  }, 10000);
  it('인증번호 단계에서 이동하면 빈 칸은 바로 가고, 입력이 있으면 인증 전용 문구로 묻는다', async () => {
    // 2026-11-28 사용자 답 "인증 전용 문구 (권장)" (ROOT8.7.2.4.13)
    const { user } = start();
    let verified = 0;
    server.use(
      http.post(`${API}/me/recovery-email/code`, sent),
      http.post(`${API}/me/recovery-email/verify`, () => {
        verified++;
        return HttpResponse.json({ ...admin, recoveryEmail: 'new@example.com' });
      }),
    );
    await email(user);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    await user.type(await screen.findByLabelText('인증번호 6자리'), '123');
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    const dialog = await screen.findByRole('dialog', { name: '인증을 마치지 않았습니다' });
    expect(
      within(dialog).getByText(
        '그냥 나가면 입력한 인증번호는 남지 않고, 새 주소는 인증되지 않습니다.',
      ),
    ).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: '인증하고 나가기' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: '그냥 나가기' })).toBeVisible();
    // 번호가 6자리가 아니면 인증을 보내지 않고 이 화면에 남습니다.
    await user.click(within(dialog).getByRole('button', { name: '인증하고 나가기' }));
    expect(await screen.findByText('인증번호 숫자 6자리를 입력하세요.')).toBeVisible();
    expect(verified).toBe(0);
    expect(screen.getByRole('heading', { level: 1, name: '마이페이지' })).toBeVisible();
    await user.clear(screen.getByLabelText('인증번호 6자리'));
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('heading', { level: 1, name: '환자 찾기' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 10000);
  it('A9 비밀번호 형식 오류를 정상 이메일에 붙이지 않는다', async () => {
    const { user } = start();
    server.use(
      http.post(`${API}/me/recovery-email/code`, () =>
        fail('VALIDATION_FAILED', { fields: [{ field: 'currentPassword', reason: 'format' }] }),
      ),
    );
    await email(user);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    await waitFor(() =>
      expect(screen.getByLabelText('현재 비밀번호')).toHaveAttribute('aria-invalid', 'true'),
    );
    expect(screen.getByLabelText('새 복구 이메일')).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('현재 비밀번호')).toHaveFocus();
  });
  it('A5의 구분 이름과 권한, 인증된 전체 주소를 보이고 직원에게 이메일 변경을 숨긴다', async () => {
    const { runtime, container } = start();
    await screen.findByText('old@example.com');
    expect(within(screen.getByLabelText('내 정보')).getByText('이서준(1)')).toBeVisible();
    expect(screen.queryByRole('textbox', { name: '이름' })).toBeNull();
    expect(await findA11yViolations(container)).toEqual([]);
    act(() => runtime.refreshAccount({ ...admin, role: 'staff', recoveryEmail: null }));
    expect(screen.queryByRole('button', { name: '복구 이메일 변경' })).toBeNull();
    expect(screen.queryByText('old@example.com')).toBeNull();
  });
  it('빈 현재 값, 같은 값, 확인 불일치를 칸 아래에 보이고 초점을 옮긴다', async () => {
    const { user } = start();
    await openPassword(user);
    expect(screen.getByLabelText('현재 비밀번호')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    expect(screen.getByText('현재 비밀번호를 입력하세요.')).toBeVisible();
    await user.type(screen.getByLabelText('현재 비밀번호'), '1357');
    await user.type(screen.getByLabelText('새 비밀번호'), '1357');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '1357');
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    expect(screen.getByText('현재 비밀번호와 다른 번호를 입력하세요.')).toBeVisible();
    expect(screen.getByLabelText('새 비밀번호')).toHaveFocus();
    await user.clear(screen.getByLabelText('새 비밀번호'));
    await user.type(screen.getByLabelText('새 비밀번호'), '2468');
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    expect(screen.getByLabelText('새 비밀번호 확인')).toHaveFocus();
  });
  it('A7 성공 뒤 비밀값을 지우고 연 버튼으로 돌아가며 이 기기는 로그인 상태다', async () => {
    const { user, runtime, container } = start();
    let body: unknown;
    let key: string | null = null;
    server.use(
      http.put(`${API}/me/password`, async ({ request }) => {
        body = await request.json();
        key = request.headers.get('Idempotency-Key');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await password(user);
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    expect(
      await screen.findByText('비밀번호를 바꿨습니다. 다른 기기의 로그인은 종료되었습니다.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: '비밀번호 변경' })).toHaveFocus();
    expect(screen.queryByLabelText('현재 비밀번호')).toBeNull();
    expect(body).toEqual({
      currentPassword: '1357',
      newPassword: '2468',
      newPasswordConfirm: '2468',
    });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(runtime.getSnapshot().account?.id).toBe(admin.id);
    expect(
      JSON.stringify(
        runtime.queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('2468');
  });
  it('현재 비밀번호 오류의 서버 남은 횟수를 보이고 비밀값만 고쳐도 새 요청 번호를 쓴다', async () => {
    const { user } = start();
    const keys: (string | null)[] = [];
    server.use(
      http.put(`${API}/me/password`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return fail('PASSWORD_INCORRECT', { remainingAttempts: 3 });
      }),
    );
    await password(user);
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    expect(await screen.findByText(/남은 시도 3회/)).toBeVisible();
    expect(screen.getByLabelText('현재 비밀번호')).toHaveFocus();
    expect(screen.getByLabelText('새 비밀번호')).toHaveValue('2468');
    await user.type(screen.getByLabelText('현재 비밀번호'), '8');
    expect(screen.queryByText(/남은 시도 3회/)).toBeNull();
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).not.toBe(keys[1]);
  });
  it('A7 끊김은 결과를 확인하고 not_done 뒤 새 번호로 사용자가 다시 보낸다', async () => {
    const { user } = start();
    const keys: (string | null)[] = [];
    server.use(
      http.put(`${API}/me/password`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return HttpResponse.error();
      }),
      http.post(`${API}/requests/:id/check`, () => HttpResponse.json({ status: 'not_done' })),
    );
    await password(user);
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    expect(await screen.findByText(/응답이 끊겨 비밀번호 변경 결과를 확인 중/)).toBeVisible();
    expect(screen.getByRole('button', { name: '비밀번호 변경' })).toBeDisabled();
    expect(
      await screen.findByText(/확인해 보니 비밀번호가 바뀌지 않았습니다/, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(keys).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: '다시 변경' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).not.toBe(keys[1]);
  }, 10000);
  it('미저장 이동 취소는 입력을 보존하고 그냥 나가면 버린다', async () => {
    const { user } = start();
    await password(user);
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.getByLabelText('새 비밀번호')).toHaveValue('2468');
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    await user.click(screen.getByRole('button', { name: '그냥 나가기' }));
    expect(await screen.findByRole('heading', { name: '환자 찾기' })).toBeVisible();
    expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
  });
  it('A9에는 현재 비밀번호와 정리한 주소를 함께 보내고 A10 성공 때만 주소를 바꾼다', async () => {
    const { user, runtime, container } = start();
    let body: unknown;
    server.use(
      http.post(`${API}/me/recovery-email/code`, async ({ request }) => {
        body = await request.json();
        return sent();
      }),
      http.post(`${API}/me/recovery-email/verify`, () =>
        HttpResponse.json({ ...admin, recoveryEmail: 'new@example.com' }),
      ),
    );
    await email(user);
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    expect(await screen.findByLabelText('인증번호 6자리')).toHaveFocus();
    expect(screen.getByText('old@example.com')).toBeVisible();
    expect(body).toEqual({ email: 'new@example.com', currentPassword: '1357' });
    expect(screen.getByRole('button', { name: /인증번호 다시 보내기/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.type(screen.getByLabelText('인증번호 6자리'), '123456');
    await user.click(screen.getByRole('button', { name: '인증' }));
    expect(await screen.findByText('복구 이메일을 바꿨습니다.')).toBeVisible();
    expect(screen.getByText('new@example.com')).toBeVisible();
    expect(screen.queryByText('old@example.com')).toBeNull();
    expect(screen.getByRole('button', { name: '복구 이메일 변경' })).toHaveFocus();
    expect(runtime.getUnits()).toHaveLength(0);
  });
  it('A9의 현재 비밀번호 오류와 발송 실패는 기존 주소와 입력을 유지한다', async () => {
    const { user } = start();
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${API}/me/recovery-email/code`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return keys.length === 1
          ? fail('PASSWORD_INCORRECT', { remainingAttempts: 2 })
          : fail('MAIL_SEND_FAILED', {}, 502);
      }),
    );
    await email(user);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    expect(await screen.findByText(/남은 시도 2회/)).toBeVisible();
    expect(screen.getByLabelText('현재 비밀번호')).toHaveFocus();
    await user.type(screen.getByLabelText('현재 비밀번호'), '9');
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    expect(await screen.findByText(/인증번호를 보내지 못했습니다/)).toBeVisible();
    expect(screen.getByText('old@example.com')).toBeVisible();
    expect(screen.getByLabelText('새 복구 이메일')).toHaveValue('NEW@example.com');
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    await waitFor(() => expect(keys).toHaveLength(3));
    expect(keys[1]).not.toBe(keys[2]);
  });
  it.each(['CODE_EXPIRED', 'CODE_ATTEMPTS_EXCEEDED', 'NO_PENDING_CODE'])(
    'A10 %s이면 번호를 비우고 재발송으로 안내한다',
    async (code) => {
      const { user } = start();
      server.use(
        http.post(`${API}/me/recovery-email/code`, sent),
        http.post(`${API}/me/recovery-email/verify`, () => fail(code)),
      );
      await email(user);
      await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
      await user.type(await screen.findByLabelText('인증번호 6자리'), '123456');
      await user.click(screen.getByRole('button', { name: '인증' }));
      await waitFor(() => expect(screen.getByLabelText('인증번호 6자리')).toHaveValue(''));
      expect(screen.getByRole('button', { name: '인증' })).toHaveAttribute('aria-disabled', 'true');
      expect(screen.getByText('old@example.com')).toBeVisible();
    },
  );
  it('권한 해제는 이메일 입력만 버리고 비밀번호 변경 입력은 유지한다', async () => {
    const { user, runtime } = start();
    await password(user);
    await user.click(screen.getByRole('button', { name: '복구 이메일 변경' }));
    await user.type(screen.getByLabelText('새 복구 이메일'), 'new@example.com');
    act(() => runtime.refreshAccount({ ...admin, role: 'staff', recoveryEmail: null }));
    expect(screen.queryByLabelText('새 복구 이메일')).toBeNull();
    expect(screen.getByLabelText('새 비밀번호')).toHaveValue('2468');
  });
  it('결과 확인 중 이동은 저장 버튼 없이 묻고 나간 뒤 늦은 성공을 알리지 않는다', async () => {
    const { user } = start();
    let finish: (() => void) | undefined;
    server.use(
      http.put(`${API}/me/password`, () => HttpResponse.error()),
      http.post(`${API}/requests/:id/check`, async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return HttpResponse.json({ status: 'done', resultStatus: 204, result: null });
      }),
    );
    await password(user);
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    await waitFor(() => expect(finish).toBeDefined(), { timeout: 5000 });
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: '결과 확인하기' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: '확인하지 않고 나가기' }));
    act(() => {
      finish?.();
    });
    expect(await screen.findByRole('heading', { name: '환자 찾기' })).toBeVisible();
    expect(screen.queryByText(/비밀번호를 바꿨습니다/)).toBeNull();
  }, 10000);
  it('확인 중 새로 쓴 비밀번호도 원래 성공 뒤에는 닫고 비운다', async () => {
    const { user } = start();
    let finish: (() => void) | undefined;
    server.use(
      http.put(`${API}/me/password`, () => HttpResponse.error()),
      http.post(`${API}/requests/:id/check`, async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return HttpResponse.json({ status: 'done', resultStatus: 204, result: null });
      }),
    );
    await password(user);
    await user.click(screen.getByRole('button', { name: '비밀번호 변경' }));
    await waitFor(() => expect(finish).toBeDefined(), { timeout: 5000 });
    await user.type(screen.getByLabelText('새 비밀번호'), '9');
    act(() => {
      finish?.();
    });
    expect(await screen.findByText(/비밀번호를 바꿨습니다/)).toBeVisible();
    expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
    await openPassword(user);
    expect(screen.getByLabelText('현재 비밀번호')).toHaveValue('');
    expect(screen.getByLabelText('새 비밀번호')).toHaveValue('');
    expect(screen.getByLabelText('새 비밀번호 확인')).toHaveValue('');
  }, 10000);
  it('인증 처리 중 주소 바꾸기는 막아 원래 요청의 결과를 기다린다', async () => {
    const { user } = start();
    let finish: (() => void) | undefined;
    server.use(
      http.post(`${API}/me/recovery-email/code`, sent),
      http.post(`${API}/me/recovery-email/verify`, async () => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return fail('CODE_INCORRECT', { remainingAttempts: 4 });
      }),
    );
    await email(user);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    await user.type(await screen.findByLabelText('인증번호 6자리'), '123456');
    await user.click(screen.getByRole('button', { name: '인증' }));
    expect(screen.getByRole('button', { name: '주소 바꾸기' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('button', { name: '주소 바꾸기' })).not.toBeDisabled();
    await user.click(screen.getByRole('button', { name: '주소 바꾸기' }));
    expect(screen.getByLabelText('인증번호 6자리')).toBeVisible();
    act(() => {
      finish?.();
    });
    expect(await screen.findByText(/남은 시도 4회/)).toBeVisible();
  });
});
