import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';
vi.mock('../src/api/config', () => ({
  apiTiming: { readMs: 15000, saveMs: 30000, checkMs: 10000, checkDelaysMs: [10, 20, 30] },
}));

const admin = {
  id: '00000000-0000-4000-8000-000000000001',
  baseName: '시험 관리자',
  loginName: '시험 관리자',
  role: 'admin',
  status: 'active',
  setupStep: null as 'change_password' | 'verify_email' | null,
  loginLockedUntil: null as string | null,
  emailVerified: true,
  isSelf: true,
};
const staff = {
  ...admin,
  id: '00000000-0000-4000-8000-000000000002',
  baseName: '시험 직원',
  loginName: '시험 직원',
  role: 'staff',
  isSelf: false,
  emailVerified: false,
};
function fail(code: string, status = 409, details = {}) {
  return HttpResponse.json(
    { error: { code, message: '서버 비공개 원문', traceId: 'staff-test', details } },
    { status },
  );
}
function start(items = [admin, staff], role = 'admin') {
  const list = vi.fn(() => HttpResponse.json({ items }));
  server.use(
    http.get('http://wccm.test/api/v1/setup', () => HttpResponse.json({ installed: true })),
    http.get('http://wccm.test/api/v1/me', () =>
      HttpResponse.json({ ...admin, role, recoveryEmail: null, recoveryNotice: null }),
    ),
    http.get('http://wccm.test/api/v1/staff-accounts', list),
  );
  const runtime = new AppRuntime(createQueryClient());
  return {
    runtime,
    list,
    user: userEvent.setup(),
    ...render(<App initialPath="/admin/accounts" runtime={runtime} />),
  };
}
async function row(name: string | RegExp = '시험 직원') {
  return (await screen.findByRole('cell', { name })).closest('[role="row"]') as HTMLElement;
}
async function open(
  user: ReturnType<typeof userEvent.setup>,
  action: string,
  name?: string | RegExp,
) {
  await user.click(within(await row(name)).getByRole('button', { name: action }));
  return screen.getByRole('dialog');
}
describe('S-50 직원 계정 A14~A22', () => {
  it.each([undefined, 2])(
    '현재 비밀번호 오류는 대상 보존과 서버의 남은 횟수 %s를 안내한다',
    async (remainingAttempts) => {
      const { user } = start();
      server.use(
        http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/grant-admin`, () =>
          fail('PASSWORD_INCORRECT', 400, { remainingAttempts }),
        ),
      );
      const dialog = await open(user, '관리자 권한 주기');
      const password = within(dialog).getByLabelText('내 현재 비밀번호 (본인 확인)');
      await user.type(password, '2468');
      await user.click(within(dialog).getByRole('button', { name: '관리자 권한 주기' }));
      const message =
        '내 현재 비밀번호가 맞지 않습니다. 다시 입력하세요. 대상 계정은 바뀌지 않았습니다.' +
        (remainingAttempts === undefined ? '' : ` 남은 시도 ${remainingAttempts}회.`);
      expect(await within(dialog).findByText(message)).toBeVisible();
      expect(password).toHaveAccessibleDescription(message);
      expect(password).toHaveValue('');
      expect(password).toHaveFocus();
    },
  );
  it('결과 모름에서 확인하지 않고 나가면 창을 연 줄의 버튼에 초점이 돌아간다', async () => {
    const { user } = start();
    server.use(
      http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/suspend`, () =>
        HttpResponse.error(),
      ),
      http.post('http://wccm.test/api/v1/requests/:id/check', () => HttpResponse.error()),
    );
    const opener = within(await row()).getByRole('button', { name: '사용 중지' });
    await user.click(opener);
    await user.click(screen.getByRole('button', { name: '사용 중지' }));
    await screen.findByRole('button', { name: '다시 확인' });
    await user.click(screen.getByRole('button', { name: '취소' }));
    await user.click(screen.getByRole('button', { name: '확인하지 않고 나가기' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
  });
  it.each(['SERVER_BUSY', 'REQUEST_CLOSED', 'REQUEST_ID_REUSED'])(
    '생성 실패 %s는 원인과 비밀번호 재입력을 함께 안내한다',
    async (code) => {
      const { user } = start();
      server.use(
        http.post('http://wccm.test/api/v1/staff-accounts', () =>
          fail(code, code === 'SERVER_BUSY' ? 503 : 409),
        ),
      );
      await user.type(await screen.findByLabelText('로그인 이름'), '새 직원');
      await user.type(screen.getByLabelText('초기 비밀번호'), '1357');
      await user.type(screen.getByLabelText('초기 비밀번호 확인'), '1357');
      await user.click(screen.getByRole('button', { name: '계정 만들기' }));
      const notice = await screen.findByRole('alert');
      expect(notice).toHaveTextContent(
        '초기 비밀번호를 다시 입력하고 만드세요. 문의 번호: staff-test',
      );
      if (code === 'SERVER_BUSY') expect(notice).toHaveTextContent('잠시 뒤 다시 저장하세요.');
      expect(screen.getByLabelText('초기 비밀번호')).toHaveValue('');
    },
  );
  it('이름 변경은 같은 기본 이름, 새 기본 이름, 빈 입력을 구분한다', async () => {
    const { user } = start([admin, { ...staff, loginName: '시험 직원(2)' }]);
    await open(user, '이름 변경', '시험 직원(2)');
    expect(screen.getByText('바뀌는 내용이 없습니다 (시험 직원(2))')).toBeVisible();
    const input = screen.getByLabelText('새 이름');
    await user.clear(input);
    expect(screen.queryByText('바뀔 내용')).not.toBeInTheDocument();
    await user.type(input, ' 새 직원 ');
    expect(
      screen.getByText('새 기본 이름: 새 직원 (같은 이름이 있으면 번호가 붙습니다)'),
    ).toBeVisible();
  });
  it.each([false, true])('A21 재전송: 비밀번호 수정 %s이면 요청 번호를 구분한다', async (edit) => {
    const { user } = start();
    const keys: (string | null)[] = [];
    server.use(
      http.post(
        `http://wccm.test/api/v1/staff-accounts/${staff.id}/password-reset`,
        ({ request }) => {
          keys.push(request.headers.get('Idempotency-Key'));
          return fail('SERVER_ERROR', 500);
        },
      ),
    );
    const dialog = await open(user, '비밀번호 재설정');
    await user.type(screen.getByLabelText('새 초기 비밀번호', { exact: true }), '1357');
    await user.type(screen.getByLabelText('새 초기 비밀번호 확인'), '1357');
    const password = screen.getByLabelText('내 현재 비밀번호 (본인 확인)');
    await user.type(password, '2468');
    await user.click(within(dialog).getByRole('button', { name: '재설정' }));
    await within(dialog).findByRole('alert');
    if (edit) {
      await user.clear(password);
      await user.type(password, '2469');
    }
    await user.click(within(dialog).getByRole('button', { name: '재설정' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toBeTruthy();
    expect(keys[0] === keys[1]).toBe(!edit);
  });
  it('LAST_ADMIN은 목록을 다시 읽고 처리 버튼을 막는다', async () => {
    const { user, list } = start([admin, { ...staff, role: 'admin', emailVerified: true }]);
    server.use(
      http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/suspend`, () =>
        fail('LAST_ADMIN'),
      ),
    );
    const dialog = await open(user, '사용 중지');
    await user.click(within(dialog).getByRole('button', { name: '사용 중지' }));
    expect(await screen.findByText(/다른 관리자가 먼저 관리자 계정을 바꿔/)).toBeVisible();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(within(dialog).getByRole('button', { name: '사용 중지' })).toBeDisabled();
  });
  it('결과 모름 닫기 창은 공통 안내를 보이고 확인 실패 뒤 원래 창으로 돌아간다', async () => {
    const { user } = start();
    server.use(
      http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/suspend`, () =>
        HttpResponse.error(),
      ),
      http.post('http://wccm.test/api/v1/requests/:id/check', () => HttpResponse.error()),
    );
    await open(user, '사용 중지');
    await user.click(screen.getByRole('button', { name: '사용 중지' }));
    await screen.findByRole('button', { name: '다시 확인' });
    await user.keyboard('{Escape}');
    expect(screen.getByText(/지금 나가면 결과 확인을 멈추고/)).toBeVisible();
    expect(
      screen.getByText('닫기(X)나 Esc를 누르면 이동하지 않고 이 화면에 남습니다.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: '결과 확인하기' })).toHaveFocus();
    await user.keyboard('{Tab}');
    expect(screen.getByRole('button', { name: '닫기' })).toHaveFocus();
    await user.keyboard('{Escape}');
    server.use(
      http.post('http://wccm.test/api/v1/requests/:id/check', () =>
        HttpResponse.json({
          status: 'done',
          resultStatus: 500,
          result: { error: { code: 'SERVER_ERROR', traceId: 'check-failed' } },
        }),
      ),
    );
    await user.click(screen.getByRole('button', { name: '다시 확인' }));
    await screen.findByText(/처리하지 못했습니다/);
    expect(screen.getByRole('dialog', { name: '계정 사용을 중지할까요?' })).toBeVisible();
    expect(screen.getByRole('button', { name: '사용 중지' })).not.toBeDisabled();
  });
  it('생성 서버 오류의 비밀번호 칸을 고치면 해당 오류만 지운다', async () => {
    const { user } = start();
    server.use(
      http.post('http://wccm.test/api/v1/staff-accounts', () =>
        fail('VALIDATION_FAILED', 400, {
          fields: [{ field: 'initialPassword', reason: 'format' }],
        }),
      ),
    );
    await user.type(await screen.findByLabelText('로그인 이름'), '새 직원');
    await user.type(screen.getByLabelText('초기 비밀번호'), '1357');
    await user.type(screen.getByLabelText('초기 비밀번호 확인'), '1357');
    await user.click(screen.getByRole('button', { name: '계정 만들기' }));
    const password = screen.getByLabelText('초기 비밀번호');
    await waitFor(() => expect(password).toHaveAttribute('aria-invalid', 'true'));
    await user.type(password, '2');
    expect(password).not.toHaveAttribute('aria-invalid', 'true');
  });
  it('결과 확인 중 고친 이름은 이전 저장 성공 뒤에도 남고 새 expected로 저장한다', async () => {
    const { user } = start();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.put(`http://wccm.test/api/v1/staff-accounts/${staff.id}/name`, async ({ request }) => {
        bodies.push((await request.json()) as Record<string, unknown>);
        return bodies.length === 1
          ? HttpResponse.error()
          : HttpResponse.json({ ...staff, baseName: '나중 이름', loginName: '나중 이름' });
      }),
      http.post('http://wccm.test/api/v1/requests/:id/check', async () => {
        await gate;
        return HttpResponse.json({
          status: 'done',
          resultStatus: 200,
          result: { ...staff, baseName: '먼저 이름', loginName: '먼저 이름' },
        });
      }),
    );
    const dialog = await open(user, '이름 변경');
    const name = within(dialog).getByLabelText('새 이름');
    await user.clear(name);
    await user.type(name, '먼저 이름');
    await user.click(within(dialog).getByRole('button', { name: '이름 변경' }));
    await within(dialog).findByText(/결과를 확인 중/);
    await user.clear(name);
    await user.type(name, '나중 이름');
    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: '이름 변경' })).not.toBeDisabled(),
    );
    expect(screen.getByLabelText('새 이름')).toHaveValue('나중 이름');
    await user.click(within(dialog).getByRole('button', { name: '이름 변경' }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]?.['expected']).toEqual({
      baseName: '먼저 이름',
      role: 'staff',
      status: 'active',
    });
  });
  it('이동 확인 창에서 Esc를 눌러도 아래 이름 변경 창의 입력은 남는다', async () => {
    const { user, runtime } = start();
    await open(user, '이름 변경');
    await user.type(screen.getByLabelText('새 이름'), ' 수정');
    act(() => {
      void runtime.requestLogout();
    });
    await screen.findByRole('button', { name: '그냥 나가기' });
    await user.keyboard('{Escape}');
    expect(screen.getByLabelText('새 이름')).toHaveValue('시험 직원 수정');
    expect(screen.getByLabelText('새 이름')).toHaveFocus();
  });
  it('생성 실패는 이름을 유지하고 비밀번호를 비우며 재입력을 안내하고 오류 안내에 초점을 둔다', async () => {
    const { user } = start();
    const keys: (string | null)[] = [];
    server.use(
      http.post('http://wccm.test/api/v1/staff-accounts', ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return fail('SERVER_ERROR', 500);
      }),
    );
    await user.type(await screen.findByLabelText('로그인 이름'), '새 시험 직원');
    await user.type(screen.getByLabelText('초기 비밀번호', { exact: true }), '1357');
    await user.type(screen.getByLabelText('초기 비밀번호 확인'), '1357');
    await user.click(screen.getByRole('button', { name: '계정 만들기' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/초기 비밀번호를 다시 입력하고 만드세요/);
    expect(screen.getByLabelText('로그인 이름')).toHaveValue('새 시험 직원');
    expect(screen.getByLabelText('초기 비밀번호', { exact: true })).toHaveValue('');
    expect(screen.getByLabelText('초기 비밀번호 확인')).toHaveValue('');
    expect(screen.queryByText('서버 비공개 원문')).not.toBeInTheDocument();
    await waitFor(() => expect(alert).toHaveFocus());
    await user.type(screen.getByLabelText('초기 비밀번호', { exact: true }), '2468');
    await user.type(screen.getByLabelText('초기 비밀번호 확인'), '2468');
    await user.click(screen.getByRole('button', { name: '계정 만들기' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).not.toBe(keys[0]);
  });
  it('생성 응답 끊김 뒤 not_done이면 입력을 보존하고 오류 안내에 초점을 둔다', async () => {
    const { user } = start();
    server.use(
      http.post('http://wccm.test/api/v1/staff-accounts', () => HttpResponse.error()),
      http.post('http://wccm.test/api/v1/requests/:id/check', () =>
        HttpResponse.json({ status: 'not_done' }),
      ),
    );
    await user.type(await screen.findByLabelText('로그인 이름'), '끊김 직원');
    await user.type(screen.getByLabelText('초기 비밀번호', { exact: true }), '1357');
    await user.type(screen.getByLabelText('초기 비밀번호 확인'), '1357');
    await user.click(screen.getByRole('button', { name: '계정 만들기' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/확인해 보니 계정이 만들어지지 않았습니다/);
    expect(screen.getByLabelText('로그인 이름')).toHaveValue('끊김 직원');
    expect(screen.getByLabelText('초기 비밀번호', { exact: true })).toHaveValue('1357');
    expect(screen.getByLabelText('초기 비밀번호 확인')).toHaveValue('1357');
    await waitFor(() => expect(alert).toHaveFocus());
  });
  it('잘못된 현재 비밀번호는 해당 칸을 비우고 새 번호로 재시도한다', async () => {
    const { user } = start();
    const keys: (string | null)[] = [];
    server.use(
      http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/grant-admin`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return fail('PASSWORD_INCORRECT', 400);
      }),
    );
    const dialog = await open(user, '관리자 권한 주기');
    const password = within(dialog).getByLabelText('내 현재 비밀번호 (본인 확인)');
    await user.type(password, '2468');
    await user.click(within(dialog).getByRole('button', { name: '관리자 권한 주기' }));
    await waitFor(() => expect(password).toHaveValue(''));
    expect(password).toHaveFocus();
    await user.type(password, '1357');
    await user.click(within(dialog).getByRole('button', { name: '관리자 권한 주기' }));
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[1]).not.toBe(keys[0]);
  });
  it.each(['done', 'not_done', 'unknown'])(
    '응답 끊김 뒤 %s를 구분하고 저장을 자동으로 다시 보내지 않는다',
    async (status) => {
      const { user } = start();
      const sent = vi.fn();
      server.use(
        http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/suspend`, () => {
          sent();
          return HttpResponse.error();
        }),
        http.post('http://wccm.test/api/v1/requests/:id/check', () =>
          status === 'unknown'
            ? HttpResponse.error()
            : HttpResponse.json(
                status === 'done'
                  ? { status: 'done', resultStatus: 200, result: staff }
                  : { status: 'not_done' },
              ),
        ),
      );
      const dialog = await open(user, '사용 중지');
      await user.click(within(dialog).getByRole('button', { name: '사용 중지' }));
      if (status === 'done')
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      else if (status === 'not_done')
        expect(await screen.findByText(/확인해 보니 처리되지 않았습니다/)).toBeVisible();
      else {
        expect(await screen.findByRole('button', { name: '다시 확인' })).toBeVisible();
        expect(within(dialog).getByRole('button', { name: '사용 중지' })).toBeDisabled();
      }
      expect(sent).toHaveBeenCalledTimes(1);
    },
  );
  it('처리 확인 창은 변경 전후 상태를 보여 준다', async () => {
    const { user } = start();
    await open(user, '사용 중지');
    expect(screen.getByText('사용 중 → 사용 중지')).toBeVisible();
  });
  it('목록과 본인 보호 이유, 새 계정 입력을 표시하고 접근성 검사를 통과한다', async () => {
    const { container } = start();
    await row();
    expect(screen.getByText(/마지막 사용 가능한 관리자라/)).toBeVisible();
    expect(screen.getByRole('button', { name: '계정 만들기' })).toBeVisible();
    expect(await findA11yViolations(container)).toEqual([]);
  });
  it('직원이 직접 주소를 열면 목록을 요청하지 않는다', async () => {
    const { list } = start([admin, staff], 'staff');
    expect(await screen.findByRole('heading', { name: '이 화면을 열 수 없습니다' })).toBeVisible();
    expect(list).not.toHaveBeenCalled();
  });
  it('목록 실패 뒤 사용자가 다시 불러온다', async () => {
    const { user } = start();
    server.use(http.get('http://wccm.test/api/v1/staff-accounts', () => fail('SERVER_ERROR', 500)));
    await user.click(await screen.findByRole('button', { name: '다시 불러오기' }));
    server.use(
      http.get('http://wccm.test/api/v1/staff-accounts', () => HttpResponse.json({ items: [] })),
    );
    await user.click(await screen.findByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText('등록된 계정이 없습니다.')).toBeVisible();
  });
  it('잘못된 생성 입력은 보내지 않고 첫 오류 칸에 초점을 둔다', async () => {
    const { user } = start();
    await user.click(await screen.findByRole('button', { name: '계정 만들기' }));
    expect(screen.getByLabelText('로그인 이름')).toHaveFocus();
    expect(screen.getByLabelText('로그인 이름')).toHaveAttribute('aria-invalid', 'true');
  });
  it('계정을 만들 때 요청 번호와 UUID를 보내고 서버 로그인 이름을 알리며 비밀번호를 지운다', async () => {
    const { user, runtime } = start();
    let body: Record<string, unknown> = {};
    let key: string | null = null;
    server.use(
      http.post('http://wccm.test/api/v1/staff-accounts', async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        key = request.headers.get('Idempotency-Key');
        return HttpResponse.json(
          { ...staff, id: body['id'], loginName: '시험 직원(2)', setupStep: 'change_password' },
          { status: 201 },
        );
      }),
    );
    await user.type(await screen.findByLabelText('로그인 이름'), '시험 직원');
    await user.type(screen.getByLabelText('초기 비밀번호', { exact: true }), '1357');
    await user.type(screen.getByLabelText('초기 비밀번호 확인'), '1357');
    await user.click(screen.getByRole('button', { name: '계정 만들기' }));
    expect(await screen.findByText(/로그인 이름: 시험 직원\(2\)/)).toBeVisible();
    expect(key).toMatch(/^[\da-f-]{36}$/);
    expect(body['id']).toMatch(/^[\da-f-]{36}$/);
    expect(screen.getByLabelText('초기 비밀번호', { exact: true })).toHaveValue('');
    expect(
      JSON.stringify(
        runtime.queryClient
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain('1357');
  });
  it.each([
    ['이름 변경', 'name', 'PUT', '이름 변경'],
    ['사용 중지', 'suspend', 'POST', '사용 중지'],
    ['관리자 권한 주기', 'grant-admin', 'POST', '관리자 권한 주기'],
    ['비밀번호 재설정', 'password-reset', 'POST', '재설정'],
  ])('%s는 확인 창에서 expected와 필요한 입력을 보낸다', async (action, suffix, method, submit) => {
    const { user } = start();
    const sent = vi.fn();
    server.use(
      http.all(
        `http://wccm.test/api/v1/staff-accounts/${staff.id}/${suffix}`,
        async ({ request }) => {
          expect(request.method).toBe(method);
          expect(request.headers.get('Idempotency-Key')).toBeTruthy();
          const body = (await request.json()) as Record<string, unknown>;
          expect(body['expected']).toEqual({
            baseName: staff.baseName,
            role: staff.role,
            status: staff.status,
          });
          sent(body);
          return suffix === 'password-reset'
            ? new HttpResponse(null, { status: 204 })
            : HttpResponse.json(staff);
        },
      ),
    );
    const dialog = await open(user, action);
    if (suffix === 'name') {
      await user.clear(within(dialog).getByLabelText('새 이름'));
      await user.type(within(dialog).getByLabelText('새 이름'), '변경 직원');
    }
    if (suffix === 'grant-admin' || suffix === 'password-reset')
      await user.type(within(dialog).getByLabelText('내 현재 비밀번호 (본인 확인)'), '2468');
    if (suffix === 'password-reset') {
      await user.type(within(dialog).getByLabelText('새 초기 비밀번호', { exact: true }), '1357');
      await user.type(within(dialog).getByLabelText('새 초기 비밀번호 확인'), '1357');
    }
    await user.click(within(dialog).getByRole('button', { name: submit }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(sent).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['다시 사용', 'resume', { ...staff, status: 'suspended' }],
    ['관리자 권한 해제', 'revoke-admin', { ...staff, role: 'admin', emailVerified: true }],
  ])('%s를 확인 후 처리한다', async (action, suffix, target) => {
    const { user } = start([admin, target]);
    const sent = vi.fn();
    server.use(
      http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/${suffix}`, () => {
        sent();
        return HttpResponse.json(staff);
      }),
    );
    const dialog = await open(user, action);
    if (suffix === 'revoke-admin')
      await user.type(within(dialog).getByLabelText('내 현재 비밀번호 (본인 확인)'), '2468');
    await user.click(
      within(dialog).getByRole('button', { name: suffix === 'resume' ? '다시 사용' : '권한 해제' }),
    );
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  });
  it('취소와 Esc는 처리하지 않고 연 버튼으로 돌아간다', async () => {
    const { user } = start();
    await open(user, '사용 중지');
    expect(screen.getByRole('button', { name: '취소' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(await row()).getByRole('button', { name: '사용 중지' })).toHaveFocus();
  });
  it('ACCOUNT_CHANGED는 목록을 다시 읽고 오래된 확인 창을 닫는다', async () => {
    const { user, list } = start();
    server.use(
      http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/suspend`, () =>
        fail('ACCOUNT_CHANGED'),
      ),
    );
    const dialog = await open(user, '사용 중지');
    await user.click(within(dialog).getByRole('button', { name: '사용 중지' }));
    expect(await screen.findByText(/다른 관리자가 이 계정을 먼저 바꿨습니다/)).toBeVisible();
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.getByText(/다른 관리자가 이 계정을 먼저 바꿨습니다/).closest('[role="alert"]'),
    ).toHaveFocus();
  });
  it('로그인 잠금은 비밀번호 확인 없이 풀며 요청 번호를 붙인다', async () => {
    const { user } = start([admin, { ...staff, loginLockedUntil: '2099-01-01T00:00:00.000Z' }]);
    const sent = vi.fn();
    server.use(
      http.post(
        `http://wccm.test/api/v1/staff-accounts/${staff.id}/unlock-login`,
        ({ request }) => {
          expect(request.headers.get('Idempotency-Key')).toBeTruthy();
          sent();
          return new HttpResponse(null, { status: 204 });
        },
      ),
    );
    await user.click(await screen.findByRole('button', { name: '로그인 잠금 풀기: 시험 직원' }));
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('cell', { name: staff.loginName })).toHaveFocus());
  });
  it.each(['SELF_ACTION_FORBIDDEN', 'TARGET_NOT_STAFF'])(
    '%s 실패는 성공으로 알리지 않는다',
    async (code) => {
      const { user, list } = start();
      server.use(
        http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/password-reset`, () =>
          fail(code),
        ),
      );
      const dialog = await open(user, '비밀번호 재설정');
      await user.type(screen.getByLabelText('새 초기 비밀번호', { exact: true }), '1357');
      await user.type(screen.getByLabelText('새 초기 비밀번호 확인'), '1357');
      await user.type(screen.getByLabelText('내 현재 비밀번호 (본인 확인)'), '2468');
      await user.click(within(dialog).getByRole('button', { name: '재설정' }));
      expect(
        await screen.findByText(
          code === 'SELF_ACTION_FORBIDDEN'
            ? /내 계정은 내가 중지하거나 권한을 해제할 수 없습니다. 다른 관리자/
            : /직원 계정만 비밀번호를 재설정/,
        ),
      ).toBeVisible();
      if (code === 'TARGET_NOT_STAFF') {
        await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      } else expect(screen.getByLabelText('새 초기 비밀번호', { exact: true })).toHaveValue('1357');
      expect(screen.queryByText(/비밀번호를 재설정했습니다/)).not.toBeInTheDocument();
    },
  );
  it.each(['ADMIN_REQUIRED', 'SESSION_ENDED'])(
    '저장 중 %s는 확인 창과 입력을 버린다',
    async (code) => {
      const { user } = start();
      server.use(
        http.put(`http://wccm.test/api/v1/staff-accounts/${staff.id}/name`, () =>
          fail(code, code === 'ADMIN_REQUIRED' ? 403 : 401),
        ),
      );
      await open(user, '이름 변경');
      await user.type(screen.getByLabelText('새 이름'), ' 수정');
      await user.click(screen.getByRole('button', { name: '이름 변경' }));
      await waitFor(() => expect(screen.queryByLabelText('새 이름')).not.toBeInTheDocument());
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '계정 만들기' })).not.toBeInTheDocument();
    },
  );
  it.each(['failed', 'unknown'])(
    '잠금 풀기 %s는 성공으로 알리지 않고 중복 요청을 막는다',
    async (result) => {
      const { user } = start([admin, { ...staff, loginLockedUntil: '2099-01-01T00:00:00.000Z' }]);
      const sent = vi.fn();
      server.use(
        http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/unlock-login`, () => {
          sent();
          return result === 'failed' ? fail('SERVER_ERROR', 500) : HttpResponse.error();
        }),
        http.post('http://wccm.test/api/v1/requests/:id/check', () => HttpResponse.error()),
      );
      await user.click(await screen.findByRole('button', { name: '로그인 잠금 풀기: 시험 직원' }));
      if (result === 'unknown') {
        await screen.findByRole('button', { name: '다시 확인' });
        expect(screen.getByRole('button', { name: '로그인 잠금 풀기: 시험 직원' })).toBeDisabled();
      } else await screen.findByText(/처리하지 못했습니다/);
      expect(screen.queryByText('로그인 잠금을 풀었습니다.')).not.toBeInTheDocument();
      expect(sent).toHaveBeenCalledTimes(1);
    },
  );
  it('잠금 만료 시각이 되면 잠금 표시와 풀기 버튼을 지운다', async () => {
    const now = Date.now();
    start([admin, { ...staff, loginLockedUntil: new Date(now + 2500).toISOString() }]);
    expect(await screen.findByText('로그인 잠김')).toBeVisible();
    await waitFor(() => expect(screen.queryByText('로그인 잠김')).not.toBeInTheDocument(), {
      timeout: 4000,
    });
    expect(
      screen.queryByRole('button', { name: '로그인 잠금 풀기: 시험 직원' }),
    ).not.toBeInTheDocument();
  });
  it('본인 이름 변경 뒤 이미 닫은 복구 안내가 다시 뜨지 않는다', async () => {
    const { user, runtime } = start();
    await row();
    const recoveryNotice = {
      restoredTo: '2026-11-01T00:00:00.000Z',
      recoveredAt: '2026-11-02T00:00:00.000Z',
    };
    server.use(
      http.post(
        'http://wccm.test/api/v1/me/recovery-notice/seen',
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    act(() => {
      runtime.dismissRecovery();
    });
    const renamed = { ...admin, baseName: '새 관리자', loginName: '새 관리자' };
    server.use(
      http.put(`http://wccm.test/api/v1/staff-accounts/${admin.id}/name`, () =>
        HttpResponse.json(renamed),
      ),
    );
    await open(user, '이름 변경', /시험 관리자/);
    await user.clear(screen.getByLabelText('새 이름'));
    await user.type(screen.getByLabelText('새 이름'), '새 관리자');
    await user.click(screen.getByRole('button', { name: '이름 변경' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('새 관리자 · 관리자')).toBeVisible();
    act(() =>
      runtime.refreshAccount({
        ...renamed,
        role: 'admin',
        status: 'active',
        recoveryEmail: null,
        recoveryNotice,
      }),
    );
    expect(runtime.getSnapshot().recoveryNotice).toBeNull();
  });
  it('첫 로그인과 이메일 인증 대기 이유, 중지 계정 재설정 안내를 보인다', async () => {
    const { user } = start([
      admin,
      { ...staff, setupStep: 'change_password' },
      {
        ...staff,
        id: '00000000-0000-4000-8000-000000000003',
        loginName: '인증 관리자',
        role: 'admin',
        setupStep: 'verify_email',
      },
      {
        ...staff,
        id: '00000000-0000-4000-8000-000000000004',
        loginName: '중지 직원',
        status: 'suspended',
      },
    ]);
    expect(
      await screen.findByText('계정은 사용 중 · 첫 비밀번호 변경 전이라 업무에 들어갈 수 없음'),
    ).toBeVisible();
    expect(
      screen.getByText('계정은 사용 중 · 복구 이메일 첫 인증 전이라 업무에 들어갈 수 없음'),
    ).toBeVisible();
    await open(user, '비밀번호 재설정', '중지 직원');
    expect(
      screen.getByText(
        '이 계정은 사용 중지 상태라, 다시 사용하게 하기 전에는 로그인할 수 없습니다.',
      ).tagName,
    ).toBe('LI');
    expect(
      screen.queryByText('새 초기 비밀번호는 직원에게 직접 전달하세요. 다시 볼 수 없습니다.'),
    ).not.toBeInTheDocument();
  });
  it.each(['success', 'failure', 'conflict'])(
    '처리 중 중복 제출과 닫기를 막고 %s 응답 뒤 대기 창을 없앤다',
    async (result) => {
      const { user } = start();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const sent = vi.fn();
      server.use(
        http.post(`http://wccm.test/api/v1/staff-accounts/${staff.id}/suspend`, async () => {
          sent();
          await gate;
          return result === 'success'
            ? HttpResponse.json(staff)
            : result === 'conflict'
              ? fail('ACCOUNT_CHANGED')
              : fail('SERVER_ERROR', 500);
        }),
      );
      const dialog = await open(user, '사용 중지');
      await user.click(within(dialog).getByRole('button', { name: '사용 중지' }));
      const button = await screen.findByRole('button', { name: '처리하는 중…' });
      expect(button).toHaveAttribute('aria-busy', 'true');
      await user.click(button);
      expect(sent).toHaveBeenCalledTimes(1);
      await user.keyboard('{Escape}');
      expect(await screen.findByText(/결과를 아직 확인하지 못했습니다/)).toBeVisible();
      expect(screen.getByRole('button', { name: '결과 확인하기' })).toHaveFocus();
      await act(async () => {
        release();
        await gate;
      });
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: '결과 확인하기' })).not.toBeInTheDocument(),
      );
      if (result === 'failure') {
        expect(screen.getByRole('dialog', { name: '계정 사용을 중지할까요?' })).toBeVisible();
        expect(screen.getByRole('button', { name: '사용 중지' })).not.toBeDisabled();
        await waitFor(() =>
          expect(screen.getByText(/처리하지 못했습니다/).closest('[role="alert"]')).toHaveFocus(),
        );
      } else if (result === 'conflict') {
        await waitFor(() =>
          expect(
            screen.getByText(/다른 관리자가 이 계정을 먼저 바꿨습니다/).closest('[role="alert"]'),
          ).toHaveFocus(),
        );
      }
    },
  );
});
