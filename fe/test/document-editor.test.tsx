import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, expect, it, vi } from 'vitest';
import type * as ApiConfig from '../src/api/config';
import type { JobForm } from '../src/api/documents';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { openDocument, type DocumentEngine } from '../src/editor/engine/document-engine';
import { loadStudioSdk } from '../src/editor/studio/sdk';
import { studioStorage } from '../src/editor/studio/recovery';
import { server } from './msw/server';

vi.mock('../src/editor/engine/document-engine', () => ({ openDocument: vi.fn() }));
vi.mock('../src/editor/studio/sdk', () => ({ loadStudioSdk: vi.fn() }));
vi.mock('../src/api/config', async (original) => {
  const config = await original<typeof ApiConfig>();
  return { ...config, apiTiming: { ...config.apiTiming, checkDelaysMs: [10, 20, 30] } };
});

const api = 'http://wccm.test/api/v1';
const caseId = '30000000-0000-4000-8000-000000000001';
const id = '40000000-0000-4000-8000-000000000001';
const casePath = '/cases/' + caseId;
const url = api + '/documents/' + id;
const date = '2026-11-23';
const time = date + 'T10:00:00+09:00';
const bytes = Uint8Array.of(7);
const form = {
  id: 'form',
  name: '시험 양식',
  editionLabel: '시험 판',
  pageCount: 1,
  group: { code: 3, label: '시험 묶음' },
};
const staff = {
  id: 'staff',
  loginName: '시험 직원',
  baseName: '시험 직원',
  role: 'staff' as const,
  status: 'active' as const,
  setupStep: null,
  recoveryEmail: null,
  recoveryNotice: null,
};
const header = {
  id: caseId,
  patient: { id: 'patient', name: '시험 환자' },
  name: '시험 사건',
  status: 'in_progress',
  assignee: { id: 'staff', name: '시험 직원', suspended: false },
  createdDate: date,
  lastChangedDate: date,
  canManage: true,
  progress: { doneCount: 0, nextStage: 'planned_documents' },
};
const record = (version = 2) => ({
  id,
  caseId,
  version,
  name: version === 2 ? '보관 문서' : '최신 문서',
  form,
  createdDate: date,
  revisionId: 'rev',
  fileFormat: 'hwp' as const,
  fileSize: bytes.length,
  savedAt: time,
  savedByName: staff.loginName,
});
const error = (code: string, status = 409, details: object = {}) =>
  HttpResponse.json({ error: { code, details, traceId: 'S43-TEST' } }, { status });
const state = { dirty: false, changeSeq: 0, documentEpoch: 1, documentSha256: 'original' };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function studio() {
  const loadFile = vi.fn((): Promise<{ pageCount: number }> => Promise.resolve({ pageCount: 1 }));
  const getDocumentState = vi.fn(() => Promise.resolve(state));
  const exportHwpx = vi.fn(() => Promise.resolve(bytes));
  const createEditor = vi.fn((container: HTMLElement) => {
    const element = document.createElement('iframe');
    container.append(element);
    const body = element.contentDocument?.createElement('textarea');
    if (body) {
      body.setAttribute('aria-label', '문서 편집 입력');
      element.contentDocument?.body.append(body);
    }
    return Promise.resolve({
      element,
      loadFile,
      getDocumentState,
      exportHwp: () => Promise.resolve(bytes),
      exportHwpx,
      notifySaved: () => Promise.resolve(),
      destroy: () => element.remove(),
    });
  });
  vi.mocked(loadStudioSdk).mockResolvedValue({ createEditor });
  return { loadFile, createEditor, getDocumentState, exportHwpx };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(openDocument).mockResolvedValue({
    pageCount: 1,
    getPageSize: () => ({ width: 794, height: 1123 }),
    renderPageToCanvas: vi.fn(),
    close: vi.fn(),
  } as unknown as DocumentEngine);
  server.use(
    http.get(api + '/setup', () => HttpResponse.json({ installed: true })),
    http.get(api + '/me', () => HttpResponse.json(staff)),
    http.get(api + casePath, () => HttpResponse.json(header)),
    http.get(url, () => HttpResponse.json(record(3))),
    http.get(
      url + '/file',
      ({ request }) =>
        new HttpResponse(bytes, {
          headers: {
            'Content-Type': 'application/x-hwp',
            'X-Wccm-Version': new URL(request.url).searchParams.get('version') ?? '',
          },
        }),
    ),
    http.get(url + '/edit-values', () =>
      HttpResponse.json({
        document: record(),
        fields: [],
        commonValues: [],
        writer: { authorValue: staff.loginName, writeDate: date },
        patient: {
          name: '시험 환자',
          phone: '',
          phoneCountry: '',
          address: '',
          occupation: '',
          rrn: '',
          birthDate: null,
          canAccessRrn: false,
        },
        case: { name: header.name, diagnoses: [] },
      }),
    ),
    http.put(url, () => HttpResponse.json(record(3))),
  );
});

function renderEditor(runtime: AppRuntime, workId: string, documentId = id) {
  render(
    <App
      initialPath={casePath + '/work/' + workId + '/documents/' + documentId}
      runtime={runtime}
    />,
  );
}

async function mount({
  draft = true,
  ready = true,
  fileFormat = 'hwp',
}: { draft?: boolean; ready?: boolean; fileFormat?: JobForm['fileFormat'] } = {}) {
  const sdk = studio();
  const runtime = new AppRuntime(createQueryClient());
  const work = await runtime.workSession.openSaved(caseId, id, {
    read: () => Promise.resolve({ ...record(), fileFormat }),
    readOriginalFile: () => Promise.resolve(bytes),
  });
  if (!work) throw new Error('시험 문서를 열지 못했습니다.');
  if (draft) runtime.workSession.keepReviewDraft(work.id, id, { name: '겹치는 이름' });
  const user = userEvent.setup();
  renderEditor(runtime, work.id);
  if (ready) {
    await screen.findByTitle('문서 편집기', {}, { timeout: 3000 });
    await waitFor(() => expect(screen.queryByText('문서를 편집기로 여는 중입니다…')).toBeNull());
  }
  return { sdk, runtime, user, workId: work.id };
}

it('HWPX 편집 저장을 대체 변환할 때 표시용 배치를 요청하지 않는다', async () => {
  const { sdk, user } = await mount({ fileFormat: 'hwpx' });
  sdk.getDocumentState.mockResolvedValue({ ...state, dirty: true, documentSha256: 'changed' });
  sdk.exportHwpx.mockRejectedValueOnce(new Error('시험용 HWPX 꺼내기 실패'));
  const exportForSave = vi.fn(() => bytes);
  vi.mocked(openDocument).mockResolvedValueOnce({
    export: exportForSave,
    close: vi.fn(),
  } as unknown as DocumentEngine);

  await user.click(screen.getByRole('button', { name: '저장' }));
  await screen.findByText('저장했습니다. 미리보기에서 결과를 확인하세요.');
  expect(openDocument).toHaveBeenCalledExactlyOnceWith(bytes);
  expect(exportForSave).toHaveBeenCalledExactlyOnceWith('hwpx');
});

function shortcut() {
  const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true });
  fireEvent(document, event);
  expect(event.defaultPrevented).toBe(true);
}

it.each([
  ['빈 이름', '', '문서 이름을 1~30자로 입력하세요.', '가'],
  ['긴 이름', '가'.repeat(31), '문서 이름을 1~30자로 입력하세요.', '가'.repeat(30)],
  ['제어 글자', '가\t나', '문서 이름에 줄바꿈이나 제어 문자를 넣을 수 없습니다.', '가나'],
])(
  'R1 %s 오류를 고칠 때 이름 칸과 초점을 유지하고 저장한다',
  async (_label, invalid, help, fixed) => {
    let next = 0;
    server.use(
      http.put(url, () =>
        next++ === 0
          ? error('DUPLICATE_VALUE', 409, { field: 'name' })
          : HttpResponse.json(record(3)),
      ),
    );
    const { user } = await mount();
    await user.click(screen.getByRole('button', { name: '저장' }));
    const name = await screen.findByRole('textbox', { name: '문서 이름' });
    expect(name).toHaveFocus();
    fireEvent.change(name, { target: { value: invalid } });
    await user.keyboard('{Enter}');
    await screen.findByText(help);
    expect(name).toHaveFocus();
    if (!invalid) await user.type(name, '가');
    else fireEvent.change(name, { target: { value: fixed } });
    expect(name).toBeVisible();
    expect(name).toHaveFocus();
    expect(name).toHaveValue(fixed);
    await user.keyboard('{Enter}');
    await screen.findByText('저장했습니다. 미리보기에서 결과를 확인하세요.');
    const saved = (await screen.findAllByRole('link', { name: '미리보기로 돌아가기' })).at(-1);
    expect(saved).toHaveFocus();
    expect(next).toBe(2);
  },
);

it('N2 다른 저장 오류가 오면 이름 오류를 고치는 칸을 닫는다', async () => {
  const save = vi.fn((): Response => error('SERVER_ERROR', 500));
  save.mockReturnValueOnce(error('DUPLICATE_VALUE', 409, { field: 'name' }));
  server.use(http.put(url, save));
  const { user } = await mount();
  await user.click(screen.getByRole('button', { name: '저장' }));
  const name = await screen.findByRole('textbox', { name: '문서 이름' });
  fireEvent.change(name, { target: { value: '바꾼 이름' } });
  await user.keyboard('{Enter}');
  expect(await screen.findByText(/잠시 뒤 다시 시도하세요/)).toBeVisible();
  expect(screen.queryByRole('textbox', { name: '문서 이름' })).toBeNull();
  expect(screen.getByTitle('문서 편집기')).toBeVisible();
  expect(save).toHaveBeenCalledTimes(2);
});

it('R2 편집기를 여는 중과 열기 실패의 저장 단축키 안내를 구분하고 다시 연다', async () => {
  const load = deferred<{ pageCount: number }>();
  const { sdk, user } = await mount({ ready: false });
  sdk.loadFile.mockImplementationOnce(() => load.promise);
  await screen.findByText('문서를 편집기로 여는 중입니다…');
  await waitFor(() => expect(sdk.loadFile).toHaveBeenCalled());
  shortcut();
  await waitFor(() =>
    expect(screen.getAllByText('문서를 편집기로 여는 중입니다…')).toHaveLength(2),
  );
  await act(() => {
    load.reject(new Error('시험 열기 실패'));
    return load.promise.catch(() => undefined);
  });
  const retry = await screen.findByRole('button', { name: '다시 열기' });
  expect(retry).toHaveFocus();
  shortcut();
  await screen.findByText('편집기로 문서를 열지 못했습니다.');
  await user.click(retry);
  await waitFor(() => expect(screen.getByRole('button', { name: '저장' })).toBeEnabled());
});

it('R2 읽기 전용에서 공용 안내를 단축키에도 사용한다', async () => {
  server.use(http.put(url, () => error('CASE_COMPLETED')));
  const { user } = await mount();
  await user.click(screen.getByRole('button', { name: '저장' }));
  const text = (await screen.findByText(/완료된 사건/)).textContent;
  shortcut();
  await waitFor(() => expect(screen.getAllByText(text)).toHaveLength(2));
});

it('R3 사건 삭제 뒤 Ctrl+S가 저장을 가로채고 시안의 안내를 보인다', async () => {
  server.use(http.put(url, () => error('TARGET_DELETED', 404, { target: 'case' })));
  const { user } = await mount();
  await user.click(screen.getByRole('button', { name: '저장' }));
  expect(await screen.findByRole('link', { name: '환자 찾기로' })).toHaveFocus();
  shortcut();
  await screen.findByText('이 사건은 다른 직원이 삭제했습니다. 저장할 수 없습니다.');
});

it('R3 R7 X02 문서 삭제 뒤 B11을 한 번 더 부르고 Ctrl+S로 되살리지 않는다', async () => {
  const read = vi.fn();
  server.use(
    http.get(api + casePath, () => {
      read();
      return HttpResponse.json(header);
    }),
    http.put(url, () => error('TARGET_DELETED', 404, { target: 'document' })),
  );
  const { user } = await mount();
  await waitFor(() => expect(read).toHaveBeenCalledOnce());
  await user.click(screen.getByRole('button', { name: '저장' }));
  await screen.findByText(
    '삭제된 문서입니다. 문서 작업을 끝냈고, 저장하지 않은 수정은 남지 않습니다.',
  );
  expect(read).toHaveBeenCalledTimes(2);
  shortcut();
  await screen.findByText(
    '삭제된 문서입니다. 저장할 수 없고, 저장하지 않은 수정으로 되살리지 않습니다.',
  );
});

it('R3 R7 서버가 작업 종료를 응답하면 B11로 확인하고 공용 안내를 쓴다', async () => {
  const read = vi.fn(() => HttpResponse.json(header));
  server.use(
    http.get(api + casePath, read),
    http.put(url, () => error('JOB_ENDED')),
  );
  const { user } = await mount();
  expect(read).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: '저장' }));
  await screen.findByText('문서 작업이 끝났습니다. 저장하지 않은 수정은 남지 않습니다.');
  expect(screen.queryByTitle('문서 편집기')).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  shortcut();
  expect(await screen.findByText('문서 작업이 끝났습니다.')).toBeVisible();
});

it('N5 메모리에서 작업이 사라지면 저장 요청을 보내지 않고 종료를 알린다', async () => {
  const save = vi.fn(() => HttpResponse.json(record(3)));
  server.use(
    http.put(url, save),
    http.get(api + casePath + '/documents', () => HttpResponse.json({ items: [record()] })),
  );
  const { runtime, user, workId } = await mount();
  await screen.findByText('시험 양식 · 시험 환자 · 시험 사건');
  runtime.workSession.end(workId);
  await user.click(screen.getByRole('button', { name: '저장' }));
  // 작업이 없으면 편집기가 닫힙니다. 먼저 작성 문서 목록으로 이동하면 그곳에서 종료를 알립니다(F05 8절).
  await screen.findByText(/^문서 작업이 끝났습니다\./);
  expect(screen.queryByTitle('문서 편집기')).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it('R3 R4 R7 최신본 읽기 실패 뒤 다시 읽고, 교체 덮개는 저장 문구를 표시하지 않는다', async () => {
  const read = vi.fn((): Response => HttpResponse.json(record(3)));
  read.mockReturnValueOnce(error('SERVER_ERROR', 500));
  server.use(
    http.put(url, () => error('VERSION_CONFLICT')),
    http.get(url, read),
  );
  const { sdk, user } = await mount();
  await user.click(screen.getByRole('button', { name: '저장' }));
  await screen.findByText('최신 내용을 불러오지 못했습니다. 다시 시도하세요.');
  const action = screen.getByRole('button', { name: '최신 저장본 불러오기' });
  expect(
    screen.getByRole('heading', {
      name: /^다른 직원이 먼저 저장해 지금 수정은 저장할 수 없습니다/,
    }),
  ).toHaveFocus();
  shortcut();
  await screen.findByText(
    '다른 직원이 먼저 저장해 지금 내용으로는 저장할 수 없습니다. 최신 저장본을 불러온 뒤 직접 옮겨 저장하세요.',
  );
  vi.mocked(openDocument).mockRejectedValueOnce(new Error('시험 미리보기 실패'));
  await user.click(action);
  await screen.findByRole('heading', { name: '최신 저장본 (읽기 전용)' });
  await screen.findByText('미리보기를 만들지 못했습니다.');
  expect(openDocument).toHaveBeenLastCalledWith(bytes, { forDisplay: true });
  const load = deferred<{ pageCount: number }>();
  sdk.loadFile.mockImplementationOnce(() => load.promise);
  await user.click(action);
  const iframe = screen.getByTitle<HTMLIFrameElement>('문서 편집기');
  expect(iframe).toHaveAttribute('inert');
  expect(screen.queryByText('저장하는 중…')).toBeNull();
  shortcut();
  await waitFor(() =>
    expect(
      screen.getAllByText('불러오는 중입니다…').some((hint) => hint.closest('.toast-layer')),
    ).toBe(true),
  );
  await act(() => {
    load.resolve({ pageCount: 1 });
    return load.promise;
  });
  await screen.findByRole('heading', { name: '내 수정 (옮길 내용, 읽기 전용)' });
  expect(iframe.contentDocument?.activeElement).toHaveAttribute('aria-label', '문서 편집 입력');
  expect(read).toHaveBeenCalledTimes(2);
});

it.each(['done', 'not_done', 'unknown'] as const)(
  '다시 확인하는 동안 초점을 화면 제목에 두고 결과 안내로 옮긴다 (%s)',
  async (result) => {
    const finish = deferred<Response>();
    const check = vi.fn(async (): Promise<Response> => {
      return finish.promise;
    });
    check.mockResolvedValueOnce(error('SERVER_ERROR', 500));
    server.use(
      http.put(url, () => HttpResponse.error()),
      http.post(api + '/requests/:id/check', check),
    );
    const { user } = await mount();
    await user.click(screen.getByRole('button', { name: '저장' }));
    const retry = await screen.findByRole('button', { name: '다시 확인' });
    expect(screen.getAllByRole('status').find((status) => status.contains(retry))).toHaveFocus();
    await user.click(retry);
    await screen.findByText(/응답이 끊겨 저장 결과를 확인 중입니다/);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    const outcomes = {
      done: HttpResponse.json({ status: 'done', resultStatus: 200, result: record(3) }),
      not_done: HttpResponse.json({ status: 'not_done' }),
      unknown: error('SERVER_ERROR', 500),
    };
    await act(() => {
      finish.resolve(outcomes[result]);
      return finish.promise;
    });
    const outcomesText = {
      done: /^저장했습니다\. 미리보기에서 결과를 확인하세요/,
      not_done: /^저장하지 못했습니다\. 편집 내용은 그대로 있습니다/,
      unknown: /^저장됐는지 아직 확인하지 못했습니다/,
    };
    const message = await screen.findByText(outcomesText[result]);
    const notice = message.closest<HTMLElement>('[tabindex="-1"]')!;
    expect(result === 'done' ? within(notice).getByRole('link') : notice).toHaveFocus();
  },
);

it('다시 확인 중 충돌을 알면 최신 저장본이 준비될 때까지 충돌 안내의 제목에 초점을 둔다', async () => {
  const latest = deferred<Response>();
  const check = vi.fn(() =>
    HttpResponse.json({
      status: 'done',
      resultStatus: 409,
      result: { error: { code: 'VERSION_CONFLICT', details: {}, traceId: 'S43-TEST' } },
    }),
  );
  check.mockReturnValueOnce(error('SERVER_ERROR', 500));
  server.use(
    http.put(url, () => HttpResponse.error()),
    http.post(api + '/requests/:id/check', check),
    http.get(url, () => latest.promise),
  );
  const { user } = await mount();
  await user.click(screen.getByRole('button', { name: '저장' }));
  await user.click(await screen.findByRole('button', { name: '다시 확인' }));
  const action = await screen.findByRole('button', { name: '최신 저장본 불러오기' });
  const conflictTitleName = /^다른 직원이 먼저 저장해 지금 수정은 저장할 수 없습니다/;
  try {
    expect(action).toBeDisabled();
    expect(screen.getByRole('heading', { name: conflictTitleName })).toHaveFocus();
  } finally {
    latest.resolve(HttpResponse.json(record(3)));
  }
  await waitFor(() => expect(action).toBeEnabled());
  expect(screen.getByRole('heading', { name: conflictTitleName })).toHaveFocus();
  await user.tab();
  expect(action).toHaveFocus();
});

it('R4 결과를 확인한 뒤 추가 수정은 안내 띠 대신 짧은 알림으로 알린다', async () => {
  const confirm = deferred<void>();
  server.use(
    http.put(url, () => HttpResponse.error()),
    http.post(api + '/requests/:id/check', async () => {
      await confirm.promise;
      return HttpResponse.json({ status: 'done', resultStatus: 200, result: record(3) });
    }),
  );
  const { sdk, user } = await mount();
  await user.click(screen.getByRole('button', { name: '저장' }));
  await screen.findByText(/응답이 끊겨 저장 결과를 확인 중입니다/);
  sdk.getDocumentState.mockResolvedValue({ ...state, dirty: true, documentSha256: 'changed' });
  await act(() => {
    confirm.resolve(undefined);
    return confirm.promise;
  });
  const toast = await screen.findByText(
    '요청한 내용은 저장했습니다. 이후 수정은 아직 저장하지 않았습니다.',
  );
  expect(toast.closest('.toast-layer')).not.toBeNull();
  expect(screen.getByRole('button', { name: '저장' })).toBeEnabled();
});
it('R6 작업에 필요한 값이 빠져도 오류를 알리고 문서와 편집 내용을 유지한다', async () => {
  const sdk = studio();
  const runtime = new AppRuntime(createQueryClient());
  const form: JobForm = {
    formId: 'form',
    revisionId: 'rev',
    name: '시험 양식',
    editionLabel: '시험 판',
    fileFormat: 'hwp',
    pageCount: 1,
    fields: [],
  };
  const work = runtime.workSession.startNew(caseId, crypto.randomUUID(), [form], date);
  const doc = work.documents[0]!;
  vi.spyOn(runtime.workSession, 'get').mockReturnValue({
    ...work,
    documents: [
      { ...doc, result: { kind: 'filled', bytes, templatePageCount: 1, filledPageCount: 1 } },
    ],
  });
  const write = vi.fn();
  server.use(
    http.post(api + casePath + '/documents', () => {
      write();
      return HttpResponse.json(record(3));
    }),
  );
  const user = userEvent.setup();
  renderEditor(runtime, work.id, doc.id);
  await screen.findByTitle('문서 편집기', {}, { timeout: 3000 });
  await user.click(screen.getByRole('button', { name: '저장' }));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('저장하지 못했습니다. 편집 내용은 그대로 있습니다.');
  expect(screen.getByTitle('문서 편집기')).toBeVisible();
  expect(sdk.loadFile).toHaveBeenCalledOnce();
  expect(write).not.toHaveBeenCalled();
});

it('R7 결과를 모르면 닫기에서 저장을 막고, 다시 확인하면 같은 요청의 결과를 표시한다', async () => {
  const check = vi.fn();
  server.use(
    http.put(url, () => HttpResponse.error()),
    http.post(api + '/requests/:id/check', ({ params }) => {
      const attempt = check.mock.calls.length;
      check(params['id']);
      return attempt === 0
        ? error('SERVER_BUSY', 503)
        : HttpResponse.json({
            status: 'done',
            resultStatus: 200,
            result: record(3),
          });
    }),
  );
  const { user } = await mount();
  await user.click(screen.getByRole('button', { name: '저장' }));
  const retry = await screen.findByRole('button', { name: '다시 확인' });
  shortcut();
  await screen.findByText(
    '저장 결과를 확인 중이라 지금 저장할 수 없습니다. 확인이 끝난 뒤 저장하세요.',
  );
  await user.click(screen.getByRole('button', { name: '닫기' }));
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByRole('button', { name: '저장' })).toBeDisabled();
  expect(dialog).toHaveTextContent('저장 결과를 확인 중이라 지금 저장할 수 없습니다.');
  await user.keyboard('{Escape}');
  await user.click(retry);
  await screen.findByText('저장했습니다. 미리보기에서 결과를 확인하세요.');
  expect(check).toHaveBeenCalledTimes(2);
  expect(check.mock.calls[0]).toEqual(check.mock.calls[1]);
});

it('R7 보관 문서를 열 때 C22가 충돌하면 C21의 최신 이름과 파일로 다시 연다', async () => {
  const reads: (string | null)[] = [];
  server.use(
    http.get(url + '/file', ({ request }) => {
      const version = new URL(request.url).searchParams.get('version');
      reads.push(version);
      return version === '2'
        ? error('VERSION_CONFLICT')
        : new HttpResponse(Uint8Array.of(3), {
            headers: { 'Content-Type': 'application/x-hwp', 'X-Wccm-Version': '3' },
          });
    }),
  );
  const { sdk } = await mount({ draft: false });
  await screen.findByRole('heading', { name: '최신 문서' });
  expect(reads).toEqual(['2', '3']);
  expect(sdk.loadFile).toHaveBeenCalledWith(Uint8Array.of(3), 'document.hwp', undefined);
});

it('R7 앱 시작, 로그인, 로그아웃 때 복구 저장소 정리를 요청한다', async () => {
  const clean = vi.spyOn(studioStorage, 'clean');
  try {
    let signedIn = false;
    server.use(
      http.get(api + '/me', () =>
        signedIn ? HttpResponse.json(staff) : error('SESSION_ENDED', 401, { reason: 'logout' }),
      ),
      http.post(api + '/auth/login', () => {
        signedIn = true;
        return HttpResponse.json(staff);
      }),
      http.post(api + '/auth/logout', () => {
        signedIn = false;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    render(<App initialPath="/login" />);
    expect(clean).toHaveBeenCalledOnce();
    await screen.findByRole('button', { name: '로그인' });
    const afterStartup = clean.mock.calls.length;
    await user.type(screen.getByLabelText('이름'), staff.loginName);
    await user.type(screen.getByLabelText('비밀번호', { exact: true }), '1357');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    const logout = await screen.findByRole('button', { name: '로그아웃' });
    expect(clean).toHaveBeenCalledTimes(afterStartup + 1);
    await user.click(logout);
    await screen.findByRole('button', { name: '로그인' });
    expect(clean).toHaveBeenCalledTimes(afterStartup + 2);
  } finally {
    clean.mockRestore();
  }
});
