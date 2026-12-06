// S-02, S-03(화면과 업무 중 창), S-04 요청 단계의 화면 시험(FR-TE-01·03). 시안 S02·S03·S04 보드와
// 계정·인증 API A6, A8~A11, 결과 확인(F04 4절)을 옮겼습니다. 시험 값은 시안의 가상 값입니다.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { App, createQueryClient, routesWithMe } from '../src/app/App';
import { useAppRuntime, useSaveUnit } from '../src/app/AppContext';
import { record } from '../src/api/client';
import type * as ApiConfig from '../src/api/config';
import { AppRuntime } from '../src/app/runtime';
import { ApiError } from '../src/api/client';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';

vi.mock('../src/api/config', async (importOriginal) => {
  const config = await importOriginal<typeof ApiConfig>();
  // 화면은 결과 처리를 확인합니다. 실제 2·4·8초 간격은 api/save-flow.test.tsx에서 확인합니다.
  return { ...config, apiTiming: { ...config.apiTiming, checkDelaysMs: [10, 20, 30] } };
});

const API = 'http://wccm.test/api/v1';
interface Summary {
  id: string;
  loginName: string;
  baseName: string;
  role: 'admin' | 'staff';
  status: 'active' | 'suspended';
  setupStep: 'change_password' | 'verify_email' | null;
}
const staff: Summary = {
  id: '00000000-0000-4000-8000-000000000002',
  loginName: '김하늘(1)',
  baseName: '김하늘',
  role: 'staff',
  status: 'active',
  setupStep: 'change_password',
};
const admin: Summary = {
  id: '00000000-0000-4000-8000-000000000003',
  loginName: '이서준',
  baseName: '이서준',
  role: 'admin',
  status: 'active',
  setupStep: 'verify_email',
};

function fail(code: string, status = 400, details = {}) {
  return HttpResponse.json(
    { error: { code, message: '서버 내부 원문', traceId: 'test-trace', details } },
    { status },
  );
}
function me(account: Summary, patch: Partial<Record<string, unknown>> = {}) {
  return HttpResponse.json({ ...account, recoveryEmail: null, recoveryNotice: null, ...patch });
}
/** 로그인한 채 앱을 켭니다. A5는 받은 계정을 돌려줍니다. */
function start(account: Summary | null, path = '/') {
  server.use(
    http.get(`${API}/setup`, () => HttpResponse.json({ installed: true })),
    http.get(`${API}/me`, () =>
      account ? me(account) : fail('SESSION_ENDED', 401, { reason: 'logout' }),
    ),
  );
  const runtime = new AppRuntime(createQueryClient());
  return {
    runtime,
    user: userEvent.setup(),
    ...render(<App initialPath={path} runtime={runtime} />),
  };
}
function sentMail() {
  const now = Date.now();
  return {
    expiresAt: new Date(now + 600_000).toISOString(),
    resendAvailableAt: new Date(now + 60_000).toISOString(),
  };
}
async function sendCode(user: ReturnType<typeof userEvent.setup>, email = 'admin@example.com') {
  await user.type(await screen.findByLabelText('복구 이메일 주소'), email);
  await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
}

describe('S-02 첫 비밀번호 변경 (A6)', () => {
  it('업무 메뉴 없이 입력 오류를 보이고, 성공하면 마이페이지로 가는 버튼에 초점을 둔다', async () => {
    const { user, container } = start(staff);
    let body: unknown;
    let key: string | null = null;
    server.use(
      http.post(`${API}/me/initial-password`, async ({ request }) => {
        body = await request.json();
        key = request.headers.get('Idempotency-Key');
        server.use(http.get(`${API}/me`, () => me({ ...staff, setupStep: null })));
        return HttpResponse.json({ ...staff, setupStep: null });
      }),
    );
    expect(await screen.findByRole('heading', { name: '새 비밀번호 정하기' })).toBeVisible();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByText('업무 메뉴는 새 비밀번호를 정한 뒤 열립니다.')).toBeVisible();
    expect(screen.getByText('김하늘(1) (직원)')).toBeVisible();
    expect(screen.getByRole('button', { name: '로그아웃' })).toBeVisible();
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    expect(screen.getByText('새 비밀번호를 입력하세요.')).toBeVisible();
    expect(screen.getByLabelText('새 비밀번호')).toHaveFocus();
    await user.type(screen.getByLabelText('새 비밀번호'), '2468');
    expect(screen.queryByText('새 비밀번호를 입력하세요.')).toBeNull();
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2469');
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    expect(
      screen.getByText('비밀번호 확인이 맞지 않습니다. 같은 번호를 입력하세요.'),
    ).toBeVisible();
    expect(screen.getByLabelText('새 비밀번호 확인')).toHaveFocus();
    await user.clear(screen.getByLabelText('새 비밀번호 확인'));
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
    await user.keyboard('{Enter}');
    const go = await screen.findByRole('button', { name: '업무 시작 (마이페이지)' });
    expect(go).toHaveFocus();
    expect(screen.getByText(/이제 업무를 시작할 수 있습니다/)).toBeVisible();
    expect(body).toEqual({ newPassword: '2468', newPasswordConfirm: '2468' });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    await user.click(go);
    expect(await screen.findByRole('heading', { name: '마이페이지' })).toBeVisible();
  }, 15_000);
  it('관리자에게 복구 이메일이 없으면 다음 단계 버튼으로 S-03에 간다', async () => {
    const { user } = start({ ...staff, ...admin, setupStep: 'change_password' });
    server.use(
      http.post(`${API}/me/initial-password`, () => {
        server.use(http.get(`${API}/me`, () => me(admin)));
        return HttpResponse.json(admin);
      }),
    );
    await user.type(await screen.findByLabelText('새 비밀번호'), '2468');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    expect(screen.queryByText(/이제 업무를 시작할 수 있습니다/)).toBeNull();
    await user.click(await screen.findByRole('button', { name: '다음: 복구 이메일 등록' }));
    expect(await screen.findByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
  });
  it('받은 비밀번호와 같으면 새 비밀번호 칸의 오류로 알리고 입력을 둔다', async () => {
    const { user } = start(staff);
    server.use(
      http.post(`${API}/me/initial-password`, () =>
        fail('VALIDATION_FAILED', 400, {
          fields: [{ field: 'newPassword', reason: 'same_as_initial' }],
        }),
      ),
    );
    await user.type(await screen.findByLabelText('새 비밀번호'), '1357');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '1357');
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    expect(
      await screen.findByText('관리자에게 받은 비밀번호와 같습니다. 다른 번호를 입력하세요.'),
    ).toBeVisible();
    expect(screen.getByLabelText('새 비밀번호')).toHaveFocus();
    expect(screen.getByLabelText('새 비밀번호')).toHaveValue('1357');
    expect(screen.queryByText('서버 내부 원문')).toBeNull();
  });
  it('서버 실패는 문의 번호와 함께 알리고 다시 저장할 수 있다', async () => {
    const { user } = start(staff);
    server.use(http.post(`${API}/me/initial-password`, () => fail('SERVER_ERROR', 500)));
    await user.type(await screen.findByLabelText('새 비밀번호'), '2468');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '비밀번호를 바꾸지 못했습니다. 아직 업무를 시작할 수 없습니다. 다시 시도하세요. 문의 번호: test-trace',
    );
    expect(screen.getByRole('button', { name: '새 비밀번호 저장' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });
  it('다른 창에서 먼저 바꿨으면 지금 상태의 화면으로 간다', async () => {
    const { runtime, user } = start(staff);
    server.use(
      http.post(`${API}/me/initial-password`, () => {
        server.use(http.get(`${API}/me`, () => me({ ...staff, setupStep: null })));
        return fail('ACCOUNT_CHANGED', 409, { current: { ...staff, setupStep: null } });
      }),
    );
    await user.type(await screen.findByLabelText('새 비밀번호'), '2468');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    expect(await screen.findByRole('heading', { name: '마이페이지' })).toBeVisible();
    // 마이페이지에 도착한 뒤 계정 확인 요청도 끝나야 다음 시험에서 처리기를 지울 수 있습니다.
    await waitFor(
      () =>
        expect(runtime.queryClient.getQueryState(['account', staff.id])).toMatchObject({
          data: { setupStep: null },
          fetchStatus: 'idle',
        }),
      { timeout: 3000 },
    );
  });
  it('응답이 끊기면 결과를 확인하고, 바뀌었으면 완료를 보인다', async () => {
    const { user } = start(staff);
    let checked: string | undefined;
    let releaseCheck!: () => void;
    const checkReady = new Promise<void>((resolve) => {
      releaseCheck = resolve;
    });
    server.use(
      http.post(`${API}/me/initial-password`, () => HttpResponse.error()),
      http.post(`${API}/requests/:id/check`, async ({ params }) => {
        checked = String(params['id']);
        await checkReady;
        return HttpResponse.json({
          status: 'done',
          resultStatus: 200,
          result: { ...staff, setupStep: null },
        });
      }),
    );
    await user.type(await screen.findByLabelText('새 비밀번호'), '2468');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    try {
      expect(
        await screen.findByText(
          '응답이 끊겨 비밀번호 변경 결과를 확인 중입니다… 다시 저장하지 말고 잠시 기다리세요.',
        ),
      ).toBeVisible();
    } finally {
      releaseCheck();
    }
    expect(
      await screen.findByRole('button', { name: '업무 시작 (마이페이지)' }, { timeout: 4000 }),
    ).toHaveFocus();
    expect(checked).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('결과 확인이 처리되지 않음이면 입력을 두고 다시 저장하게 한다', async () => {
    const { user } = start(staff);
    server.use(
      http.post(`${API}/me/initial-password`, () => HttpResponse.error()),
      http.post(`${API}/requests/:id/check`, () => HttpResponse.json({ status: 'not_done' })),
    );
    await user.type(await screen.findByLabelText('새 비밀번호'), '2468');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    expect(
      await screen.findByText(
        '확인해 보니 비밀번호가 바뀌지 않았습니다. 입력한 번호는 그대로 두었습니다. ‘새 비밀번호 저장’을 다시 누르세요.',
        {},
        { timeout: 4000 },
      ),
    ).toBeVisible();
    expect(screen.getByLabelText('새 비밀번호')).toHaveValue('2468');
  });
});

describe('S-03 복구 이메일 등록 (A8, A9, A10)', () => {
  it('처리할 칸이 없는 A9 입력 오류에도 안내를 보인다', async () => {
    const { user } = start(admin);
    server.use(http.post(`${API}/me/recovery-email/code`, () => fail('VALIDATION_FAILED')));
    await sendCode(user);
    expect(
      await screen.findByText(/인증번호를 보내지 못했습니다. 잠시 뒤 다시 보내세요./),
    ).toBeVisible();
    expect(screen.getByLabelText('복구 이메일 주소')).toHaveValue('admin@example.com');
  });
  it('주소를 보내면 인증번호 단계로 가고, 맞는 번호로 등록을 마친다', async () => {
    const { user, container } = start(admin);
    let codeBody: unknown;
    let codeKey: string | null = null;
    let verifyBody: unknown;
    server.use(
      http.post(`${API}/me/recovery-email/code`, async ({ request }) => {
        codeBody = await request.json();
        codeKey = request.headers.get('Idempotency-Key');
        return HttpResponse.json(sentMail());
      }),
      http.post(`${API}/me/recovery-email/verify`, async ({ request }) => {
        verifyBody = await request.json();
        server.use(
          http.get(`${API}/me`, () =>
            me({ ...admin, setupStep: null }, { recoveryEmail: 'admin@example.com' }),
          ),
        );
        return HttpResponse.json({
          ...admin,
          setupStep: null,
          recoveryEmail: 'admin@example.com',
        });
      }),
    );
    expect(await screen.findByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
    expect(screen.getByText('업무 메뉴는 복구 이메일 인증을 마친 뒤 열립니다.')).toBeVisible();
    expect(screen.getByText('이서준 (관리자)')).toBeVisible();
    expect(screen.getByRole('list', { name: '단계' })).toHaveTextContent('주소 입력');
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    expect(screen.getByText('이메일 주소를 입력하세요.')).toBeVisible();
    await user.type(screen.getByLabelText('복구 이메일 주소'), 'admin@');
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    expect(
      screen.getByText('이메일 주소 형식이 맞지 않습니다. 예: name@example.com'),
    ).toBeVisible();
    await user.type(screen.getByLabelText('복구 이메일 주소'), 'example.com');
    await user.keyboard('{Enter}');
    const code = await screen.findByLabelText('인증번호 6자리');
    expect(code).toHaveFocus();
    expect(screen.getByText('admin@example.com')).toBeVisible();
    expect(codeBody).toEqual({ email: 'admin@example.com' });
    expect(codeKey).toMatch(/^[0-9a-f-]{36}$/);
    const resend = screen.getByRole('button', { name: /인증번호 다시 보내기 \(\d+초\)/ });
    expect(resend).toHaveAttribute('aria-disabled', 'true');
    await user.type(code, '12345');
    await user.click(screen.getByRole('button', { name: '인증' }));
    expect(screen.getByText('인증번호 숫자 6자리를 입력하세요.')).toBeVisible();
    await user.type(code, '0');
    await user.click(screen.getByRole('button', { name: '인증' }));
    const go = await screen.findByRole('button', { name: '업무 시작 (마이페이지)' });
    expect(go).toHaveFocus();
    expect(screen.getByText(/복구 이메일을 등록했습니다/)).toBeVisible();
    expect(verifyBody).toEqual({ code: '123450' });
    await user.click(go);
    expect(await screen.findByRole('heading', { name: '마이페이지' })).toBeVisible();
  }, 15_000);
  it('틀린 번호는 남은 횟수를, 5회 틀리면 다시 보내기를 안내하고 칸을 막는다', async () => {
    const { user } = start(admin);
    let remaining = 1;
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())),
      http.post(`${API}/me/recovery-email/verify`, () =>
        fail('CODE_INCORRECT', 400, { remainingAttempts: remaining-- }),
      ),
    );
    await sendCode(user);
    await user.type(await screen.findByLabelText('인증번호 6자리'), '111111');
    await user.click(screen.getByRole('button', { name: '인증' }));
    expect(await screen.findByText('인증번호가 맞지 않습니다. 남은 시도 1회.')).toBeVisible();
    expect(screen.getByLabelText('인증번호 6자리')).toHaveFocus();
    await user.clear(screen.getByLabelText('인증번호 6자리'));
    await user.type(screen.getByLabelText('인증번호 6자리'), '222222');
    await user.click(screen.getByRole('button', { name: '인증' }));
    expect(
      await screen.findByText(
        '인증번호를 5회 틀려 이 번호는 쓸 수 없습니다. 인증번호를 다시 보내세요.',
      ),
    ).toBeVisible();
    expect(screen.getByLabelText('인증번호 6자리')).toHaveAttribute('readonly');
    // 번호를 쓸 수 없게 되면 초점은 [인증번호 다시 보내기]입니다(시안 S03, 검토 R5).
    expect(screen.getByRole('button', { name: /인증번호 다시 보내기/ })).toHaveFocus();
  });
  it.each([
    ['CODE_EXPIRED', '인증번호의 유효 시간 10분이 지났습니다. 인증번호를 다시 보내세요.'],
    [
      'CODE_ATTEMPTS_EXCEEDED',
      '인증번호를 5회 틀려 이 번호는 쓸 수 없습니다. 인증번호를 다시 보내세요.',
    ],
    ['NO_PENDING_CODE', '쓸 수 있는 인증번호가 없습니다. 인증번호를 다시 보내세요.'],
  ])('%s는 번호 칸을 비우고 다시 보내기를 안내한다', async (code, text) => {
    const { user } = start(admin);
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())),
      http.post(`${API}/me/recovery-email/verify`, () => fail(code, 400)),
    );
    await sendCode(user);
    await user.type(await screen.findByLabelText('인증번호 6자리'), '111111');
    await user.click(screen.getByRole('button', { name: '인증' }));
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.getByLabelText('인증번호 6자리')).toHaveValue('');
  });
  it('로그인 5분이 지났으면 현재 비밀번호를 확인한 뒤 사용자가 다시 보낸다', async () => {
    const { user } = start(admin);
    const keys: (string | null)[] = [];
    let verifyBody: unknown;
    let reverifyKey: string | null = 'unset';
    server.use(
      http.post(`${API}/me/recovery-email/code`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return keys.length === 1
          ? fail('PASSWORD_REVERIFY_REQUIRED', 403)
          : HttpResponse.json(sentMail());
      }),
      http.post(`${API}/me/password-verification`, async ({ request }) => {
        verifyBody = await request.json();
        reverifyKey = request.headers.get('Idempotency-Key');
        return verifyBody && (verifyBody as { password: string }).password === '2580'
          ? new HttpResponse(null, { status: 204 })
          : fail('PASSWORD_INCORRECT', 400, { remainingAttempts: 4 });
      }),
    );
    await sendCode(user);
    const password = await screen.findByLabelText('현재 비밀번호');
    expect(
      screen.getByText(
        '로그인한 지 5분이 지났습니다. 본인 확인을 위해 현재 비밀번호를 다시 입력하세요.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('list', { name: '단계' })).toHaveTextContent('본인 확인');
    await user.type(password, '1111');
    await user.click(screen.getByRole('button', { name: '확인' }));
    expect(
      await screen.findByText('현재 비밀번호가 맞지 않습니다. 다시 입력하세요. 남은 시도 4회.'),
    ).toBeVisible();
    await user.clear(screen.getByLabelText('현재 비밀번호'));
    await user.type(screen.getByLabelText('현재 비밀번호'), '2580');
    await user.click(screen.getByRole('button', { name: '확인' }));
    expect(await screen.findByLabelText('복구 이메일 주소')).toHaveValue('admin@example.com');
    expect(reverifyKey).toBeNull();
    expect(keys).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    expect(await screen.findByLabelText('인증번호 6자리')).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });
  it('발송 실패는 알리고 새 요청 번호로 바로 다시 보낼 수 있다', async () => {
    const { user } = start(admin);
    const keys: (string | null)[] = [];
    server.use(
      http.post(`${API}/me/recovery-email/code`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return keys.length === 1 ? fail('MAIL_SEND_FAILED', 502) : HttpResponse.json(sentMail());
      }),
    );
    await sendCode(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '인증번호를 보내지 못했습니다. 주소를 확인하고 다시 보내세요. 문의 번호: test-trace',
    );
    await user.click(screen.getByRole('button', { name: '인증번호 보내기' }));
    expect(await screen.findByLabelText('인증번호 6자리')).toBeVisible();
    expect(keys[1]).not.toBe(keys[0]);
  });
  it('다른 관리자가 쓰는 주소는 이메일 칸 오류로 알린다', async () => {
    const { user } = start(admin);
    server.use(http.post(`${API}/me/recovery-email/code`, () => fail('EMAIL_IN_USE', 409)));
    await sendCode(user);
    expect(
      await screen.findByText('다른 관리자가 이미 쓰는 주소입니다. 다른 주소를 입력하세요.'),
    ).toBeVisible();
    expect(screen.getByLabelText('복구 이메일 주소')).toHaveFocus();
  });
  it('발송 상한은 기다릴 시간을 알리고 그동안 보내기를 막는다', async () => {
    const { user } = start(admin);
    const sent = vi.fn();
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => {
        sent();
        return fail('RATE_LIMITED', 429, { retryAfterSeconds: 30 });
      }),
    );
    await sendCode(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '인증번호를 너무 자주 요청했습니다. 30초 뒤 다시 보내세요.',
    );
    const button = screen.getByRole('button', { name: /인증번호 보내기 \(\d+초\)/ });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await user.click(button);
    expect(sent).toHaveBeenCalledTimes(1);
  });
  it('보내기 응답이 끊겨도 결과 확인이 보냄이면 번호 단계와 안내를 보인다', async () => {
    const { user } = start(admin);
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.error()),
      http.post(`${API}/requests/:id/check`, () =>
        HttpResponse.json({ status: 'done', resultStatus: 200, result: sentMail() }),
      ),
    );
    await sendCode(user);
    expect(
      await screen.findByText(
        '인증번호를 보냈습니다. 메일이 오지 않으면 60초 뒤 다시 받으세요.',
        {},
        { timeout: 4000 },
      ),
    ).toBeVisible();
    expect(screen.getByLabelText('인증번호 6자리')).toBeVisible();
  });
  it('인증 응답이 끊긴 뒤 등록되지 않았으면 번호를 두고 다시 인증하게 한다', async () => {
    const { user } = start(admin);
    let releaseCheck!: () => void;
    const checkReady = new Promise<void>((resolve) => {
      releaseCheck = resolve;
    });
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())),
      http.post(`${API}/me/recovery-email/verify`, () => HttpResponse.error()),
      http.post(`${API}/requests/:id/check`, async () => {
        await checkReady;
        return HttpResponse.json({ status: 'not_done' });
      }),
    );
    await sendCode(user);
    await user.type(await screen.findByLabelText('인증번호 6자리'), '135790');
    await user.click(screen.getByRole('button', { name: '인증' }));
    try {
      expect(
        await screen.findByText(
          '응답이 끊겨 복구 이메일 등록 결과를 확인 중입니다… 다시 인증하지 말고 잠시 기다리세요.',
        ),
      ).toBeVisible();
    } finally {
      releaseCheck();
    }
    expect(
      await screen.findByText(
        '확인해 보니 복구 이메일이 등록되지 않았습니다. 입력한 인증번호는 그대로 두었습니다. 다시 인증을 누르세요.',
        {},
        { timeout: 4000 },
      ),
    ).toBeVisible();
    expect(screen.getByLabelText('인증번호 6자리')).toHaveValue('135790');
  });
  it('주소 바꾸기는 주소 단계로 돌아가고 번호를 지운다', async () => {
    const { user } = start(admin);
    server.use(http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())));
    await sendCode(user);
    await user.type(await screen.findByLabelText('인증번호 6자리'), '1');
    await user.click(screen.getByRole('button', { name: '주소 바꾸기' }));
    expect(screen.getByLabelText('복구 이메일 주소')).toHaveValue('admin@example.com');
    expect(screen.queryByLabelText('인증번호 6자리')).toBeNull();
  });
  it('권한을 받아 들어오면 업무를 이어서 할 수 있다는 안내를 보인다', async () => {
    const { user, runtime } = start({ ...admin, role: 'staff', setupStep: null });
    await screen.findByRole('heading', { name: '마이페이지' });
    server.use(http.get(`${API}/me`, () => me(admin)));
    await act(() => runtime.queryClient.invalidateQueries({ queryKey: ['account'] }));
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
    expect(
      screen.getByText(
        '관리자 권한을 받았습니다. 복구 이메일을 등록하고 인증해야 업무 화면을 계속 쓸 수 있습니다. 인증을 마치면 업무를 이어서 할 수 있습니다.',
      ),
    ).toBeVisible();
  });
});

describe('업무 중 이메일 인증 창 (API T8)', () => {
  function working() {
    const runtime = new AppRuntime(createQueryClient());
    server.use(
      http.get(`${API}/me`, () => me({ ...admin, setupStep: null }, { recoveryEmail: null })),
    );
    runtime.setAccount(
      { ...admin, setupStep: null, name: admin.loginName, role: 'admin' },
      () => undefined,
    );
    const view = render(<App initialPath="/me" runtime={runtime} />);
    return { runtime, user: userEvent.setup(), ...view };
  }
  it('저장이 막히면 하던 화면 위에 인증 창을 열고, 마치면 창을 닫아 업무로 돌아간다', async () => {
    const { runtime, user } = working();
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())),
      http.post(`${API}/me/recovery-email/verify`, () =>
        HttpResponse.json({ ...admin, setupStep: null, recoveryEmail: 'admin@example.com' }),
      ),
    );
    await screen.findByRole('heading', { name: '마이페이지' });
    act(() =>
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' })),
    );
    const dialog = await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    expect(screen.getByRole('heading', { name: '마이페이지', hidden: true })).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('복구 이메일 주소'), 'admin@example.com');
    await user.click(within(dialog).getByRole('button', { name: '인증번호 보내기' }));
    await user.type(await within(dialog).findByLabelText('인증번호 6자리'), '135790');
    await user.click(within(dialog).getByRole('button', { name: '인증' }));
    expect(await within(dialog).findByText(/하던 화면으로 돌아가 다시 저장하세요/)).toBeVisible();
    expect(runtime.getSnapshot().verificationRequested).toBe(false);
    expect(runtime.getSnapshot().account?.setupStep).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: '하던 화면으로 돌아가기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: '마이페이지' })).toBeVisible();
    const myInfo = screen.getByLabelText('내 정보');
    expect(within(myInfo).getByText('admin@example.com')).toBeVisible();
    expect(within(myInfo).getByText('인증됨')).toBeVisible();
    expect(runtime.queryClient.getQueryData(['account', admin.id])).toMatchObject({
      setupStep: null,
      recoveryEmail: 'admin@example.com',
    });
  });
  it('T8 결과 확인이 이전 인증 응답을 보내도 현재 직원 권한을 유지한다', async () => {
    const { runtime, user } = working();
    const email = 'promoted@example.com';
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())),
      http.post(`${API}/me/recovery-email/verify`, () => HttpResponse.error()),
      http.post(`${API}/requests/:id/check`, () =>
        HttpResponse.json(
          {
            status: 'done',
            resultStatus: 200,
            result: { ...admin, setupStep: null, recoveryEmail: email },
          },
          { headers: { 'X-Wccm-Role': 'staff' } },
        ),
      ),
    );
    await screen.findByRole('heading', { name: '마이페이지' });
    act(() =>
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' })),
    );
    const dialog = await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    await user.type(within(dialog).getByLabelText('복구 이메일 주소'), email);
    await user.click(within(dialog).getByRole('button', { name: '인증번호 보내기' }));
    await user.type(await within(dialog).findByLabelText('인증번호 6자리'), '135790');
    await user.click(within(dialog).getByRole('button', { name: '인증' }));
    await user.click(
      await within(dialog).findByRole(
        'button',
        { name: '하던 화면으로 돌아가기' },
        { timeout: 4000 },
      ),
    );
    expect(screen.queryByRole('link', { name: '관리자' })).not.toBeInTheDocument();
    const myInfo = screen.getByLabelText('내 정보');
    expect(within(myInfo).getByText('직원')).toBeVisible();
    expect(within(myInfo).queryByText(email)).not.toBeInTheDocument();
    expect(runtime.queryClient.getQueryData(['account', admin.id])).toMatchObject({
      role: 'staff',
      recoveryEmail: null,
    });
  });
  it('T8 인증 완료 직후 진행 중이던 이전 A5 응답이 새 복구 이메일을 덮지 않는다', async () => {
    let releaseStaleMe!: () => void;
    const staleMe = new Promise<void>((resolve) => {
      releaseStaleMe = resolve;
    });
    let meCalls = 0;
    const runtime = new AppRuntime(createQueryClient());
    server.use(
      http.get(`${API}/me`, async () => {
        meCalls++;
        if (meCalls === 2) await staleMe;
        return me({ ...admin, setupStep: 'verify_email' }, { recoveryEmail: null });
      }),
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())),
      http.post(`${API}/me/recovery-email/verify`, () =>
        HttpResponse.json({
          ...admin,
          setupStep: null,
          recoveryEmail: 'promoted@example.com',
        }),
      ),
    );
    runtime.setAccount(
      { ...admin, setupStep: null, name: admin.loginName, role: 'admin' },
      () => undefined,
    );
    const user = userEvent.setup();
    render(<App initialPath="/me" runtime={runtime} />);
    await screen.findByRole('heading', { name: '마이페이지' });
    await waitFor(() => expect(meCalls).toBe(1));
    act(() => {
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' }));
    });
    const dialog = await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    // 인증 도중 오래된 A5 요청이 진행 중인 상황을 만듭니다.
    void runtime.queryClient.refetchQueries({ queryKey: ['account', admin.id] });
    await waitFor(() => expect(meCalls).toBe(2));
    await user.type(within(dialog).getByLabelText('복구 이메일 주소'), 'promoted@example.com');
    await user.click(within(dialog).getByRole('button', { name: '인증번호 보내기' }));
    await user.type(await within(dialog).findByLabelText('인증번호 6자리'), '135790');
    await user.click(within(dialog).getByRole('button', { name: '인증' }));
    await within(dialog).findByText(/하던 화면으로 돌아가 다시 저장하세요/);
    await act(async () => {
      releaseStaleMe();
      await staleMe;
    });
    await user.click(within(dialog).getByRole('button', { name: '하던 화면으로 돌아가기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const myInfo = screen.getByLabelText('내 정보');
    expect(within(myInfo).getByText('promoted@example.com')).toBeVisible();
    expect(within(myInfo).getByText('인증됨')).toBeVisible();
  });
  it('S-03 인증 완료 뒤 마이페이지 진입 시 A5 재응답 전에도 복구 이메일이 즉시 표시된다', async () => {
    const { user, runtime } = start(admin);
    let releaseAfterNav!: () => void;
    const holdMe = new Promise<void>((resolve) => {
      releaseAfterNav = resolve;
    });
    server.use(
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())),
      http.post(`${API}/me/recovery-email/verify`, () => {
        server.use(
          http.get(`${API}/me`, async () => {
            await holdMe;
            return me({ ...admin, setupStep: null }, { recoveryEmail: 'first-admin@example.com' });
          }),
        );
        return HttpResponse.json({
          ...admin,
          setupStep: null,
          recoveryEmail: 'first-admin@example.com',
        });
      }),
    );
    await sendCode(user, 'first-admin@example.com');
    await user.type(await screen.findByLabelText('인증번호 6자리'), '135790');
    await user.click(screen.getByRole('button', { name: '인증' }));
    const go = await screen.findByRole('button', { name: '업무 시작 (마이페이지)' });
    await user.click(go);
    expect(await screen.findByRole('heading', { name: '마이페이지' })).toBeVisible();
    const myInfo = screen.getByLabelText('내 정보');
    expect(within(myInfo).getByText('first-admin@example.com')).toBeVisible();
    expect(within(myInfo).getByText('인증됨')).toBeVisible();
    expect(runtime.queryClient.getQueryData(['account', admin.id])).toMatchObject({
      setupStep: null,
      recoveryEmail: 'first-admin@example.com',
    });
    releaseAfterNav();
  });
  it('창을 그냥 닫으면 화면에 남고, 다른 화면으로 가면 S-03으로 간다', async () => {
    const { runtime, user } = working();
    await screen.findByRole('heading', { name: '마이페이지' });
    act(() =>
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' })),
    );
    await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('heading', { name: '마이페이지' })).toBeVisible();
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('S-04 관리자 비밀번호 찾기 요청 (A11)', () => {
  /** 실제처럼 로그인 화면의 링크로 들어갑니다. 앱 시작의 A5 실패는 로그인 화면으로 보냅니다. */
  async function openHelp() {
    const view = start(null, '/login');
    await view.user.click(await screen.findByRole('link', { name: '관리자 비밀번호 찾기' }));
    await screen.findByRole('heading', { name: '관리자 비밀번호 찾기' });
    return view;
  }
  it('로그인 화면에서 들어가 주소를 보내면 같은 안내를 보인다', async () => {
    const { user, container } = start(null, '/login');
    let body: unknown;
    let key: string | null = 'unset';
    server.use(
      http.post(`${API}/password-resets`, async ({ request }) => {
        body = await request.json();
        key = request.headers.get('Idempotency-Key');
        return new HttpResponse(null, { status: 202 });
      }),
    );
    await user.click(await screen.findByRole('link', { name: '관리자 비밀번호 찾기' }));
    expect(await screen.findByRole('heading', { name: '관리자 비밀번호 찾기' })).toBeVisible();
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: '재설정 링크 받기' }));
    expect(screen.getByText('이메일 주소를 입력하세요.')).toBeVisible();
    expect(screen.getByLabelText('복구 이메일 주소')).toHaveFocus();
    await user.type(screen.getByLabelText('복구 이메일 주소'), 'nope');
    await user.click(screen.getByRole('button', { name: '재설정 링크 받기' }));
    expect(
      screen.getByText('이메일 주소 형식이 맞지 않습니다. 예: name@example.com'),
    ).toBeVisible();
    await user.clear(screen.getByLabelText('복구 이메일 주소'));
    await user.type(screen.getByLabelText('복구 이메일 주소'), ' admin@example.com ');
    await user.keyboard('{Enter}');
    const title = await screen.findByRole('heading', { name: '메일을 확인하세요' });
    expect(title).toHaveFocus();
    expect(screen.getByText('admin@example.com')).toBeVisible();
    expect(body).toEqual({ email: 'admin@example.com' });
    expect(key).toBeNull();
    await user.click(screen.getByRole('button', { name: '주소 다시 입력' }));
    expect(screen.getByLabelText('복구 이메일 주소')).toHaveValue(' admin@example.com ');
    expect(screen.getByLabelText('복구 이메일 주소')).toHaveFocus();
  });
  it('요청 상한은 알리기만 하고 버튼을 막지 않는다', async () => {
    const { user } = await openHelp();
    server.use(
      http.post(`${API}/password-resets`, () =>
        fail('RATE_LIMITED', 429, { retryAfterSeconds: 900 }),
      ),
    );
    await user.type(await screen.findByLabelText('복구 이메일 주소'), 'admin@example.com');
    await user.click(screen.getByRole('button', { name: '재설정 링크 받기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '요청이 너무 많습니다. 15분 뒤 다시 요청하세요.',
    );
    expect(screen.getByRole('button', { name: '재설정 링크 받기' })).not.toHaveAttribute(
      'aria-disabled',
    );
  });
  it('응답이 끊겨도 같은 안내에 다시 요청 안내를 더한다', async () => {
    const { user } = await openHelp();
    server.use(http.post(`${API}/password-resets`, () => HttpResponse.error()));
    await user.type(await screen.findByLabelText('복구 이메일 주소'), 'admin@example.com');
    await user.click(screen.getByRole('button', { name: '재설정 링크 받기' }));
    expect(await screen.findByRole('heading', { name: '메일을 확인하세요' })).toBeVisible();
    expect(screen.getByText('메일이 오지 않으면 잠시 뒤 다시 요청하세요.')).toBeVisible();
  });
  it('다시 보내기는 이전 링크를 쓸 수 없다고 알리고, 로그인으로 돌아갈 수 있다', async () => {
    const { user } = await openHelp();
    const sent = vi.fn();
    server.use(
      http.post(`${API}/password-resets`, () => {
        sent();
        return new HttpResponse(null, { status: 202 });
      }),
    );
    await user.type(await screen.findByLabelText('복구 이메일 주소'), 'admin@example.com');
    await user.click(screen.getByRole('button', { name: '재설정 링크 받기' }));
    await user.click(await screen.findByRole('button', { name: '재설정 링크 다시 보내기' }));
    expect(
      await screen.findByText(
        '새 재설정 링크를 다시 보냈습니다. 이전에 받은 메일의 링크는 이제 쓸 수 없으니 가장 최근 메일의 링크를 여세요.',
      ),
    ).toBeVisible();
    expect(sent).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('link', { name: '로그인으로 돌아가기' }));
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();
  });
});

describe('업무 중 인증 창과 막힌 저장 (API T8, 검토 R1~R4)', () => {
  /** 저장 단위 하나를 둔 시험용 업무 화면. 저장은 요청 번호를 붙인 PUT입니다. */
  function Draft() {
    const runtime = useAppRuntime();
    const flow = useSaveUnit<{ memo: string }>(
      { id: 'test-draft', action: '저장', scope: 'business' },
      {
        initial: { value: { memo: '' }, version: 1 },
        normalize: (value) => value,
        send: ({ input, requestId, isCurrent }) =>
          runtime.api.request('/api/v1/test-drafts/1', {
            method: 'PUT',
            body: input,
            requestId,
            isCurrent,
            parse: (raw) => raw,
          }),
        accept: (raw, sent) => ({ value: sent, version: Number(record(raw)['version']) }),
        check: (requestId, isCurrent) => runtime.api.checkRequest(requestId, isCurrent),
        readLatest: () => Promise.reject(new Error('없음')),
        invalidate: () => undefined,
      },
    );
    return (
      <>
        <h1>마이페이지</h1>
        <label>
          메모
          <input
            value={flow.input?.memo ?? ''}
            readOnly={flow.state.kind === 'readonly'}
            onChange={(event) => flow.change({ memo: event.target.value })}
          />
        </label>
        <button type="button" disabled={!flow.canSave} onClick={() => void flow.save()}>
          메모 저장
        </button>
        {flow.state.kind === 'clean' && flow.baseline?.version === 2 && <p>저장했습니다</p>}
      </>
    );
  }
  function working(withDraft = false) {
    const runtime = new AppRuntime(createQueryClient());
    server.use(http.get(`${API}/me`, () => me({ ...admin, setupStep: null })));
    runtime.setAccount(
      { ...admin, setupStep: null, name: admin.loginName, role: 'admin' },
      () => undefined,
    );
    const view = render(
      <App
        initialPath="/me"
        runtime={runtime}
        {...(withDraft ? { routes: routesWithMe(<Draft />) } : {})}
      />,
    );
    return { runtime, user: userEvent.setup(), ...view };
  }
  async function verifyInDialog(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
    await user.type(within(dialog).getByLabelText('복구 이메일 주소'), 'admin@example.com');
    await user.click(within(dialog).getByRole('button', { name: '인증번호 보내기' }));
    await user.type(await within(dialog).findByLabelText('인증번호 6자리'), '135790');
    await user.click(within(dialog).getByRole('button', { name: '인증' }));
    await within(dialog).findByText(/하던 화면으로 돌아가 다시 저장하세요/);
  }
  it('막힌 저장은 입력을 두고 읽기 전용이 되며, 인증 뒤 새 요청 번호로 다시 저장한다', async () => {
    const { user } = working(true);
    const keys: (string | null)[] = [];
    server.use(
      http.put(`${API}/test-drafts/1`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        if (keys.length === 1) {
          server.use(http.get(`${API}/me`, () => me(admin)));
          return fail('SETUP_REQUIRED', 403, { step: 'verify_email' });
        }
        return HttpResponse.json({ version: 2 });
      }),
      http.post(`${API}/me/recovery-email/code`, () => HttpResponse.json(sentMail())),
      http.post(`${API}/me/recovery-email/verify`, () => {
        server.use(http.get(`${API}/me`, () => me({ ...admin, setupStep: null })));
        return HttpResponse.json({ ...admin, setupStep: null, recoveryEmail: 'admin@example.com' });
      }),
    );
    await user.type(await screen.findByLabelText('메모'), '상담 메모');
    await user.click(screen.getByRole('button', { name: '메모 저장' }));
    const dialog = await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    expect(screen.getByDisplayValue('상담 메모')).toHaveAttribute('readonly');
    await verifyInDialog(user, dialog);
    await user.click(within(dialog).getByRole('button', { name: '하던 화면으로 돌아가기' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('메모')).not.toHaveAttribute('readonly');
    await user.click(screen.getByRole('button', { name: '메모 저장' }));
    expect(await screen.findByText('저장했습니다')).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });
  it('결과를 기다리는 동안에는 창을 닫지 않고 이유를 알린다', async () => {
    const { runtime, user } = working();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(`${API}/me`, () => me(admin)),
      http.post(`${API}/me/recovery-email/code`, async () => {
        await gate;
        return HttpResponse.json(sentMail());
      }),
    );
    await screen.findByRole('heading', { name: '마이페이지' });
    act(() =>
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' })),
    );
    const dialog = await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    await user.type(within(dialog).getByLabelText('복구 이메일 주소'), 'admin@example.com');
    await user.click(within(dialog).getByRole('button', { name: '인증번호 보내기' }));
    await within(dialog).findByRole('button', { name: '보내는 중…' });
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: '복구 이메일 등록' })).toBeVisible();
    expect(
      within(dialog).getByText(
        '인증번호 발송이나 인증 결과를 아직 확인하는 중입니다. 결과가 나온 뒤에 창을 닫을 수 있습니다.',
      ),
    ).toBeVisible();
    await act(async () => {
      release();
      await gate;
    });
    await within(dialog).findByLabelText('인증번호 6자리');
    // 창의 X도 이름이 "닫기"이므로 아래 버튼 줄의 "닫기"를 누릅니다.
    const closes = within(dialog).getAllByRole('button', { name: '닫기' });
    await user.click(closes[closes.length - 1]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('다른 곳에서 인증을 마쳐 A5가 알려 주면 창을 닫고 막힌 이동을 푼다', async () => {
    const { runtime, user } = working();
    await screen.findByRole('heading', { name: '마이페이지' });
    act(() =>
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' })),
    );
    await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    server.use(http.get(`${API}/me`, () => me({ ...admin, setupStep: null })));
    await act(() => runtime.queryClient.invalidateQueries({ queryKey: ['account'] }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(runtime.getSnapshot().verificationRequested).toBe(false);
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('heading', { name: '환자 찾기' })).toBeVisible();
  });
  it('A5가 먼저 권한 받음을 알린 뒤 저장이 막혀도 창에 권한 안내를 보인다', async () => {
    const { runtime } = working();
    await screen.findByRole('heading', { name: '마이페이지' });
    server.use(http.get(`${API}/me`, () => me(admin)));
    await act(() => runtime.queryClient.invalidateQueries({ queryKey: ['account'] }));
    await waitFor(() => expect(runtime.getSnapshot().account?.setupStep).toBe('verify_email'));
    act(() =>
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' })),
    );
    const dialog = await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    expect(within(dialog).getByText(/관리자 권한을 받았습니다/)).toBeVisible();
  });
});
