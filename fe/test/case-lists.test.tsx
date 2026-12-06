// S-30 B1·B2·B22 / S-10 B23. IA, FS-03-02~04, B04·B05 및 두 시안의 동작.
import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import type { paths } from '@wccm/shared';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';

type Search = paths['/api/v1/cases/search']['post']['requestBody']['content']['application/json'];
const API = 'http://wccm.test/api/v1';
const staff = {
  id: '00000000-0000-4000-8000-000000000010',
  loginName: '박지현',
  baseName: '박지현',
  role: 'staff',
  status: 'active',
  setupStep: null,
  recoveryEmail: null,
  recoveryNotice: null,
};
const assignee = {
  id: '00000000-0000-4000-8000-000000000011',
  name: '한도윤',
  suspended: true,
};
const patient = { id: '10000000-0000-4000-8000-000000000001', name: '김민수' };
const base = {
  patient,
  assignee,
  status: 'in_progress',
  createdDate: '2026-09-20',
  lastChangedDate: '2026-10-12',
  progress: { doneCount: 1, nextStage: 'planned_documents' },
  stagesDone: [false, true, false, false, false, false, false, false, false, false],
  diagnoses: [
    { major: 'injury', sub: 'neck', text: '목 염좌', matched: true },
    { major: null, sub: null, text: '허리 통증', matched: false },
  ],
};
const rows = Array.from({ length: 23 }, (_, index) => ({
  ...base,
  id: '20000000-0000-4000-8000-' + String(index + 1).padStart(12, '0'),
  name: '시험 사건 ' + (index + 1),
}));
const defaults: Search = {
  patientName: '',
  diagnosisText: '',
  category: null,
  assignee: 'all',
  status: 'all',
  sort: 'created_desc',
  page: 1,
};
const pageOf = <T,>(items: T[], page: number) => ({
  items: items.slice((page - 1) * 20, page * 20),
  page,
  pageSize: 20,
  total: items.length,
});

function start(path: string) {
  server.use(
    http.get(API + '/setup', () => HttpResponse.json({ installed: true })),
    http.get(API + '/me', () => HttpResponse.json(staff)),
    http.get(API + '/staff-directory', () =>
      HttpResponse.json({
        items: [{ id: staff.id, name: staff.loginName, suspended: false }, assignee],
      }),
    ),
    http.get(API + '/diagnosis-categories', () =>
      HttpResponse.json({
        majors: [
          { code: 'injury', label: '사고로 인한 부상', subs: [{ code: 'neck', label: '목' }] },
        ],
      }),
    ),
    // 상세의 기존 목록 링크로 실제 회귀 경로를 확인합니다.
    http.get(API + '/cases/:id', ({ params }) =>
      HttpResponse.json({ ...rows.find((row) => row.id === params['id']), canManage: false }),
    ),
    http.get(API + '/cases/:id/basic', () =>
      HttpResponse.json({
        name: '시험 사건',
        diagnoses: [],
        version: 1,
        savedByName: staff.loginName,
        savedAt: '2026-10-12T12:00:00+09:00',
      }),
    ),
  );
  const runtime = new AppRuntime(createQueryClient());
  return {
    user: userEvent.setup(),
    runtime,
    ...render(<App initialPath={path} runtime={runtime} />),
  };
}

function mockSearch() {
  const requests: Search[] = [];
  server.use(
    http.post(API + '/cases/search', async ({ request }) => {
      const body = (await request.json()) as Search;
      requests.push(body);
      return HttpResponse.json(pageOf(rows, body.page));
    }),
  );
  return requests;
}

function mockMine(
  items: Array<
    Omit<(typeof rows)[number], 'progress'> & {
      progress: { doneCount: number; nextStage: string | null };
    }
  > = rows,
  assignedTotal = items.length,
) {
  const requests: string[] = [];
  server.use(
    http.get(API + '/me/cases', ({ request }) => {
      const query = new URL(request.url).searchParams;
      requests.push(query.toString());
      return HttpResponse.json({
        ...pageOf(items, Number(query.get('page') ?? 1)),
        assignedTotal,
      });
    }),
  );
  return requests;
}

async function returnFromDetail(user: ReturnType<typeof userEvent.setup>, label: string) {
  const crumbs = await screen.findByRole('navigation', { name: '이동 경로' });
  await user.click(within(crumbs).getByRole('link', { name: label }));
}

describe('S-30 사건 검색', () => {
  it('[B04·B05] 처음 전체 목록과 20건, 다음 페이지를 표시한다', async () => {
    const requests = mockSearch();
    const { user, container } = start('/cases');
    expect(await screen.findByLabelText('환자 이름')).toHaveFocus();
    await screen.findByRole('heading', { name: '전체 사건 23건' });
    expect(requests).toEqual([defaults]);
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(21);
    await user.click(screen.getByRole('button', { name: /다음/ }));
    await screen.findByRole('link', { name: '시험 사건 21' });
    expect(requests.at(-1)).toEqual({ ...defaults, page: 2 });
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
    expect(await findA11yViolations(container)).toEqual([]);
  }, 10_000);
  it('[B04] 조건 초기화 한 번으로 전체 첫 페이지를 다시 불러온다', async () => {
    const requests = mockSearch();
    const { user } = start('/cases');
    await screen.findByRole('heading', { name: '전체 사건 23건' });
    await user.type(screen.getByLabelText('환자 이름'), '김민');
    await user.click(screen.getByRole('button', { name: '검색' }));
    await screen.findByRole('heading', { name: '검색 결과 23건' });
    await user.click(screen.getByRole('button', { name: '조건 초기화' }));
    await screen.findByRole('heading', { name: '전체 사건 23건' });
    expect(requests.at(-1)).toEqual(defaults);
    expect(screen.getByLabelText('환자 이름')).toHaveValue('');
  });
  it('B1·B2 조건을 검색 전에는 적용하지 않고 Enter로 함께 적용한다', async () => {
    const requests = mockSearch();
    const { user } = start('/cases');
    await screen.findByRole('heading', { name: '전체 사건 23건' });
    await user.type(screen.getByLabelText('환자 이름'), '김 민');
    await user.type(screen.getByLabelText('병명·부위'), '목염좌');
    const category = screen.getByRole('combobox', { name: '분류' });
    const assigneeField = screen.getByRole('combobox', { name: '담당자' });
    const status = screen.getByRole('combobox', { name: '상태' });
    const sort = screen.getByRole('combobox', { name: '정렬' });
    await user.selectOptions(
      category,
      await within(category).findByRole('option', { name: '사고로 인한 부상 › 목' }),
    );
    await user.selectOptions(
      assigneeField,
      await within(assigneeField).findByRole('option', { name: '한도윤 (사용 중지)' }),
    );
    await user.selectOptions(status, within(status).getByRole('option', { name: '진행 중' }));
    await user.selectOptions(sort, within(sort).getByRole('option', { name: '환자 이름순' }));
    expect(requests).toEqual([defaults]);
    expect(screen.getByText('반영 전')).toBeVisible();
    await user.type(screen.getByRole('textbox', { name: '병명·부위' }), '{Enter}');
    await screen.findByRole('heading', { name: '검색 결과 23건' });
    expect(requests.at(-1)).toEqual({
      patientName: '김 민',
      diagnosisText: '목염좌',
      category: { major: 'injury', sub: 'neck' },
      assignee: assignee.id,
      status: 'in_progress',
      sort: 'patient_name',
      page: 1,
    });
    const row = screen.getByRole('link', { name: '시험 사건 1' }).closest('[role=row]')!;
    expect(within(row as HTMLElement).getByText('목 염좌', { selector: 'mark' })).toBeVisible();
    await user.click(within(row as HTMLElement).getByText('외 1개 보기'));
    expect(within(row as HTMLElement).getByText('허리 통증')).toBeVisible();
    expect(screen.queryByText('반영 전')).toBeNull();
  }, 15_000);
  it('FS-03-03 복귀 때 마지막 실행 조건과 페이지를 다시 읽고 연 행에 초점을 둔다', async () => {
    const requests = mockSearch();
    const { user } = start('/cases');
    await screen.findByRole('heading', { name: '전체 사건 23건' });
    await user.type(screen.getByLabelText('환자 이름'), '김민');
    await user.click(screen.getByRole('button', { name: '검색' }));
    await screen.findByRole('heading', { name: '검색 결과 23건' });
    await user.click(screen.getByRole('button', { name: /다음/ }));
    await screen.findByRole('link', { name: '시험 사건 22' });
    await user.type(screen.getByLabelText('환자 이름'), '미반영');
    await user.click(screen.getByRole('link', { name: '시험 사건 22' }));
    await returnFromDetail(user, '사건 검색');
    const row = await screen.findByRole('link', { name: '시험 사건 22, 방금 연 사건' });
    expect(row).toHaveFocus();
    expect(screen.getByLabelText('환자 이름')).toHaveValue('김민');
    expect(requests.slice(-2)).toEqual(
      Array(2).fill({ ...defaults, patientName: '김민', page: 2 }),
    );
    await user.click(
      within(screen.getByRole('navigation', { name: '상단 메뉴' })).getByRole('link', {
        name: '사건 검색',
      }),
    );
    await screen.findByRole('heading', { name: '전체 사건 23건' });
    expect(screen.getByLabelText('환자 이름')).toHaveValue('');
    expect(requests.at(-1)).toEqual(defaults);
  }, 10_000);

  it('[B04] 재검색 중 이전 행을 막고, 빈 결과의 초기화는 한 번에 전체를 읽는다', async () => {
    const requests: Search[] = [];
    let finishSearch: () => void = () => {};
    const waitForSearch = new Promise<void>((resolve) => {
      finishSearch = resolve;
    });
    server.use(
      http.post(API + '/cases/search', async ({ request }) => {
        const input = (await request.json()) as Search;
        requests.push(input);
        if (input.patientName) {
          await waitForSearch;
          return HttpResponse.json(pageOf([], 1));
        }
        return HttpResponse.json(pageOf(rows, input.page));
      }),
    );
    const { user } = start('/cases');
    await screen.findByRole('heading', { name: '전체 사건 23건' });
    await user.click(screen.getByRole('button', { name: /다음/ }));
    await screen.findByRole('link', { name: '시험 사건 21' });
    await user.type(screen.getByRole('textbox', { name: '환자 이름' }), '없는 환자');
    await user.click(screen.getByRole('button', { name: '검색' }));
    try {
      expect(await screen.findByText('검색 중입니다… 아래는 이전 결과입니다.')).toBeVisible();
      const link = screen.getByRole('link', { name: '시험 사건 21' });
      expect(link).toHaveAttribute('aria-disabled', 'true');
      await user.click(link);
      expect(screen.queryByRole('navigation', { name: '이동 경로' })).toBeNull();
    } finally {
      finishSearch();
    }
    expect(await screen.findByText('조건에 맞는 사건이 없습니다')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '조건 초기화' }));
    await screen.findByRole('heading', { name: '전체 사건 23건' });
    expect(requests).toEqual([
      defaults,
      { ...defaults, page: 2 },
      { ...defaults, patientName: '없는 환자' },
      defaults,
    ]);
  });
  it('빈 결과와 서버 오류를 구분하고 실패한 요청을 다시 보낸다', async () => {
    let calls = 0;
    server.use(
      http.post(API + '/cases/search', () => {
        calls++;
        if (calls === 1)
          return HttpResponse.json(
            {
              error: { code: 'SERVER_ERROR', message: '내부 원문', traceId: 'S-시험' },
            },
            { status: 500 },
          );
        return HttpResponse.json(pageOf([], 1));
      }),
    );
    const { user } = start('/cases');
    expect(await screen.findByText(/문의 번호: S-시험/)).toBeVisible();
    expect(screen.queryByText(/내부 원문/)).toBeNull();
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText('조건에 맞는 사건이 없습니다')).toBeVisible();
    expect(calls).toBe(2);
  });
});

describe('S-10 내 담당 사건', () => {
  it('B23 진행 중 기본값, 표시 열과 10개 구간, 정렬과 상세 복귀를 확인한다', async () => {
    const requests = mockMine();
    const { user, container } = start('/me');
    await screen.findByRole('link', { name: '시험 사건 1' });
    expect(requests[0]).toBe('status=in_progress&sort=created_desc&page=1');
    const row = screen
      .getByRole('link', { name: '시험 사건 1' })
      .closest('[role=row]') as HTMLElement;
    expect(within(row).getByText('서류 발급', { exact: true })).toBeVisible();
    expect(within(row).getByText('2026-10-12')).toBeVisible();
    expect(within(row).getByText('소견서 발급 완료')).toBeInTheDocument();
    expect(within(row).getAllByRole('cell')).toHaveLength(15);
    await user.click(screen.getByRole('button', { name: '전체' }));
    await user.selectOptions(screen.getByLabelText('정렬'), 'last_changed_desc');
    await waitFor(() => expect(requests.at(-1)).toBe('status=all&sort=last_changed_desc&page=1'));
    await screen.findByRole('link', { name: '시험 사건 1' });
    await user.click(screen.getByRole('button', { name: /다음/ }));
    await user.click(await screen.findByRole('link', { name: '시험 사건 22' }));
    await returnFromDetail(user, '마이페이지');
    expect(await screen.findByRole('link', { name: '시험 사건 22' })).toHaveFocus();
    expect(screen.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('정렬')).toHaveValue('last_changed_desc');
    expect(requests.slice(-2)).toEqual(Array(2).fill('status=all&sort=last_changed_desc&page=2'));
    expect(await findA11yViolations(container)).toEqual([]);
  });
  it('완료 사건은 완료 칩만 표시하고 빈 사건 이름은 등록일로 표시한다', async () => {
    mockMine([{ ...rows[0]!, name: '', status: 'completed' }]);
    start('/me');
    const link = await screen.findByRole('link', { name: '이름 없는 사건 · 2026-09-20' });
    const row = link.closest('[role=row]') as HTMLElement;
    const next = within(row).getAllByRole('cell')[2];
    expect(next).toHaveTextContent(/^완료$/);
  });
  it('필터의 빈 결과와 배정된 사건이 없는 상태를 구분한다', async () => {
    mockMine([], 2);
    const { user } = start('/me');
    expect(await screen.findByText('진행 중인 담당 사건이 없습니다.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '완료 보기' }));
    expect(await screen.findByText('완료된 담당 사건이 없습니다.')).toBeVisible();
    mockMine([], 0);
    await user.click(screen.getByRole('button', { name: '전체 보기' }));
    expect(await screen.findByText(/지금 담당 중인 사건이 없습니다/)).toBeVisible();
  });
});

const listPaths = [
  { path: '/cases', crumbs: '사건 검색', queryKey: 'case-search', title: '전체 사건 23건' },
  { path: '/me', crumbs: '마이페이지', queryKey: 'my-cases', title: '내 담당 사건' },
] as const;

const failedRead = (traceId: string) =>
  HttpResponse.json(
    { error: { code: 'SERVER_ERROR', message: '표시하지 않는 내부 응답', traceId } },
    { status: 500 },
  );

describe('사건 목록 독립 검토 회귀', () => {
  it.each(listPaths)(
    '$path 창 복귀와 연결 복구만으로 다시 읽지 않는다',
    async ({ path, queryKey }) => {
      mockSearch();
      mockMine();
      const { runtime } = start(path);
      await screen.findByRole('link', { name: '시험 사건 1' });
      if (path === '/cases') await screen.findByRole('option', { name: '한도윤 (사용 중지)' });
      const keys = path === '/cases' ? [queryKey, 'case-staff-directory'] : [queryKey];
      const saved = keys.map(
        (key) => runtime.queryClient.getQueryCache().findAll({ queryKey: [key] })[0]!,
      );
      const recorded = saved.map((query) => query.state.dataUpdateCount);
      try {
        act(() => {
          focusManager.setFocused(false);
          onlineManager.setOnline(false);
        });
        await act(() => Promise.resolve(focusManager.setFocused(true)));
        await act(() => Promise.resolve(onlineManager.setOnline(true)));
        expect(saved.map((query) => query.state.fetchStatus)).toEqual(keys.map(() => 'idle'));
        expect(saved.map((query) => query.state.dataUpdateCount)).toEqual(recorded);
      } finally {
        act(() => {
          focusManager.setFocused(undefined);
          onlineManager.setOnline(true);
        });
      }
    },
  );

  for (const { path, queryKey } of listPaths) {
    it.each([false, true])(
      `${path} 재조회 실패 시 이전 결과와 겹치지 않고 재시도 성공 뒤 제목에 초점을 둔다 (빈 목록 %s)`,
      async (empty) => {
        let fail = false;
        const initialResult = empty ? [] : rows;
        const read = () =>
          fail
            ? failedRead('재조회-실패')
            : HttpResponse.json({
                ...pageOf(initialResult, 1),
                assignedTotal: initialResult.length,
              });
        server.use(http.post(API + '/cases/search', read), http.get(API + '/me/cases', read));
        const { runtime, user } = start(path);
        const title = path === '/cases' ? `전체 사건 ${initialResult.length}건` : '내 담당 사건';
        if (empty) {
          await screen.findByText(
            path === '/cases' ? '조건에 맞는 사건이 없습니다' : /지금 담당 중인 사건이 없습니다/,
          );
        } else {
          await screen.findByRole('table');
        }
        fail = true;
        await act(async () => runtime.queryClient.invalidateQueries({ queryKey: [queryKey] }));
        const error = await screen.findByRole('alert');
        expect(error).toHaveTextContent('문의 번호: 재조회-실패');
        expect(error).not.toHaveTextContent('표시하지 않는 내부 응답');
        expect(screen.queryByRole('table')).toBeNull();
        expect(
          screen.queryByText(/조건에 맞는 사건이 없습니다|지금 담당 중인 사건이 없습니다/),
        ).toBeNull();
        fail = false;
        await user.click(within(error).getByRole('button', { name: '다시 불러오기' }));
        await waitFor(() => expect(screen.getByRole('heading', { name: title })).toHaveFocus());
        expect(screen.queryByRole('alert')).toBeNull();
      },
    );
  }

  it('S-30 환자 이름순의 정렬 상태를 환자 이름 열에서 알린다', async () => {
    mockSearch();
    const { user } = start('/cases');
    await screen.findByRole('table');
    await user.selectOptions(screen.getByLabelText('정렬'), 'patient_name');
    await user.click(screen.getByRole('button', { name: '검색' }));
    const table = await screen.findByRole('table', { name: /환자 이름순/ });
    expect(within(table).getByRole('columnheader', { name: '환자 이름' })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    expect(within(table).getByRole('columnheader', { name: '등록일' })).not.toHaveAttribute(
      'aria-sort',
    );
  });

  it('S-30 B1·B2 오류를 조건 영역의 오류 안내에 표시하고 두 요청을 다시 보낸다', async () => {
    mockSearch();
    const { user } = start('/cases');
    let staffReads = 0;
    let categoryReads = 0;
    server.use(
      http.get(API + '/staff-directory', () =>
        ++staffReads === 1 ? failedRead('B1-시험') : HttpResponse.json({ items: [assignee] }),
      ),
      http.get(API + '/diagnosis-categories', () =>
        ++categoryReads === 1
          ? failedRead('B2-시험')
          : HttpResponse.json({
              majors: [{ code: 'injury', label: '사고로 인한 부상', subs: [] }],
            }),
      ),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveClass('notice-error');
    expect(alert).toHaveTextContent('문의 번호: B1-시험');
    expect(await screen.findByRole('table')).toBeVisible();
    await user.click(within(alert).getByRole('button', { name: '다시 불러오기' }));
    await screen.findByRole('option', { name: '한도윤 (사용 중지)' });
    await screen.findByRole('option', { name: '사고로 인한 부상' });
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: '전체 사건 23건' })).toHaveFocus(),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    expect([staffReads, categoryReads]).toEqual([2, 2]);
  });

  it.each([
    ['환자 이름', '김'.repeat(101), '환자 이름을 100자 이내로 입력하세요.'],
    ['병명·부위', '병'.repeat(51), '병명·부위를 50자 이내로 입력하세요.'],
    ['환자 이름', '김\u0001민', '줄바꿈이나 제어 문자는 입력할 수 없습니다.'],
  ])('S-30 %s 입력 오류는 요청 없이 해당 칸에 알린다', async (field, value, message) => {
    const requests = mockSearch();
    const { user } = start('/cases');
    await screen.findByRole('table');
    const input = screen.getByRole('textbox', { name: field });
    fireEvent.change(input, { target: { value } });
    await user.click(screen.getByRole('button', { name: '검색' }));
    expect(input).toHaveFocus();
    expect(input).toHaveAccessibleDescription(message);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(requests).toEqual([defaults]);
  });

  it.each(listPaths)(
    '$path 복귀 페이지가 사라지면 마지막 페이지와 대체 초점을 복구한다',
    async ({ path, crumbs }) => {
      const pages: number[] = [];
      let current = rows;
      const read = (page: number) => {
        pages.push(page);
        return HttpResponse.json({ ...pageOf(current, page), assignedTotal: current.length });
      };
      server.use(
        http.post(API + '/cases/search', async ({ request }) =>
          read(((await request.json()) as Search).page),
        ),
        http.get(API + '/me/cases', ({ request }) =>
          read(Number(new URL(request.url).searchParams.get('page'))),
        ),
      );
      const { user } = start(path);
      await screen.findByRole('table');
      await user.click(screen.getByRole('button', { name: /다음/ }));
      await user.click(await screen.findByRole('link', { name: '시험 사건 22' }));
      current = rows.slice(0, 10);
      await returnFromDetail(user, crumbs);
      await screen.findByRole('link', { name: '시험 사건 10' });
      expect(pages).toEqual([1, 2, 2, 1]);
      expect(screen.queryByRole('link', { name: /시험 사건 22/ })).toBeNull();
      expect(
        path === '/cases'
          ? screen.getByRole('textbox', { name: '환자 이름' })
          : screen.getByRole('heading', { name: '내 담당 사건' }),
      ).toHaveFocus();
    },
  );

  it.each(listPaths)(
    'FR-TE-14 $path 브라우저 저장소에 값을 남기지 않고 로그아웃 정리 뒤 복귀 조건을 지운다',
    async ({ path, crumbs, title }) => {
      const search = mockSearch();
      const mine = mockMine();
      const { user, runtime } = start(path);
      await screen.findByRole('heading', { name: title });
      await screen.findByRole('table');
      if (path === '/cases') {
        await user.type(screen.getByRole('textbox', { name: '환자 이름' }), '메모리 전용 이름');
        await user.type(screen.getByRole('textbox', { name: '병명·부위' }), '메모리 전용 병명');
        await user.click(screen.getByRole('button', { name: '검색' }));
        await screen.findByRole('heading', { name: '검색 결과 23건' });
      } else {
        await user.click(screen.getByRole('button', { name: '전체' }));
        await user.selectOptions(screen.getByLabelText('정렬'), 'last_changed_desc');
        await waitFor(() => expect(mine.at(-1)).toBe('status=all&sort=last_changed_desc&page=1'));
      }
      await screen.findByRole('table');
      await user.click(screen.getByRole('button', { name: /다음/ }));
      await user.click(await screen.findByRole('link', { name: '시험 사건 22' }));
      for (const storage of [localStorage, sessionStorage]) {
        const values = JSON.stringify({ ...storage });
        for (const sensitive of [
          '메모리 전용 이름',
          '메모리 전용 병명',
          '김민수',
          '시험 사건 22',
          rows[21]!.id,
        ]) {
          expect(values).not.toContain(sensitive);
        }
      }
      act(() => runtime.clearPrivateState());
      await returnFromDetail(user, crumbs);
      await screen.findByRole('link', { name: '시험 사건 1' });
      expect(screen.queryByRole('link', { name: /방금 연 사건/ })).toBeNull();
      if (path === '/cases') {
        expect(search.at(-1)).toEqual(defaults);
        expect(screen.getByRole('textbox', { name: '환자 이름' })).toHaveValue('');
        expect(screen.getByRole('textbox', { name: '병명·부위' })).toHaveValue('');
      } else {
        expect(mine.at(-1)).toBe('status=in_progress&sort=created_desc&page=1');
        expect(screen.getByRole('button', { name: '진행 중' })).toHaveAttribute(
          'aria-pressed',
          'true',
        );
        expect(screen.getByLabelText('정렬')).toHaveValue('created_desc');
      }
    },
    10_000,
  );

  it('S-10 모두 완료를 표시하고 상단 마이페이지 메뉴로 다시 열면 기본 조건으로 읽는다', async () => {
    const requests = mockMine([
      {
        ...rows[0]!,
        progress: { doneCount: 10, nextStage: null },
        stagesDone: Array<boolean>(10).fill(true),
      },
    ]);
    const { user } = start('/me');
    expect(await screen.findByText('모두 완료')).toBeVisible();
    expect(screen.getByText('완료 처리 전')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '전체' }));
    await user.selectOptions(screen.getByLabelText('정렬'), 'last_changed_desc');
    await waitFor(() => expect(requests.at(-1)).toBe('status=all&sort=last_changed_desc&page=1'));
    await user.click(
      within(screen.getByRole('navigation', { name: '상단 메뉴' })).getByRole('link', {
        name: '마이페이지',
      }),
    );
    await screen.findByText('모두 완료');
    expect(requests.at(-1)).toBe('status=in_progress&sort=created_desc&page=1');
    expect(screen.getByLabelText('정렬')).toHaveValue('created_desc');
  });
});
