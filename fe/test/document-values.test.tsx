import { act, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { useNavigate } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App, createQueryClient, routes } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { openDocument } from '../src/editor/engine/document-engine';
import type * as Engine from '../src/editor/engine/document-engine';
import { server } from './msw/server';
import { findA11yViolations } from './helpers/axe';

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
const phoneRef = 's0.p0.t2.c6.p0';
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
const phoneField = { ...field, fieldRef: phoneRef, label: '연락처', sourceKey: 'p.phone' };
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

function error(code: string, details: object = {}, status = 409) {
  return HttpResponse.json({ error: { code, details, traceId: 'S42-TEST' } }, { status });
}
function fakeEngine(original: Record<string, string> = {}) {
  const writeField = vi.fn(() => true);
  const fillField = vi.fn();
  vi.mocked(openDocument).mockResolvedValue({
    close: vi.fn(),
    pageCount: 1,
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

function holdReply() {
  let finish: (() => void) | undefined;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { wait, release: () => finish?.() };
}

function failSecondOnce() {
  let secondCalls = 0;
  server.use(
    http.get(api + '/document-jobs/:job/forms/:form/file', ({ params }) =>
      params['form'] === 'form2' && ++secondCalls === 1
        ? error('SERVER_ERROR', {}, 500)
        : docFile(1),
    ),
  );
}

function mount(path = select, canAccessRrn = false, selectableForms = options, jobFields = fields) {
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
  const calls = { job: '', selected: [] as string[] };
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
    http.get(api + '/selectable-forms', () => HttpResponse.json({ items: selectableForms })),
    http.get(caseUrl + '/last-common-values', () => HttpResponse.json({ items: null })),
    http.post(caseUrl + '/document-jobs', async ({ request }) => {
      const body = (await request.json()) as { id: string; formIds: string[] };
      expect(request.headers.get('Idempotency-Key')).toBeTruthy();
      calls.job = body.id;
      calls.selected = body.formIds;
      return HttpResponse.json({ id: body.id, startedAt }, { status: 201 });
    }),
    http.get(api + '/document-jobs/:job', () =>
      HttpResponse.json({
        patient: { ...patient, canAccessRrn },
        case: caseValues,
        commonItems,
        dateItemId: 'date',
        writer: { authorDefault: '시험 직원', writeDateDefault: date },
        forms: selectableForms
          .filter(({ id }) => calls.selected.includes(id))
          .map((row) => ({
            formId: row.id,
            revisionId: 'rev',
            name: row.name,
            pageCount: row.pageCount,
            editionLabel: row.editionLabel,
            fileFormat: 'hwp',
            fields: jobFields,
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
                  ({ path }) =>
                    path !== 'cases/:caseId/work/:workId' &&
                    path !== 'cases/:caseId/work/:workId/documents/:documentId',
                ),
                { path: 'cases/:caseId/work/:workId', element: <HistoryProbe /> },
                {
                  path: 'cases/:caseId/work/:workId/documents/:documentId',
                  element: <h1>편집기 시험</h1>,
                },
              ],
            },
      )}
    />,
  );
  return { user, runtime, header, calls };
}

function HistoryProbe() {
  const navigate = useNavigate();
  return (
    <>
      <h1>미리보기 시험</h1>
      <button onClick={() => void navigate(-1)}>시험 뒤로 가기</button>
    </>
  );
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

describe('S-42 값 확인·입력', { timeout: 15000 }, () => {
  it('E02 / C16·C17·C19: 지난 값이 없을 때 다시 읽고, 기본값과 넣을 양식 및 번호 잠금을 표시한다', async () => {
    const { user } = mount();
    const read = vi.fn();
    server.use(
      http.get(caseUrl + '/last-common-values', () => {
        read();
        return HttpResponse.json({ items: null });
      }),
    );
    await enter(user);
    expect(await screen.findByLabelText('담당자', undefined, { timeout: 3000 })).toHaveValue(
      '시험 직원',
    );
    expect(screen.getByLabelText('병명·부위')).toHaveValue('시험 병명, 시험 부위');
    expect(screen.getByLabelText('연')).toHaveValue('2026');
    expect.soft(screen.getByLabelText('연락처')).toHaveValue('010-1234-5678');
    expect.soft(screen.getByLabelText(/주민번호/)).toHaveValue('880214-1234567');
    expect(screen.getByLabelText(/주민번호/)).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: '번호 수정' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.getByText(/넣을 양식: 요양 양식/)).toBeVisible();
    await user.click(screen.getByText('이번 양식에는 쓰이지 않는 항목 1개'));
    expect(screen.getByText('이번 양식에는 쓰이지 않음')).toBeVisible();
    await user.click(await screen.findByRole('button', { name: '지난 입력값 불러오기' }));
    expect(await screen.findByText('이 사건에 저장된 지난 공통 입력값이 없습니다')).toBeVisible();
    expect(read).toHaveBeenCalledTimes(2);
    expect(await findA11yViolations(screen.getByRole('main'))).toEqual([]);
  });

  it('C17·C18: 이번 문서용 연락처는 입력한 모양으로 문서에 넣는다', async () => {
    const { fillField } = fakeEngine();
    const { user } = mount(select, false, options, [...fields, phoneField]);
    await enter(user);
    const phone = await screen.findByRole('textbox', { name: '연락처' });
    await user.clear(phone);
    await user.type(phone, '+1 (202) 555 0123 ');
    await user.click(screen.getByRole('button', { name: '문서 채우기' }));
    expect(await screen.findByRole('heading', { name: '미리보기 시험' })).toBeVisible();
    expect(fillField).toHaveBeenCalledWith(phoneRef, { mode: 'value', text: '+1 (202) 555 0123 ' });
    expect(openDocument).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array));
  });

  it('C19: 최신 세트로 바꿀지 묻고, 확인 뒤 공통값만 바꾼다', async () => {
    const { user } = mount();
    let reads = 0;
    server.use(
      http.get(caseUrl + '/last-common-values', () =>
        HttpResponse.json({
          items: [{ commonItemId: 'office', value: ++reads === 1 ? '이전 값' : '최신 값' }],
          savedByName: reads === 1 ? '시험 저장자' : '최근 저장자',
          savedAt: startedAt,
        }),
      ),
    );
    await enter(user);
    expect(await screen.findByText(/시험 저장자/)).toBeVisible();
    const office = screen.getByLabelText('사업장');
    await user.type(office, '내 값');
    await user.click(await screen.findByRole('button', { name: '지난 입력값 불러오기' }));
    const dialog = await screen.findByRole('dialog', { name: '지난 입력값으로 바꿀까요?' });
    expect(dialog).toHaveTextContent('최근 저장자');
    expect(office).toHaveValue('내 값');
    await user.click(within(dialog).getByRole('button', { name: '불러오기' }));
    expect(office).toHaveValue('최신 값');
    expect(screen.getByLabelText('담당자')).toHaveValue('시험 직원');
  });

  it('C19: 바꿀 입력값이 없으면 확인 창 없이 지난 값을 가져온다', async () => {
    const { user } = mount();
    server.use(
      http.get(caseUrl + '/last-common-values', () =>
        HttpResponse.json({
          items: [{ commonItemId: 'office', value: '직전 값' }],
          savedByName: '시험 저장자',
          savedAt: startedAt,
        }),
      ),
    );
    await enter(user);
    await user.click(await screen.findByRole('button', { name: '지난 입력값 불러오기' }));
    await waitFor(() => expect(screen.getByLabelText('사업장')).toHaveValue('직전 값'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('D2 / C17: 번호 수정 권한이 있으면 생년월일을 다시 계산하고 수정 완료 뒤 전체 번호를 보인다', async () => {
    const { user } = mount(select, true);
    await enter(user);
    expect(await screen.findByText(/생년월일 1988-02-14/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: '번호 수정' }));
    const number = screen.getByRole('textbox', { name: /^주민번호/ });
    expect(number).toHaveFocus();
    await user.clear(number);
    await user.type(number, '0002293000000');
    expect(screen.getByText(/생년월일 2000-02-29/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: '수정 완료' }));
    expect(number).toHaveValue('000229-3000000');
    expect(number).toHaveAttribute('readonly');
  });

  it('E03: 미저장 이동의 첫 초점에서 Enter를 누르면 계속 입력한다', async () => {
    const { user } = mount();
    await enter(user);
    const office = await screen.findByLabelText('사업장');
    await user.type(office, '입력');
    await user.click(screen.getByRole('link', { name: '작성 그만두기' }));
    const dialog = await screen.findByRole('dialog', { name: '입력한 값이 저장되지 않습니다' });
    expect(within(dialog).getByRole('button', { name: '계속 입력' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(dialog).not.toBeInTheDocument();
    expect(office).toHaveValue('입력');
  });

  it('C16: 사용할 수 없어진 양식만 선택을 푼다', async () => {
    const { user } = mount();
    server.use(
      http.post(caseUrl + '/document-jobs', async () => {
        await delay(300);
        return error('FORM_UNAVAILABLE', { formIds: ['form2'] });
      }),
    );
    await enter(user, true);
    expect(await screen.findByText(/지금 쓸 수 없는 양식/)).toBeVisible();
    expect(await screen.findByRole('checkbox', { name: /요양 양식/ })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /장해 양식/ })).not.toBeInTheDocument();
  });

  it('R1: 결과 확인의 409도 처리 종료 뒤 S-41로 복귀한다', async () => {
    const { user } = mount();
    let requestId: string | null = null;
    const check = vi.fn();
    server.use(
      http.post(caseUrl + '/document-jobs', ({ request }) => {
        requestId = request.headers.get('Idempotency-Key');
        return HttpResponse.error();
      }),
      http.post(api + '/requests/:id/check', ({ params }) => {
        check(params['id']);
        return HttpResponse.json({
          status: 'done',
          resultStatus: 409,
          result: { error: { code: 'FORM_UNAVAILABLE', details: { formIds: ['form2'] } } },
        });
      }),
    );
    await enter(user, true);
    expect(await screen.findByText(/문서 작업 시작 결과를 확인 중/)).toBeVisible();
    expect(await screen.findByText(/지금 쓸 수 없는 양식/)).toBeVisible();
    expect(await screen.findByRole('checkbox', { name: /요양 양식/ })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /장해 양식/ })).not.toBeInTheDocument();
    expect(requestId).toBeTruthy();
    expect(check).toHaveBeenCalledWith(requestId);
  });

  it('R15: C16 결과 확인 창의 등록 문장이 자연스럽다', async () => {
    const { user } = mount();
    const response = holdReply();
    let requested = false;
    server.use(
      http.post(caseUrl + '/document-jobs', async () => {
        requested = true;
        await response.wait;
        return error('FORM_UNAVAILABLE', { formIds: ['form1'] });
      }),
    );
    try {
      await enter(user);
      await waitFor(() => expect(requested).toBe(true));
      await user.click(screen.getAllByRole('link', { name: '사건 검색' })[0]!);
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('이미 등록됐을 수 있으니');
      expect(dialog).not.toHaveTextContent('이미 문서 작업 시작됐을');
    } finally {
      response.release();
    }
  });

  it('R2: 채운 문서가 있으면 이동 창에서 이름과 저장 안내를 보여 준다', async () => {
    fakeEngine();
    const { user, runtime, calls } = mount();
    failSecondOnce();
    await enter(user, true);
    await user.click(await screen.findByRole('button', { name: '문서 채우기' }));
    await screen.findByText(/2개 중 1개를 채우지 못했습니다/);
    await user.click(screen.getByRole('link', { name: '작성 그만두기' }));
    const dialog = await screen.findByRole('dialog', {
      name: '채운 문서 1건이 아직 저장되지 않았습니다',
    });
    expect(dialog).toHaveTextContent(/채운 문서: 요양 양식 20261122/);
    expect(dialog).toHaveTextContent(/미리보기에서 저장해야 사건에 남습니다/);
    expect(within(dialog).getByRole('button', { name: '계속 입력' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(dialog).not.toBeInTheDocument();
    expect(runtime.workSession.getNew(calls.job)?.documents[0]?.result.kind).toBe('filled');
  });

  it('이어지는 화면 이동 R13: 미리보기에서 뒤로 가도 같은 S-42에 들어가 새 C16 작업을 시작하지 않는다', async () => {
    fakeEngine();
    const { user, calls } = mount();
    await enter(user);
    await user.click(await screen.findByRole('button', { name: '문서 채우기' }));
    const jobId = calls.job;
    await user.click(await screen.findByRole('button', { name: '시험 뒤로 가기' }));
    expect(await screen.findByRole('button', { name: /값 확인으로/ })).toBeVisible();
    expect(calls.job).toBe(jobId);
  });

  it('이어지는 화면 이동 N2: 모두 채운 뒤 이동 직전의 나가기 창은 미리보기로 이동하라고 안내한다', async () => {
    fakeEngine();
    const { user, runtime } = mount();
    // 자동 이동을 한 번 늦춰 시안의 채우기 완료 상태에서 나가기 창을 엽니다.
    const navigate = vi.spyOn(runtime, 'forceNavigate').mockImplementationOnce(async () => {});
    await enter(user);
    await user.click(await screen.findByRole('button', { name: '문서 채우기' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(await screen.findByRole('button', { name: '미리보기로 이동' })).toHaveClass(
      'btn-primary',
    );
    await user.click(screen.getByRole('link', { name: '작성 그만두기' }));
    const dialog = await screen.findByRole('dialog', {
      name: '채운 문서 1건이 아직 저장되지 않았습니다',
    });
    expect(dialog).toHaveTextContent('저장하려면 "미리보기로 이동"을 누르세요.');
  });

  const particleCases = [
    {
      ending: '받침 있음',
      filledName: '요양 양식',
      failedName: '장해 양식',
      retryText: '장해 양식을 다시 채우는 중입니다…',
      staleText: '장해 양식은 채우지 못했고, 요양 양식은 고치기 전 값으로 채워져 있습니다.',
    },
    {
      ending: '받침 없음',
      filledName: '요양 서류',
      failedName: '장해 신청서',
      retryText: '장해 신청서를 다시 채우는 중입니다…',
      staleText: '장해 신청서는 채우지 못했고, 요양 서류는 고치기 전 값으로 채워져 있습니다.',
    },
  ];

  it.each(particleCases)(
    'N1/R9: 다시 채우는 중 안내의 조사 ($ending)',
    async ({ filledName, failedName, retryText }) => {
      fakeEngine();
      const forms = [
        { ...options[0]!, name: filledName },
        { ...options[1]!, name: failedName },
      ];
      const { user } = mount(select, false, forms);
      failSecondOnce();
      await enter(user, true, forms);
      await user.click(await screen.findByRole('button', { name: '문서 채우기' }));
      await screen.findByText(/2개 중 1개를 채우지 못했습니다/);
      const retry = holdReply();
      server.use(
        http.get(api + '/document-jobs/:job/forms/:form/file', async () => {
          await retry.wait;
          return docFile(1);
        }),
      );
      try {
        await user.click(screen.getByRole('button', { name: /실패한.*다시 채우기/ }));
        expect(screen.getByText(new RegExp(retryText))).toBeVisible();
      } finally {
        retry.release();
      }
      expect(await screen.findByRole('heading', { name: '미리보기 시험' })).toBeVisible();
    },
  );

  it.each(particleCases)(
    'N1/R7: 부분 실패 안내의 조사와 같은 문서 다시 채우기 ($ending)',
    async ({ filledName, failedName, staleText }) => {
      fakeEngine();
      const forms = [
        { ...options[0]!, name: filledName },
        { ...options[1]!, name: failedName },
      ];
      const { user, runtime, calls } = mount(select, false, forms);
      failSecondOnce();
      await enter(user, true, forms);
      const office = await screen.findByLabelText('사업장');
      await user.type(office, '처음 값');
      await user.click(screen.getByRole('button', { name: '문서 채우기' }));
      await screen.findByText(/2개 중 1개를 채우지 못했습니다/);
      const ids = runtime.workSession.getNew(calls.job)?.documents.map(({ id }) => id);
      await user.clear(office);
      expect(screen.getByRole('alert')).toHaveTextContent(staleText);
      expect(screen.getByRole('alert')).toHaveTextContent(
        '아래 버튼은 두 양식을 모두 지금 값으로 다시 채웁니다.',
      );
      expect(screen.getByText('값 바뀜')).toBeVisible();
      await user.click(screen.getByRole('button', { name: /고치기 전 값으로 채운 문서 미리보기/ }));
      const previewDialog = await screen.findByRole('dialog', {
        name: '입력한 값이 저장되지 않습니다',
      });
      await user.click(within(previewDialog).getByRole('button', { name: '계속 입력' }));
      await user.click(screen.getByRole('button', { name: /모두 고친 값으로 다시 채우기/ }));
      const emptyDialog = await screen.findByRole('dialog', {
        name: '입력했다가 지운 항목이 있습니다',
      });
      await user.click(within(emptyDialog).getByRole('button', { name: '빈칸으로 채우기' }));
      expect(await screen.findByRole('heading', { name: '미리보기 시험' })).toBeVisible();
      const documents = runtime.workSession.getNew(calls.job)?.documents;
      expect(documents?.map(({ id }) => id)).toEqual(ids);
      expect(documents?.map(({ saveValues }) => saveValues?.commonValues[0]?.value)).toEqual([
        '',
        '',
      ]);
    },
  );

  it('R4·R11·R12: 반영 비교에서 전체 번호와 출처, 바뀜을 읽을 수 있다', async () => {
    const rrnRef = 's0.p0.t2.c6.p0';
    const writerRef = 's0.p0.t2.c7.p0';
    const dateRef = 's0.p0.t2.c8.p0';
    fakeEngine({
      [rrnRef]: '9001012000000',
      [writerRef]: '이전 작성자',
      [dateRef]: '2025',
      's0.p0.t2.c5.p0': '다른 사업장',
    });
    mount(refill);
    server.use(
      http.get(documentUrl + '/edit-values', () =>
        editResponse({
          editFields: [
            ...fields,
            { ...field, fieldRef: rrnRef, label: '주민번호', sourceKey: 'p.rrn' },
            { ...field, fieldRef: writerRef, label: '작성자', sourceKey: 'w.by' },
            { ...field, fieldRef: dateRef, label: '작성 연도', sourceKey: 'w.y' },
          ],
        }),
      ),
      http.get(documentUrl + '/file', () => docFile(2)),
    );
    const table = await screen.findByRole('table', { name: '바뀐 값' });
    const rrn = within(table).getByRole('row', { name: /주민번호/ });
    expect.soft(rrn).toHaveTextContent('900101-2000000');
    expect.soft(rrn).toHaveTextContent('880214-1234567');
    expect(rrn).not.toHaveTextContent(/\*{6}/);
    expect(within(table).getByRole('row', { name: /성명/ })).toHaveTextContent('최신 원본');
    for (const label of ['사업장', '작성자', '작성 연도']) {
      expect
        .soft(within(table).getByRole('row', { name: new RegExp(label) }))
        .toHaveTextContent('여기서 고침');
    }
    const number = screen.getByRole('textbox', { name: /주민번호/ });
    expect.soft(number).toHaveAccessibleName(/바뀜/);
    expect(number).toHaveAccessibleDescription(/생년월일 1988-02-14/);
  });

  it('R3: 보관 문서 반영 오류를 묶어서 알리고 고친 항목만 뺀다', async () => {
    fakeEngine();
    const { user } = mount(refill);
    server.use(
      http.get(documentUrl + '/edit-values', () => editResponse()),
      http.get(documentUrl + '/file', () => docFile(2)),
    );
    const name = await screen.findByRole('textbox', { name: /^이름/ });
    await user.clear(name);
    await user.clear(screen.getByLabelText('월'));
    await user.click(screen.getByRole('button', { name: '바뀐 값 반영' }));
    expect(screen.getByRole('alert')).toHaveTextContent('고칠 칸 2개: 이름, 작성 날짜.');
    expect(name).toHaveFocus();
    await user.type(name, '고친 이름');
    expect(screen.getByRole('alert')).toHaveTextContent('고칠 칸 1개: 작성 날짜.');
  });

  it('C23: 연락처 표기만 고치면 바뀐 값의 출처는 최신 원본으로 남는다', async () => {
    fakeEngine({ [phoneRef]: '010-1111-2222' });
    const { user } = mount(refill);
    server.use(
      http.get(documentUrl + '/edit-values', () => editResponse({ editFields: [phoneField] })),
      http.get(documentUrl + '/file', () => docFile(2)),
    );
    const table = await screen.findByRole('table', { name: '바뀐 값' });
    const phoneRow = within(table).getByRole('row', { name: /연락처/ });
    const phone = screen.getByRole('textbox', { name: /^연락처/ });
    expect(phoneRow).toHaveTextContent('최신 원본');
    await user.clear(phone);
    await user.type(phone, '+821012345678');
    expect(phoneRow).toHaveTextContent('+821012345678 (최신 원본)');
    await user.clear(phone);
    await user.type(phone, '010-1234-5679');
    expect(phoneRow).toHaveTextContent('010-1234-5679 (여기서 고침)');
  });

  it('R5: C18의 JOB_ENDED 뒤 B11이 사건 삭제를 확인한다', async () => {
    const { user, calls, header } = mount();
    const rechecked = vi.fn();
    let jobEnded = false;
    server.use(
      http.get(caseUrl, () => {
        if (!jobEnded) return HttpResponse.json(header);
        rechecked();
        return error('TARGET_DELETED', { target: 'case' }, 404);
      }),
      http.get(api + '/document-jobs/:job/forms/:form/file', () => {
        jobEnded = true;
        return error('JOB_ENDED', {}, 404);
      }),
    );
    await enter(user);
    await user.click(await screen.findByRole('button', { name: '문서 채우기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '이 사건은 다른 직원이 삭제했습니다',
    );
    expect(rechecked).toHaveBeenCalledTimes(1);
    expect(calls.job).toBeTruthy();
  });

  it('R5: C22의 문서 삭제 뒤 B11에서 사건이 있으면 문서 삭제만 알린다', async () => {
    const { header } = mount(refill);
    const rechecked = vi.fn();
    let fileDeleted = false;
    server.use(
      http.get(caseUrl, () => {
        if (fileDeleted) rechecked();
        return HttpResponse.json(header);
      }),
      http.get(documentUrl + '/edit-values', () => editResponse()),
      http.get(documentUrl + '/file', () => {
        fileDeleted = true;
        return error('TARGET_DELETED', { target: 'document' }, 404);
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('삭제된 문서입니다');
    expect(rechecked).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/이 사건은 다른 직원이 삭제했습니다/)).not.toBeInTheDocument();
  });

  it('C16: 작업 시작 전에 사건이 지워지면 삭제 안내에 초점을 둔다', async () => {
    const { user } = mount();
    server.use(
      http.post(caseUrl + '/document-jobs', () => error('TARGET_DELETED', { target: 'case' }, 404)),
    );
    await enter(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /이 사건은 다른 직원이 삭제했습니다/,
    );
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
    expect(screen.queryByLabelText('사업장')).not.toBeInTheDocument();
  });

  it('C17·C18: 필수 날짜와 지운 값을 확인하고 실패한 양식을 같은 문서로 다시 채운다', async () => {
    fakeEngine();
    const { user, runtime, calls } = mount();
    let secondCalls = 0;
    server.use(
      http.get(api + '/document-jobs/:job/forms/:form/file', ({ params }) =>
        params['form'] === 'form2' && ++secondCalls === 1
          ? error('SERVER_ERROR', {}, 500)
          : docFile(1),
      ),
    );
    await enter(user, true);
    const month = await screen.findByLabelText('월');
    await user.clear(month);
    await user.click(screen.getByRole('button', { name: '문서 채우기' }));
    expect(await screen.findByText(/작성 날짜는 꼭 입력/)).toBeVisible();
    expect(month).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('고칠 칸 1개: 작성 날짜.');
    await user.type(month, '11');
    const office = screen.getByLabelText('사업장');
    await user.type(office, '지울 값');
    await user.clear(office);
    await user.click(screen.getByRole('button', { name: '문서 채우기' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '빈칸으로 채우기' }),
    );
    expect(await screen.findByText(/2개 중 1개를 채우지 못했습니다/)).toBeVisible();
    const ids = runtime.workSession.getNew(calls.job)?.documents.map(({ id }) => id);
    await user.click(screen.getByRole('button', { name: /실패한.*다시 채우기/ }));
    expect(await screen.findByRole('heading', { name: '미리보기 시험' })).toBeVisible();
    expect(runtime.workSession.getNew(calls.job)?.documents.map(({ id }) => id)).toEqual(ids);
    expect(secondCalls).toBe(2);
  });

  it('H03·X03 / B11: 채우는 중 사건이 삭제되면 입력칸을 닫고 결과를 버린다', async () => {
    fakeEngine();
    const { user, runtime, calls, header } = mount();
    const auto = vi.fn();
    const lateReply = holdReply();
    let fileSignal: AbortSignal | undefined;
    let deleted = false;
    let resolveFile: ((response: ReturnType<typeof docFile>) => void) | undefined;
    server.use(
      http.get(caseUrl, ({ request }) => {
        if (request.headers.has('X-Wccm-Auto-Check')) auto();
        return deleted
          ? error('TARGET_DELETED', { target: 'case' }, 404)
          : HttpResponse.json(header);
      }),
      http.get(api + '/document-jobs/:job/forms/:form/file', async ({ request }) => {
        fileSignal = request.signal;
        const response = await new Promise<ReturnType<typeof docFile>>((resolve) => {
          resolveFile = resolve;
        });
        lateReply.release();
        return response;
      }),
    );
    await enter(user);
    await user.click(await screen.findByRole('button', { name: '문서 채우기' }));
    await waitFor(() => expect(resolveFile).toBeDefined());
    deleted = true;
    await act(() => {
      window.dispatchEvent(new Event('focus'));
      return Promise.resolve();
    });
    expect(await screen.findByText(/이 사건은 다른 직원이 삭제했습니다/)).toBeVisible();
    expect(screen.queryByLabelText('사업장')).not.toBeInTheDocument();
    expect(auto).toHaveBeenCalled();
    await act(async () => {
      resolveFile?.(docFile(1));
      await lateReply.wait;
    });
    await waitFor(() => {
      expect(fileSignal?.aborted).toBe(true);
      expect(runtime.workSession.getNew(calls.job)).toBeUndefined();
      expect(screen.queryByRole('heading', { name: '미리보기 시험' })).not.toBeInTheDocument();
    });
  });

  it('V03 / C23·C22: 충돌 뒤 최신 버전부터 다시 읽고 찾은 칸만 반영한다', async () => {
    const { writeField } = fakeEngine();
    const { user, runtime } = mount(refill);
    let version = 0;
    const versions: string[] = [];
    server.use(
      http.get(documentUrl + '/edit-values', () => editResponse({ version: ++version })),
      http.get(documentUrl + '/file', ({ request }) => {
        versions.push(new URL(request.url).searchParams.get('version') ?? '');
        return versions.length === 1 ? error('VERSION_CONFLICT') : docFile(2);
      }),
    );
    expect(await screen.findByText(/편집기에서 저장해야 문서에 남습니다/)).toBeVisible();
    expect(screen.getByText(/이 칸을 찾지 못해 반영할 수 없습니다/)).toBeVisible();
    expect(screen.getByText(/삭제된 공통 항목/)).toBeVisible();
    const name = screen.getByRole('textbox', { name: /^이름/ });
    await user.clear(name);
    await user.type(name, '고친 이름');
    expect(within(screen.getByRole('table')).getByText('고친 이름')).toBeVisible();
    const start = vi.spyOn(runtime.workSession, 'startEdit');
    await user.click(screen.getByRole('button', { name: '바뀐 값 반영' }));
    expect(await screen.findByRole('heading', { name: '편집기 시험' })).toBeVisible();
    expect(versions).toEqual(['1', '2']);
    expect(vi.mocked(openDocument).mock.calls.map((call) => call.length)).toEqual([1, 1]);
    expect(writeField.mock.calls).toEqual([[nameRef, '고친 이름']]);
    expect(start.mock.results[0]?.value).toMatchObject({
      version: 2,
      documentId,
      valuesApplied: true,
    });
  });
});
