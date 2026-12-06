import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { CommonItem } from '../src/api/commonItems';
import { App } from '../src/app/App';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

vi.mock('../src/api/config', () => ({
  apiTiming: { readMs: 15000, saveMs: 30000, checkMs: 10000, checkDelaysMs: [10, 20, 30] },
}));

const url = 'http://wccm.test/api/v1/common-items';
const firstId = '00000000-0000-4000-8000-000000000011';
const secondId = '00000000-0000-4000-8000-000000000012';
const first: CommonItem = { id: firstId, name: '사업장명', sortOrder: 1, linkedForms: [] };
const second: CommonItem = { id: secondId, name: '비고', sortOrder: 2, linkedForms: [] };
const form = { id: '00000000-0000-4000-8000-000000000021', name: '급여 신청 양식' };
const saved = { version: 2, savedAt: '2026-11-21T00:00:00Z', savedByName: '시험 관리자' };
function listing(version = 1, items = [first, second]) {
  return HttpResponse.json({
    ...saved,
    version,
    dateItem: { id: '00000000-0000-4000-8000-000000000013', name: '작성 날짜' },
    items,
  });
}

function failure(code: string, details = {}, status = 409) {
  return HttpResponse.json({ error: { code, details, traceId: 's51-test' } }, { status });
}

function start(role = 'admin', path = '/admin/common-items') {
  const list = vi.fn(() => listing());
  server.use(
    http.get('http://wccm.test/api/v1/setup', () => HttpResponse.json({ installed: true })),
    http.get('http://wccm.test/api/v1/me', () =>
      HttpResponse.json({
        id: '00000000-0000-4000-8000-000000000001',
        baseName: '시험 관리자',
        loginName: '시험 관리자',
        role,
        status: 'active',
        setupStep: null,
        recoveryEmail: null,
        recoveryNotice: null,
      }),
    ),
    http.get(url, list),
    http.get('http://wccm.test/api/v1/staff-accounts', () => HttpResponse.json({ items: [] })),
  );
  return { ...render(<App initialPath={path} />), user: userEvent.setup(), list };
}

const rowName = (index: number) => `${index}번째 항목 이름`;
const nameInput = (index = 1) => screen.getByRole('textbox', { name: rowName(index) });
const ready = () => screen.findByRole('textbox', { name: rowName(1) });
const saveButton = () => screen.getByRole('button', { name: '변경 저장' });
function rowDelete(index: number) {
  return within(nameInput(index).closest('[role="row"]') as HTMLElement).getByRole('button', {
    name: '삭제',
  });
}

function pendingResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function puts(reply: (index: number) => Response | Promise<Response>) {
  const seen: { body: unknown; key: string | null; client: string | null }[] = [];
  server.use(
    http.put(url, async ({ request }) => {
      seen.push({
        body: await request.json(),
        key: request.headers.get('idempotency-key'),
        client: request.headers.get('x-wccm-client'),
      });
      return reply(seen.length);
    }),
  );
  return seen;
}

describe('S-51 공통 입력 항목 C1~C3', () => {
  it('관리자 메뉴에서 진입해 일반 항목과 삭제할 수 없는 기본 날짜를 표시한다', async () => {
    const { user, container } = start('admin', '/admin/accounts');
    await user.click(await screen.findByRole('link', { name: '공통 입력 항목' }));
    expect(await ready()).toHaveValue('사업장명');
    expect(nameInput(2)).toHaveValue('비고');
    expect(screen.getByText('작성 날짜')).toBeVisible();
    expect(screen.getByText('[YYYY] 년 [MM]월 [DD]일')).toBeVisible();
    expect(screen.getAllByRole('button', { name: '삭제' })).toHaveLength(2);
    expect(await findA11yViolations(container)).toEqual([]);
  });

  it('직원이 주소로 열면 목록을 요청하지 않는다', async () => {
    const { list } = start('staff');
    expect(await screen.findByRole('heading', { name: '이 화면을 열 수 없습니다' })).toBeVisible();
    expect(list).not.toHaveBeenCalled();
  });

  it('목록 오류의 문의 번호와 다시 불러온 빈 목록을 표시한다', async () => {
    const { user } = start();
    let attempt = 0;
    server.use(
      http.get(url, () => (++attempt === 1 ? failure('SERVER_ERROR', {}, 500) : listing(1, []))),
    );
    expect(await screen.findByText(/문의 번호: s51-test/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: '다시 불러오기' }));
    expect(await screen.findByText(/일반 항목이 없습니다/)).toBeVisible();
    expect(screen.getByText('작성 날짜')).toBeVisible();
  });

  it('C2는 새 UUID와 순서대로 전체 일반 항목을 보내고, 기본 날짜를 제외한다', async () => {
    const { user, list } = start();
    const sent = puts(() => HttpResponse.json(saved));
    await ready();
    await user.click(screen.getByRole('button', { name: '아래로: 사업장명' }));
    expect(screen.getByRole('button', { name: '위로: 사업장명' })).toHaveFocus();
    await user.type(
      screen.getByRole('textbox', { name: '새 항목 이름' }),
      '  123456789😀  {enter}',
    );
    expect(nameInput(3)).toHaveValue('123456789😀');
    await user.click(saveButton());
    expect(await screen.findByText('저장했습니다.')).toBeVisible();
    const newId = (sent[0]?.body as { items: { id: string }[] }).items[2]?.id;
    expect(newId).toMatch(/^[a-f0-9-]{36}$/);
    expect(sent[0]?.key).toMatch(/^[a-f0-9-]{36}$/);
    expect(sent).toEqual([
      {
        body: {
          version: 1,
          items: [
            { id: secondId, name: '비고' },
            { id: firstId, name: '사업장명' },
            { id: newId, name: '123456789😀' },
          ],
        },
        key: sent[0]?.key,
        client: 'app',
      },
    ]);
    expect(list).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button', { name: '삭제' })).toHaveLength(3);
  });

  it('I04 이름 오류를 안내하고 첫 오류 칸에 초점을 옮긴다', async () => {
    const { user } = start();
    const sent = puts(() => HttpResponse.json(saved));
    await user.clear(await ready());
    await user.click(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent('항목 이름 1개');
    expect(nameInput()).toHaveFocus();
    expect(nameInput()).toHaveAttribute('aria-invalid', 'true');
    expect(nameInput()).toHaveAccessibleDescription('항목 이름을 입력하세요.');
    expect(sent).toHaveLength(0);
    await user.type(nameInput(), '  Note  ');
    await user.clear(nameInput(2));
    await user.type(nameInput(2), 'note');
    await user.click(saveButton());
    expect(nameInput()).toHaveAccessibleDescription(
      '같은 이름의 항목이 이미 있습니다. 다른 이름을 입력하세요.',
    );
    expect(sent).toHaveLength(0);
  });

  it('X08 저장 버튼은 처리 중 초점을 유지하고 중복 전송을 막는다', async () => {
    const { user } = start();
    const pending = pendingResponse();
    const sent = puts(() => pending.promise);
    await user.type(await ready(), ' 변경');
    const button = saveButton();
    await user.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveFocus();
    expect(nameInput()).toHaveAttribute('readonly');
    await user.keyboard('{Enter}');
    pending.resolve(HttpResponse.json(saved));
    expect(await screen.findByText('저장했습니다.')).toBeVisible();
    expect(sent).toHaveLength(1);
  });

  it.each([false, true])(
    'F07 I03 X05 충돌 후 직접 옮겨 저장하며 다시 충돌하면 차단한다 (%s)',
    async (repeated) => {
      const { user } = start();
      await ready();
      let version = 1;
      server.use(http.get(url, () => listing(version, [{ ...first, name: '최신 항목' }, second])));
      const sent = puts((index) => {
        if (index === 1 || repeated) {
          version++;
          return failure('VERSION_CONFLICT');
        }
        return HttpResponse.json({ ...saved, version: 3 });
      });
      await user.clear(nameInput());
      await user.type(nameInput(), '내 항목');
      await user.click(saveButton());
      const conflict = await screen.findByRole('alert');
      expect(conflict).toHaveClass('notice-error');
      expect(await within(conflict).findByText('최신 항목')).toBeVisible();
      expect(within(conflict).getByText('내 항목')).toBeVisible();
      expect(saveButton()).toBeDisabled();
      await user.click(within(conflict).getByRole('button', { name: '불러오기 취소' }));
      expect(nameInput()).toHaveValue('내 항목');
      await user.click(screen.getByRole('button', { name: '비교 다시 보기' }));
      await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
      expect(
        screen.getByText(/최신 내용을 불러왔습니다. 오른쪽 내 입력/).closest('[role="status"]'),
      ).toHaveClass('notice-warning');
      expect(nameInput()).toHaveValue('최신 항목');
      expect(screen.getByRole('region', { name: /내 입력/ })).toHaveTextContent('내 항목');
      await user.clear(nameInput());
      await user.type(nameInput(), '옮긴 항목');
      await user.click(saveButton());
      if (repeated) {
        expect(await screen.findByRole('alert')).toHaveClass('notice-error');
        expect(saveButton()).toBeDisabled();
        expect(nameInput()).toHaveValue('옮긴 항목');
        expect(screen.queryByRole('region', { name: /내 입력/ })).not.toBeInTheDocument();
      } else {
        expect(await screen.findByText('저장했습니다.')).toBeVisible();
        expect(screen.queryByRole('region', { name: /내 입력/ })).not.toBeInTheDocument();
      }
      expect(sent[0]?.body).toMatchObject({ version: 1 });
      expect(sent[1]?.body).toMatchObject({
        version: 2,
        items: [
          { id: firstId, name: '옮긴 항목' },
          { id: secondId, name: second.name },
        ],
      });
      expect(sent[0]?.key).not.toBe(sent[1]?.key);
    },
  );

  it.each([1, 4])(
    'C3 삭제 뒤 미저장 이름을 유지하고 이전 버전이 맞을 때만 올린다 (%s)',
    async (previousListVersion) => {
      const { user } = start();
      const sent = puts(() => HttpResponse.json({ ...saved, version: previousListVersion + 2 }));
      const deletion = vi.fn(({ request }: { request: Request }) => {
        expect(request.headers.get('idempotency-key')).toMatch(/^[a-f0-9-]{36}$/);
        return HttpResponse.json({ previousListVersion, listVersion: previousListVersion + 1 });
      });
      server.use(http.delete(`${url}/${firstId}`, deletion));
      await ready();
      await user.type(nameInput(2), ' 변경');
      await user.click(rowDelete(1));
      const dialog = screen.getByRole('dialog', { name: '공통 항목을 삭제할까요?' });
      expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus();
      await user.click(within(dialog).getByRole('button', { name: '삭제' }));
      expect(await screen.findByText('공통 항목을 삭제했습니다.')).toBeVisible();
      expect(nameInput()).toHaveValue('비고 변경');
      expect(nameInput()).toHaveFocus();
      await user.click(saveButton());
      await waitFor(() =>
        expect(sent[0]?.body).toEqual({
          version: previousListVersion === 1 ? 2 : 1,
          items: [{ id: secondId, name: '비고 변경' }],
        }),
      );
      expect(deletion).toHaveBeenCalledTimes(1);
    },
  );

  it('C1에 연결이 있으면 삭제하지 않고 사용 양식을 보여 준다', async () => {
    const { user } = start();
    const deletion = vi.fn(() => HttpResponse.json({ previousListVersion: 1, listVersion: 2 }));
    server.use(
      http.get(url, () => listing(1, [{ ...first, linkedForms: [form] }, second])),
      http.delete(`${url}/${firstId}`, deletion),
    );
    await ready();
    await user.click(rowDelete(1));
    const dialog = screen.getByRole('dialog', { name: '연결된 양식이 있어 삭제할 수 없습니다' });
    expect(within(dialog).getByRole('link', { name: form.name })).toHaveAttribute(
      'href',
      '/admin/forms/' + form.id + '/setup',
    );
    expect(within(dialog).getByRole('button', { name: '확인' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(rowDelete(1)).toHaveFocus();
    expect(deletion).not.toHaveBeenCalled();
  });

  it('C3에서 나중에 생긴 연결을 받으면 삭제를 막고 양식을 보여 준다', async () => {
    const { user } = start();
    server.use(
      http.delete(`${url}/${firstId}`, () => failure('COMMON_ITEM_LINKED', { forms: [form] })),
    );
    await ready();
    await user.click(rowDelete(1));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    expect(
      await screen.findByText(/다른 관리자가 그사이 이 항목을 양식에 연결했습니다/),
    ).toBeVisible();
    expect(
      within(screen.getByRole('dialog')).getByRole('link', { name: form.name }),
    ).toHaveAttribute('href', '/admin/forms/' + form.id + '/setup');
  });

  it('이미 삭제된 C3 행만 빼고 다른 미저장 변경과 화면 버전을 유지한다', async () => {
    const { user } = start();
    const sent = puts(() => failure('VERSION_CONFLICT'));
    server.use(
      http.delete(`${url}/${firstId}`, () =>
        failure('TARGET_DELETED', { target: 'common_item' }, 404),
      ),
    );
    await ready();
    await user.type(nameInput(2), ' 수정');
    await user.click(rowDelete(1));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/이미 삭제된 공통 항목/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(nameInput()).toHaveValue('비고 수정');
    expect(screen.queryByRole('textbox', { name: rowName(2) })).not.toBeInTheDocument();
    await user.click(saveButton());
    await waitFor(() =>
      expect(sent[0]?.body).toEqual({ version: 1, items: [{ id: secondId, name: '비고 수정' }] }),
    );
  });

  it('C2 확인 중 보낸 새 항목은 추가 취소를 막고 나중 수정은 보존한다', async () => {
    const { user } = start();
    await ready();
    const check = pendingResponse();
    const sent = puts(() => HttpResponse.error());
    server.use(
      http.post('http://wccm.test/api/v1/requests/:id/check', ({ params }) => {
        expect(params['id']).toEqual(sent[0]?.key);
        return check.promise;
      }),
    );
    await user.type(screen.getByRole('textbox', { name: '새 항목 이름' }), '새이름{enter}');
    await user.click(saveButton());
    expect(await screen.findByText(/응답이 끊겨 저장 결과를 확인 중입니다/)).toBeVisible();
    expect(screen.getByRole('button', { name: '추가 취소' })).toBeDisabled();
    expect(nameInput(3)).not.toHaveAttribute('readonly');
    await user.type(nameInput(3), ' 수정');
    check.resolve(HttpResponse.json({ status: 'done', resultStatus: 200, result: saved }));
    expect(
      await screen.findByText(/요청한 내용은 저장했습니다. 이후 수정은 아직 저장하지 않았습니다/),
    ).toBeVisible();
    expect(nameInput(3)).toHaveValue('새이름 수정');
    expect(screen.getByText('저장하지 않은 변경사항이 있습니다.')).toBeVisible();
    expect(screen.queryByRole('button', { name: '추가 취소' })).not.toBeInTheDocument();
  });

  it('C2 확인 중 C3가 먼저 완료돼도 저장 결과가 삭제한 항목을 되살리지 않는다', async () => {
    const { user } = start();
    const check = pendingResponse();
    const sent = puts((index) =>
      index === 1 ? HttpResponse.error() : HttpResponse.json({ ...saved, version: 4 }),
    );
    server.use(
      http.post('http://wccm.test/api/v1/requests/:id/check', () => check.promise),
      http.delete(`${url}/${firstId}`, () =>
        HttpResponse.json({ previousListVersion: 2, listVersion: 3 }),
      ),
    );
    await user.type(await ready(), ' 변경');
    await user.click(saveButton());
    await screen.findByText(/응답이 끊겨 저장 결과를 확인 중입니다/);
    await user.click(rowDelete(1));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    await screen.findByText('공통 항목을 삭제했습니다.');
    expect(nameInput()).toHaveValue('비고');
    await user.type(nameInput(), ' 수정');
    check.resolve(HttpResponse.json({ status: 'done', resultStatus: 200, result: saved }));
    expect(await screen.findByText(/요청한 내용은 저장했습니다/)).toBeVisible();
    expect(nameInput()).toHaveValue('비고 수정');
    expect(screen.queryByRole('textbox', { name: rowName(2) })).not.toBeInTheDocument();
    await user.click(saveButton());
    await waitFor(() =>
      expect(sent[1]?.body).toEqual({ version: 3, items: [{ id: secondId, name: '비고 수정' }] }),
    );
  });
  it('확실한 실패는 같은 요청 번호로 다시 보내고 입력을 고치면 새 번호를 쓴다', async () => {
    const { user } = start();
    const sent = puts(() => failure('SERVER_ERROR', {}, 500));
    await user.type(await ready(), ' 변경');
    await user.click(saveButton());
    await screen.findByRole('alert');
    await user.click(saveButton());
    await waitFor(() => expect(sent).toHaveLength(2));
    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(sent[1]?.key).toBe(sent[0]?.key);
    await user.type(nameInput(), '2');
    await user.click(saveButton());
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2]?.key).not.toBe(sent[0]?.key);
  });

  it('삭제 결과를 세 번 확인하지 못하면 다시 삭제하지 않고 원래 요청을 수동 확인한다', async () => {
    const { user } = start();
    let requestId: string | null = null;
    const retry = vi.fn(() => HttpResponse.error());
    const deletion = vi.fn(({ request }: { request: Request }) => {
      requestId = request.headers.get('idempotency-key');
      return HttpResponse.error();
    });
    server.use(
      http.delete(`${url}/${firstId}`, deletion),
      http.post('http://wccm.test/api/v1/requests/:id/check', ({ params }) => {
        expect(params['id']).toBe(requestId);
        return retry();
      }),
    );
    await ready();
    await user.click(rowDelete(1));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    const manual = await screen.findByRole('button', { name: '다시 확인' });
    expect(retry).toHaveBeenCalledTimes(3);
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' })).toBeDisabled();
    retry.mockImplementationOnce(() =>
      HttpResponse.json({
        status: 'done',
        resultStatus: 200,
        result: { previousListVersion: 1, listVersion: 2 },
      }),
    );
    await user.click(manual);
    expect(await screen.findByText('삭제된 것을 확인했습니다.')).toBeVisible();
    expect(nameInput()).toHaveValue('비고');
    expect(deletion).toHaveBeenCalledTimes(1);
  });

  it('저장 결과를 확인하는 동안 이동 창에서 중복 저장 없이 먼저 결과를 확인한다', async () => {
    const { user } = start();
    const sent = puts(() => HttpResponse.error());
    const check = vi.fn(() => failure('SERVER_BUSY', {}, 503));
    server.use(http.post('http://wccm.test/api/v1/requests/:id/check', () => check()));
    await user.type(await ready(), ' 변경');
    await user.click(saveButton());
    await screen.findByRole('button', { name: '다시 확인' });
    await user.click(screen.getByRole('link', { name: '직원 계정' }));
    const dialog = screen.getByRole('dialog', { name: '저장 결과를 아직 확인하지 못했습니다' });
    expect(
      within(dialog).queryByRole('button', { name: '저장하고 나가기' }),
    ).not.toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: '결과 확인하기' });
    expect(confirm).toHaveFocus();
    check.mockImplementationOnce(() => HttpResponse.json({ status: 'not_done' }));
    await user.click(confirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(/확인해 보니 저장되지 않았습니다/);
    expect(saveButton()).toBeEnabled();
    expect(nameInput()).toHaveValue('사업장명 변경');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(saveButton());
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]?.key).not.toBe(sent[0]?.key);
  });

  it('저장 중 관리자 권한을 잃으면 입력을 버리고 마이페이지로 간다', async () => {
    const { user } = start();
    server.use(
      http.put(url, () => failure('ADMIN_REQUIRED', {}, 403)),
      http.get('http://wccm.test/api/v1/me/cases', () =>
        HttpResponse.json({
          items: [],
          page: 1,
          pageSize: 20,
          total: 0,
          assignedTotal: 0,
        }),
      ),
    );
    await user.type(await ready(), ' 수정');
    await user.click(saveButton());
    expect(await screen.findByText(/관리자 권한이 해제/)).toBeVisible();
    expect(await screen.findByRole('heading', { name: '마이페이지' })).toBeVisible();
    expect(screen.queryByRole('textbox', { name: rowName(1) })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '관리자' })).not.toBeInTheDocument();
  });
  it('R1 마지막 이름 오류를 고치면 상단과 저장 줄이 바로 정리된다', async () => {
    const { user } = start();
    const sent = puts(() => HttpResponse.json(saved));
    await user.clear(await ready());
    await user.click(saveButton());
    expect(screen.getByRole('alert')).toHaveTextContent(/항목 이름 1개/);
    await user.type(nameInput(), '새 이름');
    expect(nameInput()).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(
      screen.queryByText('저장하지 못했습니다. 입력은 그대로 있습니다.'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('저장하지 않은 변경사항이 있습니다.')).toBeVisible();
    expect(sent).toHaveLength(0);
  });

  it('R1 행에 연결할 수 없는 서버 필드 오류는 이름 편집 뒤에도 안내한다', async () => {
    const { user } = start();
    puts(() =>
      failure('VALIDATION_FAILED', { fields: [{ field: 'items', reason: 'missing_item' }] }, 400),
    );
    await user.type(await ready(), ' 변경');
    await user.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('문의 번호: s51-test');
    await user.type(nameInput(), '2');
    expect(screen.getByRole('alert')).toHaveTextContent('문의 번호: s51-test');
    expect(screen.getByText('저장하지 못했습니다. 입력은 그대로 있습니다.')).toBeVisible();
  });

  it('R2 이미 삭제 안내는 새로 표시될 때만 초점을 받고 다음 창은 연 버튼으로 돌아간다', async () => {
    const { user } = start();
    server.use(
      http.delete(`${url}/${firstId}`, () =>
        failure('TARGET_DELETED', { target: 'common_item' }, 404),
      ),
    );
    await ready();
    await user.click(rowDelete(1));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    const notice = await screen.findByRole('alert');
    await waitFor(() => expect(notice).toHaveFocus());
    const opener = rowDelete(1);
    await user.click(opener);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(opener).toHaveFocus());
    expect(notice).toBeVisible();
  });

  it.each(['Esc', 'X'] as const)(
    'R3 %s로 보류한 삭제를 확인하면 이웃 키보드 초점을 복구한다',
    async (close) => {
      const { user } = start();
      const check = vi.fn(() => failure('SERVER_BUSY', {}, 503));
      server.use(
        http.delete(`${url}/${firstId}`, () => HttpResponse.error()),
        http.post('http://wccm.test/api/v1/requests/:id/check', () => check()),
      );
      await ready();
      await user.click(rowDelete(1));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
      await screen.findByRole('button', { name: '다시 확인' });
      if (close === 'Esc') await user.keyboard('{Escape}');
      else
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '닫기' }));
      const dialog = screen.getByRole('dialog', { name: '삭제 결과를 아직 확인하지 못했습니다' });
      const confirm = within(dialog).getByRole('button', { name: '결과 확인하기' });
      expect(confirm).toHaveFocus();
      check.mockImplementationOnce(() =>
        HttpResponse.json({
          status: 'done',
          resultStatus: 200,
          result: { previousListVersion: 1, listVersion: 2 },
        }),
      );
      await user.click(confirm);
      await screen.findByText('삭제된 것을 확인했습니다.');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() => expect(nameInput()).toHaveFocus());
      expect(nameInput()).toHaveValue('비고');
    },
  );

  it('R3 삭제 확인을 보류하면 두 창을 닫고 원래 행의 삭제 버튼으로 돌아간다', async () => {
    const { user } = start();
    server.use(
      http.delete(`${url}/${firstId}`, () => HttpResponse.error()),
      http.post('http://wccm.test/api/v1/requests/:id/check', () =>
        failure('SERVER_BUSY', {}, 503),
      ),
    );
    await ready();
    const opener = rowDelete(1);
    await user.click(opener);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    await screen.findByRole('button', { name: '다시 확인' });
    await user.keyboard('{Escape}');
    const dialog = screen.getByRole('dialog', { name: '삭제 결과를 아직 확인하지 못했습니다' });
    await user.click(within(dialog).getByRole('button', { name: '확인하지 않고 나가기' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('R4 충돌 상태에서는 저장 제안을 숨기고 최신값으로 바꾼 뒤에는 내 입력을 잃는다고 알린다', async () => {
    const { user } = start();
    await ready();
    puts(() => failure('VERSION_CONFLICT'));
    server.use(http.get(url, () => listing(2, [{ ...first, name: '최신 이름' }, second])));
    await user.type(nameInput(), ' 변경');
    await user.click(saveButton());
    await screen.findByRole('button', { name: '최신 내용 불러오기' });
    await user.click(screen.getByRole('link', { name: '직원 계정' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('그냥 나가면 입력한 내용은 남지 않습니다.');
    expect(dialog).not.toHaveTextContent('공통 항목의 변경을 저장하고 나갈까요?');
    expect(
      within(dialog).queryByRole('button', { name: '저장하고 나가기' }),
    ).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    await user.click(screen.getByRole('link', { name: '직원 계정' }));
    const loadedDialog = screen.getByRole('dialog');
    expect(loadedDialog).toHaveTextContent(/읽기 전용으로 남아 있는 내 입력은 남지 않습니다/);
    expect(within(loadedDialog).getByRole('button', { name: '저장하고 나가기' })).toBeVisible();
  });

  it('R6 마지막 행을 삭제하면 항목 추가로 초점이 돌아간다', async () => {
    const { user } = start();
    server.use(
      http.get(url, () => listing(1, [first])),
      http.delete(`${url}/${firstId}`, () =>
        HttpResponse.json({ previousListVersion: 1, listVersion: 2 }),
      ),
    );
    await ready();
    await user.click(rowDelete(1));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    await screen.findByText(/일반 항목이 없습니다/);
    await waitFor(() => expect(screen.getByRole('button', { name: '항목 추가' })).toHaveFocus());
  });

  it('R6 추가 취소는 새 행만 없애고 서버에는 쓰지 않는다', async () => {
    const { user } = start();
    const sent = puts(() => HttpResponse.json(saved));
    const deleted = vi.fn(() => HttpResponse.json({}));
    server.use(http.delete(`${url}/:id`, deleted));
    await ready();
    await user.type(screen.getByRole('textbox', { name: '새 항목 이름' }), '새 항목{enter}');
    expect(nameInput(3)).toHaveValue('새 항목');
    await user.click(screen.getByRole('button', { name: '추가 취소' }));
    expect(screen.queryByRole('textbox', { name: rowName(3) })).not.toBeInTheDocument();
    expect(nameInput(2)).toHaveFocus();
    expect(deleted).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('R6 충돌 뒤 최신값 조회에 실패하면 재조회로 비교를 되살린다', async () => {
    const { user } = start();
    await ready();
    let reads = 0;
    server.use(
      http.get(url, () =>
        ++reads === 1
          ? failure('SERVER_ERROR', {}, 500)
          : listing(2, [{ ...first, name: '최신 이름' }, second]),
      ),
    );
    puts(() => failure('VERSION_CONFLICT'));
    await user.type(nameInput(), ' 변경');
    await user.click(saveButton());
    const retry = await screen.findByRole('button', { name: '다시 불러오기' });
    expect(screen.getByRole('alert')).toHaveTextContent('문의 번호: s51-test');
    expect(saveButton()).toBeDisabled();
    await user.click(retry);
    expect(await within(screen.getByRole('alert')).findByText('최신 이름')).toBeVisible();
    expect(nameInput()).toHaveValue('사업장명 변경');
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    expect(nameInput()).toHaveValue('최신 이름');
  });

  it('R6 저장하고 나가기에 실패하면 입력을 보존하고 오류에 초점을 둔다', async () => {
    const { user } = start();
    const sent = puts(() => failure('SERVER_ERROR', {}, 500));
    await user.type(await ready(), ' 변경');
    await user.click(screen.getByRole('link', { name: '직원 계정' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '저장하고 나가기' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('문의 번호: s51-test');
    expect(alert).toHaveFocus();
    expect(nameInput()).toHaveValue('사업장명 변경');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(sent).toHaveLength(1);
  });
  it('R1 서버가 이름 칸에 연결한 오류도 수정하면 즉시 정리된다', async () => {
    const { user } = start();
    puts(() => failure('DUPLICATE_VALUE', { field: 'items[0].name' }));
    await user.type(await ready(), ' 변경');
    await user.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(/항목 이름 1개/);
    expect(nameInput()).toHaveAccessibleDescription(
      '같은 이름의 항목이 이미 있습니다. 다른 이름을 입력하세요.',
    );
    await user.type(nameInput(), '2');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('저장하지 않은 변경사항이 있습니다.')).toBeVisible();
  });

  it('R3 보류 창이 열린 동안 삭제가 완료되어도 두 창을 닫고 이웃 행에 초점을 둔다', async () => {
    const { user } = start();
    const result = pendingResponse();
    const check = vi.fn(() => result.promise);
    server.use(
      http.delete(`${url}/${firstId}`, () => HttpResponse.error()),
      http.post('http://wccm.test/api/v1/requests/:id/check', () => check()),
    );
    await ready();
    await user.click(rowDelete(1));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await user.keyboard('{Escape}');
    expect(
      screen.getByRole('dialog', { name: '삭제 결과를 아직 확인하지 못했습니다' }),
    ).toBeVisible();
    result.resolve(
      HttpResponse.json({
        status: 'done',
        resultStatus: 200,
        result: { previousListVersion: 1, listVersion: 2 },
      }),
    );
    await screen.findByText('삭제된 것을 확인했습니다.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(nameInput()).toHaveFocus());
  });
});
