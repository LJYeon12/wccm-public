import { configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Link, useParams } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App, createQueryClient, routes } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { openDocument } from '../src/editor/engine/document-engine';
import type * as Engine from '../src/editor/engine/document-engine';
import { server } from './msw/server';

vi.mock('../src/editor/engine/document-engine', async (original) => ({
  ...(await original<typeof Engine>()),
  openDocument: vi.fn(),
}));

const api = 'http://wccm.test/api/v1';
const caseId = '30000000-0000-4000-8000-000000000001';
const documentId = '40000000-0000-4000-8000-000000000001';
const casePath = '/cases/' + caseId;
const select = casePath + '/documents/new';
const refill = casePath + '/documents/' + documentId + '/refill';
const caseUrl = api + casePath;
const documentUrl = api + '/documents/' + documentId;
const date = '2026-11-22';
const startedAt = date + 'T10:00:00+09:00';
const nameRef = 's0.p0.t2.c4.p0';

const field = {
  fieldRef: nameRef,
  label: '성명',
  mode: 'value',
  sourceKey: 'p.name',
  commonItemId: null,
  fixedText: null,
  defaultChecked: null,
  pageNo: 1,
  sortOrder: 0,
};
const fields = [
  field,
  {
    ...field,
    fieldRef: 's0.p0.t2.c5.p0',
    label: '사업장',
    sourceKey: 'common',
    commonItemId: 'office',
  },
];
const options = [
  {
    id: 'form1',
    name: '요양 양식',
    editionLabel: '2026 개정',
    pageCount: 4,
    group: { code: 3, label: '요양급여신청서 및 소견서' },
  },
  {
    id: 'form2',
    name: '장해 양식',
    editionLabel: '2026 개정',
    pageCount: 7,
    group: { code: 7, label: '장해급여 관련 서류 묶음' },
  },
];
const patient = {
  name: '시험 환자',
  phone: '+821012345678',
  phoneCountry: '+82',
  address: '',
  occupation: '',
  birthDate: '1988-02-14',
  rrn: '8802141234567',
  canAccessRrn: false,
};
const caseValues = {
  name: '시험 사건',
  diagnoses: [' 시험 병명 ', ' ', '시험 부위'].map((text) => ({ major: 'other', sub: null, text })),
};
const commonItems = [
  { id: 'office', name: '사업장', sortOrder: 0 },
  { id: 'note', name: '비고', sortOrder: 1 },
];
const docFile = (version: number) =>
  new HttpResponse(new Uint8Array([7]), {
    headers: { 'Content-Type': 'application/x-hwp', 'X-Wccm-Version': String(version) },
  });

async function postedId(request: Request): Promise<string> {
  const meta = (await request.formData()).get('meta');
  if (typeof meta !== 'string') throw new Error('저장 요청에 문서 정보가 없습니다.');
  return (JSON.parse(meta) as { id: string }).id;
}
function fakeEngine(original: Record<string, string> = {}) {
  const writeField = vi.fn(() => true);
  const fillField = vi.fn();
  vi.mocked(openDocument).mockResolvedValue({
    close: vi.fn(),
    pageCount: 1,
    getPageSize: () => ({ width: 794, height: 1123 }),
    renderPageToCanvas: vi.fn(),
    numberCellRowRef: () => undefined,
    fillField,
    export: () => new Uint8Array([7]),
    readField: (key: string) => original[key] ?? (key === nameRef ? '이전 이름' : null),
    writeField,
  } as unknown as Awaited<ReturnType<typeof openDocument>>);
  return { writeField, fillField };
}
function editResponse({
  version = 2,
  editFields = fields,
}: { version?: number; editFields?: typeof fields } = {}) {
  return HttpResponse.json({
    document: {
      id: documentId,
      caseId,
      version,
      name: '보관 문서',
      form: options[0],
      createdDate: date,
      revisionId: 'rev',
      fileFormat: 'hwp',
      fileSize: 1,
      savedAt: startedAt,
      savedByName: '시험 직원',
    },
    fields: editFields,
    commonValues: [
      { commonItemId: 'office', name: '사업장', sortOrder: 0, value: '당시 값', deleted: true },
    ],
    writer: { authorValue: '시험 직원', writeDate: date },
    patient,
    case: caseValues,
  });
}

function mount(path = select) {
  const runtime = new AppRuntime(createQueryClient());
  const header = {
    id: caseId,
    patient: { id: 'patient1', name: patient.name },
    name: caseValues.name,
    status: 'in_progress',
    assignee: { id: 'staff2', name: '시험 담당자', suspended: false },
    canManage: false,
    createdDate: date,
    lastChangedDate: date,
    progress: { doneCount: 0, nextStage: 'planned_documents' },
  };
  const jobs = new Map<string, string[]>();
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
    http.get(caseUrl, () => HttpResponse.json(header)),
    http.get(api + '/selectable-forms', () => HttpResponse.json({ items: options })),
    http.get(caseUrl + '/last-common-values', () => HttpResponse.json({ items: null })),
    http.post(caseUrl + '/document-jobs', async ({ request }) => {
      const body = (await request.json()) as { id: string; formIds: string[] };
      expect(request.headers.get('Idempotency-Key')).toBeTruthy();
      jobs.set(body.id, body.formIds);
      return HttpResponse.json({ id: body.id, startedAt }, { status: 201 });
    }),
    http.get(api + '/document-jobs/:job', ({ params }) =>
      HttpResponse.json({
        patient,
        case: caseValues,
        commonItems,
        dateItemId: 'date',
        writer: { authorDefault: '시험 직원', writeDateDefault: date },
        forms: options
          .filter(({ id }) => jobs.get(String(params['job']))?.includes(id))
          .map((row) => ({
            formId: row.id,
            revisionId: 'rev',
            name: row.name,
            pageCount: row.pageCount,
            editionLabel: row.editionLabel,
            fileFormat: 'hwp',
            fields,
          })),
      }),
    ),
    http.get(api + '/document-jobs/:job/forms/:form/file', () => docFile(1)),
  );
  const user = userEvent.setup();
  render(
    <App
      initialPath={path}
      runtime={runtime}
      routes={routes.map((root) =>
        root.index
          ? root
          : {
              ...root,
              children: [
                ...(root.children ?? []).filter(
                  ({ path }) => path !== 'cases/:caseId/work/:workId/documents/:documentId',
                ),
                {
                  path: 'cases/:caseId/work/:workId/documents/:documentId',
                  element: <EditorReviewProbe />,
                },
              ],
            },
      )}
    />,
  );
  return { user, jobs };
}

function EditorReviewProbe() {
  const { caseId, workId } = useParams();
  return <Link to={`/cases/${caseId}/work/${workId}`}>편집기에서 미리보기로</Link>;
}

async function enter(
  user: ReturnType<typeof userEvent.setup>,
  both = false,
  selectableForms = options,
) {
  for (const form of selectableForms.slice(0, both ? 2 : 1)) {
    await user.click(
      await screen.findByRole('checkbox', { name: (name) => name.includes(form.name) }),
    );
  }
  await user.click(screen.getByRole('button', { name: /값 확인으로/ }));
}

configure({ asyncUtilTimeout: 5000 });

describe('이전 이동에 쓰는 값의 메모리', () => {
  it.each([
    {
      action: '작업 끝내기',
      clear: (runtime: AppRuntime, id: string) => runtime.workSession.end(id),
    },
    {
      action: '다른 화면으로 이동',
      clear: (runtime: AppRuntime) => runtime.workSession.keepForPath('/cases'),
    },
    { action: '로그아웃', clear: (runtime: AppRuntime) => runtime.clearPrivateState() },
  ])('$action 뒤 채울 때 쓴 값을 지운다', ({ clear }) => {
    const runtime = new AppRuntime(createQueryClient());
    const work = runtime.workSession.startNew(caseId, 'test-job', [], date);
    runtime.workSession.rememberValueStep(work.id, {
      patient,
      caseName: caseValues.name,
      diagnosisText: '',
      authorValue: '시험 담당자',
      writeDate: date,
      commonValues: [],
    });
    expect(runtime.workSession.readValueStep(work.id)).toBeDefined();
    clear(runtime, work.id);
    expect(runtime.workSession.readValueStep(work.id)).toBeUndefined();
  });
});

describe('문서 작성 단계의 이전', { timeout: 15000 }, () => {
  it('S-42에서 값을 고치지 않고 이전을 누르면 선택한 묶음을 유지한다', async () => {
    const { user } = mount();
    await enter(user, true);
    await screen.findByLabelText('사업장');
    await user.click(screen.getByRole('button', { name: /^이전$/ }));
    expect(await screen.findByRole('checkbox', { name: /요양 양식/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /장해 양식/ })).toBeChecked();
  });

  it('S-42에서 값을 고친 뒤 이전을 누르면 계속 입력하거나 값을 버리고 묶음 선택으로 돌아간다', async () => {
    const { user } = mount();
    await enter(user);
    const office = await screen.findByLabelText('사업장');
    await user.type(office, '이번 작업의 값');
    const previous = screen.getByRole('button', { name: /^이전$/ });
    await user.click(previous);
    const dialog = await screen.findByRole('dialog', { name: '입력한 값이 저장되지 않습니다' });
    expect(within(dialog).getByRole('button', { name: '계속 입력' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(office).toHaveValue('이번 작업의 값');
    expect(previous).toHaveFocus();
    await user.click(previous);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '그냥 나가기' }),
    );
    expect(await screen.findByRole('checkbox', { name: /요양 양식/ })).toBeChecked();
    await user.click(screen.getByRole('button', { name: /값 확인으로/ }));
    expect(await screen.findByLabelText('사업장')).toHaveValue('');
  });

  it('S-45에서 이전을 확인하면 미리보기 변경만 버리고 채운 값과 이미 저장한 문서를 유지한다', async () => {
    fakeEngine();
    const { user, jobs } = mount();
    const saved = vi.fn();
    server.use(
      http.post(caseUrl + '/documents', async ({ request }) => {
        const id = await postedId(request);
        saved(id);
        return HttpResponse.json(
          { id, version: 1, savedAt: startedAt, savedByName: '시험 직원', createdDate: date },
          { status: 201 },
        );
      }),
    );
    await enter(user, true);
    await user.type(await screen.findByLabelText('사업장'), '채우기에 쓴 값');
    await user.click(screen.getByRole('button', { name: '문서 채우기' }));
    await user.click(await screen.findByRole('button', { name: '이 문서 저장' }));
    await screen.findByText(/시험 직원 · 2026-11-22/);
    await user.click(screen.getByRole('button', { name: /장해 양식.*저장 전/ }));
    const name = screen.getByRole('textbox', { name: '문서 이름' });
    await user.clear(name);
    await user.type(name, '저장하지 않은 이름');
    const previous = screen.getByRole('button', { name: /^이전$/ });
    await user.click(previous);
    const dialog = await screen.findByRole('dialog', { name: '저장하지 않은 문서가 1개 있습니다' });
    expect(within(dialog).getByRole('button', { name: '계속 편집' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(previous).toHaveFocus();
    await user.click(previous);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: '변경 버리기' }),
    );
    expect(await screen.findByLabelText('사업장')).toHaveValue('채우기에 쓴 값');
    expect(saved).toHaveBeenCalledTimes(1);
    expect(jobs.size).toBe(1);
    await user.click(screen.getByRole('button', { name: '문서 채우기' }));
    const list = await screen.findByRole('navigation', { name: '이번 작업의 문서' });
    expect(within(list).getByRole('button', { name: /요양 양식.*저장됨/ })).toBeVisible();
    await user.click(within(list).getByRole('button', { name: /장해 양식.*저장 전/ }));
    expect(screen.getByRole('textbox', { name: '문서 이름' })).toHaveValue('장해 양식 20261122');
    await user.click(screen.getByRole('button', { name: '이 문서 저장' }));
    expect(await within(list).findByRole('button', { name: /장해 양식.*저장됨/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^이전$/ })).not.toBeInTheDocument();
  });

  it('S-45를 열자마자 이전을 눌러도 미저장 문서를 확인한다', async () => {
    fakeEngine();
    const { user } = mount();
    await enter(user);
    await user.click(await screen.findByRole('button', { name: '문서 채우기' }));
    await screen.findByRole('navigation', { name: '이번 작업의 문서' });
    await user.click(screen.getByRole('button', { name: /^이전$/ }));
    const dialog = await screen.findByRole('dialog', { name: '저장하지 않은 문서가 1개 있습니다' });
    expect(within(dialog).getByRole('button', { name: '계속 편집' })).toHaveFocus();
  });

  it('S-45에서는 저장과 결과 확인 중에 이전을 잠그고 결과를 확인하면 다시 켠다', async () => {
    fakeEngine();
    const { user } = mount();
    let reply: (() => void) | undefined;
    const pendingReply = new Promise<void>((resolve) => {
      reply = resolve;
    });
    let receipt:
      | { id: string; version: number; savedAt: string; savedByName: string; createdDate: string }
      | undefined;
    server.use(
      http.post(caseUrl + '/documents', async ({ request }) => {
        const id = await postedId(request);
        await pendingReply;
        receipt = {
          id,
          version: 1,
          savedAt: startedAt,
          savedByName: '시험 직원',
          createdDate: date,
        };
        return HttpResponse.json({ id }, { status: 201 });
      }),
      http.post(api + '/requests/:key/check', () =>
        HttpResponse.json({ status: 'done', resultStatus: 201, result: receipt }),
      ),
    );
    await enter(user, true);
    await screen.findByLabelText('사업장');
    await user.click(screen.getByRole('button', { name: '문서 채우기' }));
    await user.click(await screen.findByRole('button', { name: '이 문서 저장' }));
    const previous = screen.getByRole('button', { name: /^이전$/ });
    try {
      expect(previous).toHaveAttribute('aria-disabled', 'true');
      expect(previous).toHaveAccessibleDescription(
        '저장 중인 문서가 있습니다. 처리가 끝날 때까지 기다리세요.',
      );
      await user.click(previous);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      reply?.();
    }
    await waitFor(() =>
      expect(previous).toHaveAccessibleDescription('저장 결과를 먼저 확인하세요.'),
    );
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    await screen.findByText(/시험 직원 · 2026-11-22/);
    expect(previous).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('보관 문서에서 반영한 값으로 돌아간 뒤 이전을 누르면 확인을 거쳐 보관 문서로 돌아간다', async () => {
    fakeEngine();
    const { user } = mount(refill);
    server.use(
      http.get(documentUrl, async () => {
        const edit = (await editResponse().json()) as { document: object };
        return HttpResponse.json(edit.document);
      }),
      http.get(documentUrl + '/edit-values', () => editResponse()),
      http.get(documentUrl + '/file', () => docFile(2)),
    );
    const name = await screen.findByRole('textbox', { name: /^이름/ });
    await user.clear(name);
    await user.type(name, '반영한 이름');
    await user.click(screen.getByRole('button', { name: '바뀐 값 반영' }));
    await user.click(await screen.findByRole('link', { name: '편집기에서 미리보기로' }));
    await user.click(await screen.findByRole('button', { name: /^이전$/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '변경 버리기' }),
    );
    expect(await screen.findByRole('textbox', { name: /^이름/ })).toHaveValue('반영한 이름');
    await user.click(screen.getByRole('button', { name: /^이전$/ }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '그냥 나가기' }),
    );
    expect(await screen.findByRole('heading', { name: '작성 문서 보기' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: '문서 이름' })).toHaveValue('보관 문서');
    expect(screen.queryByRole('button', { name: /^이전$/ })).not.toBeInTheDocument();
  });
});
