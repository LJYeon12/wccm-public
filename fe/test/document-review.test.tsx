import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useParams } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App, createQueryClient, routes } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { useAppRuntime } from '../src/app/AppContext';
import { openDocument } from '../src/editor/engine/document-engine';
import type * as Engine from '../src/editor/engine/document-engine';
import type { DocumentEditValues, JobForm } from '../src/api/documents';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';
import * as reviewModel from '../src/features/documents/review/reviewModel';

vi.mock('../src/editor/engine/document-engine', async (original) => ({
  ...(await original<typeof Engine>()),
  openDocument: vi.fn(),
}));

const api = 'http://wccm.test/api/v1';
const caseId = '30000000-0000-4000-8000-000000000001';
const documentId = '40000000-0000-4000-8000-000000000001';
const casePath = '/cases/' + caseId;
const detail = casePath + '/documents';
const workPath = casePath + '/work/';
const doc = api + '/documents/' + documentId;
const date = '2026-11-22';
const savedAt = date + 'T10:00:00+09:00';
const form = {
  id: 'form1',
  name: '시험 양식',
  editionLabel: '시험 판',
  pageCount: 1,
  group: { code: 3, label: '시험 묶음' },
};
const header = {
  id: caseId,
  patient: { id: 'patient1', name: '시험 환자' },
  name: '시험 사건',
  status: 'completed',
  assignee: { id: 'staff1', name: '시험 직원', suspended: false },
  canManage: false,
  createdDate: date,
  lastChangedDate: date,
  progress: { doneCount: 0, nextStage: 'planned_documents' },
};
const writer = { authorValue: '당시 작성자', writeDate: date };
const common = { commonItemId: 'item-1', value: '당시 값' };
const file = new Uint8Array([7]);
const record = (name = '보관 문서', version = 2) => ({
  id: documentId,
  caseId,
  version,
  name,
  form,
  createdDate: date,
  revisionId: 'rev',
  fileFormat: 'hwp',
  fileSize: 1,
  savedAt,
  savedByName: '시험 저장자',
});
const edit = (version = 2) =>
  HttpResponse.json({
    document: record(undefined, version),
    fields: [],
    commonValues: [{ ...common, name: '사업장', sortOrder: 0, deleted: true }],
    writer,
    patient: {
      name: header.patient.name,
      phone: '',
      phoneCountry: 'KR',
      address: '',
      occupation: '',
      birthDate: '',
      rrn: '',
      canAccessRrn: false,
    },
    case: { name: header.name, diagnoses: [] },
  });
const error = (code: string, details: object = {}, status = 409) =>
  HttpResponse.json({ error: { code, details, traceId: 'S45-TEST' } }, { status });

function EditorProbe() {
  const { workId = '', documentId = '' } = useParams();
  const runtime = useAppRuntime();
  const work = runtime.workSession.get(workId);
  const draft = runtime.workSession.reviewDraft(workId, documentId);
  return (
    <>
      <h1>편집기 시험 {documentId}</h1>
      {draft?.compare && (
        <p>
          최신 저장본과 비교: {draft.name} /{' '}
          {work?.kind === 'edit' && work.valuesApplied && work.bytes[0]}
        </p>
      )}
    </>
  );
}

beforeEach(() => {
  vi.mocked(openDocument).mockResolvedValue({
    pageCount: 2,
    getPageSize: () => ({ width: 794, height: 1123 }),
    close: vi.fn(),
    renderPageToCanvas: vi.fn(),
    export: () => file,
    fillField: vi.fn(),
  } as unknown as Awaited<ReturnType<typeof openDocument>>);
  server.use(
    http.get(api + '/setup', () => HttpResponse.json({ installed: true })),
    http.get(api + '/me', () =>
      HttpResponse.json({
        id: 'staff1',
        loginName: '시험 직원',
        baseName: '시험 직원',
        role: 'staff',
        status: 'active',
        setupStep: null,
        recoveryEmail: null,
        recoveryNotice: null,
      }),
    ),
    http.get(api + casePath, () => HttpResponse.json(header)),
    http.get(api + detail, () => HttpResponse.json({ items: [record()] })),
    http.get(doc, () => HttpResponse.json(record())),
    http.get(
      doc + '/file',
      ({ request }) =>
        new HttpResponse(file, {
          headers: {
            'Content-Type': 'application/x-hwp',
            'X-Wccm-Version': new URL(request.url).searchParams.get('version') ?? '',
          },
        }),
    ),
    http.get(doc + '/edit-values', () => edit()),
  );
});

afterEach(() => vi.restoreAllMocks());

function mount(initialPath: string, runtime = new AppRuntime(createQueryClient())) {
  const user = userEvent.setup();
  render(
    <App
      initialPath={initialPath}
      runtime={runtime}
      routes={routes.map((root) =>
        !root.children
          ? root
          : {
              ...root,
              children: [
                ...root.children.filter(
                  ({ path }) => path !== 'cases/:caseId/work/:workId/documents/:documentId',
                ),
                {
                  path: 'cases/:caseId/work/:workId/documents/:documentId',
                  element: <EditorProbe />,
                },
              ],
            },
      )}
    />,
  );
  return user;
}

async function newWork(count = 2, failSecond = false) {
  const runtime = new AppRuntime(createQueryClient());
  const forms: JobForm[] = Array.from({ length: count }, (_, i) => ({
    formId: String(i + 1),
    revisionId: 'rev',
    name: '가상 양식 ' + (i + 1),
    pageCount: 1,
    editionLabel: '시험 판',
    fileFormat: 'hwp',
    fields: [],
  }));
  const work = runtime.workSession.startNew(caseId, crypto.randomUUID(), forms, date);
  for (const row of work.documents) {
    await runtime.workSession.fill(
      work.id,
      row.id,
      {
        ...writer,
        commonValues: [],
        patient: { name: '시험 환자', phone: '', address: '', occupation: '', rrn: '' },
        caseName: '시험 사건',
        diagnosisText: '',
      },
      () =>
        failSecond && row.form.formId === '2'
          ? Promise.reject(new Error('시험 파일 실패'))
          : Promise.resolve(file),
    );
  }
  const user = mount(workPath + work.id, runtime);
  return { user, work, runtime };
}

function parseMeta(data: FormData): unknown {
  const meta = data.get('meta');
  if (typeof meta !== 'string') throw new Error('저장 요청에 문서 정보가 없습니다.');
  return JSON.parse(meta) as unknown;
}

const documentLoadWait = { timeout: 3000 };

async function openSaved() {
  const user = mount(detail);
  await user.click(await screen.findByRole('button', { name: '보관 문서' }, documentLoadWait));
  await screen.findByRole('heading', { name: '작성 문서 보기' }, documentLoadWait);
  return user;
}

it('작업을 새로 열 수 없는 주소는 작성 문서로 보내고 이유를 안내합니다', async () => {
  mount(workPath + 'missing');
  await screen.findByText(
    '문서 작업이 끝났습니다. 저장한 문서는 작성 문서 목록에 있습니다.',
    {},
    documentLoadWait,
  );
  expect(
    await screen.findByRole('table', { name: '작성 문서 목록' }, documentLoadWait),
  ).toBeVisible();
});

it('C21과 C22로 연 문서를 미리 보고, 첫 C25는 같은 버전의 저장값과 이름만 보냅니다', async () => {
  const calls: { key: string | null; keys: string[]; meta: unknown }[] = [];
  server.use(
    http.put(doc, async ({ request }) => {
      const data = await request.formData();
      calls.push({
        key: request.headers.get('Idempotency-Key'),
        keys: [...data.keys()],
        meta: parseMeta(data),
      });
      return HttpResponse.json({ id: documentId, version: 3, savedAt, savedByName: '이번 저장자' });
    }),
  );
  const user = await openSaved();
  expect(
    await screen.findByRole('img', { name: '문서 미리보기 1쪽' }, documentLoadWait),
  ).toBeVisible();
  expect(openDocument).toHaveBeenLastCalledWith(file, { forDisplay: true });
  await user.click(screen.getByRole('button', { name: /다음 쪽/ }));
  expect(screen.getByRole('img', { name: '문서 미리보기 2쪽' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: '확대' }));
  const name = screen.getByRole('textbox', { name: '문서 이름' });
  await user.clear(name);
  await user.type(name, '새 보관 이름');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await screen.findByText(/이번 저장자/, {}, documentLoadWait);
  expect(calls[0]?.key).toMatch(/^[a-f0-9-]{36}$/);
  expect(calls.map(({ keys, meta }) => ({ keys, meta }))).toEqual([
    {
      keys: ['meta'],
      meta: { version: 2, name: '새 보관 이름', ...writer, commonValues: [common] },
    },
  ]);
  expect(await findA11yViolations(document.body)).toEqual([]);
}, 10_000);

it('C23 버전 변경이면 C25 없이 두 이름을 비교한 뒤 최신 버전과 새 번호로 저장합니다', async () => {
  let version = 2;
  const put = vi.fn();
  server.use(
    http.get(doc, () =>
      HttpResponse.json(record(version === 2 ? '보관 문서' : '최신 이름', version)),
    ),
    http.get(doc + '/edit-values', () => edit(3)),
    http.put(doc, async ({ request }) => {
      const data = await request.formData();
      put(request.headers.get('Idempotency-Key'), parseMeta(data));
      return HttpResponse.json({ id: documentId, version: 4, savedAt, savedByName: '이번 저장자' });
    }),
  );
  const user = await openSaved();
  version = 3;
  const name = screen.getByRole('textbox', { name: '문서 이름' });
  await user.clear(name);
  await user.type(name, '내 이름');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  const compare = await screen.findByRole(
    'table',
    { name: '내 입력과 최신 저장값' },
    documentLoadWait,
  );
  expect(compare).toHaveTextContent('내 이름');
  expect(compare).toHaveTextContent('최신 이름');
  expect(put).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
  await waitFor(() => expect(name).toHaveValue('최신 이름'), documentLoadWait);
  expect(screen.getByRole('textbox', { name: /내 입력/ })).toHaveValue('내 이름');
  await user.clear(name);
  await user.type(name, '다시 고친 이름');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await waitFor(
    () =>
      expect(put).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ name: '다시 고친 이름', version: 3 }),
      ),
    documentLoadWait,
  );
}, 10_000);

it('C25 자체 충돌 뒤에는 새 요청 번호를 쓰고 변화 없는 저장을 따로 알립니다', async () => {
  let version = 2;
  const keys: Array<string | null> = [];
  server.use(
    http.get(doc, () =>
      HttpResponse.json(record(version === 2 ? '보관 문서' : '최신 이름', version)),
    ),
    http.get(doc + '/edit-values', () => edit(version)),
    http.put(doc, async ({ request }) => {
      keys.push(request.headers.get('Idempotency-Key'));
      const form = await request.formData();
      const sent = parseMeta(form) as { version: number; name: string };
      expect(sent.version).toBe(version);
      if (version === 2) {
        version = 3;
        return error('VERSION_CONFLICT');
      }
      expect(sent.name).toBe('최신 이름');
      return HttpResponse.json({
        id: documentId,
        version,
        savedAt,
        savedByName: '시험 저장자',
        unchanged: true,
      });
    }),
  );
  const user = await openSaved();
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await user.click(
    await screen.findByRole('button', { name: '최신 내용 불러오기' }, documentLoadWait),
  );
  await screen.findByRole('textbox', { name: /내 입력/ }, documentLoadWait);
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await screen.findByText('바뀐 것 없음', {}, documentLoadWait);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).not.toBe(keys[0]);
}, 10_000);

it('전체 저장은 이름 중복을 남기고 다음 문서를 저장하며 합계를 보여 줍니다', async () => {
  const sent: string[] = [];
  server.use(
    http.post(api + detail, async ({ request }) => {
      const data = await request.formData();
      const meta = parseMeta(data) as { id: string; name: string };
      sent.push(meta.name);
      expect(data.has('file')).toBe(true);
      return sent.length === 1
        ? error('DUPLICATE_VALUE', { fields: { name: 'duplicate' } })
        : HttpResponse.json(
            { id: meta.id, version: 1, createdDate: date, savedAt, savedByName: '시험 저장자' },
            { status: 201 },
          );
    }),
  );
  const { user } = await newWork();
  await user.click(await screen.findByRole('button', { name: '전체 저장' }));
  expect(await screen.findByText(/저장됨 1건.*저장 안 됨 1건/)).toBeVisible();
  expect(
    await within(screen.getByRole('complementary')).findByText(
      /같은 사건에 같은 이름의 문서가 있습니다/,
    ),
  ).toBeVisible();
  expect(sent).toEqual(['가상 양식 1 20261122', '가상 양식 2 20261122']);
});

it('전체 저장 중 불완전한 응답을 받으면 같은 요청 번호로 결과만 확인합니다', async () => {
  let key: string | null = null;
  let saved: object | undefined;
  const post = vi.fn();
  server.use(
    http.post(api + detail, async ({ request }) => {
      post();
      key = request.headers.get('Idempotency-Key');
      const data = await request.formData();
      const { id } = parseMeta(data) as { id: string };
      saved = { id, version: 1, savedAt, createdDate: date, savedByName: '시험 저장자' };
      return HttpResponse.json({ id }, { status: 201 });
    }),
    http.post(api + '/requests/:key/check', ({ params }) => {
      expect(params['key']).toBe(key);
      return HttpResponse.json({ status: 'done', resultStatus: 201, result: saved });
    }),
  );
  const { user } = await newWork(2, true);
  await user.click(await screen.findByRole('button', { name: '전체 저장' }));
  expect(await screen.findByText(/결과 모름 1건/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'PDF 내려받기' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await screen.findByText('저장된 것을 확인했습니다.', {}, { timeout: 8000 });
  expect(post).toHaveBeenCalledOnce();
});

it('E05: 끝내기에서 미저장 문서와 세 선택을 보여 주고 저장 성공 뒤에만 끝냅니다', async () => {
  let fail = true;
  server.use(
    http.post(api + detail, async ({ request }) => {
      const data = await request.formData();
      const { id } = parseMeta(data) as { id: string };
      return fail
        ? error('SERVER_BUSY', {}, 503)
        : HttpResponse.json(
            { id, version: 1, createdDate: date, savedAt, savedByName: '시험 저장자' },
            { status: 201 },
          );
    }),
  );
  const { user } = await newWork(1);
  const finish = await screen.findByRole('button', { name: '문서 작업 끝내기' });
  await user.click(finish);
  const dialog = await screen.findByRole('dialog', { name: '저장하지 않은 문서가 1개 있습니다' });
  expect(dialog).toHaveTextContent('가상 양식 1 20261122');
  expect(within(dialog).getByRole('button', { name: '계속 편집' })).toHaveFocus();
  expect(within(dialog).getByRole('button', { name: '변경 버리기' })).toBeVisible();
  await user.keyboard('{Escape}');
  expect(dialog).not.toBeInTheDocument();
  await user.click(finish);
  await user.click(screen.getByRole('button', { name: '미저장 1개 저장하고 끝내기' }));
  await screen.findByText(/모든 문서의 저장이 확인되지 않아/);
  expect(screen.getByRole('textbox', { name: '문서 이름' })).toHaveValue('가상 양식 1 20261122');
  fail = false;
  await user.click(finish);
  await user.click(screen.getByRole('button', { name: '미저장 1개 저장하고 끝내기' }));
  await screen.findByRole('table', { name: '작성 문서 목록' });
  expect(screen.queryByRole('heading', { name: '새 문서 작성' })).not.toBeInTheDocument();
});

it('미저장 문서가 여러 개일 때 화면을 떠나면 문서 목록과 세 선택을 보여 줍니다', async () => {
  const { user, work, runtime } = await newWork();
  await user.click(await screen.findByRole('link', { name: /시험 환자.*시험 사건/ }));
  const dialog = await screen.findByRole('dialog', { name: '저장하지 않은 문서가 2개 있습니다' });
  expect(dialog).toHaveTextContent('가상 양식 1 20261122');
  expect(dialog).toHaveTextContent('가상 양식 2 20261122');
  expect(within(dialog).getByRole('button', { name: '미저장 2개 저장하고 끝내기' })).toBeEnabled();
  await user.click(within(dialog).getByRole('button', { name: '변경 버리기' }));
  await screen.findByRole('table', { name: '작성 문서 목록' });
  expect(runtime.workSession.get(work.id)).toBeUndefined();
});

it('문서만 삭제되면 B11을 확인한 뒤 해당 문서의 작업 결과를 폐기합니다', async () => {
  const user = await openSaved();
  await screen.findByText(/시험 환자.*시험 사건/);
  const readCase = vi.fn();
  server.use(
    http.get(api + casePath, ({ request }) => {
      if (!request.headers.has('X-Wccm-Auto-Check')) readCase();
      return HttpResponse.json(header);
    }),
    http.get(doc + '/edit-values', () => error('TARGET_DELETED', { target: 'document' }, 404)),
  );
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await screen.findByText(/삭제된 문서입니다.*저장, 다운로드, 인쇄/);
  expect(screen.queryByRole('textbox', { name: '문서 이름' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '문서 작업 끝내기' })).toBeVisible();
  expect(readCase).toHaveBeenCalledOnce();
});

it('H02: 저장 응답의 JOB_ENDED 뒤 B11로 사건 삭제를 확인하고 나머지 저장을 멈춥니다', async () => {
  let gone = false;
  const post = vi.fn();
  server.use(
    http.get(api + casePath, () =>
      gone ? error('TARGET_DELETED', { target: 'case' }, 404) : HttpResponse.json(header),
    ),
    http.post(api + detail, () => {
      post();
      gone = true;
      return error('JOB_ENDED');
    }),
  );
  const { user, work, runtime } = await newWork();
  await user.click(await screen.findByRole('button', { name: '전체 저장' }));
  expect(
    await screen.findByText(/이 사건은 다른 직원이 삭제했습니다.*문서 작업을 끝냈고/),
  ).toBeVisible();
  expect(screen.getByRole('link', { name: '환자 찾기로' })).toBeVisible();
  expect(runtime.workSession.get(work.id)).toBeUndefined();
  expect(post).toHaveBeenCalledOnce();
});

it('B11 자동 확인에서만 머리글을 붙이고 사건 삭제 화면으로 바뀝니다', async () => {
  const headers: boolean[] = [];
  server.use(
    http.get(api + casePath, ({ request }) => {
      const automatic = request.headers.has('X-Wccm-Auto-Check');
      headers.push(automatic);
      return automatic
        ? error('TARGET_DELETED', { target: 'case' }, 404)
        : HttpResponse.json(header);
    }),
  );
  await newWork(1);
  await screen.findByText(/시험 환자.*시험 사건/);
  await act(() => {
    window.dispatchEvent(new Event('focus'));
    return Promise.resolve();
  });
  await screen.findByText(/이 사건은 다른 직원이 삭제했습니다.*문서 작업을 끝냈고/);
  expect(headers).toEqual([false, true]);
});

it('H02: B11이 저장 도중 사건 삭제를 확인하면 뒤늦은 저장 응답을 표시하지 않습니다', async () => {
  let gone = false;
  let sendReply!: () => void;
  const holdReply = new Promise<void>((resolve) => {
    sendReply = resolve;
  });
  let requestStarted = false;
  server.use(
    http.get(api + casePath, () =>
      gone ? error('TARGET_DELETED', { target: 'case' }, 404) : HttpResponse.json(header),
    ),
    http.post(api + detail, async ({ request }) => {
      const { id } = parseMeta(await request.formData()) as { id: string };
      requestStarted = true;
      await holdReply;
      return HttpResponse.json(
        { id, version: 1, createdDate: date, savedAt, savedByName: '늦은 응답' },
        { status: 201 },
      );
    }),
  );
  const { user, work, runtime } = await newWork();
  try {
    await screen.findByText(/시험 환자.*시험 사건/);
    await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
    await waitFor(() => expect(requestStarted).toBe(true));
    gone = true;
    await act(() => {
      window.dispatchEvent(new Event('focus'));
      return Promise.resolve();
    });
    await screen.findByText(/이 사건은 다른 직원이 삭제했습니다/);
  } finally {
    await act(() => {
      sendReply();
      return holdReply;
    });
  }
  expect(runtime.workSession.get(work.id)).toBeUndefined();
  expect(screen.queryByText('저장했습니다.', { exact: true })).not.toBeInTheDocument();
});

it('채우기 실패와 쪽 수 변화를 보여 주고 실패한 문서만 다시 채웁니다', async () => {
  server.use(
    http.get(
      api + '/document-jobs/:job/forms/:form/file',
      () =>
        new HttpResponse(file, {
          headers: { 'Content-Type': 'application/x-hwp' },
        }),
    ),
  );
  let pageReads = 0;
  vi.mocked(openDocument).mockResolvedValueOnce({
    get pageCount() {
      return ++pageReads === 1 ? 2 : 3;
    },
    close: vi.fn(),
    export: () => file,
  } as unknown as Awaited<ReturnType<typeof openDocument>>);
  const { user, work } = await newWork(2, true);
  expect(
    await screen.findByText('쪽 수가 양식과 다릅니다. 미리보기에서 확인하세요.'),
  ).toBeVisible();
  const second = work.documents[1]!;
  await user.click(await screen.findByRole('button', { name: /가상 양식 2 20261122/ }));
  expect(await screen.findByText(/이 문서는 값을 채우지 못해 미리보기가 없습니다/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: '이 문서만 다시 채우기' }));
  expect(await screen.findByRole('img', { name: '문서 미리보기 1쪽' })).toBeVisible();
  await user.click(screen.getByRole('link', { name: '편집기로 열기' }));
  expect(await screen.findByRole('heading', { name: '편집기 시험 ' + second.id })).toBeVisible();
});

const leaveMine =
  '최신 내용을 불러온 뒤 아직 저장하지 않은 문서가 있습니다. 나가면 옆에 남겨 둔 "내 입력"도 남지 않습니다.';

async function createReceipt(request: Request, version = 1) {
  const { id } = parseMeta(await request.formData()) as { id: string };
  return { id, version, createdDate: date, savedAt, savedByName: '시험 저장자' };
}

async function conflictSaved() {
  const user = await openSaved();
  server.use(
    http.put(doc, () => error('VERSION_CONFLICT')),
    http.get(doc, () => HttpResponse.json(record('새 이름', 3))),
  );
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 내 이름');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await screen.findByRole('link', { name: '편집기에서 비교하기' });
  return user;
}

it('보완 R1: 본문을 바꾼 문서의 충돌에서는 편집기에 본문과 비교 요청을 넘깁니다', async () => {
  const runtime = new AppRuntime(createQueryClient());
  const work = runtime.workSession.startEdit(
    (await edit().json()) as DocumentEditValues,
    Uint8Array.of(45),
    { valuesApplied: true },
  );
  const fileRead = vi.fn();
  server.use(
    http.put(doc, async ({ request }) => {
      expect((await request.formData()).has('file')).toBe(true);
      return error('VERSION_CONFLICT');
    }),
    http.get(doc, () => HttpResponse.json(record('새 이름', 3))),
    http.get(doc + '/file', () => {
      fileRead();
      return HttpResponse.error();
    }),
  );
  const user = mount(workPath + work.id, runtime);
  await user.click(await screen.findByRole('button', { name: '이 문서 저장' }));
  const compare = await screen.findByRole('link', { name: '편집기에서 비교하기' });
  expect(screen.queryByRole('button', { name: '최신 내용 불러오기' })).not.toBeInTheDocument();
  await user.click(compare);
  expect(await screen.findByText('최신 저장본과 비교: 보관 문서 / 45')).toBeVisible();
  expect(fileRead).not.toHaveBeenCalled();
});

it('보완 R3: 이름 충돌 비교와 도움말을 시안대로 표시합니다', async () => {
  const user = await conflictSaved();
  expect(screen.getByRole('alert')).toHaveTextContent(
    '다른 직원이 이 문서를 먼저 저장했습니다. 내 수정은 이 화면에 그대로 있습니다. 편집기에서 최신 저장본을 옆에 띄워 비교하고 필요한 부분을 옮긴 뒤 저장하세요. 덮어쓰거나 자동으로 합치지 않습니다.',
  );
  expect(screen.getByRole('columnheader', { name: '내 입력 (저장 안 됨)' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
  const mine = await screen.findByRole('textbox', { name: /내 입력/ });
  expect(mine).toHaveAccessibleDescription(
    '충돌 전 내가 입력한 문서 이름입니다. 필요한 부분을 복사해 위 칸에 옮기세요. 저장하면 이 칸은 사라집니다. 본문 수정은 편집기에서 최신 저장본과 나란히 비교합니다.',
  );
});

it('보완 R2: 두 종료 경로에서 옆에 남겨 둔 입력을 알립니다', async () => {
  const user = await conflictSaved();
  await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
  await screen.findByRole('textbox', { name: /내 입력/ });
  for (const trigger of [
    screen.getByRole('button', { name: '문서 작업 끝내기' }),
    screen.getByRole('link', { name: /시험 환자.*시험 사건/ }),
  ]) {
    await user.click(trigger);
    expect(await screen.findByRole('dialog')).toHaveTextContent(leaveMine);
    await user.keyboard('{Escape}');
  }
}, 10_000);

it('보완 R4: 전체 저장에서 실패만 다시 보내고 충돌 문서를 열어 해결하면 결과 안내를 숨깁니다', async () => {
  const saves: string[] = [];
  server.use(
    http.post(api + detail, async ({ request }) => {
      const { name, id } = parseMeta(await request.formData()) as { name: string; id: string };
      saves.push(name);
      if (name.startsWith('가상 양식 1') && saves.filter((sent) => sent === name).length === 1)
        return error('SERVER_BUSY', {}, 503);
      return HttpResponse.json(
        { id, version: 1, createdDate: date, savedAt, savedByName: '시험 저장자' },
        { status: 201 },
      );
    }),
  );
  const { user, work } = await newWork(3);
  const scope = within(await screen.findByRole('navigation', { name: '이번 작업의 문서' }));
  const pick = (n: number) => scope.getByRole('button', { name: new RegExp('가상 양식 ' + n) });
  await user.click(screen.getByRole('button', { name: '전체 저장' }));
  await screen.findByText(/저장됨 2건.*저장 안 됨 1건/);
  const second = work.documents[1]!;
  const secondUrl = api + '/documents/' + second.id;
  server.use(
    http.put(secondUrl, () => error('VERSION_CONFLICT')),
    http.get(secondUrl, () =>
      HttpResponse.json({ ...record('가상 양식 2 최신', 2), id: second.id }),
    ),
    http.get(
      secondUrl + '/file',
      () =>
        new HttpResponse(file, {
          headers: { 'Content-Type': 'application/x-hwp', 'X-Wccm-Version': '2' },
        }),
    ),
  );
  await user.click(pick(2));
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await screen.findByRole('link', { name: '편집기에서 비교하기' });
  await user.click(pick(3));
  await user.click(screen.getByRole('button', { name: '실패한 문서 다시 저장' }));
  await waitFor(() =>
    expect(saves).toEqual([
      '가상 양식 1 20261122',
      '가상 양식 2 20261122',
      '가상 양식 3 20261122',
      '가상 양식 1 20261122',
    ]),
  );
  const summary = await screen.findByText(
    /충돌 1건\(가상 양식 2 20261122 수정\)은 다른 직원의 저장을 덮어쓰지 않도록 다시 저장하지 않습니다/,
  );
  expect(summary).toBeVisible();
  expect(screen.queryByText(/저장 안 됨 0건|결과 모름 0건/)).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: '충돌 문서 열기' }));
  await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
  await screen.findByRole('textbox', { name: /내 입력/ });
  server.use(
    http.get(secondUrl + '/edit-values', async () => {
      const data = (await edit(2).json()) as DocumentEditValues;
      return HttpResponse.json({
        ...data,
        document: { ...data.document, id: second.id, name: '가상 양식 2 최신' },
        commonValues: [],
      });
    }),
    http.put(secondUrl, () =>
      HttpResponse.json({
        id: second.id,
        version: 2,
        savedAt,
        savedByName: '시험 저장자',
        unchanged: true,
      }),
    ),
  );
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: '충돌 문서 열기' })).not.toBeInTheDocument(),
  );
  expect(screen.queryByText(/저장됨 \d건/)).not.toBeInTheDocument();
}, 10_000);

it('보완 R5·E05: 이동 창이 열려 있는 동안 저장을 확인하면 최신 문서 목록으로 원래 목적지까지 저장합니다', async () => {
  let release: (() => void) | undefined;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  server.use(
    http.post(api + detail, async ({ request }) => {
      const receipt = await createReceipt(request);
      if (++calls === 1) await wait;
      return HttpResponse.json(receipt, { status: 201 });
    }),
  );
  server.use(http.get(api + '/my-cases', () => HttpResponse.json({ items: [], nextCursor: null })));
  const { user } = await newWork();
  try {
    await user.click(await screen.findByRole('button', { name: '이 문서 저장' }));
    await waitFor(() => expect(calls).toBe(1));
    await user.click(screen.getByRole('link', { name: '마이페이지' }));
    const dialog = await screen.findByRole('dialog', { name: '저장하지 않은 문서가 2개 있습니다' });
    const save = within(dialog).getByRole('button', { name: /저장하고 끝내기/ });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(
      '저장 중인 문서가 있습니다. 처리가 끝날 때까지 기다리세요.',
    );
    release?.();
    const updated = await screen.findByRole('dialog', {
      name: '저장하지 않은 문서가 1개 있습니다',
    });
    expect(updated).toHaveTextContent('가상 양식 2 20261122');
    expect(updated).not.toHaveTextContent('가상 양식 1 20261122');
    await user.click(within(updated).getByRole('button', { name: '미저장 1개 저장하고 끝내기' }));
    expect(await screen.findByRole('heading', { name: '마이페이지' })).toBeVisible();
    expect(calls).toBe(2);
  } finally {
    release?.();
  }
});

it('보완 E05: 작업 끝내기에서 변경을 버리면 저장 요청 없이 작성 문서 목록으로 돌아갑니다', async () => {
  const post = vi.fn();
  server.use(
    http.post(api + detail, () => {
      post();
      return HttpResponse.error();
    }),
  );
  const { user } = await newWork(1);
  await user.click(await screen.findByRole('button', { name: '문서 작업 끝내기' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '변경 버리기' }));
  expect(await screen.findByRole('table', { name: '작성 문서 목록' })).toBeVisible();
  expect(post).not.toHaveBeenCalled();
});

it('보완 결과 확인: 다시 확인은 같은 번호를 조회하고 저장을 재전송하지 않습니다', async () => {
  let key: string | null = null;
  let receipt: Awaited<ReturnType<typeof createReceipt>>;
  const post = vi.fn();
  const confirm = vi.fn();
  server.use(
    http.post(api + detail, async ({ request }) => {
      post();
      key = request.headers.get('Idempotency-Key');
      receipt = await createReceipt(request);
      return HttpResponse.json({ id: receipt.id }, { status: 201 });
    }),
    http.post(api + '/requests/:key/check', ({ params }) => {
      expect(params['key']).toBe(key);
      confirm();
      return confirm.mock.calls.length === 1
        ? error('SERVER_BUSY', {}, 503)
        : HttpResponse.json({ status: 'done', resultStatus: 201, result: receipt });
    }),
  );
  const { user } = await newWork(1);
  await user.click(await screen.findByRole('button', { name: '이 문서 저장' }));
  await user.click(await screen.findByRole('button', { name: '다시 확인' }, { timeout: 8000 }));
  await screen.findByText('저장된 것을 확인했습니다.');
  expect(post).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledTimes(2);
});

function putWaitingUnit(runtime: AppRuntime) {
  runtime.putUnit({
    id: 'test-waiting',
    action: '저장',
    scope: 'business',
    dirty: false,
    phase: 'unknown',
    canSave: false,
    save: () => Promise.resolve('pending'),
    check: () => Promise.resolve(),
    leave: () => undefined,
    resume: () => undefined,
  });
}

it('보완 R5: 저장 단위 변화 없이 열린 이동 창 정보만 바뀌어도 바로 표시합니다', async () => {
  const runtime = new AppRuntime(createQueryClient());
  const user = mount(detail, runtime);
  await screen.findByRole('button', { name: '보관 문서' });
  await act(() => {
    putWaitingUnit(runtime);
    runtime.setWorkLeaveDialog(() => (
      <div role="dialog" aria-label="이동 시험">
        처음 상태
      </div>
    ));
    return Promise.resolve();
  });
  await user.click(screen.getByRole('link', { name: '마이페이지' }));
  expect(await screen.findByRole('dialog', { name: '이동 시험' })).toHaveTextContent('처음 상태');
  await act(() => {
    runtime.setWorkLeaveDialog(() => (
      <div role="dialog" aria-label="이동 시험">
        최신 상태
      </div>
    ));
    return Promise.resolve();
  });
  expect(screen.getByRole('dialog', { name: '이동 시험' })).toHaveTextContent('최신 상태');
});

it('보완 R7: 다른 저장 결과를 기다리면 S-40 문서 열기를 막고 공용 이유를 연결합니다', async () => {
  const runtime = new AppRuntime(createQueryClient());
  const user = mount(detail, runtime);
  const open = await screen.findByRole('button', { name: '보관 문서' });
  const request = vi.fn();
  server.use(
    http.get(doc, () => {
      request();
      return HttpResponse.json(record());
    }),
  );
  await act(() => {
    putWaitingUnit(runtime);
    return Promise.resolve();
  });
  expect(open).toHaveAttribute('aria-disabled', 'true');
  expect(open).toHaveAccessibleDescription('이 영역의 저장 결과를 확인한 뒤 다시 진행하세요.');
  await user.click(open);
  expect(request).not.toHaveBeenCalled();
  await act(() => {
    runtime.removeUnit('test-waiting');
    return Promise.resolve();
  });
  await user.click(open);
  expect(await screen.findByRole('heading', { name: '작성 문서 보기' })).toBeVisible();
  expect(request).toHaveBeenCalledOnce();
});

it('보완 R8: 미리보기 준비 중에는 쪽 수를 표시하지 않고 실패 뒤 다시 볼 수 있습니다', async () => {
  let fail: (() => void) | undefined;
  vi.mocked(openDocument).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = () => reject(new Error('시험 미리보기 실패'));
      }),
  );
  const user = await openSaved();
  expect(await screen.findByText('미리보기를 불러오는 중입니다…')).toBeVisible();
  expect(screen.queryByText('0 / 0쪽')).not.toBeInTheDocument();
  fail?.();
  await user.click(await screen.findByRole('button', { name: '다시 보기' }));
  expect(await screen.findByRole('img', { name: '문서 미리보기 1쪽' })).toBeVisible();
});

it('R8: 보관 문서 수정의 위치 표시 링크와 취소는 같은 S-45로 돌아갑니다', async () => {
  const user = await openSaved();
  for (const action of ['취소', '보관 문서']) {
    await user.click(screen.getByRole('link', { name: '수정하기 (값 확인 후 편집기)' }));
    await screen.findByRole('heading', { name: '보관 문서 수정' });
    await user.click(await screen.findByRole('link', { name: action }));
    await screen.findByRole('heading', { name: '작성 문서 보기' });
  }
});

function outputFile(name: string, type: string, version?: number) {
  return new HttpResponse(file, {
    headers: {
      'Content-Type': type,
      'Content-Length': String(file.byteLength),
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
      ...(version && { 'X-Wccm-Version': String(version) }),
    },
  });
}

function sendWrongLength(path: string, type: string, version?: number) {
  const original = globalThis.fetch.bind(globalThis);
  const filePath = new URL(path).pathname;
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, options) => {
    const url = new URL(input instanceof Request ? input.url : String(input), api);
    if (url.pathname !== filePath) return original(input, options);
    return Promise.resolve(
      new Response(file, {
        headers: {
          'Content-Type': type,
          'Content-Length': '2',
          'Content-Disposition': "attachment; filename*=UTF-8''test",
          ...(version && { 'X-Wccm-Version': String(version) }),
        },
      }),
    );
  });
}

function watchDownload() {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:review-test');
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return { create, click };
}

function allowNewDocumentSave() {
  server.use(
    http.post(api + detail, async ({ request }) => {
      const { id } = parseMeta(await request.formData()) as { id: string };
      return HttpResponse.json(
        { id, version: 1, createdDate: date, savedAt, savedByName: '시험 저장자' },
        { status: 201 },
      );
    }),
  );
}

it('E04: 저장한 버전만 내보내고 이름을 고치면 다시 막습니다', async () => {
  allowNewDocumentSave();
  const { user, work } = await newWork();
  const hwp = await screen.findByRole('button', { name: 'HWP 내려받기' });
  const disabled = '다운로드와 인쇄는 저장에 성공한 뒤에 할 수 있습니다.';
  expect(hwp).toHaveAttribute('aria-disabled', 'true');
  expect(hwp).toHaveAccessibleDescription(disabled);
  expect(screen.getByRole('button', { name: '인쇄' })).toHaveAttribute('aria-disabled', 'true');
  const { create } = watchDownload();
  const read = vi.fn();
  server.use(
    http.get(api + '/documents/' + work.documents[0]?.id + '/file', ({ request }) => {
      read(new URL(request.url).search);
      return outputFile('저장 문서.hwp', 'application/x-hwp', 1);
    }),
  );
  await user.click(hwp);
  expect(read).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await waitFor(() => expect(hwp).not.toHaveAttribute('aria-disabled'));
  await user.click(hwp);
  await screen.findByText(/HWP 파일을 내려받았습니다/);
  expect(read).toHaveBeenCalledExactlyOnceWith('?version=1&format=original&download=true');
  expect(create).toHaveBeenCalledOnce();
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  expect(hwp).toHaveAttribute('aria-disabled', 'true');
  expect(screen.getByRole('button', { name: '인쇄' })).toHaveAccessibleDescription(disabled);
});

it('C22: 충돌 때 최신 정보와 원본을 표시하고 사용자가 다시 눌러야 내려받습니다', async () => {
  const user = await openSaved();
  const { create } = watchDownload();
  const requests: string[] = [];
  server.use(
    http.get(doc, () => HttpResponse.json(record('최신 문서', 3))),
    http.get(doc + '/file', ({ request }) => {
      const query = new URL(request.url).searchParams;
      requests.push(query.toString());
      if (query.get('version') === '2') return error('VERSION_CONFLICT');
      return query.has('download')
        ? outputFile('최신 문서.pdf', 'application/pdf', 3)
        : outputFile('최신 문서.hwp', 'application/x-hwp', 3);
    }),
  );
  const pdf = screen.getByRole('button', { name: 'PDF 내려받기' });
  await user.click(pdf);
  expect(await screen.findByRole('heading', { name: '최신 문서' })).toBeVisible();
  expect(screen.getByText(/다른 직원이 이 문서를 먼저 저장했습니다.*다시 받/)).toBeVisible();
  expect(create).not.toHaveBeenCalled();
  await user.click(pdf);
  expect(await screen.findByText('PDF 파일을 내려받았습니다.')).toBeVisible();
  expect(requests).toEqual([
    'version=2&format=pdf&download=true',
    'version=3&format=original',
    'version=3&format=pdf&download=true',
  ]);
});

it.each([
  ['timeout', true, /시간/, true],
  ['font', false, /관리자에게 양식 확인/, false],
] as const)(
  'C22: 변환 오류 %s의 이유와 다시 받기를 표시합니다',
  async (reason, retryable, message, retry) => {
    const user = await openSaved();
    const { create } = watchDownload();
    server.use(
      http.get(doc + '/file', () =>
        error('CONVERT_FAILED', { failures: [{ documentId, reason, retryable }] }, 500),
      ),
    );
    await user.click(screen.getByRole('button', { name: 'PDF 내려받기' }));
    expect(await screen.findByText(message)).toBeVisible();
    const retryButton = screen.queryByRole('button', { name: '다시 받기' });
    if (retry) expect(retryButton).toBeEnabled();
    else expect(retryButton).not.toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  },
);

it('인쇄는 C22 원본의 모든 쪽을 그려 한 번 열고 창이 닫히면 치웁니다', async () => {
  const user = await openSaved();
  const requests: string[] = [];
  server.use(
    http.get(doc + '/file', ({ request }) => {
      requests.push(new URL(request.url).search);
      return outputFile('보관 문서.hwp', 'application/x-hwp', 2);
    }),
  );
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  await user.click(screen.getByRole('button', { name: '인쇄' }));
  expect(await screen.findByText(/인쇄 창을 열었습니다/)).toBeVisible();
  expect(requests).toEqual(['?version=2&format=original']);
  expect(openDocument).toHaveBeenLastCalledWith(file, { forDisplay: true });
  expect(print).toHaveBeenCalledOnce();
  expect(document.querySelectorAll('.document-print canvas')).toHaveLength(2);
  window.dispatchEvent(new Event('afterprint'));
  expect(document.querySelector('.document-print')).toBeNull();
});

it('E06: 형식을 고르고 일부 실패에서 동의 뒤 받은 ZIP의 빠진 문서를 표시합니다', async () => {
  allowNewDocumentSave();
  const { user, work } = await newWork(3);
  const { create } = watchDownload();
  const [first, second, third] = work.documents;
  const send = vi.fn();
  server.use(
    http.post(api + '/documents/export', async ({ request }) => {
      const body = (await request.json()) as { allowPartial: boolean };
      send(body);
      if (!body.allowPartial)
        return error(
          'CONVERT_FAILED',
          {
            failures: [{ documentId: second?.id, reason: 'font', retryable: false }],
          },
          500,
        );
      const response = outputFile('시험 사건.zip', 'application/zip');
      response.headers.set('X-Wccm-Export-Excluded', `${third?.id.toUpperCase()}, ${third?.id}`);
      return response;
    }),
  );
  const zip = await screen.findByRole('button', { name: '모두 내려받기 (ZIP)' }, { timeout: 4000 });
  expect(zip).toHaveAttribute('aria-disabled', 'true');
  await user.click(screen.getByRole('button', { name: '전체 저장' }));
  await waitFor(() => expect(zip).not.toHaveAttribute('aria-disabled'));
  await user.click(zip);
  const format = screen.getByRole('dialog', { name: '파일 형식을 고르세요' });
  expect(within(format).getByRole('radio', { name: 'HWP' })).toBeChecked();
  await user.click(within(format).getByRole('radio', { name: 'PDF' }));
  await user.click(within(format).getByRole('button', { name: '내려받기' }));
  const partial = await screen.findByRole('dialog', { name: '일부 파일을 만들지 못했습니다' });
  expect(
    within(partial).getByText(
      /가상 양식 2 20261122.*PDF로 바꾸지 못했습니다.*글꼴.*관리자에게 양식 확인/,
    ),
  ).toBeVisible();
  expect(create).not.toHaveBeenCalled();
  await user.click(within(partial).getByRole('button', { name: '성공한 파일만 받기' }));
  expect(
    await screen.findByText(
      '성공한 파일만 ZIP으로 내려받았습니다. 실패한 1개는 포함되지 않았습니다.',
    ),
  ).toBeVisible();
  const excluded = screen.getByRole('list', { name: '빠진 문서' });
  expect(within(excluded).getAllByRole('listitem')).toHaveLength(1);
  expect(excluded).toHaveTextContent('가상 양식 3 20261122');
  const documents = [first, second, third].map((row) => ({ id: row?.id, version: 1 }));
  expect(send.mock.calls).toEqual([
    [{ caseId, format: 'pdf', documents, allowPartial: false }],
    [{ caseId, format: 'pdf', documents, allowPartial: true }],
  ]);
  expect(create).toHaveBeenCalledOnce();
});

async function openZip(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '모두 내려받기 (ZIP)' }));
  return screen.getByRole('dialog', { name: '파일 형식을 고르세요' });
}

it('E06: 저장 문서가 1개면 고른 형식의 C22 파일만 받습니다', async () => {
  allowNewDocumentSave();
  const { user, work } = await newWork();
  const { create } = watchDownload();
  const send = vi.fn();
  server.use(
    http.post(api + '/documents/export', () => {
      send('C27');
      return HttpResponse.error();
    }),
    http.get(api + '/documents/' + work.documents[0]?.id + '/file', ({ request }) => {
      send(new URL(request.url).search);
      return outputFile('시험 저장.pdf', 'application/pdf', 1);
    }),
  );
  await user.click(await screen.findByRole('button', { name: '이 문서 저장' }));
  await screen.findByText('저장했습니다.', { exact: true });
  const format = await openZip(user);
  expect(within(format).getByText('저장된 문서 한 개를 선택한 형식으로 받습니다.')).toBeVisible();
  expect(await findA11yViolations(format)).toEqual([]);
  await user.click(within(format).getByRole('radio', { name: 'PDF' }));
  await user.click(within(format).getByRole('button', { name: '내려받기' }));
  expect(await screen.findByText('PDF 파일을 내려받았습니다.')).toBeVisible();
  expect(send).toHaveBeenCalledExactlyOnceWith('?version=1&format=pdf&download=true');
  expect(create).toHaveBeenCalledOnce();
});

it.each([false, true])(
  'C27 삭제 응답은 B11로 사건 삭제를 가립니다 (사건 삭제 %s)',
  async (caseDeleted) => {
    allowNewDocumentSave();
    const caseCheck = vi.fn();
    let zipRejected = false;
    server.use(
      http.get(api + casePath, ({ request }) => {
        // 화면 준비와 자동 확인에는 ZIP 실패 뒤의 사건 상태를 적용하지 않습니다.
        if (!zipRejected || request.headers.has('X-Wccm-Auto-Check'))
          return HttpResponse.json(header);
        caseCheck();
        return caseDeleted
          ? error('TARGET_DELETED', { target: 'case' }, 404)
          : HttpResponse.json(header);
      }),
    );
    const { user, work } = await newWork();
    const { create } = watchDownload();
    server.use(
      http.post(api + '/documents/export', () => {
        zipRejected = true;
        return error(
          'TARGET_DELETED',
          { target: 'document', documentIds: [work.documents[0]?.id] },
          404,
        );
      }),
    );
    await screen.findByRole('link', { name: '시험 환자 · 시험 사건' }, documentLoadWait);
    await user.click(screen.getByRole('button', { name: '전체 저장' }));
    const saved = screen.getByRole('navigation', { name: '이번 작업의 문서' });
    await waitFor(() => expect(within(saved).getAllByText('저장됨')).toHaveLength(2));
    const format = await openZip(user);
    await user.click(within(format).getByRole('button', { name: '내려받기' }));
    if (caseDeleted) {
      expect(await screen.findByText(/이 사건은 다른 직원이 삭제했습니다/)).toBeVisible();
      expect(
        screen.queryByRole('navigation', { name: '이번 작업의 문서' }),
      ).not.toBeInTheDocument();
    } else {
      const deleted = await screen.findByRole('list', { name: '지워진 문서' });
      expect(deleted).toHaveTextContent('가상 양식 1 20261122');
      expect(within(saved).getAllByText('저장됨')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'PDF 내려받기' })).toHaveAccessibleDescription(
        '삭제된 문서는 내려받거나 인쇄할 수 없습니다.',
      );
    }
    expect(caseCheck).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  },
);

it.each(['VERSION_CONFLICT', 'bad-size'] as const)(
  'C27에서 %s이면 ZIP 주소를 열지 않습니다',
  async (failure) => {
    allowNewDocumentSave();
    const { user, work } = await newWork();
    const { create } = watchDownload();
    if (failure === 'bad-size') sendWrongLength(api + '/documents/export', 'application/zip');
    else
      server.use(
        http.post(api + '/documents/export', () =>
          error(failure, {
            conflicts: [{ documentId: work.documents[1]?.id, latestVersion: 2 }],
          }),
        ),
      );
    await user.click(await screen.findByRole('button', { name: '전체 저장' }));
    const list = screen.getByRole('navigation', { name: '이번 작업의 문서' });
    await waitFor(() => expect(within(list).getAllByText('저장됨')).toHaveLength(2));
    const format = await openZip(user);
    await user.click(within(format).getByRole('button', { name: '내려받기' }));
    if (failure === 'VERSION_CONFLICT')
      expect(await screen.findByRole('list', { name: '충돌 문서' })).toHaveTextContent(
        '가상 양식 2 20261122',
      );
    else
      expect(await screen.findByText('내려받기를 끝내지 못했습니다. 다시 받으세요.')).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  },
);

it.each(['SERVER_BUSY', 'bad-size'] as const)(
  'C22에서 %s이면 안내를 보이고 다운로드를 막습니다',
  async (failure) => {
    const user = await openSaved();
    const { create } = watchDownload();
    if (failure === 'bad-size') sendWrongLength(doc + '/file', 'application/pdf', 2);
    else server.use(http.get(doc + '/file', () => error(failure, {}, 503)));
    await user.click(screen.getByRole('button', { name: 'PDF 내려받기' }));
    expect(
      await screen.findByText(
        failure === 'SERVER_BUSY'
          ? /잠시 뒤 다시 받으세요/
          : '내려받기를 끝내지 못했습니다. 다시 받으세요.',
      ),
    ).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  },
);

it('C22의 응답 전에 이름을 고치면 이전 버전의 파일을 내려받지 않습니다', async () => {
  const user = await openSaved();
  const { create } = watchDownload();
  let sendResponse: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    sendResponse = resolve;
  });
  server.use(
    http.get(doc + '/file', async () => {
      await wait;
      return outputFile('보관 문서.pdf', 'application/pdf', 2);
    }),
  );
  await user.click(screen.getByRole('button', { name: 'PDF 내려받기' }));
  await screen.findByRole('button', { name: '처리하는 중입니다…' });
  expect(screen.getByRole('button', { name: '인쇄' })).toHaveAccessibleDescription(
    '처리가 끝날 때까지 기다리세요.',
  );
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  sendResponse();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'PDF 내려받기' })).toHaveAttribute(
      'aria-disabled',
      'true',
    ),
  );
  expect(create).not.toHaveBeenCalled();
  expect(await screen.findByText('저장한 문서가 바뀌었습니다. 다시 시도하세요.')).toBeVisible();
});

it('C22 삭제 응답이 내려받는 중의 이름 수정보다 우선합니다', async () => {
  const user = await openSaved();
  const { create } = watchDownload();
  let respond!: () => void;
  const responseReady = new Promise<void>((resolve) => {
    respond = resolve;
  });
  server.use(
    http.get(api + casePath, () => HttpResponse.json(header)),
    http.get(doc + '/file', async () => {
      await responseReady;
      return error('TARGET_DELETED', { target: 'document' }, 404);
    }),
  );
  await user.click(screen.getByRole('button', { name: 'PDF 내려받기' }));
  await screen.findByRole('button', { name: '처리하는 중입니다…' });
  const name = screen.getByRole('textbox', { name: '문서 이름' });
  try {
    await user.type(name, ' 수정');
  } finally {
    respond();
  }
  expect(await screen.findByText(/삭제된 문서입니다.*저장, 다운로드, 인쇄/)).toBeVisible();
  expect(screen.queryByText('저장한 문서가 바뀌었습니다. 다시 시도하세요.')).toBeNull();
  expect(create).not.toHaveBeenCalled();
});

it('N1·N2: 본문을 수정한 충돌에는 비교하기를 안내하고 다른 저장이 끝날 때까지 막습니다', async () => {
  allowNewDocumentSave();
  const { user, work } = await newWork();
  const list = await screen.findByRole(
    'navigation',
    { name: '이번 작업의 문서' },
    { timeout: 4000 },
  );
  await user.click(screen.getByRole('button', { name: '전체 저장' }));
  await waitFor(() => expect(within(list).getAllByText('저장됨')).toHaveLength(2));
  const [first, second] = work.documents;
  const original = reviewModel.reviewDocuments;
  vi.spyOn(reviewModel, 'reviewDocuments').mockImplementation((work) =>
    original(work).map((row) => (row.id === first?.id ? { ...row, hasBodyChange: true } : row)),
  );
  let finishSecond: () => void = () => undefined;
  const hold = new Promise<void>((resolve) => {
    finishSecond = resolve;
  });
  const firstUrl = api + '/documents/' + first?.id;
  const secondUrl = api + '/documents/' + second?.id;
  server.use(
    http.put(firstUrl, () => error('VERSION_CONFLICT')),
    http.get(firstUrl, () => HttpResponse.json({ ...record('최신 본문', 2), id: first?.id })),
    http.put(secondUrl, async () => {
      await hold;
      return HttpResponse.error();
    }),
    http.post(api + '/requests/:key/check', () => HttpResponse.error()),
  );
  const select = (i: number) =>
    user.click(within(list).getByRole('button', { name: new RegExp('가상 양식 ' + i) }));
  await select(1);
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  await select(2);
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  await select(1);
  await user.click(screen.getByRole('button', { name: '전체 저장' }));
  try {
    const blocked = await screen.findByRole('button', { name: '편집기에서 비교하기' });
    expect(blocked).toHaveAttribute('aria-disabled', 'true');
    expect(blocked).toHaveAccessibleDescription(
      '저장 중인 문서가 있습니다. 처리가 끝날 때까지 기다리세요.',
    );
    expect(
      screen.getByText(
        /충돌 문서는 ‘최신 내용 불러오기’ \(본문을 고친 문서는 '편집기에서 비교하기'\)/,
      ),
    ).toBeVisible();
  } finally {
    finishSecond();
  }
  expect(
    await screen.findByText(
      /문서를 열어 '최신 내용 불러오기' \(본문을 고친 문서는 '편집기에서 비교하기'\)/,
    ),
  ).toBeVisible();
  expect(screen.getByRole('button', { name: '편집기에서 비교하기' })).toHaveAccessibleDescription(
    '저장 결과를 먼저 확인하세요.',
  );
});

it.each(['second', 'unknown', 'none'] as const)(
  'S-43에서 돌아올 때 이 작업에 속한 문서 번호만 사용합니다 (%s)',
  async (entry) => {
    const { user, runtime, work } = await newWork();
    await user.click(await screen.findByRole('link', { name: '편집기로 열기' }));
    await screen.findByRole('heading', { name: /편집기 시험/ });
    const documentId = entry === 'second' ? work.documents[1]?.id : '다른 작업의 번호';
    await act(() =>
      runtime.forceNavigate(workPath + work.id, {
        ...(entry === 'none' ? {} : { state: { documentId } }),
      }),
    );
    const selected = entry === 'second' ? 2 : 1;
    const list = await screen.findByRole(
      'navigation',
      { name: '이번 작업의 문서' },
      { timeout: 4000 },
    );
    expect(
      within(list).getByRole('button', { name: new RegExp('가상 양식 ' + selected) }),
    ).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('textbox', { name: '문서 이름' })).toHaveValue(
      '가상 양식 ' + selected + ' 20261122',
    );
  },
);

it.each(['connection', 'server', 'type'] as const)(
  '검토 보완 R1: C22 %s 오류는 크기 오류와 가릅니다',
  async (kind) => {
    const user = await openSaved();
    const { create } = watchDownload();
    server.use(
      http.get(doc + '/file', () => {
        if (kind === 'connection') return HttpResponse.error();
        if (kind === 'server') return error('SERVER_ERROR', {}, 500);
        return outputFile('보관 문서.pdf', 'application/zip', 2);
      }),
    );
    await user.click(screen.getByRole('button', { name: 'PDF 내려받기' }));
    const notice = await screen.findByText(/^내려받지 못했습니다\. 원래 문서는 그대로입니다\./);
    expect(notice).toBeVisible();
    if (kind === 'server') expect(notice).toHaveTextContent('S45-TEST');
    expect(create).not.toHaveBeenCalled();
    server.use(
      http.get(doc + '/file', ({ request }) => {
        expect(new URL(request.url).searchParams.get('format')).toBe('pdf');
        return outputFile('보관 문서.pdf', 'application/pdf', 2);
      }),
    );
    await user.click(screen.getByRole('button', { name: '다시 받기' }));
    expect(await screen.findByText('PDF 파일을 내려받았습니다.')).toBeVisible();
    expect(create).toHaveBeenCalledOnce();
  },
);

it.each(['connection', 'engine', 'active', 'invocation', 'SERVER_BUSY'] as const)(
  '검토 보완 R2: 인쇄 실패 위치를 가립니다 (%s)',
  async (kind) => {
    const user = await openSaved();
    const button = screen.getByRole('button', { name: '인쇄' });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {
      if (kind === 'invocation') throw new Error('가상 인쇄 실패');
    });
    server.use(
      http.get(doc + '/file', () => {
        if (kind === 'connection') return HttpResponse.error();
        if (kind === 'SERVER_BUSY') return error('SERVER_BUSY', {}, 503);
        return outputFile('보관 문서.hwp', 'application/x-hwp', 2);
      }),
    );
    if (kind === 'engine') vi.mocked(openDocument).mockRejectedValueOnce(new Error('열기 실패'));
    try {
      if (kind === 'active') {
        await user.click(button);
        await screen.findByText(/인쇄 창을 열었습니다/);
      }
      await user.click(button);
      const message =
        kind === 'invocation'
          ? /인쇄 요청이 프린터까지 전달됐는지 확인하지 못했습니다/
          : kind === 'active'
            ? '인쇄 창이 이미 열려 있습니다. 열린 인쇄 창을 닫은 뒤 인쇄를 다시 누르세요.'
            : kind === 'SERVER_BUSY'
              ? /잠시 뒤 다시 시도하세요/
              : /처리하지 못했습니다\. 이전 상태를 그대로 두었습니다\. 다시 시도하세요/;
      const notice = await screen.findByText(message);
      expect(notice).toBeVisible();
      if (kind === 'active') expect(notice.closest('.notice')).toHaveClass('notice-warning');
      expect(print).toHaveBeenCalledTimes(kind === 'active' || kind === 'invocation' ? 1 : 0);
    } finally {
      window.dispatchEvent(new Event('afterprint'));
    }
  },
);

it('검토 보완 R2: 인쇄 충돌이면 최신 버전을 읽고 사용자가 다시 누를 때만 인쇄합니다', async () => {
  const user = await openSaved();
  const requests: string[] = [];
  server.use(
    http.get(doc, () => HttpResponse.json(record('최신 인쇄 문서', 3))),
    http.get(doc + '/file', ({ request }) => {
      const version = new URL(request.url).searchParams.get('version') ?? '';
      requests.push(version);
      return version === '2'
        ? error('VERSION_CONFLICT')
        : outputFile('최신 인쇄 문서.hwp', 'application/x-hwp', 3);
    }),
  );
  const print = vi.spyOn(window, 'print').mockImplementation(() => {
    window.dispatchEvent(new Event('afterprint'));
  });
  const button = screen.getByRole('button', { name: '인쇄' });
  await user.click(button);
  expect(
    await screen.findByText(/다른 직원이 이 문서를 먼저 저장했습니다.*최신 내용을 불러왔습니다/),
  ).toBeVisible();
  expect(print).not.toHaveBeenCalled();
  await user.click(button);
  expect(await screen.findByText(/인쇄 창을 열었습니다/)).toBeVisible();
  expect(requests).toEqual(['2', '3', '3']);
  expect(print).toHaveBeenCalledOnce();
});

it.each(['connection', 'all-failed', 'partial-success'] as const)(
  '검토 보완 R1·R5·R8: ZIP %s 뒤에 조건에 맞게 다시 받습니다',
  async (kind) => {
    allowNewDocumentSave();
    const { user, work } = await newWork();
    const { create } = watchDownload();
    const send = vi.fn();
    server.use(
      http.post(api + '/documents/export', async ({ request }) => {
        const body = await request.json();
        send(body);
        if (send.mock.calls.length > 1) return outputFile('시험 사건.zip', 'application/zip');
        if (kind === 'connection') return HttpResponse.error();
        const failures = (kind === 'all-failed' ? work.documents : work.documents.slice(0, 1)).map(
          ({ id }) => ({ documentId: id, retryable: true, reason: 'render' }),
        );
        return error('CONVERT_FAILED', { failures }, 500);
      }),
    );
    await user.click(await screen.findByRole('button', { name: '전체 저장' }));
    await waitFor(() =>
      expect(
        within(screen.getByRole('navigation', { name: '이번 작업의 문서' })).getAllByText('저장됨'),
      ).toHaveLength(2),
    );
    const format = await openZip(user);
    await user.click(within(format).getByRole('radio', { name: 'PDF' }));
    await user.click(within(format).getByRole('button', { name: '내려받기' }));
    if (kind === 'connection') {
      expect(await screen.findByText('불러오지 못했습니다.')).toBeVisible();
      await user.click(screen.getByRole('button', { name: '다시 시도' }));
    } else if (kind === 'all-failed') {
      const list = await screen.findByRole('list', { name: '실패한 문서' });
      expect(
        within(list).getAllByText(/PDF로 바꾸지 못했습니다\. 쪽을 그리지 못했습니다/),
      ).toHaveLength(2);
      await user.click(screen.getByRole('button', { name: '다시 받기' }));
    } else {
      const partial = await screen.findByRole('dialog', { name: '일부 파일을 만들지 못했습니다' });
      await user.click(within(partial).getByRole('button', { name: '성공한 파일만 받기' }));
    }
    expect(await screen.findByText(/^ZIP 파일을 내려받았습니다\(PDF\)/)).toBeVisible();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0]).toEqual({
      ...send.mock.calls[0]?.[0],
      allowPartial: kind === 'partial-success',
    });
    expect(create).toHaveBeenCalledOnce();
  },
);

it.each(['document', 'case'] as const)(
  '검토 보완 R9: 개별 C22 %s 삭제 안내는 한 곳에 표시합니다',
  async (target) => {
    const user = await openSaved();
    const { create } = watchDownload();
    const check = vi.fn();
    server.use(
      http.get(api + casePath, () => {
        check();
        return target === 'case'
          ? error('TARGET_DELETED', { target }, 404)
          : HttpResponse.json(header);
      }),
      http.get(doc + '/file', () => error('TARGET_DELETED', { target }, 404)),
    );
    await user.click(screen.getByRole('button', { name: 'PDF 내려받기' }));
    if (target === 'document') {
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'PDF 내려받기' })).toHaveAttribute(
          'aria-disabled',
          'true',
        ),
      );
      expect(screen.queryByRole('list', { name: '지워진 문서' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'PDF 내려받기' })).toHaveAccessibleDescription(
        '삭제된 문서는 내려받거나 인쇄할 수 없습니다.',
      );
      expect(check).toHaveBeenCalledOnce();
    } else {
      expect(await screen.findByText(/이 사건은 다른 직원이 삭제했습니다/)).toBeVisible();
      expect(screen.queryByRole('list', { name: '지워진 문서' })).not.toBeInTheDocument();
    }
    expect(create).not.toHaveBeenCalled();
  },
);

it('검토 보완 R6·R10: 형식 창에서 저장된 문서가 없어지면 막힌 이유를 표시합니다', async () => {
  allowNewDocumentSave();
  const { user, work, runtime } = await newWork();
  const first = work.documents[0]!;
  await user.click(await screen.findByRole('button', { name: '이 문서 저장' }));
  await screen.findByText('저장했습니다.', { exact: true });
  const format = await openZip(user);
  runtime.workSession.closeDocument(work.id, first.id, 'TARGET_DELETED');
  await user.click(within(format).getByRole('radio', { name: 'PDF' }));
  expect(within(format).getByRole('button', { name: '내려받기' })).toHaveAccessibleDescription(
    '다운로드와 인쇄는 저장에 성공한 뒤에 할 수 있습니다.',
  );
  expect(
    within(format).getByText('다운로드와 인쇄는 저장에 성공한 뒤에 할 수 있습니다.'),
  ).toBeVisible();
});

it('검토 보완 R7: 다른 문서를 개별 저장하는 동안 비교하기에 저장 중 이유를 표시합니다', async () => {
  allowNewDocumentSave();
  const { user, work } = await newWork();
  const list = await screen.findByRole(
    'navigation',
    { name: '이번 작업의 문서' },
    { timeout: 4000 },
  );
  await user.click(screen.getByRole('button', { name: '전체 저장' }));
  await waitFor(() => expect(within(list).getAllByText('저장됨')).toHaveLength(2));
  const [first, second] = work.documents;
  const original = reviewModel.reviewDocuments;
  vi.spyOn(reviewModel, 'reviewDocuments').mockImplementation((work) =>
    original(work).map((row) => (row.id === first?.id ? { ...row, hasBodyChange: true } : row)),
  );
  let finishSecond: () => void = () => undefined;
  const hold = new Promise<void>((resolve) => {
    finishSecond = resolve;
  });
  server.use(
    http.put(api + '/documents/' + first?.id, () => error('VERSION_CONFLICT')),
    http.get(api + '/documents/' + first?.id, () =>
      HttpResponse.json({ ...record('최신 본문', 2), id: first?.id }),
    ),
    http.put(api + '/documents/' + second?.id, async () => {
      await hold;
      return error('SERVER_BUSY', {}, 503);
    }),
  );
  const select = (i: number) =>
    user.click(within(list).getByRole('button', { name: new RegExp('가상 양식 ' + i) }));
  await select(1);
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  await screen.findByRole('link', { name: '편집기에서 비교하기' });
  await select(2);
  await user.type(screen.getByRole('textbox', { name: '문서 이름' }), ' 수정');
  await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
  try {
    await select(1);
    expect(
      await screen.findByRole('button', { name: '편집기에서 비교하기' }),
    ).toHaveAccessibleDescription('저장 중인 문서가 있습니다. 처리가 끝날 때까지 기다리세요.');
  } finally {
    finishSecond();
  }
  await screen.findByRole('link', { name: '편집기에서 비교하기' });
});

it('검토 보완 R6: ZIP을 받는 중 문서가 지워지면 오래된 파일을 열지 않고 알립니다', async () => {
  allowNewDocumentSave();
  const { user, work, runtime } = await newWork();
  const { create } = watchDownload();
  const list = await screen.findByRole(
    'navigation',
    { name: '이번 작업의 문서' },
    { timeout: 4000 },
  );
  await user.click(screen.getByRole('button', { name: '전체 저장' }));
  await waitFor(() => expect(within(list).getAllByText('저장됨')).toHaveLength(2));
  let sendResponse: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    sendResponse = resolve;
  });
  const requested = vi.fn();
  server.use(
    http.post(api + '/documents/export', async () => {
      requested();
      await wait;
      return outputFile('시험 사건.zip', 'application/zip');
    }),
  );
  const format = await openZip(user);
  try {
    await user.click(within(format).getByRole('button', { name: '내려받기' }));
    await waitFor(() => expect(requested).toHaveBeenCalledOnce());
    runtime.workSession.closeDocument(work.id, work.documents[1]!.id, 'TARGET_DELETED');
  } finally {
    sendResponse();
  }
  expect(await screen.findByText('저장한 문서가 바뀌었습니다. 다시 시도하세요.')).toBeVisible();
  expect(create).not.toHaveBeenCalled();
  expect(requested).toHaveBeenCalledOnce();
});
