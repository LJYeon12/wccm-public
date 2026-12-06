import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

const api = 'http://wccm.test/api/v1';
const caseId = '30000000-0000-4000-8000-000000000001';
const patientId = '20000000-0000-4000-8000-000000000001';
const staffId = '10000000-0000-4000-8000-000000000001';
const url = `${api}/cases/${caseId}`;
const assignee = { id: staffId, name: '시험 담당자', suspended: false };
const saved = { version: 1, savedAt: '2026-11-21T00:05:00+09:00', savedByName: '시험 담당자' };
const base = {
  id: caseId,
  patient: { id: patientId, name: '시험 환자' },
  name: '시험 사건',
  status: 'in_progress',
  assignee,
  canManage: true,
  createdDate: '2026-11-20',
  lastChangedDate: '2026-11-21',
  progress: { doneCount: 0, nextStage: 'planned_documents' },
};
const codes = [
  'planned_documents',
  'planned_opinion',
  'planned_other',
  'claimed_special_exam',
  'claimed_committee',
  'claimed_other',
  'approved_medical_fee',
  'approved_leave',
  'approved_disability',
  'approved_other',
];
const stages = codes.map((code) => ({
  code,
  isDone: false,
  doneDate: null,
  assignee: null,
  note: code.endsWith('_other') ? '' : null,
}));

function fail(code: string, status: number) {
  return HttpResponse.json({ error: { code, traceId: 'CASE-TEST', details: {} } }, { status });
}

function start(tab = 'basic', role: 'staff' | 'admin' = 'staff') {
  server.use(
    http.get(`${api}/setup`, () => HttpResponse.json({ installed: true })),
    http.get(`${api}/me`, () =>
      HttpResponse.json({
        id: staffId,
        loginName: assignee.name,
        baseName: assignee.name,
        role,
        status: 'active',
        setupStep: null,
        recoveryEmail: null,
        recoveryNotice: null,
      }),
    ),
    http.get(url, () => HttpResponse.json(base)),
    http.get(`${url}/basic`, () => HttpResponse.json({ ...saved, name: base.name, diagnoses: [] })),
    http.get(`${url}/progress`, () =>
      HttpResponse.json({ ...saved, stages, caseStatus: base.status }),
    ),
    http.get(`${url}/disaster-log`, () => HttpResponse.json({ body: '', version: 1 })),
    http.get(`${api}/diagnosis-categories`, () => HttpResponse.json({ majors: [] })),
    http.get(`${api}/staff-directory`, () => HttpResponse.json({ items: [assignee] })),
  );
  render(<App initialPath={`/cases/${caseId}/${tab}`} />);
  return userEvent.setup();
}

describe('S-32 사건 상세', { timeout: 15000 }, () => {
  it('B11·B12 머리와 기본정보를 읽고, D01 저장하고 나가기로 B13을 저장한 뒤 탭을 연다', async () => {
    const user = start();
    const submit = vi.fn();
    const checks: (string | null)[] = [];
    server.use(
      http.get(url, ({ request }) => {
        checks.push(request.headers.get('X-Wccm-Auto-Check'));
        return HttpResponse.json(base);
      }),
      http.put(`${url}/basic`, async ({ request }) => {
        submit(await request.json(), request.headers.get('Idempotency-Key'));
        return HttpResponse.json({ ...saved, id: caseId, version: 2 });
      }),
    );
    expect(
      await screen.findByRole('heading', { name: base.name }, { timeout: 5_000 }),
    ).toBeVisible();
    const name = await screen.findByLabelText('사건 이름');
    await user.clear(name);
    await user.type(name, '수정된 사건');
    await user.click(screen.getByRole('tab', { name: '재해일지' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '저장하고 나가기' }));
    expect(await screen.findByRole('textbox', { name: '재해일지' })).toBeVisible();
    expect(submit).toHaveBeenCalledWith(
      { name: '수정된 사건', version: 1, diagnoses: [] },
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    );
    await waitFor(() => expect(checks).toEqual([null, null]));
  });

  it('B14·B15 완료 체크를 풀면 날짜만 비우고 담당자와 기타 내용을 보존한다', async () => {
    const user = start('progress');
    const submit = vi.fn();
    const progress = stages.map((stage) =>
      stage.code === 'planned_other'
        ? { ...stage, isDone: true, doneDate: '2026-11-21', assignee, note: '보관할 내용' }
        : stage,
    );
    server.use(
      http.get(`${url}/progress`, () =>
        HttpResponse.json({ ...saved, stages: progress, caseStatus: base.status }),
      ),
      http.put(`${url}/progress`, async ({ request }) => {
        submit(await request.json());
        return HttpResponse.json({ ...saved, id: caseId, version: 2 });
      }),
    );
    await user.click(await screen.findByRole('checkbox', { name: '청구예정 기타 완료' }));
    expect(screen.getByLabelText('청구예정 기타 완료 날짜')).toBeDisabled();
    expect(screen.getByLabelText('청구예정 기타 완료 날짜')).toHaveValue('');
    expect(screen.getByLabelText('청구예정 기타 구간 담당자')).toHaveValue(staffId);
    expect(screen.getByLabelText('청구예정 기타 진행 내용')).toHaveValue('보관할 내용');
    await user.click(screen.getByRole('button', { name: '진행정보 저장' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    const payload = submit.mock.calls[0]?.[0] as { version: number; stages: { code: string }[] };
    expect(payload.version).toBe(1);
    expect(payload.stages).toHaveLength(10);
    expect(payload.stages.find((stage) => stage.code === 'planned_other')).toEqual({
      code: 'planned_other',
      isDone: false,
      doneDate: null,
      assigneeId: staffId,
      note: '보관할 내용',
    });
  });

  it('B16·B17 충돌이면 두 내용을 보여 주고 최신 버전으로 불러온 뒤 저장한다', async () => {
    const user = start('diary');
    const submit = vi.fn();
    let newer = false;
    server.use(
      http.get(`${url}/disaster-log`, () =>
        HttpResponse.json(
          newer ? { body: '다른 직원이 저장한 일지', version: 2 } : { body: '', version: 1 },
        ),
      ),
      http.put(`${url}/disaster-log`, async ({ request }) => {
        submit(await request.json(), request.headers.get('Idempotency-Key'));
        if (!newer) {
          newer = true;
          return fail('VERSION_CONFLICT', 409);
        }
        return HttpResponse.json({ ...saved, id: caseId, version: 3 });
      }),
    );
    const diary = await screen.findByRole('textbox', { name: '재해일지' });
    await user.type(diary, '내가 쓴 일지');
    await user.click(screen.getByRole('button', { name: '재해일지 저장' }));
    expect(await screen.findByText('다른 직원이 저장한 일지')).toBeVisible();
    expect(screen.getByText('내가 쓴 일지', { selector: 'pre' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    expect(diary).toHaveValue('다른 직원이 저장한 일지');
    await user.type(diary, '와 내 내용');
    await user.click(screen.getByRole('button', { name: '재해일지 저장' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1]?.[0]).toEqual({
      body: '다른 직원이 저장한 일지와 내 내용',
      version: 2,
    });
    expect(submit.mock.calls[0]?.[1]).not.toEqual(submit.mock.calls[1]?.[1]);
  });

  it('B11 자동 확인 실패는 입력을 보존하고 삭제는 D05 안내로 바꾼다', async () => {
    const user = start('diary');
    const checks: (string | null)[] = [];
    let reply = 'ok';
    server.use(
      http.get(url, ({ request }) => {
        checks.push(request.headers.get('X-Wccm-Auto-Check'));
        if (reply === 'retry') return fail('SERVER_BUSY', 503);
        if (reply === 'deleted') return fail('TARGET_DELETED', 404);
        return HttpResponse.json(base);
      }),
    );
    const diary = await screen.findByRole('textbox', { name: '재해일지' });
    await user.type(diary, '아직 저장 전');
    expect(checks).toEqual([null]);
    reply = 'retry';
    fireEvent.focus(window);
    await waitFor(() => expect(checks).toEqual([null, '1']));
    expect(diary).toHaveValue('아직 저장 전');
    reply = 'deleted';
    fireEvent.focus(window);
    expect(await screen.findByText(/이 사건은 다른 직원이 삭제했습니다/)).toBeVisible();
    expect(screen.queryByRole('textbox', { name: '재해일지' })).not.toBeInTheDocument();
  });

  it('첫 머리말 읽기가 실패한 뒤 실행한 자동 확인에도 자동 요청 머리글을 쓴다', async () => {
    start();
    const checks: (string | null)[] = [];
    server.use(
      http.get(url, ({ request }) => {
        checks.push(request.headers.get('X-Wccm-Auto-Check'));
        return checks.length === 1 ? fail('SERVER_BUSY', 503) : HttpResponse.json(base);
      }),
    );
    expect(await screen.findByText(/사건을 불러오지 못했습니다/)).toBeVisible();
    fireEvent.focus(window);
    expect(await screen.findByRole('heading', { name: base.name })).toBeVisible();
    expect(checks).toEqual([null, '1']);
  });

  it('D03·H08 완료 통지를 받으면 입력이 읽기 전용이고 재개 후 최신값과 나란히 보인다', async () => {
    const user = start('progress');
    let status = 'in_progress';
    let version = 1;
    server.use(
      http.get(url, () => HttpResponse.json({ ...base, status })),
      http.get(`${url}/progress`, () =>
        HttpResponse.json({
          ...saved,
          version,
          caseStatus: status,
          stages: stages.map((stage) =>
            stage.code === 'planned_other' && version === 2
              ? { ...stage, note: '새로 저장된 내용' }
              : stage,
          ),
        }),
      ),
    );
    const note = await screen.findByRole('textbox', { name: '청구예정 기타 진행 내용' });
    await user.type(note, '보관할 내 입력');
    status = 'completed';
    fireEvent.focus(window);
    expect(await screen.findByText(/완료된 사건은 진행정보를 수정할 수 없습니다/)).toBeVisible();
    expect(screen.getByText('보관할 내 입력')).toBeVisible();
    expect(screen.queryByRole('button', { name: '진행정보 저장' })).not.toBeInTheDocument();
    version = 2;
    status = 'in_progress';
    fireEvent.focus(window);
    expect(await screen.findByText(/완료했다가 다시 재개했습니다/)).toBeVisible();
    expect(screen.getByRole('textbox', { name: '청구예정 기타 진행 내용' })).toHaveValue(
      '새로 저장된 내용',
    );
    const comparison = screen.getByRole('complementary', { name: '내 입력 (옮길 내용)' });
    expect(within(comparison).getByText(/보관할 내 입력/)).toBeVisible();
  });

  it('재해일지 조회가 실패해도 기본정보 탭을 열 수 있다', async () => {
    const user = start('diary');
    server.use(http.get(`${url}/disaster-log`, () => fail('SERVER_ERROR', 500)));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '다른 영역은 그대로 쓸 수 있습니다.',
    );
    await user.click(screen.getByRole('tab', { name: '기본정보' }));
    expect(await screen.findByRole('textbox', { name: '사건 이름' })).toHaveValue(base.name);
  });

  it('충돌 비교에서 옆에 보존한 입력은 사건 완료와 재개를 거쳐도 남는다', async () => {
    const user = start('progress');
    let status = 'in_progress';
    let latest = '';
    server.use(
      http.get(url, () => HttpResponse.json({ ...base, status })),
      http.get(`${url}/progress`, () =>
        HttpResponse.json({
          ...saved,
          version: latest ? 2 : 1,
          caseStatus: status,
          stages: stages.map((stage) =>
            stage.code === 'planned_other' ? { ...stage, note: latest } : stage,
          ),
        }),
      ),
      http.put(`${url}/progress`, () => {
        latest = '서버에 저장된 내용';
        return fail('VERSION_CONFLICT', 409);
      }),
    );
    const name = '청구예정 기타 진행 내용';
    await user.type(await screen.findByRole('textbox', { name }), '옆에 보존할 입력');
    await user.click(screen.getByRole('button', { name: '진행정보 저장' }));
    await user.click(await screen.findByRole('button', { name: '최신 내용 불러오기' }));
    expect(screen.getByRole('textbox', { name })).toHaveValue(latest);
    status = 'completed';
    fireEvent.focus(window);
    await screen.findByText(/완료된 사건은 진행정보를 수정할 수 없습니다/);
    status = 'in_progress';
    fireEvent.focus(window);
    await screen.findByText(/완료했다가 다시 재개했습니다/);
    const comparison = screen.getByRole('complementary', { name: '내 입력 (옮길 내용)' });
    expect(within(comparison).getByText(/옆에 보존할 입력/)).toBeVisible();
  });

  it('진행정보 저장 확인 중에 사건이 완료되면 이전 확인으로 저장할 수 없다', async () => {
    const user = start('progress');
    const submit = vi.fn();
    let status = 'in_progress';
    server.use(
      http.get(url, () => HttpResponse.json({ ...base, status })),
      http.put(`${url}/progress`, () => {
        submit();
        return HttpResponse.json({ ...saved, id: caseId, version: 2 });
      }),
    );
    await user.click(await screen.findByRole('checkbox', { name: '청구예정 서류 발급 완료' }));
    await user.clear(screen.getByRole('textbox', { name: '청구예정 서류 발급 완료 날짜' }));
    await user.click(screen.getByRole('button', { name: '진행정보 저장' }));
    await screen.findByRole('dialog', { name: '완료 날짜가 비어 있습니다' });
    status = 'completed';
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText(/완료된 사건은 진행정보를 수정할 수 없습니다/)).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
  });

  it('D04 저장 응답이 끊겨도 요청 번호로 확인하고 기존 일지 입력을 유지한다', async () => {
    const user = start('diary');
    const check = vi.fn();
    let requestId: string | null = null;
    server.use(
      http.put(`${url}/disaster-log`, ({ request }) => {
        requestId = request.headers.get('Idempotency-Key');
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:id/check`, ({ params }) => {
        check(params['id']);
        return HttpResponse.json({
          status: 'done',
          resultStatus: 200,
          result: { ...saved, id: caseId, version: 2 },
        });
      }),
    );
    const diary = await screen.findByRole('textbox', { name: '재해일지' });
    await user.type(diary, '응답이 끊긴 일지');
    await user.click(screen.getByRole('button', { name: '재해일지 저장' }));
    expect(await screen.findByText(/저장 결과를 확인 중입니다/)).toBeVisible();
    expect(diary).not.toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: '저장하는 중…' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await user.type(diary, ' 덧붙임');
    expect(
      await screen.findByText('재해일지를 저장했습니다.', {}, { timeout: 4000 }),
    ).toBeVisible();
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(check).toHaveBeenCalledWith(requestId);
    expect(diary).toHaveValue('응답이 끊긴 일지 덧붙임');
    expect(await findA11yViolations(document.body)).toEqual([]);
  });

  it('B14가 머리말보다 먼저 사건 완료를 확인한 경우 진행정보를 잠근다', async () => {
    start('progress');
    server.use(
      http.get(`${url}/progress`, () =>
        HttpResponse.json({ ...saved, stages, caseStatus: 'completed' }),
      ),
    );
    expect(await screen.findByText(/완료된 사건은 진행정보를 수정할 수 없습니다/)).toBeVisible();
    expect(screen.queryByRole('button', { name: '진행정보 저장' })).not.toBeInTheDocument();
  });

  it('X07 서버 저장 중에는 초점을 유지하고 같은 영역 입력을 읽기 전용으로 둔다', async () => {
    const user = start('diary');
    let reply: (() => void) | undefined;
    const delayed = new Promise<void>((resolve) => {
      reply = resolve;
    });
    server.use(
      http.put(`${url}/disaster-log`, async () => {
        await delayed;
        return HttpResponse.json({ ...saved, id: caseId, version: 2 });
      }),
    );
    const diary = await screen.findByRole('textbox', { name: '재해일지' });
    await user.type(diary, '저장 중인 일지');
    await user.click(screen.getByRole('button', { name: '재해일지 저장' }));
    try {
      const button = screen.getByRole('button', { name: '저장하는 중…' });
      expect(button).toHaveFocus();
      expect(button).toHaveAttribute('aria-busy', 'true');
      expect(diary).toHaveAttribute('readonly');
    } finally {
      reply?.();
    }
    expect(await screen.findByText('재해일지를 저장했습니다.')).toBeVisible();
  });
});

describe('S-32 사건의 특별 행동', { timeout: 15000 }, () => {
  const next = {
    id: '10000000-0000-4000-8000-000000000002',
    name: '시험 인수자',
    suspended: false,
  };
  const expected = { assigneeId: assignee.id, status: 'in_progress' };

  it('D02 담당자가 아닌 직원에게 차단 이유를 표시한다', async () => {
    const user = start();
    server.use(http.get(url, () => HttpResponse.json({ ...base, canManage: false })));
    const complete = await screen.findByRole('button', { name: '사건 완료' });
    const handover = screen.getByRole('button', { name: '담당 변경' });
    for (const button of [complete, handover]) {
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAccessibleDescription(/현재 담당자와 관리자만/);
      await user.click(button);
    }
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('B18·H07 B1에서 사용 중인 인수자를 골라 담당을 바꾸고 화면을 갱신한다', async () => {
    const user = start();
    const submit = vi.fn();
    server.use(
      http.get(`${api}/staff-directory`, () =>
        HttpResponse.json({
          items: [assignee, next, { ...next, id: 'stopped', name: '중지 직원', suspended: true }],
        }),
      ),
      http.post(`${url}/handover`, async ({ request }) => {
        submit(await request.json(), request.headers.get('Idempotency-Key'));
        return HttpResponse.json({ status: 'completed', assignee: next });
      }),
    );
    await user.click(await screen.findByRole('button', { name: '담당 변경' }));
    const dialog = within(await screen.findByRole('dialog', { name: '담당 변경' }));
    const select = await dialog.findByRole('combobox', { name: '새 담당자 (사용 중인 직원)' });
    expect(dialog.queryByRole('option', { name: '중지 직원' })).toBeNull();
    const confirm = dialog.getByRole('button', { name: '담당 변경' });
    expect(confirm).toBeDisabled();
    await user.selectOptions(select, assignee.id);
    expect(dialog.getByText('현재 담당자와 다른 직원을 고르세요.')).toBeVisible();
    expect(await findA11yViolations(screen.getByRole('dialog'))).toEqual([]);
    await user.selectOptions(select, next.id);
    await user.click(confirm);
    expect(await screen.findByText('담당자를 시험 인수자(으)로 바꿨습니다.')).toBeVisible();
    expect(screen.getByRole('button', { name: '사건 재개' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(submit).toHaveBeenCalledExactlyOnceWith(
      { newAssigneeId: next.id, expected },
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    );
  });

  it('B19·B20·D03 완료와 재개가 진행정보의 잠금을 바꾼다', async () => {
    const user = start('progress');
    const submit = vi.fn();
    let status = base.status;
    server.use(
      http.get(`${url}/progress`, () =>
        HttpResponse.json({ ...saved, stages, caseStatus: status }),
      ),
      ...(['complete', 'reopen'] as const).map((action) =>
        http.post(`${url}/${action}`, async ({ request }) => {
          submit(action, await request.json());
          status = action === 'complete' ? 'completed' : 'in_progress';
          return HttpResponse.json({ status, assignee });
        }),
      ),
    );
    await user.click(await screen.findByRole('button', { name: '사건 완료' }));
    const complete = within(await screen.findByRole('dialog', { name: '사건 완료' }));
    expect(complete.getByText(/미완료 구간이 10개/)).toBeVisible();
    expect(complete.getByRole('button', { name: '취소' })).toHaveFocus();
    await user.click(complete.getByRole('button', { name: '완료' }));
    expect(await screen.findByText('사건을 완료했습니다.')).toBeVisible();
    expect(screen.getByText(/완료된 사건은 진행정보를 수정할 수 없습니다/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: '사건 재개' }));
    const reopen = within(await screen.findByRole('dialog', { name: '사건 재개' }));
    await user.click(reopen.getByRole('button', { name: '재개' }));
    expect(await screen.findByText('사건을 재개했습니다.')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('table', { name: '진행정보' })).toBeVisible());
    await waitFor(() => expect(screen.queryByText(/최신 진행정보를 불러오는 중/)).toBeNull());
    expect(screen.queryByText(/다른 직원이 이 사건을 완료했다가 다시 재개했습니다/)).toBeNull();
    expect(
      screen.queryByText(/최신 내용을 불러왔습니다. 필요한 내용을 확인한 뒤 저장하세요/),
    ).toBeNull();
    expect(submit.mock.calls).toEqual([
      ['complete', { expected }],
      ['reopen', { expected: { ...expected, status: 'completed' } }],
    ]);
  });

  it('B19 미저장 입력을 취소하면 보존하고 버리면 확인 창을 연다', async () => {
    const user = start();
    const name = await screen.findByLabelText('사건 이름');
    await user.type(name, ' 수정');
    const open = screen.getByRole('button', { name: '사건 완료' });
    await user.click(open);
    await screen.findByRole('dialog', { name: '사건 완료 전에 확인하세요' });
    await user.keyboard('{Escape}');
    expect(open).toHaveFocus();
    expect(name).toHaveValue('시험 사건 수정');
    await user.click(open);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '버리고 진행' }),
    );
    expect(await screen.findByRole('dialog', { name: '사건 완료' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(await screen.findByLabelText('사건 이름')).toHaveValue('시험 사건');
  });

  it('B19 현재 영역의 저장 성공 뒤에만 완료 확인 창을 띄운다', async () => {
    const user = start();
    let savedArea = false;
    server.use(
      http.put(`${url}/basic`, () => {
        savedArea = true;
        return HttpResponse.json({ ...saved, id: caseId, version: 2 });
      }),
    );
    await user.type(await screen.findByLabelText('사건 이름'), ' 수정');
    await user.click(screen.getByRole('button', { name: '사건 완료' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '저장하고 진행' }),
    );
    expect(await screen.findByRole('dialog', { name: '사건 완료' })).toBeVisible();
    expect(savedArea).toBe(true);
  });

  it('B18·H07·X09 창을 열었을 때 본 담당자로 비교하고 충돌 뒤 최신 담당자와 이유를 보인다', async () => {
    const user = start();
    const submit = vi.fn();
    let header = base;
    server.use(
      http.get(url, () => HttpResponse.json(header)),
      http.get(`${api}/staff-directory`, () => HttpResponse.json({ items: [assignee, next] })),
      http.post(`${url}/handover`, async ({ request }) => {
        submit(await request.json());
        header = { ...base, assignee: next, canManage: false };
        return HttpResponse.json(
          {
            error: {
              code: 'CASE_STATE_CHANGED',
              traceId: 'CASE-TEST',
              details: { current: { status: base.status, assignee: next } },
            },
          },
          { status: 409 },
        );
      }),
    );
    await user.click(await screen.findByRole('button', { name: '담당 변경' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.selectOptions(await dialog.findByRole('combobox'), next.id);
    await user.click(dialog.getByRole('button', { name: '담당 변경' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      /다른 직원이 먼저 담당자를 바꿨습니다.*시험 인수자/,
    );
    expect(dialog.queryByRole('button', { name: '담당 변경' })).toBeNull();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '담당 변경' })).toHaveAccessibleDescription(
      /시험 인수자/,
    );
    expect(submit).toHaveBeenCalledWith({ newAssigneeId: next.id, expected });
  });

  it('B18 선택한 직원이 중지되면 입력을 보존하고 다른 직원을 고르게 한다', async () => {
    const user = start();
    server.use(
      http.get(`${api}/staff-directory`, () => HttpResponse.json({ items: [assignee, next] })),
      http.post(`${url}/handover`, () => fail('ASSIGNEE_UNAVAILABLE', 409)),
    );
    await user.click(await screen.findByRole('button', { name: '담당 변경' }));
    const dialog = within(await screen.findByRole('dialog'));
    const select = await dialog.findByRole('combobox');
    await user.selectOptions(select, next.id);
    await user.click(dialog.getByRole('button', { name: '담당 변경' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(/그사이 사용 중지되어/);
    expect(select).toHaveValue(next.id);
    expect(select).toHaveFocus();
  });

  it.each([
    ['ASSIGNEE_UNAVAILABLE', 409, /그사이 사용 중지되어/],
    ['SERVER_ERROR', 500, /담당자를 바꾸지 못했습니다/],
    ['SERVER_BUSY', 503, /잠시 뒤 다시 저장하세요/],
  ] as const)(
    'R8 B18 %s 뒤 권한을 잃으면 확인 창의 이전 오류 대신 권한 상실을 알린다',
    async (code, status, previousMessage) => {
      const user = start();
      const alternate = {
        id: '10000000-0000-4000-8000-000000000003',
        name: '다른 시험 직원',
        suspended: false,
      };
      let header = base;
      server.use(
        http.get(url, () => HttpResponse.json(header)),
        http.get(`${api}/staff-directory`, () =>
          HttpResponse.json({ items: [assignee, next, alternate] }),
        ),
        http.post(`${url}/handover`, () => fail(code, status)),
      );
      await user.click(await screen.findByRole('button', { name: '담당 변경' }));
      const dialog = within(await screen.findByRole('dialog'));
      const select = await dialog.findByRole('combobox');
      await user.selectOptions(select, next.id);
      await user.click(dialog.getByRole('button', { name: '담당 변경' }));
      expect(await dialog.findByRole('alert')).toHaveTextContent(previousMessage);
      if (code === 'ASSIGNEE_UNAVAILABLE') await user.selectOptions(select, alternate.id);

      header = { ...base, assignee: alternate, canManage: false };
      fireEvent.focus(window);
      await waitFor(() => {
        expect(select).toBeDisabled();
        expect(dialog.queryByRole('button', { name: '담당 변경' })).toBeNull();
      });
      expect(dialog.getByRole('alert')).toHaveTextContent(
        /그사이 담당자가 바뀌어 이 행동을 할 수 없습니다/,
      );
    },
  );

  it('FS-08-01 관리자 권한이 저장 요청에서 해제되면 확인 창과 머리말에 이유를 보인다', async () => {
    const user = start('basic', 'admin');
    let header = { ...base, assignee: next };
    server.use(
      http.get(url, () => HttpResponse.json(header)),
      http.post(`${url}/complete`, () => {
        header = { ...header, canManage: false };
        return HttpResponse.json(
          { error: { code: 'NOT_CASE_OWNER', traceId: 'CASE-TEST', details: {} } },
          { status: 403, headers: { 'X-Wccm-Role': 'staff' } },
        );
      }),
    );
    await user.click(await screen.findByRole('button', { name: '사건 완료' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: '완료' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      /관리자 권한이 해제되어 처리하지 않았습니다/,
    );
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '사건 완료' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByRole('button', { name: '사건 완료' })).toHaveAccessibleDescription(
      /관리자 권한이 해제되어 할 수 없습니다/,
    );
    expect(
      screen.getByText('관리자 권한이 해제되었습니다.').closest('.case-detail'),
    ).not.toBeNull();
  });

  it('B19·FR-TE-08 응답이 끊기면 같은 요청 번호로 확인해 성공한 때만 완료를 알린다', async () => {
    const user = start();
    let header = base;
    let requestId: string | null = null;
    const check = vi.fn();
    server.use(
      http.get(url, () => HttpResponse.json(header)),
      http.post(`${url}/complete`, ({ request }) => {
        requestId = request.headers.get('Idempotency-Key');
        header = { ...base, status: 'completed' };
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:id/check`, ({ params }) => {
        check(params['id']);
        return HttpResponse.json({
          status: 'done',
          resultStatus: 200,
          result: { status: 'completed', assignee },
        });
      }),
    );
    await user.click(await screen.findByRole('button', { name: '사건 완료' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: '완료' }));
    expect(await screen.findByText(/처리 결과를 확인 중입니다/)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('사건을 완료했습니다.')).toBeNull();
    expect(screen.getByRole('button', { name: '사건 완료' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(await screen.findByText('사건을 완료했습니다.', {}, { timeout: 5000 })).toBeVisible();
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(check).toHaveBeenCalledExactlyOnceWith(requestId);
    expect(screen.getByRole('button', { name: '사건 재개' })).toBeVisible();
  });

  it('B19·V02 다른 직원이 먼저 완료하면 다시 완료할 수 없고 닫기로 초점을 옮긴다', async () => {
    const user = start();
    let header = base;
    server.use(
      http.get(url, () => HttpResponse.json(header)),
      http.post(`${url}/complete`, () => {
        header = { ...base, status: 'completed' };
        return HttpResponse.json(
          {
            error: {
              code: 'CASE_STATE_CHANGED',
              traceId: 'CASE-TEST',
              details: { current: { status: header.status, assignee } },
            },
          },
          { status: 409 },
        );
      }),
    );
    await user.click(await screen.findByRole('button', { name: '사건 완료' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: '완료' }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      /다른 직원이 먼저 사건 상태를 바꿨습니다/,
    );
    expect(dialog.queryByRole('button', { name: '완료' })).toBeNull();
    expect(dialog.getAllByRole('button', { name: '닫기' })[1]).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '사건 재개' })).toBeVisible();
    expect(screen.getByRole('heading', { name: base.name })).toHaveFocus();
  });

  it('B19 영역 저장에 실패하면 완료 창을 열지 않고 수정한 내용을 보존한다', async () => {
    const user = start();
    server.use(http.put(`${url}/basic`, () => fail('SERVER_ERROR', 500)));
    const name = await screen.findByLabelText('사건 이름');
    await user.type(name, ' 수정');
    await user.click(screen.getByRole('button', { name: '사건 완료' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '저장하고 진행' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /처리하지 못했습니다.*입력은 그대로/,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(name).toHaveValue('시험 사건 수정');
  });

  it('R1·R2 B18 결과 모름에서 선택은 닫히고 새 전송 없이 다시 확인하거나 화면을 떠난다', async () => {
    const user = start();
    const checks = vi.fn();
    const submit = vi.fn();
    server.use(
      http.get(`${api}/staff-directory`, () => HttpResponse.json({ items: [assignee, next] })),
      http.post(`${url}/handover`, ({ request }) => {
        submit(request.headers.get('Idempotency-Key'));
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:id/check`, ({ params }) => {
        checks(params['id']);
        return HttpResponse.error();
      }),
    );
    await user.type(await screen.findByLabelText('사건 이름'), ' 수정');
    await user.click(screen.getByRole('button', { name: '담당 변경' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.selectOptions(await dialog.findByRole('combobox'), next.id);
    await user.click(dialog.getByRole('button', { name: '담당 변경' }));
    expect(await screen.findByText(/처리 결과를 확인 중입니다/)).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('combobox', { name: /새 담당자/ })).toBeNull();
    await user.click(await screen.findByRole('button', { name: '다시 확인' }, { timeout: 20_000 }));
    await waitFor(() => expect(checks).toHaveBeenCalledTimes(4));
    expect(checks.mock.calls.flat()).toEqual(Array(4).fill(submit.mock.calls[0]?.[0]));
    expect(submit).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('link', { name: '마이페이지' }));
    const leave = within(
      await screen.findByRole('dialog', { name: /담당 변경 결과를 아직 확인하지 못했습니다/ }),
    );
    expect(leave.getByText(/저장하지 않은 수정도 함께 사라집니다/)).toBeVisible();
    expect(leave.getByRole('button', { name: '결과 확인하기' })).toHaveFocus();
    await user.click(leave.getByRole('button', { name: '확인하지 않고 나가기' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: base.name })).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 30_000);

  it('R1 B18 not_done은 본문에서 알리고 같은 선택을 새 요청 번호로 다시 보낸다', async () => {
    const user = start();
    const submit = vi.fn();
    let directoryDown = false;
    server.use(
      http.get(`${api}/staff-directory`, () =>
        directoryDown ? fail('SERVER_ERROR', 500) : HttpResponse.json({ items: [assignee, next] }),
      ),
      http.post(`${url}/handover`, async ({ request }) => {
        submit(await request.json(), request.headers.get('Idempotency-Key'));
        return submit.mock.calls.length === 1
          ? HttpResponse.error()
          : HttpResponse.json({ status: base.status, assignee: next });
      }),
      http.post(`${api}/requests/:id/check`, () => HttpResponse.json({ status: 'not_done' })),
    );
    await user.click(await screen.findByRole('button', { name: '담당 변경' }));
    let dialog = within(await screen.findByRole('dialog'));
    await user.selectOptions(await dialog.findByRole('combobox'), next.id);
    await user.click(dialog.getByRole('button', { name: '담당 변경' }));
    expect(
      await screen.findByText(/확인 결과, 처리되지 않았습니다/, {}, { timeout: 5000 }),
    ).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    directoryDown = true;
    await user.click(screen.getByRole('button', { name: '담당 변경' }));
    dialog = within(await screen.findByRole('dialog'));
    const select = await dialog.findByRole('combobox');
    expect(select).toHaveValue(next.id);
    expect(await dialog.findByRole('alert')).toHaveTextContent(/문의 번호: CASE-TEST/);
    expect(dialog.getByRole('option', { name: next.name })).toBeVisible();
    expect(select).toBeDisabled();
    directoryDown = false;
    await user.click(dialog.getByRole('button', { name: '다시 불러오기' }));
    await waitFor(() => expect(select).toBeEnabled());
    await user.click(dialog.getByRole('button', { name: '담당 변경' }));
    expect(await screen.findByText('담당자를 시험 인수자(으)로 바꿨습니다.')).toBeVisible();
    expect(submit.mock.calls[0]?.[0]).toEqual(submit.mock.calls[1]?.[0]);
    expect(submit.mock.calls[0]?.[1]).not.toBe(submit.mock.calls[1]?.[1]);
  });

  it('R6 B1 실패 문의 번호와 현재 사용 중지 담당자 표시를 보인다', async () => {
    const user = start('basic', 'admin');
    server.use(
      http.get(url, () =>
        HttpResponse.json({ ...base, assignee: { ...assignee, suspended: true } }),
      ),
      http.get(`${api}/staff-directory`, () => fail('SERVER_ERROR', 500)),
    );
    await user.click(await screen.findByRole('button', { name: '담당 변경' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(await dialog.findByRole('alert')).toHaveTextContent(
      /직원 목록을 불러오지 못했습니다.*문의 번호: CASE-TEST/,
    );
    expect(dialog.getByText('시험 담당자 (사용 중지)')).toBeVisible();
    expect(dialog.getByText(/시험 담당자 \(사용 중지\)의 내 담당 사건 목록/)).toBeVisible();
  });

  it('R3 영역 저장 응답이 늦으면 담당 변경을 막고 최신 사건 이름으로 완료 확인을 연다', async () => {
    const user = start();
    let header = base;
    let finish!: () => void;
    const saving = new Promise<void>((resolve) => {
      finish = resolve;
    });
    server.use(
      http.get(url, () => HttpResponse.json(header)),
      http.put(`${url}/basic`, async () => {
        await saving;
        header = { ...header, name: '고친 사건' };
        return HttpResponse.json({ ...saved, id: caseId, version: 2 });
      }),
    );
    const name = await screen.findByLabelText('사건 이름');
    await user.clear(name);
    await user.type(name, '고친 사건');
    await user.click(screen.getByRole('button', { name: '사건 완료' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '저장하고 진행' }),
    );
    const handover = screen.getByRole('button', { name: '담당 변경' });
    try {
      expect(handover).toHaveAttribute('aria-disabled', 'true');
      expect(handover).toHaveAccessibleDescription(/저장.*진행/);
      await user.click(handover);
      expect(screen.queryByRole('dialog')).toBeNull();
    } finally {
      finish();
    }
    const dialog = within(await screen.findByRole('dialog', { name: '사건 완료' }));
    expect(dialog.getByText('시험 환자 · 고친 사건')).toBeVisible();
  });

  it.each(['권한 상실', '상태 변경'] as const)(
    'R3 미저장 확인 창에서 %s을 감지하면 버리기를 진행하지 않는다',
    async (change) => {
      const user = start();
      let header = base;
      server.use(http.get(url, () => HttpResponse.json(header)));
      const name = await screen.findByLabelText('사건 이름');
      await user.type(name, ' 수정');
      await user.click(screen.getByRole('button', { name: '사건 완료' }));
      await screen.findByRole('dialog', { name: /전에 확인하세요/ });
      header =
        change === '권한 상실'
          ? { ...base, assignee: next, canManage: false }
          : { ...base, status: 'completed' };
      fireEvent.focus(window);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(name).toHaveValue('시험 사건 수정');
    },
  );

  it('R3 영역 저장 응답과 권한 상실이 겹치면 완료 확인을 열지 않는다', async () => {
    const user = start('basic', 'admin');
    let header = { ...base, assignee: next };
    server.use(
      http.get(url, () => HttpResponse.json(header)),
      http.put(`${url}/basic`, () => {
        header = { ...header, canManage: false };
        return HttpResponse.json(
          { ...saved, id: caseId, version: 2 },
          { headers: { 'X-Wccm-Role': 'staff' } },
        );
      }),
    );
    await user.type(await screen.findByLabelText('사건 이름'), ' 수정');
    await user.click(screen.getByRole('button', { name: '사건 완료' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '저장하고 진행' }),
    );
    expect(await screen.findByText('기본정보를 저장했습니다.')).toBeVisible();
    expect(screen.getByRole('button', { name: '사건 완료' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('R1 일반 처리 중 취소 버튼에 막힌 이유를 연결한다', async () => {
    const user = start();
    let finish!: () => void;
    const saving = new Promise<void>((resolve) => {
      finish = resolve;
    });
    server.use(
      http.post(`${url}/complete`, async () => {
        await saving;
        return HttpResponse.json({ status: 'completed', assignee });
      }),
    );
    await user.click(await screen.findByRole('button', { name: '사건 완료' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: '완료' }));
    try {
      const cancel = dialog.getByRole('button', { name: '취소' });
      expect(cancel).toHaveAttribute('aria-disabled', 'true');
      expect(cancel).toHaveAccessibleDescription(/처리 중/);
      expect(dialog.getByRole('button', { name: '닫기' })).toHaveAccessibleDescription(/처리 중/);
    } finally {
      finish();
    }
    expect(await screen.findByText('사건을 완료했습니다.')).toBeVisible();
  });

  it('R3 최신 머리말을 기다리는 동안 다시 수정하면 특별 행동 전에 미저장 확인을 다시 받는다', async () => {
    const user = start();
    let savedArea = false;
    let release!: () => void;
    const headerRead = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.use(
      http.get(url, async () => {
        if (savedArea) await headerRead;
        return HttpResponse.json(base);
      }),
      http.put(`${url}/basic`, () => {
        savedArea = true;
        return HttpResponse.json({ ...saved, id: caseId, version: 2 });
      }),
    );
    const name = await screen.findByLabelText('사건 이름');
    await user.type(name, ' 첫 수정');
    await user.click(screen.getByRole('button', { name: '사건 완료' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '저장하고 진행' }),
    );
    try {
      expect(await screen.findByText('기본정보를 저장했습니다.')).toBeVisible();
      await user.type(name, ' 두 번째 수정');
    } finally {
      release();
    }
    expect(await screen.findByRole('dialog', { name: '사건 완료 전에 확인하세요' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(name).toHaveValue('시험 사건 첫 수정 두 번째 수정');
  });

  it('R1 결과 확인을 멈추고 같은 사건의 다른 탭으로 가도 새 행동을 시작할 수 있다', async () => {
    const user = start();
    const submit = vi.fn();
    server.use(
      http.post(`${url}/complete`, ({ request }) => {
        submit(request.headers.get('Idempotency-Key'));
        return submit.mock.calls.length === 1
          ? HttpResponse.error()
          : HttpResponse.json({ status: 'completed', assignee });
      }),
      http.post(`${api}/requests/:id/check`, () => fail('SERVER_BUSY', 503)),
    );
    await user.click(await screen.findByRole('button', { name: '사건 완료' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '완료' }),
    );
    await screen.findByRole('button', { name: '다시 확인' }, { timeout: 5000 });
    await user.click(screen.getByRole('tab', { name: '진행정보' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: '확인하지 않고 나가기',
      }),
    );
    await screen.findByRole('table', { name: '진행정보' });
    await user.click(screen.getByRole('button', { name: '사건 완료' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '완료' }),
    );
    expect(await screen.findByText('사건을 완료했습니다.')).toBeVisible();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[0]?.[0]).not.toBe(submit.mock.calls[1]?.[0]);
  });
});
