// 비밀번호 정하기(/reset#<링크 값>, S-04 링크 단계)의 화면 시험. 계정·인증 API A12, A13과
// 설치형 앱 구조 문서의 "주소에서 값을 지운 뒤 요청 내용에 넣는다"를 옮겼습니다.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { ResetPage } from '../reset/ResetPage';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';

const API = 'http://wccm.test/api/v1';
const TOKEN = 'test-link-value';
function fail(code: string, status = 400, details = {}) {
  return HttpResponse.json(
    { error: { code, message: '서버 내부 원문', traceId: 'test-trace', details } },
    { status },
  );
}
function open(hash = `#${TOKEN}`) {
  window.history.replaceState(null, '', `/reset${hash}`);
  return { user: userEvent.setup(), ...render(<ResetPage />) };
}
async function fill(
  user: ReturnType<typeof userEvent.setup>,
  password = '2468',
  confirm = password,
) {
  await user.type(await screen.findByLabelText('새 비밀번호'), password);
  await user.type(screen.getByLabelText('새 비밀번호 확인'), confirm);
  await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
}
const usable = () =>
  HttpResponse.json({ usable: true, expiresAt: new Date(Date.now() + 600_000).toISOString() });

describe('/reset 비밀번호 정하기 (A12, A13)', () => {
  it('링크 값을 주소에서 지우고 요청 내용으로 보내며, 저장하면 앱에서 로그인하라고 안내한다', async () => {
    const inspected: unknown[] = [];
    let completeBody: unknown;
    let version: string | null = 'unset';
    server.use(
      http.post(`${API}/password-resets/inspect`, async ({ request }) => {
        inspected.push(await request.json());
        version = request.headers.get('X-Wccm-App-Version');
        return usable();
      }),
      http.post(`${API}/password-resets/complete`, async ({ request }) => {
        completeBody = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user, container } = open();
    expect(await screen.findByRole('heading', { name: '관리자 새 비밀번호 정하기' })).toBeVisible();
    await screen.findByLabelText('새 비밀번호');
    expect(window.location.hash).toBe('');
    expect(inspected).toEqual([{ token: TOKEN }]);
    expect(version).toBeNull();
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: '새 비밀번호 저장' }));
    expect(screen.getByText('새 비밀번호를 입력하세요.')).toBeVisible();
    expect(screen.getByLabelText('새 비밀번호')).toHaveFocus();
    await user.type(screen.getByLabelText('새 비밀번호'), '2468');
    await user.type(screen.getByLabelText('새 비밀번호 확인'), '2468');
    await user.keyboard('{Enter}');
    const done = await screen.findByText(
      /모든 기기의 로그인이 종료되었습니다\. 이 창을 닫고, 설치한 앱에서 새 비밀번호로 로그인하세요\./,
    );
    expect(done.closest('[tabindex="-1"]')).toHaveFocus();
    expect(completeBody).toEqual({
      token: TOKEN,
      newPassword: '2468',
      newPasswordConfirm: '2468',
    });
    expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
  });
  it.each([
    ['expired', '링크의 유효 시간 15분이 지났습니다.'],
    ['used', '이미 사용했거나 더 이상 쓸 수 없는 링크입니다.'],
    ['replaced', '이미 사용했거나 더 이상 쓸 수 없는 링크입니다.'],
  ])('쓸 수 없는 링크(%s)는 이유와 다시 요청하는 곳을 알린다', async (reason, text) => {
    server.use(
      http.post(`${API}/password-resets/inspect`, () =>
        fail('RESET_LINK_INVALID', 410, { reason }),
      ),
    );
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByRole('alert')).toHaveTextContent(
      '설치한 앱의 로그인 화면에서 ‘관리자 비밀번호 찾기’를 다시 요청하세요.',
    );
    expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
  });
  it('링크 값이 없으면 요청하지 않고 쓸 수 없는 링크로 알린다', async () => {
    open('');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '이미 사용했거나 더 이상 쓸 수 없는 링크입니다.',
    );
  });
  it('링크 확인이 끊기면 다시 시도할 수 있다', async () => {
    let calls = 0;
    server.use(
      http.post(`${API}/password-resets/inspect`, () =>
        ++calls === 1 ? HttpResponse.error() : usable(),
      ),
    );
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: '다시 시도' }));
    expect(await screen.findByLabelText('새 비밀번호')).toBeVisible();
  });
  it('확인 칸이 다르면 저장하지 않는다', async () => {
    server.use(http.post(`${API}/password-resets/inspect`, () => usable()));
    const { user } = open();
    await fill(user, '2468', '2469');
    expect(
      screen.getByText('비밀번호 확인이 맞지 않습니다. 같은 번호를 입력하세요.'),
    ).toBeVisible();
    expect(screen.getByLabelText('새 비밀번호 확인')).toHaveFocus();
  });
  it('저장 실패는 기존 비밀번호가 그대로라고 알리고 입력을 둔다', async () => {
    server.use(
      http.post(`${API}/password-resets/inspect`, () => usable()),
      http.post(`${API}/password-resets/complete`, () => fail('SERVER_ERROR', 500)),
    );
    const { user } = open();
    await fill(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '비밀번호를 바꾸지 못했습니다. 기존 비밀번호는 그대로입니다. 다시 저장하세요. 문의 번호: test-trace',
    );
    expect(screen.getByLabelText('새 비밀번호')).toHaveValue('2468');
  });
  it('저장 중 링크가 만료되면 쓸 수 없는 링크 안내로 바꾼다', async () => {
    server.use(
      http.post(`${API}/password-resets/inspect`, () => usable()),
      http.post(`${API}/password-resets/complete`, () =>
        fail('RESET_LINK_INVALID', 410, { reason: 'expired' }),
      ),
    );
    const { user } = open();
    await fill(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '링크의 유효 시간 15분이 지났습니다.',
    );
    expect(screen.queryByLabelText('새 비밀번호')).toBeNull();
  });
  it('저장 응답이 끊긴 뒤 링크가 사용됨이면 새 비밀번호로 로그인해 보라고 안내한다', async () => {
    let calls = 0;
    server.use(
      http.post(`${API}/password-resets/inspect`, () =>
        ++calls === 1 ? usable() : fail('RESET_LINK_INVALID', 410, { reason: 'used' }),
      ),
      http.post(`${API}/password-resets/complete`, () => HttpResponse.error()),
    );
    const { user } = open();
    await fill(user);
    expect(
      await screen.findByText(
        '비밀번호가 바뀌었을 수 있습니다. 새 비밀번호로 로그인해 보시고, 안 되면 비밀번호 찾기를 다시 요청하세요.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: '새 비밀번호 저장' })).toBeNull();
  });
  it('저장 응답이 끊긴 뒤 링크를 아직 쓸 수 있으면 바뀌지 않았다고 알리고 다시 저장하게 한다', async () => {
    server.use(
      http.post(`${API}/password-resets/inspect`, () => usable()),
      http.post(`${API}/password-resets/complete`, () => HttpResponse.error()),
    );
    const { user } = open();
    await fill(user);
    expect(
      await screen.findByText(
        '확인해 보니 비밀번호가 바뀌지 않았습니다. 기존 비밀번호는 그대로이고 입력한 번호도 그대로 두었습니다. ‘새 비밀번호 저장’을 다시 누르세요.',
      ),
    ).toBeVisible();
    expect(screen.getByLabelText('새 비밀번호')).toHaveValue('2468');
    expect(screen.getByRole('button', { name: '새 비밀번호 저장' })).toBeVisible();
  });
  it('저장 결과 확인도 끊기면 다시 확인을 보이고 저장을 막는다', async () => {
    let calls = 0;
    server.use(
      http.post(`${API}/password-resets/inspect`, () =>
        ++calls === 1 ? usable() : HttpResponse.error(),
      ),
      http.post(`${API}/password-resets/complete`, () => HttpResponse.error()),
    );
    const { user } = open();
    await fill(user);
    expect(
      await screen.findByText(
        /비밀번호가 바뀌었는지 아직 확인하지 못했습니다\. 완료로 처리하지 않았습니다\./,
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: '다시 확인' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '새 비밀번호 저장' })).toBeNull();
    expect(screen.getByLabelText('새 비밀번호')).toHaveAttribute('readonly');
  });
});
