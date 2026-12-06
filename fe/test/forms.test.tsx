import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';
import { createApiClient } from '../src/api/client';
import { formSetupApi } from '../src/api/formSetup';
import { App } from '../src/app/App';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

vi.mock('../src/api/config', () => ({
  apiTiming: {
    readMs: 15000,
    saveMs: 30000,
    checkMs: 10000,
    uploadResponseMs: 60000,
    checkDelaysMs: [10, 20, 30],
  },
}));

const origin = 'http://wccm.test/api/v1';
const url = origin + '/forms';
const id = '00000000-0000-4000-8000-000000000051';
const saved = { savedAt: '2026-11-21T00:00:00Z', savedByName: '시험 관리자' };

function row(
  status = 'active',
  hasPendingDraft = false,
  group: { code: number; label: string } | null = { code: 3, label: '요양급여신청서 및 소견서' },
) {
  return {
    id,
    name: '가상 요양 양식',
    group,
    editionLabel: '2026.11 개정',
    fileFormat: 'hwpx',
    pageCount: 5,
    status,
    hasPendingDraft,
    ...saved,
  };
}

function list(...items: ReturnType<typeof row>[]) {
  return HttpResponse.json({ items });
}

function failure(code: string, details = {}, status = 409) {
  return HttpResponse.json({ error: { code, details, traceId: 's52-test' } }, { status });
}

function start(
  role = 'admin',
  path = '/admin/forms',
  data: () => Response | Promise<Response> = () => list(row()),
) {
  const read = vi.fn(data);
  server.use(
    http.get(origin + '/setup', () => HttpResponse.json({ installed: true })),
    http.get(origin + '/me', () =>
      HttpResponse.json({
        id,
        baseName: '시험 관리자',
        loginName: '시험 관리자',
        role,
        status: 'active',
        setupStep: null,
        recoveryEmail: null,
        recoveryNotice: null,
      }),
    ),
    http.get(url, read),
    http.get(origin + '/staff-accounts', () => HttpResponse.json({ items: [] })),
  );
  return { ...render(<App initialPath={path} />), read, user: userEvent.setup() };
}

const title = () => screen.findByRole('heading', { name: '양식 목록·등록' });
const name = () => screen.getByRole('textbox', { name: '표시 이름' });
const edition = () => screen.getByRole('textbox', { name: '판본·개정일' });
const fileControl = () => screen.getByLabelText(/양식 파일/, { selector: 'input' });
const register = () => screen.getByRole('button', { name: '등록' });
const action = (label: string) => screen.getByRole('button', { name: label });
type User = ReturnType<typeof userEvent.setup>;

async function fill(user: User, filename = '가상 양식.hwpx') {
  await user.upload(fileControl(), new File(['test bytes'], filename));
  await user.type(edition(), '2026.11 개정');
}

function created(formId: string, fileFormat = 'hwpx') {
  return { id: formId, version: 1, ...saved, status: 'setup', fileFormat, pageCount: 5 };
}

it('관리자 탭에서 C4 양식 정보와 적용 전 상태를 보여 주고 접근성 검사를 통과한다', async () => {
  const { user, container } = start('admin', '/admin/accounts', () => list(row('active', true)));
  await user.click(await screen.findByRole('link', { name: '양식 목록·등록' }));
  await title();
  const table = await screen.findByRole('table', { name: '등록한 양식' });
  expect(within(table).getByText('가상 요양 양식')).toBeVisible();
  expect(within(table).getByText('요양급여신청서 및 소견서')).toBeVisible();
  expect(within(table).getByText('HWPX')).toBeVisible();
  expect(within(table).getByText('사용 중 · 바뀐 설정 적용 전')).toBeVisible();
  expect(within(table).getByRole('link', { name: '공용 폼 설정' })).toHaveAttribute(
    'href',
    '/admin/forms/' + id + '/setup',
  );
  expect(await findA11yViolations(container)).toEqual([]);
}, 10_000);

it('C4 혼합 목록에 그룹과 판본을 표시하고 접근성 검사를 통과한다', async () => {
  const ungrouped = {
    ...row('setup', false, null),
    id: '00000000-0000-4000-8000-000000000052',
    name: '가상 업무 확인서',
    editionLabel: '2026.10 개정',
  };
  const { container } = start('admin', '/admin/forms', () => list(row(), ungrouped));
  const table = await screen.findByRole('table', { name: '등록한 양식' });
  const groupedRow = within(table).getByRole('row', { name: /가상 요양 양식/ });
  const ungroupedRow = within(table).getByRole('row', { name: /가상 업무 확인서/ });
  expect(within(groupedRow).getByRole('cell', { name: '요양급여신청서 및 소견서' })).toBeVisible();
  expect(within(ungroupedRow).getByRole('cell', { name: '없음' })).toBeVisible();
  expect(within(ungroupedRow).getByRole('cell', { name: ungrouped.editionLabel })).toBeVisible();
  expect(await findA11yViolations(container)).toEqual([]);
}, 10_000);

it('직원이 주소로 열면 관리자 접근 안내를 보여 주고 C4를 보내지 않는다', async () => {
  const { read } = start('staff');
  expect(await screen.findByRole('heading', { name: '이 화면을 열 수 없습니다' })).toBeVisible();
  expect(read).not.toHaveBeenCalled();
});

it('C4가 실패하면 다시 불러오기로 빈 목록을 확인한다', async () => {
  let calls = 0;
  const { user } = start('admin', '/admin/forms', () =>
    ++calls === 1 ? failure('SERVER_BUSY', {}, 503) : list(),
  );
  await user.click(await screen.findByRole('button', { name: '다시 불러오기' }));
  expect(await screen.findByText(/등록한 양식이 없습니다/)).toBeVisible();
});

it('등록하기 전에 필수 항목을 함께 검사하고 첫 오류인 파일 선택으로 초점을 옮긴다', async () => {
  const { user } = start();
  await title();
  await user.click(register());
  expect(screen.getByText('등록할 파일을 먼저 고르세요.')).toBeVisible();
  expect(screen.queryByRole('combobox', { name: '양식 그룹' })).not.toBeInTheDocument();
  expect(name()).toHaveAttribute('aria-invalid', 'true');
  expect(edition()).toHaveAttribute('aria-invalid', 'true');
  expect(action('파일 고르기')).toHaveFocus();
});

it.each(['hwp', 'hwpx'])(
  'C5 %s 파일과 meta를 보내고 성공한 양식을 설정 전으로 표시한다',
  async (extension) => {
    let current = list();
    const received: unknown[] = [];
    const { user } = start('admin', '/admin/forms', () => current.clone());
    server.use(
      http.post(url, async ({ request }) => {
        const fields = await request.formData();
        const rawMeta = fields.get('meta');
        if (typeof rawMeta !== 'string') throw new Error('등록 정보가 없습니다.');
        const meta = JSON.parse(rawMeta) as { id: string; name: string };
        const file = fields.get('file');
        received.push(
          meta,
          typeof file === 'object' && file?.name,
          request.headers.get('idempotency-key'),
          request.headers.get('x-wccm-client'),
        );
        current = list({
          ...row('setup', false, null),
          id: meta.id,
          name: meta.name,
          fileFormat: extension,
        });
        return HttpResponse.json(created(meta.id, extension), { status: 201 });
      }),
    );
    await title();
    await fill(user, '가상 양식.' + extension);
    expect(name()).toHaveValue('가상 양식');
    await user.type(edition(), '{Enter}');
    expect(await screen.findByText(/등록했습니다: 가상 양식/)).toBeVisible();
    const formId = (received[0] as { id: string }).id;
    expect(formId).toMatch(/^[a-f0-9-]{36}$/);
    expect(screen.getByRole('link', { name: '공용 폼 설정으로' })).toHaveAttribute(
      'href',
      '/admin/forms/' + formId + '/setup',
    );
    expect(formId).not.toBe(received[2]);
    expect(received).toEqual([
      {
        id: formId,
        name: '가상 양식',
        editionLabel: '2026.11 개정',
      },
      '가상 양식.' + extension,
      expect.stringMatching(/^[a-f0-9-]{36}$/),
      'app',
    ]);
    const table = await screen.findByRole('table', { name: '등록한 양식' });
    expect(within(table).getByText('가상 양식')).toBeVisible();
    expect(within(table).getByText(/설정 전/)).toBeVisible();
    expect(within(table).getByText('2026.11 개정')).toBeVisible();
    expect(within(table).getByRole('cell', { name: '없음' })).toBeVisible();
    expect(name()).toHaveValue('');
  },
);

it('C5 등록 직후 기존 그룹과 그룹 없는 양식 사이에서 목록 순서를 유지한다', async () => {
  const grouped = { ...row(), name: '라 그룹 양식' };
  const first = {
    ...row('setup', false, null),
    id: '00000000-0000-4000-8000-000000000052',
    name: '가 기존 양식',
  };
  const last = {
    ...first,
    id: '00000000-0000-4000-8000-000000000053',
    name: '다 기존 양식',
  };
  const newName = '나 새 양식';
  const { user, read } = start('admin', '/admin/forms', () => list(grouped, first, last));
  server.use(
    http.post(url, async ({ request }) => {
      const rawMeta = (await request.formData()).get('meta');
      if (typeof rawMeta !== 'string') throw new Error('등록 정보가 없습니다.');
      const { id: formId } = JSON.parse(rawMeta) as { id: string };
      return HttpResponse.json(created(formId), { status: 201 });
    }),
  );
  const table = await screen.findByRole('table', { name: '등록한 양식' });
  expect(within(table).getByRole('row', { name: /다 기존 양식/ })).toBeVisible();
  await fill(user, newName + '.hwpx');
  await user.click(register());

  await within(table).findByRole('row', { name: /나 새 양식/ });
  const dataRows = within(table).getAllByRole('row').slice(1);
  expect(dataRows).toHaveLength(4);
  [grouped.name, first.name, newName, last.name].forEach((label, index) => {
    expect(dataRows[index]).toHaveTextContent(label);
  });
  expect(read).toHaveBeenCalledTimes(1);
});

it.each([
  ['그룹 없음', { group: null }, null],
  ['그룹 있음', { group: { code: 3, label: '시험 그룹' } }, { code: 3, label: '시험 그룹' }],
  ['이전 서버가 그룹을 생략함', {}, null],
] as const)('C10 설정 응답 파서가 %s를 읽는다', async (_description, groupFields, group) => {
  const editionLabel = '2026.11 개정';
  server.use(
    http.get(url + '/' + id + '/settings', () =>
      HttpResponse.json({
        form: {
          id,
          name: '가상 양식',
          editionLabel,
          fileFormat: 'hwpx',
          pageCount: 2,
          status: 'setup',
          ...groupFields,
        },
        applied: null,
        draft: null,
        basis: { appliedRevisionId: null, draftRevisionId: null, draftVersion: null },
        fields: [],
        commonItems: [],
      }),
    ),
  );
  const settings = await formSetupApi(createApiClient(), id).read(() => true);
  expect(settings.form).toMatchObject({ group, editionLabel });
});

it.each([
  ['FILE_TOO_LARGE', {}, /20MB 이하로 나눈 파일을 고르세요/],
  ['FILE_UNSUPPORTED', { reason: 'format' }, /지원하지 않는 파일이라 등록하지 않았습니다/],
  ['FILE_UNSUPPORTED', { reason: 'encrypted' }, /암호를 푼 파일을 고르세요/],
  ['FILE_UNSUPPORTED', { reason: 'pdf' }, /같은 양식의 HWP나 HWPX 파일을 고르세요/],
  [
    'FILE_UNSUPPORTED',
    { reason: 'unreadable' },
    /한글 프로그램에서 열리는지 확인한 뒤 다시 고르세요/,
  ],
  [
    'DUPLICATE_VALUE',
    { field: 'file', existingForm: { id, name: '가상 요양 양식' } },
    /등록한 양식: 가상 요양 양식/,
  ],
  ['DUPLICATE_VALUE', { field: 'name' }, /판본이 다르면 구분할 수 있는 이름을 입력하세요/],
])(
  'F04와 FS-04-01 등록 실패 %s %o에 이유를 안내하고 입력을 유지한다',
  async (code, details, message) => {
    const { user } = start();
    server.use(http.post(url, () => failure(code, details)));
    await title();
    await fill(user);
    await user.click(register());
    expect(await screen.findByText(message)).toBeVisible();
    expect(name()).toHaveValue('가상 양식');
    expect(edition()).toHaveValue('2026.11 개정');
  },
);

it('파일 고르기에서 크기 초과를 서버로 보내기 전에 알린다', async () => {
  const post = vi.fn(() => HttpResponse.error());
  const { user } = start();
  server.use(http.post(url, post));
  await title();
  fireEvent.change(fileControl(), {
    target: { files: [new File([new Uint8Array(20 * 1024 * 1024 + 1)], '큰 양식.hwp')] },
  });
  expect(await screen.findByText(/20MB 이하로 나눈 파일을 고르세요/)).toBeVisible();
  await user.click(register());
  expect(post).not.toHaveBeenCalled();
});

it('C6과 C7은 확인한 상태를 보내고 서버가 준 상태로 행의 행동을 바꾼다', async () => {
  const { user } = start();
  const requests: unknown[] = [];
  server.use(
    http.post(url + '/' + id + '/suspend', async ({ request }) => {
      requests.push(await request.json(), request.headers.get('idempotency-key'));
      return HttpResponse.json({ status: 'suspended' });
    }),
    http.post(url + '/' + id + '/resume', async ({ request }) => {
      requests.push(await request.json(), request.headers.get('idempotency-key'));
      return HttpResponse.json({ status: 'setup' });
    }),
  );
  await user.click(await screen.findByRole('button', { name: '사용 중지' }));
  await user.click(await screen.findByRole('button', { name: '다시 사용' }));
  expect(await screen.findByText(/설정 전 · 직원 목록에 안 보임/)).toBeVisible();
  expect(requests).toEqual([
    { expected: { status: 'active' } },
    expect.stringMatching(/^[a-f0-9-]{36}$/),
    { expected: { status: 'suspended' } },
    expect.stringMatching(/^[a-f0-9-]{36}$/),
  ]);
  expect(requests[1]).not.toBe(requests[3]);
});

it.each([204, 404])(
  'C8 삭제 창은 행 이름과 보존 범위를 표시하고 응답 %s 뒤 행을 뺀다',
  async (status) => {
    const remove = vi.fn(() =>
      status === 204
        ? new HttpResponse(null, { status })
        : failure('TARGET_DELETED', { target: 'form' }, status),
    );
    const { user } = start();
    server.use(http.delete(url + '/' + id, remove));
    const open = await screen.findByRole('button', { name: '삭제' });
    await user.click(open);
    let dialog = screen.getByRole('dialog', { name: '양식을 삭제할까요?' });
    expect(within(dialog).getByText('가상 요양 양식')).toBeVisible();
    expect(within(dialog).getByText(/기존 문서와 작성 중 작업은 유지됩니다/)).toBeVisible();
    expect(within(dialog).getByRole('button', { name: '취소' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(open).toHaveFocus();
    expect(remove).not.toHaveBeenCalled();
    await user.click(open);
    dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '삭제' }));
    expect(await screen.findByText(/등록한 양식이 없습니다/)).toBeVisible();
  },
);

it('다른 관리자가 상태를 바꿨으면 C4에서 현재 상태를 읽고 안내한다', async () => {
  let changed = false;
  const { user, read } = start('admin', '/admin/forms', () =>
    list(row(changed ? 'suspended' : 'active')),
  );
  server.use(
    http.post(url + '/' + id + '/suspend', () => {
      changed = true;
      return failure('FORM_STATE_CHANGED');
    }),
  );
  await user.click(await screen.findByRole('button', { name: '사용 중지' }));
  expect(await screen.findByRole('button', { name: '다시 사용' })).toBeVisible();
  expect(await screen.findByRole('alert')).toHaveTextContent('사용 중지');
  expect(read).toHaveBeenCalledTimes(2);
});

it('끊긴 C6을 자동 재전송 없이 원래 요청 번호로 확인한다', async () => {
  let key: string | null = null;
  const send = vi.fn(({ request }: { request: Request }) => {
    key = request.headers.get('idempotency-key');
    return HttpResponse.error();
  });
  const check = vi.fn(() =>
    HttpResponse.json({ status: 'done', resultStatus: 200, result: { status: 'suspended' } }),
  );
  const { user } = start();
  server.use(
    http.post(url + '/' + id + '/suspend', send),
    http.post(origin + '/requests/:key/check', ({ params }) => {
      expect(params['key']).toBe(key);
      return check();
    }),
  );
  await user.click(await screen.findByRole('button', { name: '사용 중지' }));
  expect(await screen.findByRole('button', { name: '다시 사용' })).toBeVisible();
  expect(send).toHaveBeenCalledTimes(1);
  expect(check).toHaveBeenCalledTimes(1);
});

it('H05 화면을 연 뒤 권한이 해제되면 요청에 실패하고 마이페이지로 간다', async () => {
  const { user } = start();
  server.use(
    http.post(url + '/' + id + '/suspend', () => failure('ADMIN_REQUIRED', {}, 403)),
    http.get(origin + '/my-cases', () => HttpResponse.json({ items: [], total: 0 })),
  );
  await user.click(await screen.findByRole('button', { name: '사용 중지' }));
  await waitFor(() =>
    expect(screen.queryByRole('heading', { name: '양식 목록·등록' })).not.toBeInTheDocument(),
  );
  expect(await screen.findByText(/관리자 권한이 해제/)).toBeVisible();
});

it('C5 진행 중 이동 창의 결과 확인은 응답을 기다리는 요청을 닫지 않는다', async () => {
  let complete!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    complete = resolve;
  });
  const check = vi.fn(() => HttpResponse.json({ status: 'not_done' }));
  const { user } = start();
  server.use(
    http.post(url, () => pending),
    http.post(origin + '/requests/:key/check', check),
  );
  await title();
  await fill(user);
  await user.click(register());
  const busy = await screen.findByRole('button', { name: '검사하고 등록하는 중…' });
  expect(busy).toHaveAttribute('aria-busy', 'true');
  expect(name()).toHaveAttribute('readonly');
  expect(fileControl()).toBeDisabled();
  await user.click(screen.getByRole('link', { name: '직원 계정' }));
  const dialog = await screen.findByRole('dialog', {
    name: '등록 결과를 아직 확인하지 못했습니다',
  });
  await user.click(within(dialog).getByRole('button', { name: '결과 확인하기' }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(busy).toBeVisible();
  expect(check).not.toHaveBeenCalled();
  complete(failure('SERVER_BUSY', {}, 503));
  expect(await screen.findByText('잠시 뒤 다시 저장하세요. 문의 번호: s52-test')).toBeVisible();
});

it('C5는 미처리 확인 뒤 새 요청 번호로만 다시 보내고 고른 파일과 입력을 유지한다', async () => {
  const requests: (string | null)[] = [];
  const { user } = start();
  server.use(
    http.post(url, ({ request }) => {
      requests.push(request.headers.get('idempotency-key'));
      return requests.length === 1 ? HttpResponse.error() : failure('SERVER_BUSY', {}, 503);
    }),
    http.post(origin + '/requests/:key/check', ({ params }) => {
      expect(params['key']).toBe(requests[0]);
      return HttpResponse.json({ status: 'not_done' });
    }),
  );
  await title();
  await fill(user);
  await user.click(register());
  expect(await screen.findByText(/확인해 보니 등록되지 않았습니다/)).toBeVisible();
  expect(screen.getByText(/가상 양식\.hwpx/)).toBeVisible();
  expect(edition()).toHaveValue('2026.11 개정');
  await user.click(register());
  expect(await screen.findByText(/잠시 뒤 다시 저장하세요/)).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).not.toBe(requests[1]);
});

it('C8 실패 시 양식을 유지하고 같은 삭제를 다시 누르면 같은 요청 번호를 쓴다', async () => {
  const keys: (string | null)[] = [];
  const { user } = start();
  server.use(
    http.delete(url + '/' + id, ({ request }) => {
      keys.push(request.headers.get('idempotency-key'));
      return keys.length === 1
        ? failure('SERVER_ERROR', {}, 500)
        : new HttpResponse(null, { status: 204 });
    }),
  );
  await user.click(await screen.findByRole('button', { name: '삭제' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/삭제하지 못했습니다/);
  expect(screen.getByRole('alert')).toHaveFocus();
  expect(screen.getByText('가상 요양 양식')).toBeVisible();
  await user.click(action('삭제'));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
  expect(await screen.findByText(/등록한 양식이 없습니다/)).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
});

it('C7이 설정 전을 돌려주면 사용 중지 버튼을 숨기고 설정하기 링크를 보여 준다', async () => {
  const { user } = start('admin', '/admin/forms', () => list(row('suspended')));
  server.use(http.post(url + '/' + id + '/resume', () => HttpResponse.json({ status: 'setup' })));
  await user.click(await screen.findByRole('button', { name: '다시 사용' }));
  expect(await screen.findByText('설정 전 · 직원 목록에 안 보임')).toBeVisible();
  expect(screen.queryByRole('button', { name: '사용 중지' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: '설정하기' })).toHaveAttribute(
    'href',
    '/admin/forms/' + id + '/setup',
  );
});

it('뒤늦은 C4로 방금 확정한 사용 중지를 되돌리지 않는다', async () => {
  let finishOldRead!: (response: Response) => void;
  const oldRead = new Promise<Response>((resolve) => {
    finishOldRead = resolve;
  });
  let reads = 0;
  const { user, read } = start('admin', '/admin/forms', () => {
    reads += 1;
    return reads === 2 ? oldRead : list(row('suspended'));
  });
  server.use(
    http.post(url + '/' + id + '/resume', () => HttpResponse.json({ status: 'active' })),
    http.post(url + '/' + id + '/suspend', () => HttpResponse.json({ status: 'suspended' })),
  );
  await user.click(await screen.findByRole('button', { name: '다시 사용' }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await user.click(await screen.findByRole('button', { name: '사용 중지' }));
  try {
    await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  } finally {
    finishOldRead(list(row('active')));
  }
  expect(await screen.findByRole('button', { name: '다시 사용' })).toBeVisible();
  expect(screen.queryByRole('button', { name: '사용 중지' })).not.toBeInTheDocument();
});

it.each(['id', 'meta', 'groupCode'])(
  'R1 화면에 없는 서버 필드 %s 오류는 일반 오류로 안내한다',
  async (field) => {
    const { user } = start();
    server.use(http.post(url, () => failure('VALIDATION_FAILED', { fields: [{ field }] }, 400)));
    await title();
    await fill(user);
    await user.click(register());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('입력한 내용을 확인하세요. 문의 번호: s52-test');
    expect(alert).toHaveFocus();
    expect(name()).not.toHaveAttribute('aria-invalid');
    expect(name()).toHaveValue('가상 양식');
  },
);

it('R7 길이 한도를 넘으면 해당 칸에 알리고 고친 칸의 오류만 지운다', async () => {
  const { user } = start();
  const post = vi.fn(() => failure('SERVER_BUSY', {}, 503));
  server.use(http.post(url, post));
  await title();
  await fill(user);
  fireEvent.change(name(), { target: { value: '가'.repeat(21) } });
  fireEvent.change(edition(), { target: { value: '나'.repeat(31) } });
  await user.click(register());
  expect(screen.getByText('표시 이름을 20자 이하로 입력하세요.')).toBeVisible();
  expect(screen.getByText('판본·개정일을 30자 이하로 입력하세요.')).toBeVisible();
  expect(name()).toHaveFocus();
  expect(post).not.toHaveBeenCalled();
  fireEvent.change(name(), { target: { value: '가'.repeat(20) } });
  expect(screen.queryByText('표시 이름을 20자 이하로 입력하세요.')).not.toBeInTheDocument();
  expect(edition()).toHaveAttribute('aria-invalid', 'true');
  fireEvent.change(edition(), { target: { value: '나'.repeat(30) } });
  await user.click(register());
  expect(await screen.findByRole('alert')).toHaveTextContent('잠시 뒤 다시 저장하세요.');
  expect(post).toHaveBeenCalledTimes(1);
});

it('R6·R7 제어 문자는 승인 문구로 알리고 입력 칸에 초점을 둔다', async () => {
  const { user } = start();
  await title();
  await fill(user);
  fireEvent.change(name(), { target: { value: '가상\u0007양식' } });
  await user.click(register());
  expect(screen.getByText('줄바꿈이나 제어 문자는 입력할 수 없습니다.')).toBeVisible();
  expect(name()).toHaveFocus();
});

it('R2·R7 결과 미확인 뒤 수동으로 등록을 확인하고 이동 창의 다음 저장에서는 이전 결과를 지운다', async () => {
  const { user } = start();
  let originalId = '';
  let originalKey: string | null = null;
  let saves = 0;
  let checks = 0;
  const check = vi.fn((requestId: string) => {
    expect(requestId).toBe(originalKey);
    return ++checks === 1
      ? failure('SERVER_BUSY', {}, 503)
      : HttpResponse.json({ status: 'done', resultStatus: 201, result: created(originalId) });
  });
  server.use(
    http.post(url, async ({ request }) => {
      saves++;
      if (saves > 1) return failure('VALIDATION_FAILED', { fields: [{ field: 'id' }] }, 400);
      originalKey = request.headers.get('idempotency-key');
      const meta = (await request.formData()).get('meta');
      if (typeof meta !== 'string') throw new Error('등록 정보가 없습니다.');
      originalId = (JSON.parse(meta) as { id: string }).id;
      return HttpResponse.error();
    }),
    http.post(origin + '/requests/:requestId/check', ({ params }) =>
      check(String(params['requestId'])),
    ),
  );
  await title();
  await fill(user);
  await user.click(register());
  const retry = await screen.findByRole('button', { name: '다시 확인' });
  expect(fileControl()).toBeDisabled();
  fireEvent.change(edition(), { target: { value: '확인 중 고친 판본' } });
  await user.click(retry);
  const success = await screen.findByText(/등록된 것을 확인했습니다: 가상 양식/);
  expect(success.closest('[role="status"]')).toHaveFocus();
  expect(fileControl()).toBeEnabled();
  expect(edition()).toHaveValue('확인 중 고친 판본');
  expect(check).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole('link', { name: '직원 계정' }));
  const leave = await screen.findByRole('dialog', { name: '저장하지 않은 수정이 있습니다' });
  await user.click(within(leave).getByRole('button', { name: '저장하고 나가기' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('입력한 내용을 확인하세요.');
  expect(alert).toHaveFocus();
  expect(success).not.toBeInTheDocument();
  expect(await title()).toBeVisible();
  expect(saves).toBe(2);
});

it('R2 등록에 성공한 뒤 텍스트를 고치면 이전 성공 안내를 지운다', async () => {
  const { user } = start();
  server.use(
    http.post(url, async ({ request }) => {
      const meta = (await request.formData()).get('meta');
      if (typeof meta !== 'string') throw new Error('등록 정보가 없습니다.');
      return HttpResponse.json(created((JSON.parse(meta) as { id: string }).id), { status: 201 });
    }),
  );
  await title();
  await fill(user);
  await user.click(register());
  const success = await screen.findByText(/등록했습니다: 가상 양식/);
  await user.type(name(), '새 이름');
  expect(success).not.toBeInTheDocument();
  expect(name()).toHaveFocus();
});

it('R3 C4로 상태를 재조회하지 못했다가 다시 읽으면 현재 상태 안내에 초점을 둔다', async () => {
  let reads = 0;
  const { user } = start('admin', '/admin/forms', () => {
    reads++;
    if (reads === 2) return failure('SERVER_BUSY', {}, 503);
    return list(row(reads === 1 ? 'active' : 'suspended'));
  });
  server.use(http.post(url + '/' + id + '/suspend', () => failure('FORM_STATE_CHANGED')));
  await user.click(await screen.findByRole('button', { name: '사용 중지' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('목록을 다시 불러와 현재 상태를 확인하세요.');
  expect(alert).toHaveFocus();
  await user.click(within(alert).getByRole('button', { name: '현재 상태 다시 불러오기' }));
  await waitFor(() => {
    expect(alert).toHaveTextContent('현재 상태: 사용 중지');
    expect(alert).toHaveFocus();
  });
  expect(action('다시 사용')).toBeEnabled();
});

it('R3 삭제된 양식 응답은 해당 행을 빼고 오류 안내에 초점을 둔다', async () => {
  const { user } = start();
  server.use(http.delete(url + '/' + id, () => failure('TARGET_DELETED', { target: 'form' }, 404)));
  await user.click(await screen.findByRole('button', { name: '삭제' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '삭제' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('다른 관리자가 이미 이 양식을 삭제했습니다.');
  expect(alert).toHaveFocus();
  expect(await screen.findByText(/등록한 양식이 없습니다/)).toBeVisible();
});
