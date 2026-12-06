import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Link, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App, routes } from '../src/app/App';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

const api = 'http://wccm.test/api/v1';
const patientId = '20000000-0000-4000-8000-000000000001';
const caseId = '30000000-0000-4000-8000-000000000001';
const caseUrl = `${api}/cases/${caseId}`;
const detailPath = `/cases/${caseId}/documents`;
const selectPath = `${detailPath}/new`;
const valuesPath = `${selectPath}/values`;
const staffId = '10000000-0000-4000-8000-000000000001';
const docId = '40000000-0000-4000-8000-000000000001';
const formId = '50000000-0000-4000-8000-000000000001';
const secondFormId = '50000000-0000-4000-8000-000000000002';
const first = {
  id: docId,
  name: '최근 문서',
  form: { id: formId, name: '시험 양식', editionLabel: '2026-07-07 개정' },
  createdDate: '2026-11-22',
};
const second = {
  ...first,
  id: '40000000-0000-4000-8000-000000000002',
  name: '이전 문서',
  createdDate: '2026-11-21',
};
const forms = [
  { ...first.form, group: { code: 3, label: '요양급여신청서 및 소견서' }, pageCount: 4 },
  {
    ...first.form,
    id: secondFormId,
    name: '다른 양식',
    group: null,
    editionLabel: '2026.11 개정',
    pageCount: 7,
  },
];

const caseHeader = {
  id: caseId,
  patient: { id: patientId, name: '시험 환자' },
  name: '시험 사건',
  status: 'completed',
  assignee: {
    id: '10000000-0000-4000-8000-000000000002',
    name: '시험 담당자',
    suspended: false,
  },
  canManage: false,
  createdDate: '2026-11-20',
  lastChangedDate: '2026-11-21',
  progress: { doneCount: 0, nextStage: 'planned_documents' },
};

function deletedError(target: 'case' | 'document') {
  return { error: { code: 'TARGET_DELETED', traceId: 'DOC-TEST', details: { target } } };
}

function missing(target: 'case' | 'document') {
  return HttpResponse.json(deletedError(target), { status: 404 });
}

function start(path = detailPath, records = [first, second], selectable = forms) {
  server.use(
    http.get(`${api}/setup`, () => HttpResponse.json({ installed: true })),
    http.get(`${api}/me`, () =>
      HttpResponse.json({
        id: staffId,
        loginName: '시험 직원',
        baseName: '시험 직원',
        role: 'staff',
        status: 'active',
        setupStep: null,
        recoveryEmail: null,
        recoveryNotice: null,
      }),
    ),
    http.get(caseUrl, () => HttpResponse.json(caseHeader)),
    http.get(`${caseUrl}/basic`, () =>
      HttpResponse.json({
        name: '시험 사건',
        diagnoses: [],
        version: 1,
        savedAt: '2026-11-21T00:05:00+09:00',
        savedByName: '시험 담당자',
      }),
    ),
    http.get(`${api}/diagnosis-categories`, () => HttpResponse.json({ majors: [] })),
    http.get(`${caseUrl}/documents`, () => HttpResponse.json({ items: records })),
    http.get(`${api}/selectable-forms`, () => HttpResponse.json({ items: selectable })),
  );
  const user = userEvent.setup();
  render(
    <App
      initialPath={path}
      routes={routes.map((route) =>
        route.index || !route.children
          ? route
          : {
              ...route,
              children: [...route.children, { path: valuesPath, element: <ValuesProbe /> }],
            },
      )}
    />,
  );
  return user;
}

function ValuesProbe() {
  const location = useLocation();
  return (
    <>
      <output>{JSON.stringify(location.state)}</output>
      <Link
        to={selectPath}
        state={{ formIds: [formId, secondFormId], unavailableFormIds: [formId] }}
      >
        양식 묶음 선택으로 돌아가기
      </Link>
      <Link to={selectPath} state={{ formIds: [formId], unavailableFormIds: [formId] }}>
        모든 선택 제외 복귀
      </Link>
      <Link to={selectPath} state={{ patientId }}>
        환자 상세에서 양식 선택
      </Link>
    </>
  );
}

describe('S-40 작성 문서', { timeout: 15000 }, () => {
  it('C20의 행 순서, 양식 판본과 최초 저장일을 표시하고 S-41로 이동한다', async () => {
    const user = start();
    expect(await screen.findByRole('tab', { name: '작성 문서' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const table = await screen.findByRole('table', { name: '작성 문서 목록' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('최근 문서');
    expect(rows[1]).toHaveTextContent('시험 양식 (2026-07-07 개정)');
    expect(rows[1]).toHaveTextContent('2026-11-22');
    expect(rows[2]).toHaveTextContent('이전 문서');
    expect(within(rows[1]!).queryByRole('link')).not.toBeInTheDocument();
    expect(await findA11yViolations(table)).toEqual([]);
    await user.click(screen.getByRole('link', { name: '문서 만들기' }));
    expect(await screen.findByRole('heading', { name: '새 문서 작성' })).toBeVisible();
    await user.click(screen.getByRole('link', { name: '취소' }));
    expect(await screen.findByRole('tab', { name: '작성 문서' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('C20이 비어 있으면 빈 상태를 표시한다', async () => {
    start(detailPath, []);
    expect(await screen.findByText(/작성한 문서가 없습니다/)).toBeVisible();
  });

  it('C20에서 사건 삭제를 알리면 기존 사건 삭제 안내로 이동한다', async () => {
    start();
    server.use(http.get(`${caseUrl}/documents`, () => missing('case')));
    await waitFor(() =>
      expect(
        screen.getByText(/이 사건은 다른 직원이 삭제했습니다/).closest('[tabindex="-1"]'),
      ).toHaveFocus(),
    );
    expect(screen.queryByRole('link', { name: '문서 만들기' })).not.toBeInTheDocument();
  });

  it('완료 사건의 비담당 직원도 확인 후 C26으로 한 행만 지우고, 취소하면 초점이 돌아온다', async () => {
    const records = [first, second];
    const user = start(detailPath, records);
    const remove = vi.fn();
    server.use(
      http.delete(`${api}/documents/${docId}`, ({ request }) => {
        remove(request.headers.get('Idempotency-Key'));
        records.shift();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const opener = await screen.findByRole('button', { name: '최근 문서 삭제' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: /문서 삭제.*최근 문서/ });
    const cancel = within(dialog).getByRole('button', { name: '취소' });
    expect(cancel).toHaveFocus();
    expect(await findA11yViolations(dialog)).toEqual([]);
    await user.keyboard('{Escape}');
    expect(remove).not.toHaveBeenCalled();
    await waitFor(() => expect(opener).toHaveFocus());
    await user.click(opener);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '문서 삭제' }),
    );
    await waitFor(() => expect(screen.queryByText('최근 문서')).not.toBeInTheDocument());
    expect(remove).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^[\da-f-]{36}$/));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '이전 문서 삭제' })).toHaveFocus(),
    );
    expect(screen.getByText('문서를 삭제했습니다.')).toBeVisible();
  });

  it('응답이 끊기면 같은 요청 번호를 조회하고 성공을 확인한 뒤 목록을 고친다', async () => {
    const records = [first, second];
    const user = start(detailPath, records);
    const remove = vi.fn();
    const check = vi.fn();
    server.use(
      http.delete(`${api}/documents/${docId}`, ({ request }) => {
        remove(request.headers.get('Idempotency-Key'));
        records.shift();
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:id/check`, ({ params }) => {
        check(params['id']);
        return HttpResponse.json({ status: 'done', resultStatus: 204 });
      }),
    );
    await user.click(await screen.findByRole('button', { name: '최근 문서 삭제' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '문서 삭제' }),
    );
    expect(await screen.findByText(/문서 삭제 결과를 확인 중/)).toBeVisible();
    expect(screen.getByRole('cell', { name: '최근 문서' })).toBeInTheDocument();
    expect(
      await screen.findByText('삭제된 것을 확인했습니다.', {}, { timeout: 6000 }),
    ).toBeVisible();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledExactlyOnceWith(remove.mock.calls[0]?.[0]);
    expect(screen.queryByRole('cell', { name: '최근 문서' })).not.toBeInTheDocument();
  });

  it.each(['failed', 'not_done'] as const)(
    'C26 %s 뒤에는 문서를 유지하고 직접 재시도할 수 있다',
    async (outcome) => {
      const records = [first, second];
      const user = start(detailPath, records);
      const keys: (string | null)[] = [];
      server.use(
        http.delete(`${api}/documents/${docId}`, ({ request }) => {
          keys.push(request.headers.get('Idempotency-Key'));
          if (keys.length === 1)
            return outcome === 'not_done'
              ? HttpResponse.error()
              : HttpResponse.json(
                  { error: { code: 'SERVER_ERROR', traceId: 'DOC-TEST' } },
                  { status: 500 },
                );
          records.shift();
          return new HttpResponse(null, { status: 204 });
        }),
        http.post(`${api}/requests/:id/check`, () => HttpResponse.json({ status: 'not_done' })),
      );
      async function confirm() {
        await user.click(await screen.findByRole('button', { name: '최근 문서 삭제' }));
        await user.click(
          within(await screen.findByRole('dialog')).getByRole('button', { name: '문서 삭제' }),
        );
      }
      await confirm();
      const failure = await screen.findByText(
        outcome === 'not_done'
          ? /확인해 보니 문서가 삭제되지 않았습니다/
          : /문서를 삭제하지 못했습니다/,
        {},
        { timeout: 6000 },
      );
      expect(failure.closest('[role="alert"]')).toHaveFocus();
      expect(screen.getByRole('cell', { name: first.name })).toBeVisible();
      expect(keys).toHaveLength(1);
      await confirm();
      expect(await screen.findByText('문서를 삭제했습니다.')).toBeVisible();
      expect(keys).toHaveLength(2);
      if (outcome === 'not_done') expect(keys[1]).not.toBe(keys[0]);
      else expect(keys[1]).toBe(keys[0]);
    },
  );

  it.each(['document', 'case'] as const)('C26의 TARGET_DELETED(%s)를 구분한다', async (target) => {
    const records = [first, second];
    const user = start(detailPath, records);
    server.use(
      http.delete(`${api}/documents/${docId}`, () => {
        records.shift();
        return missing(target);
      }),
    );
    await user.click(await screen.findByRole('button', { name: '최근 문서 삭제' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '문서 삭제' }),
    );
    if (target === 'case') {
      expect(await screen.findByText(/이 사건은 다른 직원이 삭제했습니다/)).toBeVisible();
      expect(screen.queryByRole('table', { name: '작성 문서 목록' })).not.toBeInTheDocument();
    } else {
      expect(await screen.findByText(/삭제된 문서입니다/)).toBeVisible();
      expect(screen.queryByRole('cell', { name: '최근 문서' })).not.toBeInTheDocument();
      expect(screen.getByRole('cell', { name: '이전 문서' })).toBeVisible();
    }
  });
});

describe('S-41 양식 묶음 선택', { timeout: 15000 }, () => {
  it('E01에서 고르는 이유를 표시하고, 고른 양식만 S-42로 넘긴다', async () => {
    const user = start(selectPath);
    const firstChoice = await screen.findByRole('checkbox', { name: /시험 양식/ });
    const next = screen.getByRole('button', { name: '값 확인으로' });
    expect(next).toBeDisabled();
    expect(next).toHaveAccessibleDescription('양식을 하나 이상 고르세요.');
    const secondChoice = screen.getByRole('checkbox', { name: /다른 양식/ });
    expect(secondChoice).toHaveAccessibleName(/2026\.11 개정/);
    await user.click(secondChoice);
    expect(next).toBeEnabled();
    await user.click(firstChoice);
    const summary = screen.getByRole('region', { name: '선택한 양식' });
    expect(within(summary).getByText('2개 양식')).toBeVisible();
    expect(within(summary).getByText('11쪽')).toBeVisible();
    expect(await findA11yViolations(document.body)).toEqual([]);
    await user.click(next);
    expect(
      await screen.findByText(JSON.stringify({ formIds: [formId, secondFormId] })),
    ).toBeVisible();
  });

  it('C15가 비어 있으면 안내하고 다음 단계로 갈 수 없다', async () => {
    start(selectPath, [], []);
    expect(await screen.findByText(/지금 사용할 수 있는 양식이 없습니다/)).toBeVisible();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '값 확인으로' })).not.toBeInTheDocument();
  });

  it('S-42의 FORM_UNAVAILABLE 복귀에서 C15를 다시 읽고 해당 양식만 제외한다', async () => {
    const user = start(selectPath);
    const list = vi.fn();
    server.use(
      http.get(`${api}/selectable-forms`, () => {
        list();
        return HttpResponse.json({ items: forms });
      }),
    );
    await user.click(await screen.findByRole('checkbox', { name: /시험 양식/ }));
    await user.click(screen.getByRole('checkbox', { name: /다른 양식/ }));
    await user.click(screen.getByRole('button', { name: '값 확인으로' }));
    await user.click(await screen.findByRole('link', { name: '양식 묶음 선택으로 돌아가기' }));
    expect(await screen.findByText(/지금 쓸 수 없는 양식/)).toBeVisible();
    expect(await screen.findByRole('checkbox', { name: /다른 양식/ })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /시험 양식/ })).not.toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: '값 확인으로' }));
    expect(await screen.findByText(JSON.stringify({ formIds: [secondFormId] }))).toBeVisible();
  });

  it('S-42 오류 안내를 본 뒤 취소하고 새로 시작하면 이전 선택이 따라오지 않는다', async () => {
    const user = start(selectPath);
    await user.click(await screen.findByRole('checkbox', { name: /시험 양식/ }));
    await user.click(screen.getByRole('button', { name: '값 확인으로' }));
    await user.click(await screen.findByRole('link', { name: '양식 묶음 선택으로 돌아가기' }));
    expect(await screen.findByText(/지금 쓸 수 없는 양식/)).toBeVisible();
    await user.click(screen.getByRole('link', { name: '취소' }));
    await user.click(await screen.findByRole('link', { name: '문서 만들기' }));
    expect(await screen.findByRole('checkbox', { name: /시험 양식/ })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: /다른 양식/ })).not.toBeChecked();
    expect(screen.queryByText(/지금 쓸 수 없는 양식/)).not.toBeInTheDocument();
  });
});

async function confirmDelete(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '최근 문서 삭제' }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '문서 삭제' }),
  );
}

async function returnToWindow() {
  try {
    act(() => {
      focusManager.setFocused(false);
      onlineManager.setOnline(false);
    });
    await act(() => {
      window.dispatchEvent(new Event('focus'));
      focusManager.setFocused(true);
      onlineManager.setOnline(true);
      return Promise.resolve();
    });
  } finally {
    act(() => focusManager.setFocused(undefined));
  }
}

function readFailed() {
  return HttpResponse.json(
    { error: { code: 'SERVER_ERROR', traceId: 'READ-TEST' } },
    { status: 500 },
  );
}

describe('S-40 보완 회귀', { timeout: 35000 }, () => {
  it.each([
    { via: '직접', outcome: 'case' },
    { via: '확인', outcome: 'case' },
    { via: '직접', outcome: 'document' },
    { via: '확인', outcome: 'document' },
    { via: '직접', outcome: 'failed' },
  ] as const)(
    'R2 $via 결과의 문서 삭제 응답 뒤 B11을 확인한다 ($outcome)',
    async ({ via, outcome }) => {
      const records = [first, second];
      const user = start(detailPath, records);
      const verifyHeader = vi.fn();
      let deleteStarted = false;
      let releaseHeader!: () => void;
      const headerPending = new Promise<void>((done) => {
        releaseHeader = done;
      });
      server.use(
        http.get(caseUrl, async ({ request }) => {
          if (!deleteStarted) return HttpResponse.json(caseHeader);
          verifyHeader(request.headers.get('X-Wccm-Auto-Check'));
          if (outcome === 'case') {
            await headerPending;
            return missing('case');
          }
          return outcome === 'failed' ? readFailed() : HttpResponse.json(caseHeader);
        }),
        http.delete(`${api}/documents/${docId}`, () => {
          deleteStarted = true;
          records.shift();
          return via === '확인' ? HttpResponse.error() : missing('document');
        }),
        http.post(`${api}/requests/:id/check`, () =>
          HttpResponse.json({
            status: 'done',
            resultStatus: 404,
            result: deletedError('document'),
          }),
        ),
      );
      await confirmDelete(user);
      if (outcome === 'case') {
        try {
          await waitFor(() => expect(verifyHeader).toHaveBeenCalledTimes(1), { timeout: 6500 });
          expect(screen.getByRole('cell', { name: first.name })).toBeVisible();
          expect(screen.queryByText('삭제된 문서입니다.')).not.toBeInTheDocument();
        } finally {
          releaseHeader();
        }
        const alert = (
          await screen.findByText(/이 사건은 다른 직원이 삭제했습니다/, {}, { timeout: 6500 })
        ).closest('[role="alert"]');
        expect(alert).toHaveFocus();
        expect(screen.queryByText('삭제된 문서입니다.')).not.toBeInTheDocument();
        expect(screen.queryByRole('table', { name: '작성 문서 목록' })).not.toBeInTheDocument();
      } else {
        const alert = (
          await screen.findByText('삭제된 문서입니다.', {}, { timeout: 6500 })
        ).closest('[role="alert"]');
        expect(alert).toHaveFocus();
        expect(screen.queryByRole('cell', { name: first.name })).not.toBeInTheDocument();
        expect(screen.getByRole('cell', { name: second.name })).toBeVisible();
      }
      expect(verifyHeader).toHaveBeenCalledExactlyOnceWith(null);
    },
  );

  it('R4 같은 문서의 인증 재시도는 닫은 인증 창을 새 요청 번호로 다시 연다', async () => {
    const user = start();
    const keys: (string | null)[] = [];
    server.use(
      http.delete(`${api}/documents/${docId}`, ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return HttpResponse.json(
          { error: { code: 'SETUP_REQUIRED', details: { step: 'verify_email' } } },
          { status: 403 },
        );
      }),
    );
    await confirmDelete(user);
    expect(await screen.findByRole('dialog', { name: '복구 이메일 등록' })).toBeVisible();
    expect(screen.queryByText(/문서를 삭제하지 못했습니다/)).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await confirmDelete(user);
    expect(await screen.findByRole('dialog', { name: '복구 이메일 등록' })).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatch(/^[\da-f-]{36}$/);
    expect(keys[1]).toMatch(/^[\da-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('R6 세 번 결과 확인에 실패하면 수동으로 같은 요청을 확인하고 마지막 행 뒤 제목에 초점을 둔다', async () => {
    const records = [first];
    const user = start(detailPath, records);
    const checkIds: string[] = [];
    let deleteKey: string | null = null;
    server.use(
      http.delete(`${api}/documents/${docId}`, ({ request }) => {
        deleteKey = request.headers.get('Idempotency-Key');
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:id/check`, ({ params }) => {
        checkIds.push(String(params['id']));
        if (checkIds.length < 4) return HttpResponse.error();
        records.shift();
        return HttpResponse.json({ status: 'done', resultStatus: 204 });
      }),
    );
    await confirmDelete(user);
    const recheck = await screen.findByRole('button', { name: '다시 확인' }, { timeout: 22000 });
    expect(screen.getByRole('cell', { name: first.name })).toBeVisible();
    expect(checkIds).toEqual([deleteKey, deleteKey, deleteKey]);
    await user.click(recheck);
    expect(await screen.findByText('삭제된 것을 확인했습니다.')).toBeVisible();
    expect(checkIds).toEqual([deleteKey, deleteKey, deleteKey, deleteKey]);
    expect(screen.getByRole('heading', { name: '작성 문서' })).toHaveFocus();
    expect(screen.getByText(/작성한 문서가 없습니다/)).toBeVisible();
  });

  it('R6 C20 읽기 실패를 복구하고 창 복귀와 재연결 때는 목록을 다시 읽지 않는다', async () => {
    const user = start();
    const list = vi.fn(() => HttpResponse.json({ items: [first] }));
    server.use(http.get(`${caseUrl}/documents`, () => readFailed()));
    expect(await screen.findByText(/작성 문서 목록을 불러오지 못했습니다/)).toBeVisible();
    server.use(http.get(`${caseUrl}/documents`, list));
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
    const remove = await screen.findByRole('button', { name: '최근 문서 삭제' });
    remove.focus();
    await returnToWindow();
    expect(remove).toHaveFocus();
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe('S-41 보완 회귀', { timeout: 15000 }, () => {
  it('R5 환자 상세에서 온 사건이 사라졌으면 환자 상세로 돌아갈 경로를 보여 준다', async () => {
    const user = start(valuesPath);
    const list = vi.fn(() => HttpResponse.json({ items: forms }));
    server.use(
      http.get(caseUrl, () => missing('case')),
      http.get(`${api}/selectable-forms`, list),
    );
    await user.click(await screen.findByRole('link', { name: '환자 상세에서 양식 선택' }));
    const alert = (await screen.findByText(/이 사건은 다른 직원이 삭제했습니다/)).closest(
      '[role="alert"]',
    );
    expect(alert).toHaveFocus();
    expect(screen.getByRole('link', { name: '환자 상세로' })).toHaveAttribute(
      'href',
      `/patients/${patientId}`,
    );
    expect(screen.getByRole('link', { name: '목록으로 돌아가기' })).toHaveAttribute(
      'href',
      `/patients/${patientId}`,
    );
    expect(list).not.toHaveBeenCalled();
  });

  it('R6 C15 읽기 실패에서 다시 불러오면 양식을 선택할 수 있다', async () => {
    const user = start(selectPath);
    server.use(http.get(`${api}/selectable-forms`, () => readFailed()));
    expect(await screen.findByText(/양식 목록을 불러오지 못했습니다/)).toBeVisible();
    server.use(http.get(`${api}/selectable-forms`, () => HttpResponse.json({ items: forms })));
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
    await user.click(await screen.findByRole('checkbox', { name: /시험 양식/ }));
    expect(screen.getByRole('button', { name: '값 확인으로' })).toBeEnabled();
  });

  it('R3 선택한 양식이 모두 제외되면 경고에 초점을 두고 창을 오가도 남은 목록과 초점을 지킨다', async () => {
    const user = start(valuesPath);
    const list = vi.fn(() => HttpResponse.json({ items: forms }));
    const header = vi.fn(() => HttpResponse.json(caseHeader));
    server.use(http.get(caseUrl, header), http.get(`${api}/selectable-forms`, list));
    await user.click(await screen.findByRole('link', { name: '모든 선택 제외 복귀' }));
    const notice = (await screen.findByText(/지금 쓸 수 없는 양식 1개/)).closest('[role="status"]');
    const checkbox = await screen.findByRole('checkbox', { name: /다른 양식/ });
    expect(notice).toHaveFocus();
    expect(screen.queryByRole('checkbox', { name: /시험 양식/ })).not.toBeInTheDocument();
    expect(checkbox).not.toBeChecked();
    expect(screen.getByRole('button', { name: '값 확인으로' })).toBeDisabled();
    await user.click(checkbox);
    expect(checkbox).toHaveFocus();
    await returnToWindow();
    expect(checkbox).toHaveFocus();
    expect(checkbox).toBeChecked();
    expect(screen.getByRole('button', { name: '값 확인으로' })).toBeEnabled();
    expect(list).toHaveBeenCalledTimes(1);
    expect(header).toHaveBeenCalledTimes(1);
  });

  it('R6 표시할 양식까지 전부 제외되면 빈 목록과 사용 불가 안내를 표시한다', async () => {
    const selected = forms[0];
    if (!selected) throw new Error('시험 양식이 필요합니다.');
    const user = start(valuesPath, [], [selected]);
    await user.click(await screen.findByRole('link', { name: '모든 선택 제외 복귀' }));
    const notice = (await screen.findByText(/지금 쓸 수 없는 양식 1개/)).closest('[role="status"]');
    expect(await screen.findByText(/지금 사용할 수 있는 양식이 없습니다/)).toBeVisible();
    expect(notice).toHaveFocus();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '값 확인으로' })).not.toBeInTheDocument();
  });
});
