// S-20 환자 찾기(B3)와 S-21 환자 상세(B6) 화면 시험(FR-TE-01 시험 먼저).
// 근거: IA S-20·S-21, FS-01-03, FS-03-01, API B3·B6, S20·S21 시안, 시나리오 B01~B03, F03·F04.
import { StrictMode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { ApiError } from '../src/api/client';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

const API = 'http://wccm.test/api/v1';

const staffAccount = {
  id: '00000000-0000-4000-8000-000000000010',
  loginName: '박지현',
  baseName: '박지현',
  role: 'staff' as const,
  status: 'active' as const,
  setupStep: null,
  recoveryEmail: null,
  recoveryNotice: null,
};

interface SearchItemFixture {
  id: string;
  name: string;
  phone: string;
  rrnMasked: string;
  inProgressCaseCount: number;
  latestCaseDate: string | null;
}

const p1: SearchItemFixture = {
  id: '10000000-0000-4000-8000-000000000001',
  name: '김민수',
  phone: '+821027415583',
  rrnMasked: '850312-1******',
  inProgressCaseCount: 2,
  latestCaseDate: '2026-09-03',
};

const p2: SearchItemFixture = {
  id: '10000000-0000-4000-8000-000000000002',
  name: '김민수',
  phone: '+821090381162',
  rrnMasked: '920705-1******',
  inProgressCaseCount: 0,
  latestCaseDate: null,
};

const p3: SearchItemFixture = {
  id: '10000000-0000-4000-8000-000000000003',
  name: '남궁 민수',
  phone: '+82234710098',
  rrnMasked: '681130-1******',
  inProgressCaseCount: 1,
  latestCaseDate: '2026-06-22',
};

const pIntl: SearchItemFixture = {
  id: '10000000-0000-4000-8000-000000000004',
  name: '김해외',
  phone: '+12025550123',
  rrnMasked: '900101-5******',
  inProgressCaseCount: 0,
  latestCaseDate: null,
};

function start(path = '/patients', strict = false) {
  server.use(
    http.get(`${API}/setup`, () => HttpResponse.json({ installed: true })),
    http.get(`${API}/me`, () => HttpResponse.json(staffAccount)),
    http.get(`${API}/patients/:patientId/cases`, () => HttpResponse.json({ items: [] })),
  );
  const runtime = new AppRuntime(createQueryClient());
  const ui = <App initialPath={path} runtime={runtime} />;
  return {
    runtime,
    user: userEvent.setup(),
    ...render(strict ? <StrictMode>{ui}</StrictMode> : ui),
  };
}

function fail(code: string, details = {}, status = 400, traceId = 'trace-patient-1') {
  return HttpResponse.json({ error: { code, message: '서버 원문', traceId, details } }, { status });
}

describe('S-20 환자 찾기 (B3)', () => {
  it('처음 들어오면 검색 전 상태와 입력 칸 초점, 새 환자 등록 링크를 보인다(I-4)', async () => {
    const { container } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    expect(input).toHaveFocus();
    expect(
      screen.getByText('환자 이름, 연락처 뒤 4자리, 생년월일 6자리로 찾으세요.'),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: '+ 새 환자 등록' })).toHaveAttribute(
      'href',
      '/patients/new',
    );
    expect(await findA11yViolations(container)).toEqual([]);
  });

  it('[B02] 빈 검색어나 공백만으로는 검색하지 않고 안내한다. 고치면 오류가 지워진다', async () => {
    let calls = 0;
    server.use(
      http.post(`${API}/patients/search`, () => {
        calls++;
        return HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 20, matchKind: 'name' });
      }),
    );
    const { user } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.click(screen.getByRole('button', { name: '검색' }));
    const err = '검색할 이름을 입력하세요. 연락처 뒤 4자리나 생년월일 6자리도 됩니다.';
    expect(await screen.findByText(err)).toBeVisible();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(calls).toBe(0);

    await user.type(input, '   ');
    await user.keyboard('{Enter}');
    expect(screen.getByText(err)).toBeVisible();
    expect(calls).toBe(0);

    await user.type(input, '민');
    expect(screen.queryByText(err)).toBeNull();
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
  });

  it.each(['12345', '1234567', '12-345'])(
    '4자리·6자리가 아닌 숫자 입력(%s)은 검색하지 않고 안내한다(FS-03-01)',
    async (value) => {
      let calls = 0;
      server.use(
        http.post(`${API}/patients/search`, () => {
          calls++;
          return HttpResponse.json({
            items: [],
            total: 0,
            page: 1,
            pageSize: 20,
            matchKind: 'name',
          });
        }),
      );
      const { user } = start('/patients');
      const input = await screen.findByLabelText('이름·연락처·생년월일');
      await user.type(input, value);
      await user.click(screen.getByRole('button', { name: '검색' }));
      expect(
        await screen.findByText('숫자는 연락처 뒤 4자리나 생년월일 6자리로 찾습니다.'),
      ).toBeVisible();
      expect(calls).toBe(0);
    },
  );

  it('[B01][B03] 이름 부분·띄어쓰기 무시·동명이인 결과를 표로 보이고 일치 글자를 강조한다', async () => {
    let seenHeaders: Headers | undefined;
    let sentBody: unknown;
    server.use(
      http.post(`${API}/patients/search`, async ({ request }) => {
        seenHeaders = request.headers;
        sentBody = await request.json();
        return HttpResponse.json({
          items: [p1, p2, p3],
          total: 3,
          page: 1,
          pageSize: 20,
          matchKind: 'name',
        });
      }),
    );
    const { user, container } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.type(input, ' 남궁민수 ');
    await user.click(screen.getByRole('button', { name: '검색' }));

    expect(await screen.findByRole('heading', { name: '"남궁민수" 검색 결과 3명' })).toBeVisible();
    expect(sentBody).toEqual({ query: '남궁민수', page: 1 });
    // FR-SV-08: B3에는 요청 번호를 붙이지 않습니다.
    expect(seenHeaders?.get('Idempotency-Key')).toBeNull();

    const rows = screen.getAllByRole('row');
    // 머리 줄 + 결과 3행
    expect(rows).toHaveLength(4);
    expect(within(rows[1]!).getByText('010-2741-5583')).toBeVisible();
    expect(within(rows[1]!).getByText('2건')).toBeVisible();
    expect(within(rows[1]!).getByText('2026-09-03')).toBeVisible();
    expect(within(rows[2]!).getByText('없음')).toBeVisible();
    expect(within(rows[2]!).getByText('사건 없음')).toBeVisible();
    expect(within(rows[3]!).getByText('02-3471-0098')).toBeVisible();
    // 띄어쓰기를 무시한 강조(<mark class="hit">)
    const thirdNameLink = within(rows[3]!).getByRole('link');
    expect(thirdNameLink.querySelector('mark.hit')).toHaveTextContent('남궁 민수');
    expect(await findA11yViolations(container)).toEqual([]);
  });

  it('다른 나라 연락처는 국제 형식으로 보이고 뒤 4자리 강조가 동작한다(R5)', async () => {
    server.use(
      http.post(`${API}/patients/search`, () =>
        HttpResponse.json({
          items: [pIntl],
          total: 1,
          page: 1,
          pageSize: 20,
          matchKind: 'phone_last4',
        }),
      ),
    );
    const { user } = start('/patients');
    await user.type(await screen.findByLabelText('이름·연락처·생년월일'), '0123');
    await user.click(screen.getByRole('button', { name: '검색' }));

    const row = (await screen.findAllByRole('row'))[1]!;
    expect(row).toHaveTextContent('+1 202-555-0123');
    expect(row.querySelector('mark.hit')).toHaveTextContent('0123');
  });

  it('연락처 뒤 4자리와 생년월일 6자리 검색 결과를 강조한다', async () => {
    server.use(
      http.post(`${API}/patients/search`, async ({ request }) => {
        const body = (await request.json()) as { query: string };
        if (body.query === '5583') {
          return HttpResponse.json({
            items: [p1],
            total: 1,
            page: 1,
            pageSize: 20,
            matchKind: 'phone_last4',
          });
        }
        return HttpResponse.json({
          items: [p1],
          total: 1,
          page: 1,
          pageSize: 20,
          matchKind: 'birth6',
        });
      }),
    );
    const { user } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.type(input, '5583');
    await user.click(screen.getByRole('button', { name: '검색' }));

    let row = (await screen.findAllByRole('row'))[1]!;
    expect(row.querySelector('mark.hit')).toHaveTextContent('5583');

    await user.clear(input);
    await user.type(input, '850312');
    await user.click(screen.getByRole('button', { name: '검색' }));

    row = (await screen.findAllByRole('row'))[1]!;
    expect(row.querySelector('mark.hit')).toHaveTextContent('850312');
  });

  it('첫 검색 중에는 검색 전 안내를 두고, 재검색 중에는 이전 결과를 흐리게 두며 열지 못하게 막는다', async () => {
    let releaseFirst: (() => void) | undefined;
    let releaseSecond: (() => void) | undefined;
    let callCount = 0;
    server.use(
      http.post(`${API}/patients/search`, async () => {
        callCount++;
        if (callCount === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
          return HttpResponse.json({
            items: [p1],
            total: 1,
            page: 1,
            pageSize: 20,
            matchKind: 'name',
          });
        }
        await new Promise<void>((resolve) => {
          releaseSecond = resolve;
        });
        return HttpResponse.json({
          items: [p3],
          total: 1,
          page: 1,
          pageSize: 20,
          matchKind: 'name',
        });
      }),
    );
    const { user } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.type(input, '민수');
    await user.click(screen.getByRole('button', { name: '검색' }));

    expect(await screen.findByText('검색 중입니다…')).toBeVisible();
    expect(screen.getByRole('heading', { name: '검색 결과' })).toBeVisible();
    expect(
      screen.getByText('환자 이름, 연락처 뒤 4자리, 생년월일 6자리로 찾으세요.'),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: '검색 중…' })).toHaveAttribute('aria-busy', 'true');

    // 느린 CI에서는 검색 중 문구가 요청이 모의 서버에 닿기 전에 보일 수 있습니다.
    await waitFor(() => expect(releaseFirst).toBeTypeOf('function'));
    act(() => releaseFirst!());
    expect(await screen.findByRole('link', { name: /김민수/ })).toBeVisible();
    expect(screen.getByRole('heading', { name: '"민수" 검색 결과 1명' })).toBeVisible();

    await user.clear(input);
    await user.type(input, '남궁');
    await user.click(screen.getByRole('button', { name: '검색' }));

    expect(
      await screen.findByText(
        '검색 중입니다… 아래는 이전 검색 결과이며, 검색이 끝날 때까지 열 수 없습니다.',
      ),
    ).toBeVisible();
    // R2: 재검색 중 표 제목과 이름 강조는 마지막으로 성공한 검색어("민수")를 유지합니다.
    expect(screen.getByRole('heading', { name: '"민수" 검색 결과 1명' })).toBeVisible();
    expect(screen.getByRole('region', { name: '"민수" 검색 결과 1명' })).toBeInTheDocument();
    const staleLink = screen.getByRole('link', { name: /김민수/ });
    expect(staleLink.querySelector('mark.hit')).toHaveTextContent('민수');
    expect(staleLink).toHaveAttribute('aria-disabled', 'true');
    expect(staleLink).toHaveAttribute('tabindex', '-1');

    await waitFor(() => expect(releaseSecond).toBeTypeOf('function'));
    act(() => releaseSecond!());
    expect(await screen.findByRole('link', { name: /남궁 민수/ })).toBeVisible();
    expect(screen.getByRole('heading', { name: '"남궁" 검색 결과 1명' })).toBeVisible();
  });

  it('빈 결과 안내와 새 환자 등록 진입을 보이고 접근성을 통과한다', async () => {
    server.use(
      http.post(`${API}/patients/search`, () =>
        HttpResponse.json({ items: [], total: 0, page: 1, pageSize: 20, matchKind: 'name' }),
      ),
    );
    const { user, container } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.type(input, '홍길순');
    await user.click(screen.getByRole('button', { name: '검색' }));
    expect(await screen.findByText('"홍길순"이(가) 이름에 들어간 환자가 없습니다.')).toBeVisible();
    expect(screen.getByRole('link', { name: '새 환자 등록' })).toHaveAttribute(
      'href',
      '/patients/new',
    );
    expect(await findA11yViolations(container)).toEqual([]);
  });

  it('불러오기 실패 시 입력을 유지하고 문의 번호와 다시 불러오기를 보인다', async () => {
    let calls = 0;
    server.use(
      http.post(`${API}/patients/search`, () => {
        calls++;
        if (calls === 1) return fail('SERVER_ERROR', {}, 500, 'TRACE-B3-ERR');
        return HttpResponse.json({
          items: [p1],
          total: 1,
          page: 1,
          pageSize: 20,
          matchKind: 'name',
        });
      }),
    );
    const { user, container } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.type(input, '김민수');
    await user.click(screen.getByRole('button', { name: '검색' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('내용을 불러오지 못했습니다. 입력한 검색어는 그대로 있습니다.');
    expect(alert).toHaveTextContent('TRACE-B3-ERR');
    expect(input).toHaveValue('김민수');
    expect(await findA11yViolations(container)).toEqual([]);

    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByRole('link', { name: /김민수/ })).toBeVisible();
  });

  it('20건을 넘기면 쪽 넘김이 동작하고 마지막 페이지를 넘으면 실제 마지막 페이지를 다시 부른다', async () => {
    const pages: number[] = [];
    server.use(
      http.post(`${API}/patients/search`, async ({ request }) => {
        const body = (await request.json()) as { page: number };
        pages.push(body.page);
        if (body.page === 1) {
          return HttpResponse.json({
            items: Array.from({ length: 20 }, (_, i) => ({
              ...p1,
              id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
              name: `김테스트${i + 1}`,
            })),
            total: 25,
            page: 1,
            pageSize: 20,
            matchKind: 'name',
          });
        }
        return HttpResponse.json({
          items: [p2],
          total: 25,
          page: 2,
          pageSize: 20,
          matchKind: 'name',
        });
      }),
    );
    const { user } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.type(input, '김');
    await user.click(screen.getByRole('button', { name: '검색' }));

    expect(await screen.findByText('1–20번째 · 1 / 2 페이지')).toBeVisible();
    await user.click(screen.getByRole('button', { name: '다음 ›' }));
    expect(await screen.findByText('21–25번째 · 2 / 2 페이지')).toBeVisible();
    expect(pages).toEqual([1, 2]);

    await user.click(screen.getByRole('button', { name: '‹ 이전' }));
    expect(await screen.findByText('1–20번째 · 1 / 2 페이지')).toBeVisible();
    expect(pages).toEqual([1, 2, 1]);
  });

  it('상세에서 돌아온 사이 자료가 줄어 빈 페이지를 받으면 실제 마지막 페이지를 다시 부른다(API 03 2절)', async () => {
    let shrunk = false;
    const requestedPages: number[] = [];
    server.use(
      http.post(`${API}/patients/search`, async ({ request }) => {
        const body = (await request.json()) as { page: number };
        requestedPages.push(body.page);
        if (!shrunk && body.page === 1) {
          return HttpResponse.json({
            items: Array.from({ length: 20 }, (_, i) => ({
              ...p1,
              id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
              name: `김테스트${i + 1}`,
            })),
            total: 21,
            page: 1,
            pageSize: 20,
            matchKind: 'name',
          });
        }
        if (!shrunk && body.page === 2) {
          return HttpResponse.json({
            items: [p2],
            total: 21,
            page: 2,
            pageSize: 20,
            matchKind: 'name',
          });
        }
        if (shrunk && body.page === 2) {
          return HttpResponse.json({
            items: [],
            total: 15,
            page: 2,
            pageSize: 20,
            matchKind: 'name',
          });
        }
        return HttpResponse.json({
          items: [p1],
          total: 15,
          page: 1,
          pageSize: 20,
          matchKind: 'name',
        });
      }),
      http.get(`${API}/patients/${p2.id}`, () =>
        HttpResponse.json({
          id: p2.id,
          version: 1,
          savedAt: '2026-11-10T10:00:00+09:00',
          savedByName: '정하은',
          name: p2.name,
          phone: p2.phone,
          phoneCountry: '+82',
          address: '서울시 테스트구',
          occupation: '사무직',
          rrnMasked: p2.rrnMasked,
          canAccessRrn: false,
        }),
      ),
    );
    const { user } = start('/patients');
    await user.type(await screen.findByLabelText('이름·연락처·생년월일'), '김');
    await user.click(screen.getByRole('button', { name: '검색' }));
    await user.click(await screen.findByRole('button', { name: '다음 ›' }));
    expect(await screen.findByText('21–21번째 · 2 / 2 페이지')).toBeVisible();

    await user.click(screen.getByRole('link', { name: /김민수/ }));
    expect(await screen.findByRole('heading', { name: '김민수' })).toBeVisible();
    shrunk = true;

    await user.click(
      within(screen.getByRole('navigation', { name: '이동 경로' })).getByRole('link', {
        name: '환자 찾기',
      }),
    );
    expect(await screen.findByText('1–15번째 · 1 / 1 페이지')).toBeVisible();
    expect(requestedPages).toEqual([1, 2, 2, 1]);
  });

  it('상세로 갔다가 이동 경로로 돌아오면 검색어·페이지를 유지하고 방금 연 환자 행에 초점을 둔다. 주소와 저장소에는 검색어를 남기지 않는다(FR-SE-01, FR-SE-02, FS-03-01)', async () => {
    let searchCalls = 0;
    server.use(
      http.post(`${API}/patients/search`, async ({ request }) => {
        searchCalls++;
        const body = (await request.json()) as { query: string; page: number };
        expect(body).toEqual({ query: '민수', page: 1 });
        return HttpResponse.json({
          items: [p1, p2],
          total: 2,
          page: 1,
          pageSize: 20,
          matchKind: 'name',
        });
      }),
      http.get(`${API}/patients/${p2.id}`, () =>
        HttpResponse.json({
          id: p2.id,
          version: 1,
          savedAt: '2026-11-10T10:00:00+09:00',
          savedByName: '정하은',
          name: p2.name,
          phone: p2.phone,
          phoneCountry: '+82',
          address: '서울시 강남구 테스트로 1',
          occupation: '사무직',
          rrnMasked: p2.rrnMasked,
          canAccessRrn: false,
        }),
      ),
    );
    const { user } = start('/patients');
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.type(input, '민수');
    await user.click(screen.getByRole('button', { name: '검색' }));

    const links = await screen.findAllByRole('link', { name: /김민수/ });
    await user.click(links[1]!);

    expect(await screen.findByRole('heading', { name: '김민수' })).toBeVisible();
    // FR-SE-01, FR-SE-02: 주소와 브라우저 저장소에 검색어가 없습니다.
    expect(window.location.search).toBe('');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    await user.click(
      within(screen.getByRole('navigation', { name: '이동 경로' })).getByRole('link', {
        name: '환자 찾기',
      }),
    );
    expect(await screen.findByRole('heading', { name: '"민수" 검색 결과 2명' })).toBeVisible();
    await waitFor(() => expect(searchCalls).toBe(2));
    expect(screen.getByLabelText('이름·연락처·생년월일')).toHaveValue('민수');
    const restored = screen.getByRole('link', { name: /방금 연 환자/ });
    expect(restored).toHaveFocus();
    expect(restored.closest('.grid-row')).toHaveClass('is-selected');
  });

  it('상단 메뉴로 환자 찾기를 새로 열면 검색 전 상태로 시작한다(FS-03-01)', async () => {
    server.use(
      http.post(`${API}/patients/search`, () =>
        HttpResponse.json({
          items: [p1],
          total: 1,
          page: 1,
          pageSize: 20,
          matchKind: 'name',
        }),
      ),
      http.get(`${API}/patients/${p1.id}`, () =>
        HttpResponse.json({
          id: p1.id,
          version: 1,
          savedAt: '2026-11-10T10:00:00+09:00',
          savedByName: '정하은',
          name: p1.name,
          phone: p1.phone,
          phoneCountry: '+82',
          address: '서울시 테스트구',
          occupation: '배달원',
          rrnMasked: p1.rrnMasked,
          canAccessRrn: false,
        }),
      ),
    );
    const { user } = start('/patients');
    await user.type(await screen.findByLabelText('이름·연락처·생년월일'), '민수');
    await user.click(screen.getByRole('button', { name: '검색' }));
    await user.click(await screen.findByRole('link', { name: /김민수/ }));
    expect(await screen.findByRole('heading', { name: '김민수' })).toBeVisible();

    const nav = screen.getByRole('navigation', { name: '상단 메뉴' });
    await user.click(within(nav).getByRole('link', { name: '환자 찾기' }));

    expect(
      await screen.findByText('환자 이름, 연락처 뒤 4자리, 생년월일 6자리로 찾으세요.'),
    ).toBeVisible();
    expect(screen.getByLabelText('이름·연락처·생년월일')).toHaveValue('');
  });

  it('S-20에서 상단 메뉴 "환자 찾기"를 다시 누르면 검색 전 상태로 초기화된다(R9, StrictMode)', async () => {
    server.use(
      http.post(`${API}/patients/search`, () =>
        HttpResponse.json({
          items: [p1],
          total: 1,
          page: 1,
          pageSize: 20,
          matchKind: 'name',
        }),
      ),
    );
    const { user } = start('/patients', true);
    const input = await screen.findByLabelText('이름·연락처·생년월일');
    await user.type(input, '민수');
    await user.click(screen.getByRole('button', { name: '검색' }));
    expect(await screen.findByRole('heading', { name: '"민수" 검색 결과 1명' })).toBeVisible();

    const nav = screen.getByRole('navigation', { name: '상단 메뉴' });
    await user.click(within(nav).getByRole('link', { name: '환자 찾기' }));

    expect(
      await screen.findByText('환자 이름, 연락처 뒤 4자리, 생년월일 6자리로 찾으세요.'),
    ).toBeVisible();
    const resetInput = screen.getByLabelText('이름·연락처·생년월일');
    expect(resetInput).toHaveValue('');
    expect(resetInput).toHaveFocus();
  });

  it('쪽 넘김 중에는 다음 버튼이 aria-disabled로 막히고 초점이 버튼에 남는다(R3)', async () => {
    let releasePage2: (() => void) | undefined;
    let calls = 0;
    server.use(
      http.post(`${API}/patients/search`, async ({ request }) => {
        calls++;
        const body = (await request.json()) as { page: number };
        if (body.page === 1) {
          return HttpResponse.json({
            items: Array.from({ length: 20 }, (_, i) => ({
              ...p1,
              id: `10000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
              name: `김테스트${i + 1}`,
            })),
            total: 50,
            page: 1,
            pageSize: 20,
            matchKind: 'name',
          });
        }
        await new Promise<void>((resolve) => {
          releasePage2 = resolve;
        });
        return HttpResponse.json({
          items: [p2],
          total: 50,
          page: 2,
          pageSize: 20,
          matchKind: 'name',
        });
      }),
    );
    const { user } = start('/patients');
    await user.type(await screen.findByLabelText('이름·연락처·생년월일'), '김');
    await user.click(screen.getByRole('button', { name: '검색' }));

    const nextBtn = await screen.findByRole('button', { name: '다음 ›' });
    await user.click(nextBtn);

    expect(await screen.findByText(/검색 중입니다…/)).toBeVisible();
    expect(nextBtn).not.toBeDisabled();
    expect(nextBtn).toHaveAttribute('aria-disabled', 'true');
    expect(nextBtn).toHaveFocus();
    // 2쪽 요청이 모의 서버에 닿은 뒤에 막힌 버튼을 다시 눌러, 새 요청이 나가지 않는지 봅니다.
    await waitFor(() => expect(releasePage2).toBeTypeOf('function'));

    await user.click(nextBtn);
    expect(calls).toBe(2);

    act(() => releasePage2!());
    expect(await screen.findByText('21–40번째 · 2 / 3 페이지')).toBeVisible();
    expect(nextBtn).toHaveFocus();
  });

  it('세션이 끝나면 검색 메모리 저장소를 비운다(FR-SE-05)', async () => {
    server.use(
      http.post(`${API}/patients/search`, () =>
        HttpResponse.json({
          items: [p1],
          total: 1,
          page: 1,
          pageSize: 20,
          matchKind: 'name',
        }),
      ),
    );
    const { user, runtime } = start('/patients');
    await user.type(await screen.findByLabelText('이름·연락처·생년월일'), '민수');
    await user.click(screen.getByRole('button', { name: '검색' }));
    expect(await screen.findByRole('link', { name: /김민수/ })).toBeVisible();

    act(() =>
      runtime.handleGlobalError(new ApiError(401, 'SESSION_ENDED', '', { reason: 'logout' })),
    );
    expect(await screen.findByRole('heading', { name: '로그인' })).toBeVisible();

    act(() => {
      runtime.setAccount({ name: '박지현', role: 'staff' }, () => undefined);
    });
    await act(() => runtime.forceNavigate('/patients'));
    expect(
      await screen.findByText('환자 이름, 연락처 뒤 4자리, 생년월일 6자리로 찾으세요.'),
    ).toBeVisible();
    expect(screen.getByLabelText('이름·연락처·생년월일')).toHaveValue('');
  });
});

describe('S-21 환자 상세 (B6, 환자 정보 범위)', () => {
  it('환자 기본정보, 가린 주민번호, 마지막 저장자와 시각, 수정 진입을 보이고 사건 영역은 그리지 않는다', async () => {
    server.use(
      http.get(`${API}/patients/${p1.id}`, () =>
        HttpResponse.json({
          id: p1.id,
          version: 3,
          savedAt: '2026-10-08T14:32:07+09:00',
          savedByName: '정하은',
          name: '박성호',
          phone: '+821044182075',
          phoneCountry: '+82',
          address: '경기도 성남시 중원구 둔촌대로 3층',
          occupation: '물류센터 상하차 작업원',
          rrnMasked: '770925-1******',
          canAccessRrn: true,
        }),
      ),
    );
    const { container } = start(`/patients/${p1.id}`);
    expect(await screen.findByRole('heading', { name: '박성호' })).toBeVisible();
    expect(screen.getByText('770925-1******')).toBeVisible();
    expect(screen.getByText('010-4418-2075')).toBeVisible();
    expect(screen.getByText('경기도 성남시 중원구 둔촌대로 3층')).toBeVisible();
    expect(screen.getByText('물류센터 상하차 작업원')).toBeVisible();
    expect(screen.getByText('마지막 저장 정하은 · 2026-10-08 14:32:07')).toBeVisible();
    expect(screen.getByRole('link', { name: '환자 정보 수정' })).toHaveAttribute(
      'href',
      `/patients/${p1.id}/edit`,
    );
    // 8.4 전까지 사건 영역은 그리지 않습니다.
    expect(screen.getByRole('heading', { name: '사건' })).toBeVisible();
    expect(await findA11yViolations(container)).toEqual([]);
  });

  it('불러오는 중과 실패 후 다시 불러오기를 처리한다', async () => {
    let release: (() => void) | undefined;
    let calls = 0;
    server.use(
      http.get(`${API}/patients/${p1.id}`, async () => {
        calls++;
        if (calls === 1) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          return fail('SERVER_ERROR', {}, 500, 'TRACE-B6-ERR');
        }
        return HttpResponse.json({
          id: p1.id,
          version: 1,
          savedAt: '2026-10-08T14:32:07+09:00',
          savedByName: '정하은',
          name: '박성호',
          phone: '+821044182075',
          phoneCountry: '+82',
          address: '서울시 테스트구',
          occupation: '작업원',
          rrnMasked: '770925-1******',
          canAccessRrn: false,
        });
      }),
    );
    const { user } = start(`/patients/${p1.id}`);
    expect(await screen.findByText('환자 정보를 불러오는 중입니다…')).toBeVisible();

    // 느린 CI에서는 불러오는 중 문구가 요청이 모의 서버에 닿기 전에 보일 수 있습니다.
    await waitFor(() => expect(release).toBeTypeOf('function'));
    act(() => release!());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('환자 정보를 불러오지 못했습니다.');
    expect(alert).toHaveTextContent('TRACE-B6-ERR');

    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByRole('heading', { name: '박성호' })).toBeVisible();
  });

  it('없는 환자(TARGET_DELETED)면 안내와 환자 찾기로 이동 링크를 보이고 다시 불러오기를 두지 않는다(R6)', async () => {
    server.use(
      http.get(`${API}/patients/${p1.id}`, () =>
        fail('TARGET_DELETED', { target: 'patient' }, 404),
      ),
    );
    start(`/patients/${p1.id}`);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('없는 환자입니다.');
    expect(alert).not.toHaveTextContent('삭제되거나');
    expect(screen.getByRole('link', { name: '환자 찾기로' })).toHaveAttribute('href', '/patients');
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).toBeNull();
  });

  it('잘못된 환자 번호(VALIDATION_FAILED)여도 없는 환자로 안내하고 다시 불러오기를 두지 않는다(R6, W1)', async () => {
    server.use(http.get(`${API}/patients/invalid-id`, () => fail('VALIDATION_FAILED', {}, 400)));
    start('/patients/invalid-id');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('없는 환자입니다.');
    expect(alert).not.toHaveTextContent('삭제되거나');
    expect(screen.getByRole('link', { name: '환자 찾기로' })).toHaveAttribute('href', '/patients');
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).toBeNull();
  });

  it('다른 나라 연락처를 국제 형식으로 보인다(R5)', async () => {
    server.use(
      http.get(`${API}/patients/${pIntl.id}`, () =>
        HttpResponse.json({
          id: pIntl.id,
          version: 1,
          savedAt: '2026-10-08T14:32:07+09:00',
          savedByName: '정하은',
          name: pIntl.name,
          phone: '+12025550123',
          phoneCountry: '+1',
          address: '미국 테스트시',
          occupation: '사무직',
          rrnMasked: pIntl.rrnMasked,
          canAccessRrn: false,
        }),
      ),
    );
    start(`/patients/${pIntl.id}`);
    expect(await screen.findByRole('heading', { name: '김해외' })).toBeVisible();
    expect(screen.getByText('+1 202-555-0123')).toBeVisible();
  });
});
