/* eslint-disable @typescript-eslint/require-await -- 시험 대역은 즉시 이행하는 Promise를 만듭니다. */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useNavigate, type RouteObject } from 'react-router';
import { sessionMessage } from '../src/api/messages';
import { App, createQueryClient, routesWithMe } from '../src/app/App';
import { http, HttpResponse } from 'msw';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';
import { AppRuntime } from '../src/app/runtime';
import { AppRuntimeProvider, useSaveUnit } from '../src/app/AppContext';
import { ApiError } from '../src/api/client';

function unit(id: string, patch = {}) {
  return {
    id,
    action: '저장',
    scope: 'business' as const,
    dirty: true,
    phase: 'idle' as const,
    canSave: true,
    save: async () => 'saved' as const,
    check: async () => undefined,
    leave: vi.fn(),
    resume: () => undefined,
    ...patch,
  };
}
describe('AppShell의 이동과 전역 응답', () => {
  it.each(['APP_UPDATE_REQUIRED', 'RECOVERY_IN_PROGRESS'])(
    '%s 안내의 접근성 검사를 통과한다',
    async (code) => {
      const { runtime, container } = start();
      act(() => runtime.handleGlobalError(new ApiError(503, code, '', { minVersion: '2.0.0' })));
      expect(await findA11yViolations(container)).toEqual([]);
    },
  );
  it('업데이트 주소를 직접 열어도 전체 안내 화면과 본문 하나만 보인다', () => {
    start('/update-required');
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.queryByRole('navigation')).toBeNull();
  });
  it('자식 화면 렌더 오류의 원문을 표시하지 않는다', async () => {
    function Broken(): never {
      throw new Error('검사용 내부 오류 원문');
    }
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      start('/me', routesWithMe(<Broken />));
      expect(await screen.findByText('화면을 표시하지 못했습니다.')).toBeVisible();
      expect(screen.queryByText(/검사용 내부 오류 원문/)).toBeNull();
    } finally {
      log.mockRestore();
    }
  });
  function start(path = '/me', routes?: RouteObject[]) {
    // S-50가 실제 목록을 읽으므로 앱 틀 시험에서도 그 읽기 경계를 제공합니다.
    server.use(
      http.get('http://wccm.test/api/v1/staff-accounts', () => HttpResponse.json({ items: [] })),
    );
    const runtime = new AppRuntime(createQueryClient());
    runtime.setAccount({ name: '시험 직원', role: 'admin' }, () => undefined);
    const view = render(
      <App initialPath={path} runtime={runtime} {...(routes ? { routes } : {})} />,
    );
    return { runtime, user: userEvent.setup(), ...view };
  }
  it('수정이 없어도 인증을 마치지 않으면 다음 이동은 인증 화면이다', async () => {
    const { runtime, user } = start();
    act(() =>
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' })),
    );
    // 저장이 막히면 인증 창이 먼저 열립니다(API T8). 창을 닫고 이동하면 S-03입니다.
    await screen.findByRole('dialog', { name: '복구 이메일 등록' });
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
  });
  it('점검 재확인의 늦은 성공은 세션 종료 뒤 화면을 되돌리지 않는다', async () => {
    const { runtime } = start();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get('http://wccm.test/api/v1/me', async () => {
        await gate;
        return HttpResponse.json({
          id: 'account-1',
          loginName: '시험 직원',
          baseName: '시험 직원',
          role: 'admin',
          status: 'active',
          setupStep: null,
          recoveryEmail: null,
          recoveryNotice: null,
        });
      }),
    );
    act(() => runtime.handleGlobalError(new ApiError(503, 'RECOVERY_IN_PROGRESS')));
    const check = runtime.checkRecovery();
    act(() => runtime.handleGlobalError(new ApiError(401, 'SESSION_ENDED')));
    await act(async () => {
      release();
      await check;
    });
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();
  });
  it('미저장 창에서 Esc를 누르면 머무르고 그냥 나가면 입력을 버린다', async () => {
    const { runtime, user } = start();
    const draft = unit('one');
    act(() => runtime.putUnit(draft));
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(draft.leave).not.toHaveBeenCalled();
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    await user.click(screen.getByRole('button', { name: '그냥 나가기' }));
    expect(draft.leave).toHaveBeenCalledOnce();
    expect(await screen.findByRole('heading', { name: '환자 찾기' })).toBeVisible();
  });
  it.each(['failed', 'pending'] as const)('저장 결과가 %s이면 이동하지 않는다', async (outcome) => {
    const { runtime, user } = start();
    act(() => runtime.putUnit(unit('one', { save: async () => outcome })));
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    await user.click(screen.getByRole('button', { name: '저장하고 나가기' }));
    expect(screen.getByRole('heading', { name: '마이페이지' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('창이 열린 동안 결과 확인이 끝나 종류가 바뀌면 새 창으로 다시 연다(FR-SV-16, 17, 8.1 통합 검토 F-R3)', async () => {
    const { runtime, user } = start();
    act(() => runtime.putUnit(unit('one', { phase: 'unknown' })));
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    const first = screen.getByRole('dialog');
    expect(first).toHaveAccessibleName('저장 결과를 아직 확인하지 못했습니다');
    act(() => runtime.putUnit(unit('one')));
    const next = screen.getByRole('dialog');
    expect(next).toHaveAccessibleName('저장하지 않은 수정이 있습니다');
    expect(next).not.toBe(first);
    // 앞 창이 닫히며 거는 초점 되돌리기(microtask)가 지난 뒤에도 새 창의 첫 초점이 남아야 합니다(재검토 R2).
    await act(async () => undefined);
    expect(screen.getByRole('button', { name: '저장하고 나가기' })).toHaveFocus();
    // 새 창을 취소하면 처음 창을 연 링크로 돌아갑니다(I-4).
    await user.keyboard('{Escape}');
    await act(async () => undefined);
    expect(screen.getByRole('link', { name: '환자 찾기' })).toHaveFocus();
  });
  it('수정 단위가 두 개이거나 읽기 전용이면 저장하고 나가기를 숨긴다', async () => {
    const { runtime, user } = start();
    act(() => {
      runtime.putUnit(unit('one'));
      runtime.putUnit(unit('two', { canSave: false }));
    });
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(screen.queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
    expect(screen.getByRole('button', { name: '그냥 나가기' })).toHaveFocus();
  });
  it('결과 확인 창을 우선하고 확인하기는 이동 없이 확인만 한다', async () => {
    const { runtime, user } = start();
    const check = vi.fn(async () => undefined);
    act(() => {
      runtime.putUnit(unit('one', { phase: 'unknown', check }));
      runtime.putUnit(unit('two'));
    });
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(screen.getByRole('dialog')).toHaveAccessibleName('저장 결과를 아직 확인하지 못했습니다');
    expect(screen.getByText('저장하지 않은 수정도 함께 사라집니다.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '결과 확인하기' }));
    expect(check).toHaveBeenCalledOnce();
    expect(screen.getByRole('heading', { name: '마이페이지' })).toBeVisible();
  });
  it('세션 종료는 이동 가드를 건너뛰고 캐시와 입력을 비운다', async () => {
    const { runtime } = start();
    const draft = unit('one');
    runtime.queryClient.setQueryData(['private'], '시험 자료');
    act(() => {
      runtime.putUnit(draft);
      runtime.handleGlobalError(new ApiError(401, 'SESSION_ENDED', '', { reason: 'recovery' }));
    });
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();
    expect(draft.leave).toHaveBeenCalledOnce();
    expect(runtime.queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('이메일 인증 필요는 입력을 남기고 창 열기 요청만 제공한다', () => {
    const { runtime } = start();
    const draft = unit('one');
    act(() => {
      runtime.putUnit(draft);
      runtime.handleGlobalError(new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' }));
    });
    expect(draft.leave).not.toHaveBeenCalled();
    expect(runtime.getSnapshot().verificationRequested).toBe(true);
  });
  it('관리자 권한 해제는 관리자 입력만 버리고 마이페이지로 간다', async () => {
    const { runtime } = start('/admin/accounts');
    const admin = unit('one', { scope: 'admin' });
    const business = unit('two');
    act(() => {
      runtime.putUnit(admin);
      runtime.putUnit(business);
      runtime.handleGlobalError(new ApiError(403, 'ADMIN_REQUIRED'));
    });
    expect(await screen.findByRole('heading', { name: '마이페이지' })).toBeVisible();
    expect(admin.leave).toHaveBeenCalledOnce();
    expect(business.leave).not.toHaveBeenCalled();
    expect(screen.queryByRole('link', { name: '관리자' })).toBeNull();
  });
  const revoked = '관리자 권한이 해제되었습니다.';
  it('권한 해제 안내는 빨강 알림이고 다음 이동 뒤 남지 않으며 관리자 화면 밖에서는 띄우지 않는다', async () => {
    const { runtime, user } = start('/admin/accounts');
    act(() => runtime.handleGlobalError(new ApiError(403, 'ADMIN_REQUIRED')));
    expect(await screen.findByRole('alert')).toHaveTextContent(revoked);
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(await screen.findByRole('heading', { name: '환자 찾기' })).toBeVisible();
    expect(screen.queryByText(revoked)).toBeNull();
    act(() => runtime.handleGlobalError(new ApiError(403, 'ADMIN_REQUIRED')));
    expect(screen.queryByText(revoked)).toBeNull();
  });
  it('권한 해제 안내는 세션 종료로 지운다', async () => {
    const { runtime } = start('/admin/accounts');
    act(() => runtime.handleGlobalError(new ApiError(403, 'ADMIN_REQUIRED')));
    expect(await screen.findByText(revoked)).toBeVisible();
    act(() => runtime.handleGlobalError(new ApiError(401, 'SESSION_ENDED')));
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();
    expect(screen.queryByText(revoked)).toBeNull();
  });
  it('다시 로그인하면 권한 해제 안내와 세션 종료 이유를 지운다', async () => {
    const { runtime } = start('/admin/accounts');
    act(() => runtime.handleGlobalError(new ApiError(403, 'ADMIN_REQUIRED')));
    expect(await screen.findByText(revoked)).toBeVisible();
    act(() => runtime.setAccount({ name: '다른 직원', role: 'staff' }, () => undefined));
    expect(screen.queryByText(revoked)).toBeNull();
    act(() =>
      runtime.handleGlobalError(new ApiError(401, 'SESSION_ENDED', '', { reason: 'idle_timeout' })),
    );
    expect(await screen.findByText(sessionMessage('idle_timeout'))).toBeVisible();
    act(() => runtime.setAccount({ name: '다른 직원', role: 'staff' }, () => undefined));
    expect(screen.queryByText(sessionMessage('idle_timeout'))).toBeNull();
  });
  it('강제 이동이 끝나기 전의 사용자 이동은 미저장 창을 거친다', async () => {
    const { runtime, user } = start();
    runtime.attachNavigation('/me', () => new Promise<void>(() => undefined));
    void runtime.forceNavigate('/login');
    act(() => runtime.putUnit(unit('one')));
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    expect(screen.getByRole('dialog')).toBeVisible();
  });
  it('끝난 강제 이동의 이력 항목으로 뒤로 가도 미저장 창을 거친다', async () => {
    server.use(
      http.get('http://wccm.test/api/v1/staff-directory', () => HttpResponse.json({ items: [] })),
      http.get('http://wccm.test/api/v1/diagnosis-categories', () =>
        HttpResponse.json({ majors: [] }),
      ),
      http.post('http://wccm.test/api/v1/cases/search', () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 20, total: 0 }),
      ),
    );
    function Back() {
      const navigate = useNavigate();
      return (
        <button
          onClick={() => {
            void navigate(-1);
          }}
        >
          뒤로
        </button>
      );
    }
    const { runtime, user } = start('/me', routesWithMe(<Back />));
    await user.click(screen.getByRole('link', { name: '환자 찾기' }));
    await act(() => runtime.forceNavigate('/cases', { replace: false }));
    await user.click(screen.getByRole('link', { name: '마이페이지' }));
    act(() => runtime.putUnit(unit('one')));
    await user.click(screen.getByRole('button', { name: '뒤로' }));
    expect(screen.getByRole('dialog')).toBeVisible();
  });
  it('점검이 끝나면 내 계정 응답으로 상단 메뉴와 역할을 되살린다', async () => {
    const { runtime } = start();
    server.use(
      http.get('http://wccm.test/api/v1/me', () =>
        HttpResponse.json({
          id: 'account-1',
          loginName: '시험 직원(1)',
          baseName: '시험 직원',
          role: 'staff',
          status: 'active',
          setupStep: null,
          recoveryNotice: null,
          recoveryEmail: null,
        }),
      ),
    );
    act(() => runtime.handleGlobalError(new ApiError(503, 'RECOVERY_IN_PROGRESS')));
    await act(() => runtime.checkRecovery());
    expect(await screen.findByRole('heading', { name: '마이페이지' })).toBeVisible();
    expect(screen.getByRole('navigation')).toHaveTextContent('시험 직원(1)');
    expect(screen.queryByRole('link', { name: '관리자' })).toBeNull();
  });
  it('전역 정리로 버린 저장 단위는 다시 등록되지 않고 렌더마다 등록하지 않는다', async () => {
    const runtime = new AppRuntime(createQueryClient());
    const put = vi.spyOn(runtime, 'putUnit');
    function Draft() {
      const flow = useSaveUnit(
        { id: 'draft', action: '저장', scope: 'business' },
        {
          initial: { value: '기준', version: 1 },
          normalize: (value: string) => value,
          send: async () => ({}),
          accept: (_raw, value: string) => ({ value, version: 2 }),
          check: async () => ({ status: 'not_done' as const }),
          readLatest: async () => ({ value: '기준', version: 1 }),
          invalidate: () => undefined,
        },
      );
      return (
        <input
          aria-label="초안"
          value={flow.input ?? ''}
          onChange={(event) => flow.change(event.target.value)}
        />
      );
    }
    const view = render(
      <AppRuntimeProvider runtime={runtime}>
        <Draft />
      </AppRuntimeProvider>,
    );
    await userEvent.setup().type(screen.getByLabelText('초안'), '수정');
    const calls = put.mock.calls.length;
    view.rerender(
      <AppRuntimeProvider runtime={runtime}>
        <Draft />
      </AppRuntimeProvider>,
    );
    expect(put.mock.calls.length).toBe(calls);
    act(() => runtime.clearPrivateState());
    expect(runtime.getUnits()).toHaveLength(0);
  });
  it.each(['APP_UPDATE_REQUIRED', 'RECOVERY_IN_PROGRESS'])(
    '%s는 전체 안내로 바꾸고 입력을 버린다',
    async (code) => {
      const { runtime } = start();
      const draft = unit('one');
      act(() => {
        runtime.putUnit(draft);
        runtime.handleGlobalError(new ApiError(503, code, '', { minVersion: '2.0.0' }));
      });
      expect(
        await screen.findByRole('heading', {
          name: code === 'APP_UPDATE_REQUIRED' ? '새 버전의 앱이 필요합니다' : '복구 점검 중입니다',
        }),
      ).toBeVisible();
      expect(draft.leave).toHaveBeenCalledOnce();
      expect(screen.queryByRole('navigation')).toBeNull();
    },
  );
});
