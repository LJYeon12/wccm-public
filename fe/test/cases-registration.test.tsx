// S-21, S-31. API B2, B9, B10, B21와 시안의 화면 동작을 확인합니다.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { casesApi } from '../src/api/cases';
import { ConnectionError, createApiClient } from '../src/api/client';
import { patientDetailQueryKey } from '../src/api/patients';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

const api = 'http://wccm.test/api/v1';
const patientId = '20000000-0000-4000-8000-000000000001';
const patientPath = `/patients/${patientId}`;
const staffId = '10000000-0000-4000-8000-000000000001';
const caseId = '30000000-0000-4000-8000-000000000001';
const caseId2 = '30000000-0000-4000-8000-000000000002';
const caseId3 = '30000000-0000-4000-8000-000000000003';
const account = {
  id: staffId,
  loginName: '시험 직원',
  baseName: '시험 직원',
  role: 'staff' as const,
  status: 'active' as const,
  setupStep: null,
  recoveryEmail: null,
  recoveryNotice: null,
};
const saved = { version: 1, savedAt: '2026-11-20T10:00:00+09:00', savedByName: '시험 직원' };
const patient = {
  ...saved,
  id: patientId,
  name: '시험 환자',
  phone: '+821012345678',
  phoneCountry: '+82',
  rrnMasked: '840517-2******',
  address: '시험 주소',
  occupation: '시험 직업',
  canAccessRrn: false,
};
const item = {
  id: caseId,
  name: '시험 사건',
  createdDate: '2026-11-18',
  lastChangedDate: '2026-11-20',
  status: 'in_progress',
  assignee: { id: staffId, name: '시험 직원', suspended: false },
  progress: { doneCount: 2, nextStage: 'planned_documents' },
  canManage: true,
  documentCount: 2,
  hasDisasterLog: true,
};
const other = {
  ...item,
  id: caseId2,
  name: '다른 사건',
  assignee: { id: caseId2, name: '다른 직원', suspended: true },
  canManage: false,
  status: 'completed',
};

function start(path = patientPath, role: 'admin' | 'staff' = 'staff') {
  const current = { ...account, role };
  server.use(
    http.get(`${api}/setup`, () => HttpResponse.json({ installed: true })),
    http.get(`${api}/me`, () => HttpResponse.json(current)),
    http.get(`${api}${patientPath}`, () => HttpResponse.json(patient)),
    http.get(`${api}${patientPath}/cases`, () => HttpResponse.json({ items: [item, other] })),
    http.get(`${api}/cases/:id`, ({ params }) =>
      HttpResponse.json({
        ...item,
        id: params['id'],
        patient: { id: patientId, name: patient.name },
      }),
    ),
    http.get(`${api}/cases/:id/basic`, () =>
      HttpResponse.json({ ...saved, name: item.name, diagnoses: [] }),
    ),
    http.get(`${api}/diagnosis-categories`, () =>
      HttpResponse.json({
        majors: [
          {
            code: 'injury',
            label: '사고로 인한 부상',
            subs: [{ code: 'head', label: '머리·얼굴' }],
          },
          { code: 'disease', label: '질환', subs: [{ code: 'skin', label: '피부 질환' }] },
          { code: 'other', label: '기타', subs: [] },
        ],
      }),
    ),
  );
  const runtime = new AppRuntime(createQueryClient());
  return {
    runtime,
    user: userEvent.setup(),
    ...render(<App initialPath={path} runtime={runtime} />),
  };
}

function failure(code: string, status: number, role?: string, traceId = 'C-TEST') {
  return HttpResponse.json(
    { error: { code, message: '서버 원문', traceId, details: {} } },
    { status, ...(role ? { headers: { 'X-Wccm-Role': role } } : {}) },
  );
}

const register = () => screen.getByRole('button', { name: '사건 등록' });
const deleteButton = (name = item.name) =>
  screen.getByRole('button', { name: `사건 삭제: ${name}` });
const requestKey = (request: Request) => request.headers.get('Idempotency-Key');
const options = { timeout: 5000 };

describe('S-21 환자의 사건 목록과 삭제', { timeout: 15000 }, () => {
  it('B9의 목록 열과 사건 선택 경로, 잠긴 삭제를 표시한다', async () => {
    const { user, container } = start();
    const table = await screen.findByRole('table', { name: '이 환자의 사건 목록' }, options);
    expect(within(table).getByRole('link', { name: item.name })).toHaveAttribute(
      'href',
      `/cases/${caseId}/basic`,
    );
    expect(within(table).getAllByText('2026-11-20')[0]).toBeVisible();
    expect(within(table).getByText(/2\/10/)).toBeVisible();
    expect(within(table).getByText(/다음:.*서류/)).toBeVisible();
    expect(within(table).getByText('완료')).toBeVisible();
    expect(within(table).getByText('다른 직원 (사용 중지)')).toBeVisible();
    const locked = deleteButton(other.name);
    expect(locked).toHaveAttribute('aria-disabled', 'true');
    expect(locked).toHaveAccessibleDescription(/현재 담당자와 관리자/);
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(locked);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('같은 날 이름 없는 사건 세 건을 등록 순서로 구분한다', async () => {
    start();
    server.use(
      http.get(`${api}${patientPath}/cases`, () =>
        HttpResponse.json({
          items: [caseId3, caseId2, caseId].map((id) => ({ ...item, id, name: '' })),
        }),
      ),
    );
    const table = await screen.findByRole('table', { name: '이 환자의 사건 목록' }, options);
    expect(
      within(table)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      '이름 없는 사건(2) · 2026-11-18',
      '이름 없는 사건(1) · 2026-11-18',
      '이름 없는 사건 · 2026-11-18',
    ]);
  });

  it('B9 오류에 다시 불러오기를 제공하고 빈 목록에서 등록으로 간다', async () => {
    const { user } = start();
    let failed = false;
    server.use(
      http.get(`${api}${patientPath}/cases`, () => {
        if (failed) return HttpResponse.json({ items: [] });
        failed = true;
        return failure('SERVER_ERROR', 500);
      }),
    );
    const alert = await screen.findByRole('alert', {}, options);
    expect(alert).toHaveTextContent('사건 목록을 불러오지 못했습니다');
    await user.click(within(alert).getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText('등록된 사건이 없습니다')).toBeVisible();
    await user.click(screen.getAllByRole('link', { name: '사건 등록' })[0]!);
    expect(await screen.findByRole('heading', { name: '사건 등록', level: 1 })).toBeVisible();
  });

  it('C08: Enter는 취소하고, 명시적으로 확인한 뒤에만 B21을 보낸다', async () => {
    const { user } = start();
    const send = vi.fn(requestKey);
    server.use(
      http.get(`${api}${patientPath}/cases`, () =>
        HttpResponse.json({ items: send.mock.calls.length ? [other] : [item, other] }),
      ),
      http.delete(`${api}/cases/${caseId}`, ({ request }) => {
        send(request);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await screen.findByRole('link', { name: item.name }, options);
    const opener = deleteButton();
    await user.click(opener);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus();
    expect(dialog).toHaveTextContent('작성 문서 2건');
    expect(dialog).toHaveTextContent('진행정보 10개 구간');
    expect(await findA11yViolations(dialog)).toEqual([]);
    await user.keyboard('{Enter}');
    expect(send).not.toHaveBeenCalled();
    expect(opener).toHaveFocus();

    await user.click(opener);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }));
    expect(await screen.findByText('사건을 삭제했습니다.')).toBeVisible();
    expect(send.mock.results[0]?.value).toMatch(/^[0-9a-f-]{36}$/i);
    expect(screen.queryByRole('link', { name: item.name })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: other.name })).toBeVisible();
    expect(screen.getByRole('heading', { name: patient.name })).toHaveFocus();
  });

  it('H06·X10: 삭제 응답으로 역할 해제를 받으면 현재 담당이 아닌 버튼을 막는다', async () => {
    const { user } = start(patientPath, 'admin');
    server.use(
      http.get(`${api}${patientPath}/cases`, () =>
        HttpResponse.json({ items: [item, { ...other, canManage: true }] }),
      ),
      http.delete(`${api}/cases/${caseId2}`, () => failure('NOT_CASE_OWNER', 403, 'staff')),
    );
    await screen.findByRole('link', { name: item.name }, options);
    await user.click(deleteButton(other.name));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }));
    expect(await screen.findByText(/그사이 권한이나 담당이 바뀌어/)).toBeVisible();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(deleteButton(other.name)).toHaveAttribute('aria-disabled', 'true');
    expect(deleteButton()).not.toHaveAttribute('aria-disabled');
  });

  it('R3·R4 A5가 확인 창을 연 뒤 권한을 해제하면 삭제를 막고 같은 표에서 한 번 알린다', async () => {
    const { user } = start(patientPath, 'admin');
    server.use(
      http.get(`${api}${patientPath}/cases`, () =>
        HttpResponse.json({ items: [item, { ...other, canManage: true }] }),
      ),
    );
    await screen.findByRole('heading', { name: patient.name }, options);
    await screen.findByRole('link', { name: other.name }, options);
    await user.click(deleteButton(other.name));
    const dialog = screen.getByRole('dialog');
    server.use(http.get(`${api}/me`, () => HttpResponse.json(account)));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    const confirm = within(dialog).getByRole('button', { name: '사건 삭제' });
    await waitFor(() => expect(confirm).toHaveAttribute('aria-disabled', 'true'));
    expect(confirm).toHaveAccessibleDescription(/현재 담당자와 관리자/);
    await user.keyboard('{Escape}');
    const area = screen.getByRole('region', { name: '사건' });
    expect(within(area).getByRole('alert')).toHaveTextContent('관리자 권한이 해제되었습니다');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(deleteButton(other.name)).toHaveAttribute('aria-disabled', 'true');
  });

  it('R4 B6을 읽지 못하면 권한이 있는 사건도 이유와 함께 삭제를 막는다', async () => {
    start();
    server.use(http.get(`${api}${patientPath}`, () => failure('SERVER_ERROR', 500)));
    await screen.findByRole('link', { name: item.name }, options);
    expect(deleteButton()).toHaveAttribute('aria-disabled', 'true');
    expect(deleteButton()).toHaveAccessibleDescription(/환자 정보를 불러온 뒤/);
  });

  it('R5 B21 실패 응답에 traceId가 없으면 요청 번호 앞 8자리를 표시한다', async () => {
    const { user } = start();
    let key: string | null = null;
    server.use(
      http.delete(`${api}/cases/${caseId}`, ({ request }) => {
        key = requestKey(request);
        return failure('SERVER_ERROR', 500, undefined, '');
      }),
    );
    await screen.findByRole('heading', { name: patient.name }, options);
    await screen.findByRole('link', { name: item.name }, options);
    await user.click(deleteButton());
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }));
    expect(await screen.findByRole('alert', {}, options)).toHaveTextContent(
      `문의 번호: ${(key ?? '').slice(0, 8)}`,
    );
  });

  it('끊긴 B21의 done/204와 null 본문을 확인하고 그 행만 뺀다', async () => {
    const { user } = start();
    let key: string | null = null;
    let checked = false;
    server.use(
      http.get(`${api}${patientPath}/cases`, () =>
        HttpResponse.json({ items: checked ? [other] : [item, other] }),
      ),
      http.delete(`${api}/cases/${caseId}`, ({ request }) => {
        key = requestKey(request);
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:requestId/check`, ({ params }) => {
        expect(params['requestId']).toBe(key);
        checked = true;
        return HttpResponse.json({
          status: 'done',
          resultStatus: 204,
          result: null,
        });
      }),
    );
    await screen.findByRole('link', { name: item.name }, options);
    await user.click(deleteButton());
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }));
    expect(await screen.findByText('삭제된 것을 확인했습니다.', {}, options)).toBeVisible();
    expect(screen.queryByRole('link', { name: item.name })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: other.name })).toBeVisible();
  });

  it('B21의 직접 404 TARGET_DELETED는 이미 삭제된 행만 뺀다', async () => {
    const { user } = start();
    let deleted = false;
    server.use(
      http.get(`${api}${patientPath}/cases`, () =>
        HttpResponse.json({ items: deleted ? [other] : [item, other] }),
      ),
      http.delete(`${api}/cases/${caseId}`, () => {
        deleted = true;
        return HttpResponse.json(
          {
            error: {
              code: 'TARGET_DELETED',
              message: '서버 원문',
              traceId: 'C-TEST',
              details: { target: 'case' },
            },
          },
          { status: 404 },
        );
      }),
    );
    await screen.findByRole('heading', { name: patient.name }, options);
    await screen.findByRole('link', { name: item.name }, options);
    await user.click(deleteButton());
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }));
    expect(await screen.findByText('삭제된 것을 확인했습니다.', {}, options)).toBeVisible();
    expect(screen.queryByRole('link', { name: item.name })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: other.name })).toBeVisible();
  });

  it('B21은 204의 확인 본문이 null일 때만 삭제 확정으로 해석한다', async () => {
    const key = crypto.randomUUID();
    server.use(
      http.post(`${api}/requests/${key}/check`, () =>
        HttpResponse.json({ status: 'done', resultStatus: 204, result: {} }),
      ),
    );
    await expect(
      casesApi(createApiClient()).checkDeletion({ requestId: key, isCurrent: () => true }),
    ).rejects.toBeInstanceOf(ConnectionError);
  });

  it('B21의 결과가 not_done이면 행을 유지하고 재확인 후 새 요청 번호로 삭제한다', async () => {
    const { user } = start();
    const keys: (string | null)[] = [];
    server.use(
      http.delete(`${api}/cases/${caseId}`, ({ request }) => {
        keys.push(requestKey(request));
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:requestId/check`, ({ params }) => {
        expect(params['requestId']).toBe(keys.at(-1));
        return HttpResponse.json({ status: 'not_done' });
      }),
    );
    await screen.findByRole('link', { name: item.name }, options);
    for (let attempt = 0; attempt < 2; attempt++) {
      await user.click(deleteButton());
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }),
      );
      const result = await screen.findByText(
        /확인해 보니.*사건이 삭제되지 않았습니다/,
        {},
        options,
      );
      expect(result.closest('[role="alert"]')).toHaveFocus();
      expect(screen.getByRole('link', { name: item.name })).toBeVisible();
    }
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('R4·R6 B21 결과를 모르면 통신 중 표시를 멈추고 다시 확인한다', async () => {
    const { user } = start(patientPath, 'admin');
    let checks = 0;
    server.use(
      http.get(`${api}${patientPath}/cases`, () =>
        HttpResponse.json({ items: checks > 1 ? [other] : [item, other] }),
      ),
      http.delete(`${api}/cases/${caseId}`, () => HttpResponse.error()),
      http.post(`${api}/requests/:requestId/check`, () =>
        ++checks === 1
          ? failure('SERVER_BUSY', 503)
          : HttpResponse.json({
              status: 'done',
              resultStatus: 204,
              result: null,
            }),
      ),
    );
    await screen.findByRole('heading', { name: patient.name }, options);
    await screen.findByRole('link', { name: item.name }, options);
    await user.click(deleteButton());
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }));
    const again = await screen.findByRole('button', { name: '다시 확인' }, options);
    expect(deleteButton()).not.toHaveAttribute('aria-busy');
    expect(deleteButton(other.name)).toHaveAccessibleDescription(/삭제 결과를 확인한 뒤/);
    await user.click(again);
    expect(await screen.findByText('삭제된 것을 확인했습니다.', {}, options)).toBeVisible();
  });

  it('R6 담당자가 바뀐 403은 계정 역할을 유지한 채 B9를 다시 읽고 행을 보존한다', async () => {
    const { user } = start();
    let moved = false;
    let reads = 0;
    server.use(
      http.get(`${api}${patientPath}/cases`, () => {
        reads++;
        return HttpResponse.json({
          items: [moved ? { ...item, assignee: other.assignee, canManage: false } : item],
        });
      }),
      http.delete(`${api}/cases/${caseId}`, () => {
        moved = true;
        return failure('NOT_CASE_OWNER', 403);
      }),
    );
    await screen.findByRole('heading', { name: patient.name }, options);
    await screen.findByRole('link', { name: item.name }, options);
    await user.click(deleteButton());
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }));
    expect(await screen.findByText(/그사이 권한이나 담당이 바뀌어/)).toBeVisible();
    expect(await screen.findByText('다른 직원 (사용 중지)')).toBeVisible();
    expect(deleteButton()).toHaveAttribute('aria-disabled', 'true');
    expect(reads).toBeGreaterThan(1);
  });

  it('R6 B21의 응답을 기다리는 동안 이동하면 결과 확인 창의 확인 버튼에 초점을 둔다', async () => {
    const { user } = start();
    let finish: (() => void) | undefined;
    const response = new Promise<void>((resolve) => {
      finish = resolve;
    });
    server.use(
      http.delete(`${api}/cases/${caseId}`, async () => {
        await response;
        return failure('SERVER_ERROR', 500);
      }),
    );
    await screen.findByRole('heading', { name: patient.name }, options);
    await screen.findByRole('link', { name: item.name }, options);
    await user.click(deleteButton());
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '사건 삭제' }));
    try {
      await user.click(screen.getByRole('link', { name: '마이페이지' }));
      const dialog = await screen.findByRole('dialog', {
        name: '삭제 결과를 아직 확인하지 못했습니다',
      });
      expect(within(dialog).getByRole('button', { name: '결과 확인하기' })).toHaveFocus();
      expect(
        within(dialog).queryByRole('button', { name: '저장하고 나가기' }),
      ).not.toBeInTheDocument();
      await user.keyboard('{Escape}');
    } finally {
      await act(async () => {
        finish?.();
        await response;
      });
    }
  });
});

describe('S-31 사건 등록', { timeout: 15000 }, () => {
  const createPath = `${patientPath}/cases/new`;

  it.each([
    ['DUPLICATE_VALUE', 409, { field: 'id' }],
    ['VALIDATION_FAILED', 400, { fields: [{ field: 'patientId', reason: 'format' }] }],
  ] as const)(
    'R1·R5 %s는 입력을 유지하고 같은 화면에서 문의 번호와 재등록을 안내한다',
    async (code, status, details) => {
      const { user } = start(createPath);
      let key: string | null = null;
      server.use(
        http.post(`${api}/cases`, ({ request }) => {
          key = requestKey(request);
          return HttpResponse.json(
            { error: { code, message: '서버 원문', traceId: '', details } },
            { status },
          );
        }),
      );
      const name = await screen.findByLabelText('사건 이름 (선택)', {}, options);
      await user.type(name, '작성 내용');
      await user.click(register());
      const alert = await screen.findByRole('alert', {}, options);
      expect(alert).toHaveTextContent('등록하지 못했습니다. 입력 내용은 그대로 있습니다.');
      expect(alert).toHaveTextContent((key ?? '').slice(0, 8));
      expect(alert).toHaveFocus();
      expect(within(alert).getByRole('button', { name: '다시 등록' })).toBeVisible();
      expect(name).toHaveValue('작성 내용');
    },
  );

  it('R2 B6 백그라운드 실패 뒤에도 작성 중인 양식과 입력을 보존한다', async () => {
    const { user, runtime } = start(createPath);
    const name = await screen.findByLabelText('사건 이름 (선택)', {}, options);
    await user.type(name, '작성 내용');
    await waitFor(() => expect(screen.getByRole('button', { name: '+ 행 추가' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: '+ 행 추가' }));
    const diagnosis = screen.getByLabelText('1번째 행 병명·부위');
    await user.type(diagnosis, '합성 병명');
    server.use(http.get(`${api}${patientPath}`, () => failure('SERVER_ERROR', 500)));
    await act(async () => {
      await runtime.queryClient.invalidateQueries({ queryKey: patientDetailQueryKey(patientId) });
    });
    expect(await screen.findByText(/환자 정보를 불러오지 못했습니다/)).toBeVisible();
    expect(name).toBeVisible();
    expect(name).toHaveValue('작성 내용');
    expect(diagnosis).toBeVisible();
    expect(diagnosis).toHaveValue('합성 병명');
    expect(register()).toBeEnabled();
  });

  it('R1 분류를 바꾸거나 행을 지우면 관련 서버 오류만 지운다', async () => {
    const { user } = start(createPath);
    server.use(
      http.post(`${api}/cases`, () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_FAILED',
              message: '서버 원문',
              traceId: 'C-TEST',
              details: {
                fields: [
                  { field: 'diagnoses[0].sub', reason: 'category_invalid' },
                  { field: 'diagnoses[1].text', reason: 'invalid_char' },
                ],
              },
            },
          },
          { status: 400 },
        ),
      ),
    );
    const add = await screen.findByRole('button', { name: '+ 행 추가' }, options);
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    await user.click(add);
    const firstMajor = screen.getByLabelText('1번째 행 큰 분류');
    const firstSub = screen.getByLabelText('1번째 행 하위 카테고리');
    const secondText = screen.getByLabelText('2번째 행 병명·부위');
    await user.selectOptions(firstMajor, 'injury');
    await user.selectOptions(firstSub, 'head');
    await user.type(screen.getByLabelText('1번째 행 병명·부위'), '첫 병명');
    await user.selectOptions(screen.getByLabelText('2번째 행 큰 분류'), 'other');
    await user.type(secondText, '둘째 병명');
    await user.click(register());
    await waitFor(() => expect(firstSub).toHaveAttribute('aria-invalid', 'true'));
    expect(secondText).toHaveAttribute('aria-invalid', 'true');
    await user.selectOptions(firstMajor, 'other');
    expect(firstSub).not.toHaveAttribute('aria-invalid');
    expect(secondText).toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('button', { name: '2번째 행 삭제' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('1번째 행 병명·부위')).toHaveValue('첫 병명');
  });

  it('B10은 다른 성공 상태로 기록된 결과를 등록 성공으로 해석하지 않는다', async () => {
    const key = crypto.randomUUID();
    server.use(
      http.post(`${api}/requests/${key}/check`, () =>
        HttpResponse.json({ status: 'done', resultStatus: 200, result: { ...saved, id: caseId } }),
      ),
    );
    await expect(
      casesApi(createApiClient()).checkCreation({ requestId: key, isCurrent: () => true }),
    ).rejects.toBeInstanceOf(ConnectionError);
  });

  it('B10은 빈 상세를 등록하고 성공 초점을 옮긴 뒤 사건 상세 주소로 간다', async () => {
    const { user, container } = start(createPath);
    const sent = vi.fn();
    server.use(
      http.post(`${api}/cases`, async ({ request }) => {
        const body = (await request.json()) as { id: string };
        sent(body, requestKey(request));
        return HttpResponse.json({ ...saved, id: body.id }, { status: 201 });
      }),
    );
    expect(await screen.findByText('진행 중 · 10개 구간 미완료', {}, options)).toBeVisible();
    expect(screen.queryByLabelText(/등록일/)).not.toBeInTheDocument();
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(register());
    const result = await screen.findByRole('heading', { name: '사건을 등록했습니다' }, options);
    expect(result).toHaveFocus();
    const body = sent.mock.calls[0]?.[0] as { id: unknown };
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(sent).toHaveBeenCalledWith(
      { id: body.id, patientId, name: '', diagnoses: [] },
      expect.stringMatching(/^[0-9a-f-]{36}$/i),
    );
    expect(screen.getByRole('link', { name: '환자 상세로' })).toHaveAttribute('href', patientPath);
    expect(await screen.findByRole('form', { name: '기본정보 편집' }, options)).toBeVisible();
  });

  it('B2 분류 변경은 같은 행의 하위 분류만 지우며 빈 행은 확인 후 함께 보낸다', async () => {
    const { user, container } = start(createPath);
    const sent = vi.fn();
    server.use(
      http.post(`${api}/cases`, async ({ request }) => {
        const body = (await request.json()) as { id: string };
        sent(body);
        return HttpResponse.json({ ...saved, id: body.id }, { status: 201 });
      }),
    );
    const add = await screen.findByRole('button', { name: '+ 행 추가' }, options);
    for (let row = 0; row < 5; row++) await user.click(add);
    const major = screen.getByLabelText('1번째 행 큰 분류');
    const sub = screen.getByLabelText('1번째 행 하위 카테고리');
    const text = screen.getByLabelText('1번째 행 병명·부위');
    expect(await findA11yViolations(container)).toEqual([]);
    await user.selectOptions(major, 'injury');
    await user.selectOptions(sub, 'head');
    await user.type(text, '시험 병명');
    await user.selectOptions(major, 'disease');
    expect(sub).toHaveValue('');
    expect(text).toHaveValue('시험 병명');
    await user.selectOptions(major, 'other');
    expect(sub).toBeDisabled();
    expect(sub).toHaveTextContent('해당 없음');
    await user.click(screen.getByRole('button', { name: '3번째 행 삭제' }));
    expect(screen.getByLabelText('3번째 행 큰 분류')).toHaveFocus();
    await user.click(register());
    let dialog = screen.getByRole('dialog', { name: '덜 입력한 행이 있습니다' });
    expect(await findA11yViolations(dialog)).toEqual([]);
    expect(within(dialog).getByRole('button', { name: '돌아가서 수정' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: '돌아가서 수정' }));
    expect(screen.getByLabelText('2번째 행 큰 분류')).toHaveFocus();
    expect(sent).not.toHaveBeenCalled();
    await user.click(register());
    dialog = screen.getByRole('dialog', { name: '덜 입력한 행이 있습니다' });
    await user.click(within(dialog).getByRole('button', { name: '그대로 저장' }));
    await waitFor(() =>
      expect(sent).toHaveBeenCalledWith(
        expect.objectContaining({
          diagnoses: [
            { major: 'other', sub: null, text: '시험 병명' },
            ...Array.from({ length: 3 }, () => ({ major: null, sub: null, text: '' })),
          ],
        }),
      ),
    );
    expect(await screen.findByRole('form', { name: '기본정보 편집' }, options)).toBeVisible();
  });

  it('50자와 51자를 구분하고 I06에 따라 실패 안내로 초점을 옮기고 입력을 유지한다', async () => {
    const { user } = start(createPath);
    const requests: (string | null)[] = [];
    server.use(
      http.post(`${api}/cases`, ({ request }) => {
        requests.push(requestKey(request));
        return failure('SERVER_ERROR', 500);
      }),
    );
    await user.click(await screen.findByRole('button', { name: '+ 행 추가' }, options));
    await user.selectOptions(screen.getByLabelText('1번째 행 큰 분류'), 'other');
    const text = screen.getByLabelText('1번째 행 병명·부위');
    await user.click(text);
    await user.paste('가'.repeat(51));
    await user.click(register());
    expect(text).toHaveFocus();
    expect(text).toHaveAttribute('aria-invalid', 'true');
    expect(requests).toHaveLength(0);
    await user.keyboard('{Backspace}');
    await user.click(register());
    const alert = await screen.findByText(
      /등록하지 못했습니다. 입력 내용은 그대로 있습니다./,
      {},
      options,
    );
    expect(alert.closest('[role="alert"]')).toHaveFocus();
    expect(text).toHaveValue('가'.repeat(50));
    await user.click(
      within(alert.closest('[role="alert"]')!).getByRole('button', { name: '다시 등록' }),
    );
    await waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1]).toBe(requests[0]);
  });

  it('Y01: 응답을 기다리는 동안 이동하면 결과 확인하기에 초점을 둔다', async () => {
    const { user } = start(createPath);
    let finish: (() => void) | undefined;
    const response = new Promise<void>((resolve) => {
      finish = resolve;
    });
    server.use(
      http.post(`${api}/cases`, async () => {
        await response;
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:requestId/check`, () => failure('SERVER_BUSY', 503)),
    );
    await user.click(await screen.findByRole('button', { name: '사건 등록' }, options));
    try {
      await user.click(screen.getByRole('link', { name: '취소' }));
      const dialog = await screen.findByRole('dialog', {
        name: '등록 결과를 아직 확인하지 못했습니다',
      });
      expect(within(dialog).getByRole('button', { name: '결과 확인하기' })).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      await act(async () => {
        finish?.();
        await response;
      });
    }
  });

  it('B10은 같은 번호로 등록 성공을 확인하면 S-32로 바로 이동한다', async () => {
    const { user } = start(createPath);
    let key: string | null = null;
    let id = '';
    server.use(
      http.post(`${api}/cases`, async ({ request }) => {
        key = requestKey(request);
        id = ((await request.json()) as { id: string }).id;
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:requestId/check`, ({ params }) => {
        expect(params['requestId']).toBe(key);
        return HttpResponse.json({
          status: 'done',
          resultStatus: 201,
          result: {
            id,
            version: saved.version,
            savedAt: saved.savedAt,
            savedByName: saved.savedByName,
          },
        });
      }),
    );
    const name = await screen.findByLabelText('사건 이름 (선택)', {}, options);
    await user.type(name, '시험 이름');
    await user.click(register());
    expect(await screen.findByText(/응답이 끊겨 등록 결과를 확인 중입니다/)).toBeVisible();
    expect(register()).toBeDisabled();
    const result = await screen.findByRole('heading', { name: '사건을 등록했습니다' }, options);
    expect(result).toHaveFocus();
    expect(screen.queryByLabelText('사건 이름 (선택)')).not.toBeInTheDocument();
    expect(await screen.findByRole('form', { name: '기본정보 편집' }, options)).toBeVisible();
  });

  it('B10 결과를 확인하는 동안 입력을 잠그고, 미등록 확인 뒤 편집과 재등록을 허용한다', async () => {
    const { user } = start(createPath);
    const keys: (string | null)[] = [];
    let checks = 0;
    server.use(
      http.post(`${api}/cases`, async ({ request }) => {
        keys.push(requestKey(request));
        if (keys.length === 1) return HttpResponse.error();
        const { id } = (await request.json()) as { id: string };
        return HttpResponse.json({ ...saved, id }, { status: 201 });
      }),
      http.post(`${api}/requests/:requestId/check`, ({ params }) => {
        expect(params['requestId']).toBe(keys[0]);
        return ++checks === 1
          ? failure('SERVER_BUSY', 503)
          : HttpResponse.json({ status: 'not_done' });
      }),
    );
    const name = await screen.findByLabelText('사건 이름 (선택)', {}, options);
    const add = await screen.findByRole('button', { name: '+ 행 추가' }, options);
    await user.type(name, '합성 사건');
    await user.click(add);
    const major = screen.getByRole('combobox', { name: '1번째 행 큰 분류' });
    const sub = screen.getByRole('combobox', { name: '1번째 행 하위 카테고리' });
    const diagnosis = screen.getByRole('textbox', { name: '1번째 행 병명·부위' });
    const remove = screen.getByRole('button', { name: '1번째 행 삭제' });
    await user.selectOptions(major, 'injury');
    await user.selectOptions(sub, 'head');
    await user.type(diagnosis, '시험 병명');
    await user.click(register());

    function expectLockedForm() {
      expect(name).toBeVisible();
      expect(name).toHaveValue('합성 사건');
      expect(name).toHaveAttribute('readonly');
      expect(diagnosis).toBeVisible();
      expect(diagnosis).toHaveValue('시험 병명');
      expect(diagnosis).toHaveAttribute('readonly');
      expect(major).toBeVisible();
      expect(major).toHaveDisplayValue('사고로 인한 부상');
      expect(major).toBeDisabled();
      expect(sub).toBeVisible();
      expect(sub).toHaveDisplayValue('머리·얼굴');
      expect(sub).toBeDisabled();
      expect(add).toBeDisabled();
      expect(remove).toBeDisabled();
      expect(register()).toBeDisabled();
    }

    const checking = await screen.findByText(/응답이 끊겨 등록 결과를 확인 중입니다/);
    expectLockedForm();
    expect(checking).toHaveTextContent(
      '응답이 끊겨 등록 결과를 확인 중입니다… 같은 사건이 두 번 등록되지 않도록 잠시 기다리세요. 등록되지 않았다고 확인되면 입력을 다시 고칠 수 있습니다.',
    );

    const again = await screen.findByRole('button', { name: '다시 확인' }, options);
    expectLockedForm();
    expect(again).toBeEnabled();
    await user.click(again);
    const alert = await screen.findByRole('alert', {}, options);
    expect(alert).toHaveTextContent('사건이 등록되지 않았습니다');
    expect(name).toHaveValue('합성 사건');
    expect(diagnosis).toHaveValue('시험 병명');
    expect(name).not.toHaveAttribute('readonly');
    expect(diagnosis).not.toHaveAttribute('readonly');
    expect(major).toBeEnabled();
    expect(sub).toBeEnabled();
    expect(add).toBeEnabled();
    expect(remove).toBeEnabled();
    await user.type(name, ' 수정');
    await user.type(diagnosis, ' 수정');
    expect(name).toHaveValue('합성 사건 수정');
    expect(diagnosis).toHaveValue('시험 병명 수정');
    await user.click(within(alert).getByRole('button', { name: '다시 등록' }));
    expect(
      await screen.findByRole('heading', { name: '사건을 등록했습니다' }, options),
    ).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[1]).not.toBe(keys[0]);
    expect(await screen.findByRole('form', { name: '기본정보 편집' }, options)).toBeVisible();
  });

  it('B10 결과를 아직 모르면 잠금이 풀리는 조건과 다시 확인을 안내한다', async () => {
    const { user } = start(createPath);
    server.use(
      http.post(`${api}/cases`, () => HttpResponse.error()),
      http.post(`${api}/requests/:requestId/check`, () => failure('SERVER_BUSY', 503)),
    );
    await user.click(await screen.findByRole('button', { name: '사건 등록' }, options));
    const unknown = await screen.findByText(/등록됐는지 아직 확인하지 못했습니다/, {}, options);
    expect(unknown).toHaveTextContent(
      '등록됐는지 아직 확인하지 못했습니다. 같은 사건이 두 번 등록되지 않도록 다시 등록하지 말고 잠시 뒤 다시 확인하세요. 등록되지 않았다고 확인되면 입력을 다시 고칠 수 있습니다. 문의 번호: C-TEST',
    );
  });

  it('이동 창에서 저장하고 나가도 덜 입력한 행을 먼저 확인한다', async () => {
    const { user } = start(createPath);
    const sent = vi.fn();
    server.use(
      http.post(`${api}/cases`, async ({ request }) => {
        const body = (await request.json()) as { id: string };
        sent(body);
        return HttpResponse.json({ ...saved, id: body.id }, { status: 201 });
      }),
    );
    await screen.findByText('진행 중 · 10개 구간 미완료', {}, options);
    await waitFor(() => expect(screen.getByRole('button', { name: '+ 행 추가' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: '+ 행 추가' }));
    await user.click(screen.getByRole('link', { name: '취소' }));
    const leave = await screen.findByRole('dialog', { name: '등록하지 않고 나갈까요?' });
    await user.click(within(leave).getByRole('button', { name: '저장하고 나가기' }));
    const check = await screen.findByRole('dialog', { name: '덜 입력한 행이 있습니다' });
    expect(sent).not.toHaveBeenCalled();
    await user.click(within(check).getByRole('button', { name: '그대로 저장' }));
    expect(await screen.findByRole('heading', { name: patient.name }, options)).toBeVisible();
    expect(sent).toHaveBeenCalledTimes(1);
  });
});
