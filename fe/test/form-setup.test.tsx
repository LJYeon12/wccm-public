import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import type { FormField } from '../src/api/formSetup';
import { DocumentEngineError, openDocument } from '../src/editor/engine/document-engine';
import type * as DocumentEngineModule from '../src/editor/engine/document-engine';
import { SetupPreview } from '../src/features/forms/SetupPreview';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

const mark = { fieldRef: 's0.p0.t0.c0.p0', pageNo: 1, x: 4, y: 6, width: 10, height: 10 };
const hitTest = vi.fn(() => mark);
const fillField = vi.fn();
const exportDocument = vi.fn((_format: 'hwp' | 'hwpx') => new Uint8Array([1, 2, 3]));
vi.mock('../src/editor/engine/document-engine', async (original) => {
  const engine = await original<typeof DocumentEngineModule>();
  return {
    ...engine,
    openDocument: () => {
      let closed = false;
      return Promise.resolve({
        get pageCount() {
          if (closed) throw new engine.DocumentEngineError('closed');
          return 2;
        },
        close() {
          closed = true;
        },
        getFieldMark: () => mark,
        hitTest,
        getPageSize: () => ({ width: 100, height: 100 }),
        renderPageToCanvas() {},
        numberCellRowRef: () => undefined,
        numberCellValueKind: () => undefined,
        isBlankFieldParagraph: () => false,
        fillField,
        export: exportDocument,
      });
    },
  };
});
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
const id = '00000000-0000-4000-8000-000000000051';
const draftId = '00000000-0000-4000-8000-000000000052';
const itemId = '00000000-0000-4000-8000-000000000053';
const path = origin + '/forms/' + id;
const savedAt = '2026-11-22T01:00:00Z';
const confirmation = { id: draftId, version: 2, savedAt, savedByName: '시험 관리자' };
const checks = { preview: null, hwp: null, pdf: null, print: null };
const checked = { preview: savedAt, hwp: savedAt, pdf: savedAt, print: savedAt };
const previewChecked = { ...checks, preview: savedAt };
const field = {
  fieldRef: mark.fieldRef,
  label: '동의 칸',
  pageNo: 1,
  sortOrder: 0,
  mode: 'manual',
  sourceKey: null,
  commonItemId: null,
  fixedText: null,
  defaultChecked: null,
};
const settings = (
  fields: unknown[] = [],
  version = 1,
  completed = checks as Record<string, string | null>,
) => ({
  form: {
    id,
    name: '가상 공용 양식',
    editionLabel: '2026.11',
    fileFormat: 'hwp',
    pageCount: 2,
    status: 'setup',
  },
  applied: null,
  draft: {
    revisionId: draftId,
    revisionNo: 1,
    version,
    savedAt,
    savedByName: '시험 관리자',
    checks: completed,
    undecidedCount: 0,
  },
  basis: { appliedRevisionId: null, draftRevisionId: draftId, draftVersion: version },
  fields,
  commonItems: [{ id: itemId, name: '사업장명', sortOrder: 0 }],
});
function start(read = () => settings(), role = 'admin') {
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
    http.get(path + '/settings', () => HttpResponse.json(read())),
    http.get(
      path + '/file',
      () =>
        new HttpResponse(new Uint8Array([1, 2, 3]), {
          headers: {
            'content-type': 'application/x-hwp',
            'content-length': '3',
          },
        }),
    ),
    http.get(origin + '/forms', () => HttpResponse.json({ items: [] })),
  );
  render(<App initialPath={'/admin/forms/' + id + '/setup'} />);
  return userEvent.setup();
}
const ready = () => screen.findByRole('heading', { name: '가상 공용 양식' }, { timeout: 5000 });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const save = () => button('설정 저장');
const apply = () => button('직원에게 적용');
const compare = () => button('대조를 마쳤습니다');
const preview = () => screen.findByRole('img', { name: /양식 쪽 미리보기/ });

const positionedMark = (offset: number) => ({ ...mark, fieldRef: mark.fieldRef + '.o' + offset });

async function openCandidate(chosen: DocumentEngineModule.FieldMark, fields: FormField[] = []) {
  const user = userEvent.setup();
  const doc = await openDocument(new Uint8Array());
  vi.spyOn(doc, 'getFieldMark').mockImplementation((_pageNo, fieldRef) => {
    if (fieldRef === mark.fieldRef) return mark;
    return [0, 1, 2].map(positionedMark).find((item) => item.fieldRef === fieldRef) ?? null;
  });
  const onAdd = vi.fn();
  const onSelect = vi.fn();
  const content = (locked = false) => (
    <main>
      <SetupPreview
        doc={doc}
        page={1}
        originalPageCount={2}
        sample={false}
        fields={fields}
        selected={undefined}
        locked={locked}
        onPage={vi.fn()}
        onSelect={onSelect}
        onAdd={onAdd}
        onDrawn={vi.fn()}
      >
        {null}
      </SetupPreview>
    </main>
  );
  const view = render(content());
  await user.click(button('쪽에서 칸 고르기'));
  const canvas = await preview();
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
  hitTest.mockReturnValueOnce(chosen);
  await user.pointer({ target: canvas, coords: { clientX: 8, clientY: 8 }, keys: '[MouseLeft]' });
  return { user, onAdd, onSelect, lock: () => view.rerender(content(true)) };
}

it('문단 전체나 숫자 칸 후보에는 글자 이동 버튼을 보이지 않는다', async () => {
  await openCandidate(mark);
  expect(screen.getByRole('textbox', { name: '칸 이름' })).toHaveFocus();
  expect(screen.queryByRole('button', { name: '한 글자 앞으로' })).toBeNull();
  expect(screen.queryByRole('button', { name: '한 글자 뒤로' })).toBeNull();
});

it('문단 시작과 끝을 설명하고 이동 버튼의 초점을 지킨다', async () => {
  const { user } = await openCandidate(positionedMark(0));
  const earlier = button('한 글자 앞으로');
  const later = button('한 글자 뒤로');
  expect(earlier).toHaveAttribute('aria-disabled', 'true');
  expect(earlier).toHaveAccessibleDescription('문단 시작');

  await user.click(later);
  expect(later).toHaveFocus();
  expect(screen.getByText('1번째 글자 뒤')).toBeInTheDocument();

  await user.click(later);
  expect(later).toHaveFocus();
  expect(later).toHaveAttribute('aria-disabled', 'true');
  expect(later).toHaveAccessibleDescription('2번째 글자 뒤 · 문단 끝');
  await expect(findA11yViolations(document.body)).resolves.toEqual([]);

  await user.click(earlier);
  await user.click(earlier);
  expect(earlier).toHaveFocus();
  expect(earlier).toHaveAttribute('aria-disabled', 'true');
});

it('기존 칸과 겹치면 이름을 유지하고 다른 자리에서 더할 수 있다', async () => {
  const { user, onAdd, onSelect } = await openCandidate(positionedMark(0), [
    { ...field, mode: 'manual', fieldRef: positionedMark(1).fieldRef },
  ]);
  const name = screen.getByRole('textbox', { name: '칸 이름' });
  await user.type(name, '새 칸');
  const later = button('한 글자 뒤로');
  const add = button('이 칸 더하기');

  await user.click(later);
  expect(screen.getByText('이미 설정한 칸입니다: 동의 칸')).toBeVisible();
  expect(add).toHaveAccessibleDescription('이미 설정한 칸입니다: 동의 칸');
  expect(add).toHaveAttribute('aria-disabled', 'true');
  await user.click(add);
  await user.click(name);
  await user.keyboard('{Enter}');
  expect(name).toHaveValue('새 칸');
  expect(onSelect).not.toHaveBeenCalled();
  expect(onAdd).not.toHaveBeenCalled();

  await user.click(later);
  expect(screen.queryByText('이미 설정한 칸입니다: 동의 칸')).toBeNull();
  expect(name).toHaveValue('새 칸');
  await user.click(add);
  expect(onAdd).toHaveBeenCalledWith(positionedMark(2), '새 칸');
});

it('잠기면 글자 이동과 칸 더하기를 막고 위치 경계의 중복 속성을 제거한다', async () => {
  const { lock } = await openCandidate(positionedMark(0));
  lock();
  expect(button('이 칸 더하기')).toBeDisabled();
  for (const label of ['한 글자 앞으로', '한 글자 뒤로']) {
    const control = button(label);
    expect(control).toBeDisabled();
    expect(control).not.toHaveAttribute('aria-disabled');
  }
});

it('옛 문단 설정이 있으면 같은 문단의 글자 위치에서 기존 설정을 선택한다', async () => {
  start(() => settings([field]));
  await ready();
  const page = await preview();
  vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
  hitTest.mockReturnValueOnce({ ...mark, fieldRef: mark.fieldRef + '.o4' });
  fireEvent.click(page, { clientX: 8, clientY: 8 });
  await waitFor(() => expect(screen.getByRole('combobox', { name: /동의 칸 처리/ })).toHaveFocus());
  expect(screen.queryByRole('textbox', { name: '칸 이름' })).toBeNull();
});

it('숫자 칸 줄 표시와 저장 경로가 다를 때 기존 설정을 선택한다', async () => {
  const stored = { ...field, fieldRef: mark.fieldRef + '.t0.c0.p0.o0', label: '주민번호' };
  const user = start(() => settings([stored]));
  await ready();
  const page = await preview();
  expect(button('주민번호 칸 설정으로 이동')).toBeVisible();
  const treatment = screen.getByRole('combobox', { name: /주민번호 처리$/u });
  expect(treatment).not.toHaveFocus();
  vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
  hitTest.mockReturnValueOnce(mark);
  await user.pointer({ target: page, coords: { clientX: 8, clientY: 8 }, keys: '[MouseLeft]' });
  await waitFor(() => expect(treatment).toHaveFocus());
  expect(screen.queryByRole('textbox', { name: '칸 이름' })).toBeNull();
});

it('체크 표기가 없는 설정은 저장할 수 있고 가상값 대조에서 적용이 막힌다', async () => {
  const position = { ...field, fieldRef: field.fieldRef + '.o4' };
  let saved = false;
  const checkedPosition = { ...position, mode: 'check', defaultChecked: false };
  const user = start(() => (saved ? settings([checkedPosition], 2) : settings([position])));
  await ready();
  server.use(
    http.put(path + '/settings', async ({ request }) => {
      expect(await request.json()).toMatchObject({
        fields: [{ fieldRef: position.fieldRef, mode: 'check', defaultChecked: false }],
      });
      saved = true;
      return HttpResponse.json({ ...confirmation, revisionNo: 1, undecidedCount: 0 });
    }),
  );
  await user.selectOptions(screen.getByRole('combobox', { name: /동의 칸 처리/ }), 'check');
  await user.click(save());
  await waitFor(() => expect(saved).toBe(true));
  fillField.mockImplementationOnce(() => {
    throw new DocumentEngineError('unsupported-check');
  });
  await user.click(button('가상값으로 미리보기'));
  expect(
    await screen.findByText(
      '가상값 문서를 준비하지 못했습니다. 칸 설정을 확인한 뒤 다시 시도하세요.',
    ),
  ).toBeVisible();
  const comparison = within(screen.getByRole('group', { name: '가상값 대조' }));
  expect(
    within(comparison.getByRole('group', { name: '필수' })).getByText('확인 전'),
  ).toBeVisible();
  expect(comparison.queryByText('열어 봄')).toBeNull();
  expect(screen.queryByRole('img', { name: /가상값 쪽 미리보기/ })).toBeNull();
  expect(compare()).toBeDisabled();
});

it('실제 쓰기가 겹치는 혼합 설정의 대조에서는 기존 가상값 문서 오류를 보인다', async () => {
  const fixed = { ...field, mode: 'fixed', fixedText: '가상 값' };
  const positioned = { ...fixed, fieldRef: fixed.fieldRef + '.o0' };
  const user = start(() => settings([fixed, positioned]));
  await ready();
  await user.click(button('가상값으로 미리보기'));
  expect(
    await screen.findByText(
      '가상값 문서를 준비하지 못했습니다. 칸 설정을 확인한 뒤 다시 시도하세요.',
    ),
  ).toBeVisible();
  expect(screen.queryByRole('img', { name: /가상값 쪽 미리보기/ })).toBeNull();
  expect(compare()).toBeDisabled();
});

it('보통 값과 긴 값에 C10 공통 항목 이름을 쓰고 접근성 검사를 통과한다', async () => {
  const user = start(() =>
    settings([{ ...field, mode: 'value', sourceKey: 'common', commonItemId: itemId }]),
  );
  await ready();
  await expect(findA11yViolations(document.body)).resolves.toEqual([]);
  fillField.mockClear();
  await user.click(button('가상값으로 미리보기'));
  await screen.findByRole('img', { name: /가상값 쪽 미리보기/ });
  expect(fillField).toHaveBeenLastCalledWith(field.fieldRef, {
    mode: 'value',
    text: '사업장명 (가상)',
  });
  await user.click(button('긴 값'));
  await waitFor(() =>
    expect(fillField).toHaveBeenLastCalledWith(field.fieldRef, {
      mode: 'value',
      text: '사업장명 (가상 긴 값) 문서의 줄바꿈과 칸 넘침을 확인하는 가상 입력입니다.',
    }),
  );
}, 10_000);

it('가상값 미리보기를 닫고 다시 열면 원본과 가상값을 다시 볼 수 있다', async () => {
  const user = start();
  await ready();
  await user.click(button('가상값으로 미리보기'));
  await screen.findByRole('img', { name: /가상값 쪽 미리보기/ });
  await user.click(button('설정 보기로 돌아가기'));
  await preview();
  await user.click(button('가상값으로 미리보기'));
  expect(await screen.findByRole('img', { name: /가상값 쪽 미리보기/ })).toBeVisible();
});

it('가상값 미리보기에서 칸을 빼면 원본으로 돌아가고 이전 출력 오류가 사라진다', async () => {
  const user = start(() => settings([field]));
  server.use(
    http.post(path + '/settings/check-pdf', () =>
      HttpResponse.json(
        { error: { code: 'FILE_TOO_LARGE', traceId: 'output-test' } },
        { status: 413 },
      ),
    ),
  );
  await ready();
  await user.click(button('가상값으로 미리보기'));
  await screen.findByRole('img', { name: /가상값 쪽 미리보기/ });
  await user.click(button('가상값 PDF 내려받기'));
  expect(await screen.findByRole('alert')).toHaveTextContent('output-test');
  await user.click(button(/이 칸 빼기.*동의 칸/));
  expect(await preview()).toBeVisible();
  expect(screen.getByRole('heading', { name: '칸 설정 (0개)' })).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('가상값 미리보기를 만들 수 없으면 원본과 칸 고르기로 돌아간다', async () => {
  const user = start(() => settings([{ ...field, mode: 'check', defaultChecked: true }]));
  await ready();
  fillField.mockImplementationOnce(() => {
    throw new Error('test');
  });
  await user.click(button('가상값으로 미리보기'));
  expect(await screen.findByRole('alert')).toHaveTextContent('가상값 문서를 준비하지 못했습니다.');
  expect(await preview()).toBeVisible();
  expect(button('쪽에서 칸 고르기')).toBeEnabled();
  expect(button('가상값으로 미리보기')).toBeEnabled();
});

it('HWPX 양식은 원래 형식과 이름으로 내려받고 PDF에도 같은 형식을 보낸다', async () => {
  const initial = settings();
  const user = start(() => ({ ...initial, form: { ...initial.form, fileFormat: 'hwpx' } }));
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const pdf = vi.fn(async ({ request }: { request: Request }) => {
    const form = await request.formData();
    const file = form.get('file');
    expect(typeof file === 'object' && file?.type).toBe('application/hwp+zip');
    return HttpResponse.json(
      { error: { code: 'FILE_TOO_LARGE', traceId: 'pdf-test' } },
      { status: 413 },
    );
  });
  server.use(http.post(path + '/settings/check-pdf', pdf));
  await ready();
  await user.click(button(/가상값 HWPX? 내려받기/));
  await waitFor(() => expect(exportDocument).toHaveBeenLastCalledWith('hwpx'));
  expect(anchor.mock.contexts.at(-1)).toHaveProperty('download', '가상값.hwpx');
  await user.click(button('가상값 PDF 내려받기'));
  expect(await screen.findByRole('alert')).toHaveTextContent('문의 번호: pdf-test');
  expect(pdf).toHaveBeenCalledOnce();
});

it('미정 필터가 숨긴 고정 내용의 길이 오류에 초점을 옮긴다', async () => {
  const user = start(() => settings([{ ...field, mode: 'fixed', fixedText: '가'.repeat(501) }]));
  await ready();
  const filter = screen.getByRole('checkbox', { name: '아직 정하지 않은 칸만 보기' });
  await user.click(filter);
  expect(screen.queryByRole('textbox', { name: /고정 내용/ })).not.toBeInTheDocument();
  await user.click(save());
  const textbox = await screen.findByRole('textbox', { name: /고정 내용/ });
  await waitFor(() => expect(textbox).toHaveFocus());
  expect(filter).not.toBeChecked();
  expect(textbox).toHaveAttribute('aria-invalid', 'true');
  expect(textbox).toHaveAccessibleDescription('고정 내용은 500자까지 입력하세요.');
  expect(screen.getByRole('combobox', { name: /동의 칸.*처리/ })).not.toHaveAttribute(
    'aria-invalid',
  );

  await user.click(filter);
  await act(async () => {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
  expect(filter).toBeChecked();
  expect(filter).toHaveFocus();
  expect(screen.queryByRole('textbox', { name: /고정 내용/ })).not.toBeInTheDocument();
  await user.click(filter);
  expect(filter).not.toBeChecked();
  expect(filter).toHaveFocus();
  expect(screen.getByRole('textbox', { name: /고정 내용/ })).toBeVisible();
});

it('C11이 삭제된 공통 항목을 알리면 값의 출처에 오류와 초점을 연결한다', async () => {
  const user = start(() =>
    settings([{ ...field, mode: 'value', sourceKey: 'common', commonItemId: itemId }]),
  );
  server.use(
    http.put(path + '/settings', () =>
      HttpResponse.json(
        {
          error: {
            code: 'VALIDATION_FAILED',
            traceId: 'source-test',
            details: {
              fields: [{ field: 'fields[0].commonItemId', reason: 'item_deleted' }],
            },
          },
        },
        { status: 400 },
      ),
    ),
  );
  await ready();
  await user.click(screen.getByRole('checkbox', { name: '아직 정하지 않은 칸만 보기' }));
  await user.click(save());
  const source = await screen.findByRole('combobox', { name: /동의 칸.*값의 출처/ });
  await waitFor(() => expect(source).toHaveFocus());
  expect(source).toHaveAttribute('aria-invalid', 'true');
  expect(source).toHaveAccessibleDescription('삭제된 공통 항목입니다. 값의 출처를 다시 고르세요.');
  expect(screen.getByRole('combobox', { name: /동의 칸.*처리/ })).not.toHaveAttribute(
    'aria-invalid',
  );
});

it('C13의 기준 충돌도 설정 비교를 열고 C13을 자동으로 다시 보내지 않는다', async () => {
  let newest = settings([field]);
  const user = start(() => newest);
  const pdf = vi.fn(() => {
    newest = settings([{ ...field, mode: 'fixed', fixedText: '새 판 내용' }], 2);
    return HttpResponse.json(
      { error: { code: 'VERSION_CONFLICT', traceId: 'test' } },
      { status: 409 },
    );
  });
  server.use(http.post(path + '/settings/check-pdf', pdf));
  await ready();
  await user.click(button('가상값 PDF 내려받기'));
  await user.click(await screen.findByRole('button', { name: '최신 설정 불러오기' }));
  expect(screen.getByRole('textbox', { name: /고정 내용/ })).toHaveValue('새 판 내용');
  expect(pdf).toHaveBeenCalledOnce();
  expect(screen.queryByText('내 입력', { exact: true })).not.toBeInTheDocument();
  expect(button('가상값 PDF 내려받기')).toBeEnabled();
  await user.click(screen.getByRole('link', { name: '취소' }));
  expect(await screen.findByRole('heading', { name: '양식 목록·등록' })).toBeVisible();
});

it('Y02 쪽에서 고른 칸은 빈 이름을 막고 더한 뒤 다시 뺄 수 있다', async () => {
  const user = start();
  await ready();
  const page = await preview();
  await user.click(button('쪽에서 칸 고르기'));
  vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ width: 100, height: 100 }),
  );
  fireEvent.click(page, { clientX: 8, clientY: 8 });
  await user.click(button('이 칸 더하기'));
  const name = screen.getByRole('textbox', { name: '칸 이름' });
  expect(name).toHaveAttribute('aria-invalid', 'true');
  await user.type(name, '접수 칸');
  await user.click(button('이 칸 더하기'));
  expect(screen.getByRole('heading', { name: '칸 설정 (1개)' })).toBeVisible();
  expect(screen.getByRole('combobox', { name: /접수 칸.*처리/ })).toHaveValue('');
  await user.click(button(/이 칸 빼기.*접수 칸/));
  expect(screen.getByRole('heading', { name: '칸 설정 (0개)' })).toBeVisible();
});

it('출처 네 묶음을 제공하고 동의 칸 체크와 미정 칸 필터를 설정한다', async () => {
  const user = start(() =>
    settings([
      field,
      { ...field, label: '미정 칸', pageNo: 2, mode: null, fieldRef: 's0.p1.t0.c0.p0' },
    ]),
  );
  await ready();
  const mode = screen.getByRole('combobox', { name: /동의 칸.*처리/ });
  await user.selectOptions(mode, 'value');
  expect(
    screen
      .getAllByRole('group')
      .map((group) => group.getAttribute('label'))
      .filter(Boolean),
  ).toEqual(['환자', '사건', '공통 항목', '작성 정보']);
  await user.selectOptions(mode, 'check');
  const check = screen.getByRole('checkbox', { name: '새 문서에서 체크한 상태로 시작' });
  await user.click(check);
  expect(check).toBeChecked();
  await user.click(screen.getByRole('checkbox', { name: '아직 정하지 않은 칸만 보기' }));
  expect(mode).not.toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: /미정 칸.*처리/ })).toBeVisible();
});

it.each([
  { label: '미리보기', kinds: ['preview'], completed: previewChecked },
  {
    label: '미리보기, HWP, PDF',
    kinds: ['preview', 'hwp', 'pdf'],
    completed: { ...checked, print: null },
  },
])(
  'F06 칸 0개에서 연 결과를 기록하고 최신 판을 적용한다 ($label)',
  async ({ kinds, completed }) => {
    const user = start();
    const sendChecks = vi.fn(async ({ request }: { request: Request }) => {
      expect(request.headers.get('idempotency-key')).toBeTruthy();
      expect(await request.json()).toEqual({
        basis: settings().basis,
        kinds,
      });
      return HttpResponse.json({ ...confirmation, checks: completed });
    });
    const sendApply = vi.fn(async ({ request }: { request: Request }) => {
      expect(request.headers.get('idempotency-key')).toBeTruthy();
      expect(await request.json()).toEqual({ basis: settings([], 2).basis });
      return HttpResponse.json({
        revisionNo: 1,
        appliedAt: savedAt,
        appliedByName: '시험 관리자',
        status: 'active',
      });
    });
    const pdf = vi.fn(async ({ request }: { request: Request }) => {
      expect(request.headers.get('idempotency-key')).toBeNull();
      const data = await request.formData();
      const meta = data.get('meta');
      if (typeof meta !== 'string') throw new TypeError('대조 기준이 없습니다.');
      expect(JSON.parse(meta)).toEqual({ basis: settings().basis });
      return new HttpResponse('%PDF-test', {
        headers: { 'content-type': 'application/pdf', 'content-length': '9' },
      });
    });
    server.use(
      http.post(path + '/settings/checks', sendChecks),
      http.post(path + '/settings/apply', sendApply),
      http.post(path + '/settings/check-pdf', pdf),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await ready();
    await preview();
    expect(compare()).toBeDisabled();
    expect(apply()).toBeDisabled();
    if (kinds.includes('hwp')) {
      await user.click(button('가상값 HWP 내려받기'));
      await waitFor(() => expect(button('가상값 PDF 내려받기')).toBeEnabled());
      await user.click(button('가상값 PDF 내려받기'));
      await waitFor(() => expect(pdf).toHaveBeenCalledOnce());
      await waitFor(() => expect(button('가상값 HWP 내려받기')).toBeEnabled());
      expect(compare()).toBeDisabled();
    }
    await user.click(button('가상값으로 미리보기'));
    await waitFor(() => expect(compare()).toBeEnabled());
    expect(apply()).toBeDisabled();
    await user.click(compare());
    await waitFor(() => expect(apply()).toBeEnabled());
    expect(sendChecks).toHaveBeenCalledOnce();
    await user.click(apply());
    await waitFor(() => expect(sendApply).toHaveBeenCalledOnce());
    expect(await screen.findByText(/2026-11-22 10:00:00 시험 관리자 적용/)).toBeVisible();
    expect(
      within(screen.getByRole('list', { name: '단계 상태' })).getByText('적용함'),
    ).toBeVisible();
  },
);

it('S-53에 필수 미리보기와 선택 출력만 보이고 인쇄 단추는 없다', async () => {
  start();
  await ready();
  expect(screen.queryByRole('button', { name: '가상값 인쇄' })).not.toBeInTheDocument();
  const required = within(screen.getByRole('group', { name: '필수' }));
  expect(required.getByRole('button', { name: '가상값으로 미리보기' })).toBeVisible();
  const optional = within(screen.getByRole('group', { name: '선택' }));
  expect(optional.getByRole('button', { name: '가상값 PDF 내려받기' })).toBeVisible();
  expect(optional.getByRole('button', { name: '가상값 HWP 내려받기' })).toBeVisible();
});

it('C14가 미리보기 누락을 응답하면 안내하고 기존 대조 기록을 유지한다', async () => {
  const user = start(() => settings([], 1, previewChecked));
  server.use(
    http.post(path + '/settings/apply', () =>
      HttpResponse.json(
        {
          error: {
            code: 'FORM_NOT_READY',
            traceId: 'missing-preview',
            details: { missingChecks: ['preview'], undecidedCount: 0 },
          },
        },
        { status: 409 },
      ),
    ),
  );
  await ready();
  await user.click(button('대조 목록 펼치기'));
  const required = within(screen.getByRole('group', { name: '필수' }));
  expect(required.getByText('대조 완료')).toBeVisible();
  expect(apply()).toBeEnabled();
  await user.click(apply());
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('가상값 미리보기를 열어 대조하세요.');
  expect(alert).toHaveTextContent('missing-preview');
  expect(required.getByText('대조 완료')).toBeVisible();
  expect(apply()).toBeEnabled();
  expect(compare()).toBeDisabled();
});

it('C12 미리보기 기록 뒤 열린 PDF만 새 요청 번호로 추가 기록한다', async () => {
  const user = start();
  const recorded: { key: string | null; body: unknown }[] = [];
  server.use(
    http.post(path + '/settings/checks', async ({ request }) => {
      recorded.push({ key: request.headers.get('idempotency-key'), body: await request.json() });
      return HttpResponse.json({
        ...confirmation,
        version: recorded.length + 1,
        checks: recorded.length === 1 ? previewChecked : { ...previewChecked, pdf: savedAt },
      });
    }),
    http.post(
      path + '/settings/check-pdf',
      () =>
        new HttpResponse('%PDF-test', {
          headers: { 'content-type': 'application/pdf', 'content-length': '9' },
        }),
    ),
  );
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  await ready();
  await user.click(button('가상값으로 미리보기'));
  await waitFor(() => expect(compare()).toBeEnabled());
  await user.click(compare());
  await waitFor(() => expect(apply()).toBeEnabled());

  await user.click(button('대조 목록 펼치기'));
  expect(compare()).toBeDisabled();
  await user.click(button('가상값 PDF 내려받기'));
  await waitFor(() => expect(compare()).toBeEnabled());
  await user.click(compare());
  const optional = within(screen.getByRole('group', { name: '선택' }));
  expect(await optional.findByText('대조 완료')).toBeVisible();
  expect(recorded.map(({ body }) => body)).toEqual([
    { basis: settings().basis, kinds: ['preview'] },
    { basis: settings([], 2).basis, kinds: ['pdf'] },
  ]);
  expect(recorded[0]?.key).toBeTruthy();
  expect(recorded[1]?.key).toBeTruthy();
  expect(recorded[1]?.key).not.toBe(recorded[0]?.key);
});

it.each(['conflict', 'not_done'] as const)(
  'C12 결과 %s 뒤에도 새 설정 저장을 요구하지 않는다',
  async (result) => {
    let newest = settings();
    const user = start(() => newest);
    server.use(
      http.post(path + '/settings/checks', () => {
        if (result === 'not_done') return HttpResponse.error();
        newest = settings([], 2, previewChecked);
        return HttpResponse.json(
          { error: { code: 'VERSION_CONFLICT', traceId: 'checks-conflict' } },
          { status: 409 },
        );
      }),
      http.post(origin + '/requests/:requestId/check', () =>
        HttpResponse.json({ status: 'not_done' }),
      ),
    );
    await ready();
    await user.click(button('가상값으로 미리보기'));
    await screen.findByRole('img', { name: /가상값 쪽 미리보기/ });
    await waitFor(() => expect(compare()).toBeEnabled());
    await user.click(compare());
    if (result === 'conflict') {
      await user.click(await screen.findByRole('button', { name: '최신 설정 불러오기' }));
      expect(apply()).toBeEnabled();
    } else {
      expect(await screen.findByRole('alert')).toHaveTextContent(
        '대조 기록이 저장되지 않았습니다.',
      );
      expect(compare()).toBeEnabled();
    }
    expect(screen.queryByText('내 입력 (옮길 내용, 읽기 전용)')).not.toBeInTheDocument();
  },
);

it('C14 충돌 뒤 이미 대조된 최신 판을 다시 저장하지 않고 적용한다', async () => {
  let newest = settings([], 1, checked);
  const user = start(() => newest);
  const revisions: unknown[] = [];
  const resave = vi.fn(() =>
    HttpResponse.json({ ...confirmation, revisionNo: 1, undecidedCount: 0 }),
  );
  server.use(
    http.put(path + '/settings', resave),
    http.post(path + '/settings/apply', async ({ request }) => {
      revisions.push(await request.json());
      if (revisions.length === 1) {
        newest = settings([], 2, checked);
        return HttpResponse.json(
          { error: { code: 'VERSION_CONFLICT', traceId: 'apply-conflict' } },
          { status: 409 },
        );
      }
      return HttpResponse.json({
        revisionNo: 1,
        appliedAt: savedAt,
        appliedByName: '시험 관리자',
        status: 'active',
      });
    }),
  );
  await ready();
  await user.click(apply());
  await user.click(await screen.findByRole('button', { name: '최신 설정 불러오기' }));
  expect(apply()).toBeEnabled();
  await user.click(apply());
  expect(await screen.findByText(/직원에게 적용했습니다/)).toBeVisible();
  expect(revisions).toEqual([{ basis: settings([], 1).basis }, { basis: settings([], 2).basis }]);
  expect(resave).not.toHaveBeenCalled();
});

it('C11 충돌 뒤 대조된 최신 판을 적용하면 내 입력을 지우고 바로 나갈 수 있다', async () => {
  let newest = settings([field]);
  const user = start(() => newest);
  server.use(
    http.put(path + '/settings', () => {
      newest = settings([field], 2, checked);
      return HttpResponse.json(
        { error: { code: 'VERSION_CONFLICT', traceId: 'save-conflict' } },
        { status: 409 },
      );
    }),
    http.post(path + '/settings/apply', async ({ request }) => {
      expect(await request.json()).toEqual({ basis: settings([], 2).basis });
      return HttpResponse.json({
        revisionNo: 1,
        appliedAt: savedAt,
        appliedByName: '시험 관리자',
        status: 'active',
      });
    }),
  );
  await ready();
  await user.selectOptions(screen.getByRole('combobox', { name: /동의 칸.*처리/ }), 'check');
  await user.click(save());
  await user.click(await screen.findByRole('button', { name: '최신 설정 불러오기' }));
  expect(screen.getByRole('heading', { name: '내 입력 (옮길 내용, 읽기 전용)' })).toBeVisible();
  await user.click(apply());
  expect(await screen.findByText(/직원에게 적용했습니다/)).toBeVisible();
  expect(
    screen.queryByRole('heading', { name: '내 입력 (옮길 내용, 읽기 전용)' }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: '취소' }));
  expect(await screen.findByRole('heading', { name: '양식 목록·등록' })).toBeVisible();
});

it('F08과 X05 충돌의 비교와 재충돌에서 내 입력을 보존하고 새 기준으로 보낸다', async () => {
  let newest = settings([field]);
  const user = start(() => newest);
  const attempts: { key: string | null; input: unknown }[] = [];
  server.use(
    http.put(path + '/settings', async ({ request }) => {
      attempts.push({ key: request.headers.get('idempotency-key'), input: await request.json() });
      newest = settings(
        [{ ...field, mode: 'fixed', fixedText: '최신 ' + attempts.length }],
        attempts.length + 1,
      );
      return HttpResponse.json(
        { error: { code: 'VERSION_CONFLICT', traceId: 'test' } },
        { status: 409 },
      );
    }),
  );
  await ready();
  await user.selectOptions(screen.getByRole('combobox', { name: /동의 칸.*처리/ }), 'check');
  await user.click(save());
  const latest = await screen.findByRole('button', { name: '최신 설정 불러오기' });
  const filter = screen.getByRole('checkbox', { name: '아직 정하지 않은 칸만 보기' });
  await user.click(filter);
  expect(filter).toBeChecked();
  expect(filter).toHaveFocus();
  await user.click(filter);
  expect(filter).not.toBeChecked();
  expect(filter).toHaveFocus();
  await user.click(latest);
  expect(screen.getByRole('textbox', { name: /고정 내용/ })).toHaveValue('최신 1');
  expect(screen.getByText('내 입력', { exact: true })).toBeVisible();
  await user.type(screen.getByRole('textbox', { name: /고정 내용/ }), ' 바꿈');
  await user.click(save());
  expect(await screen.findByText('최신 저장값', { exact: true })).toBeVisible();
  expect(attempts.map((a) => a.input)).toEqual([
    { basis: settings().basis, fields: [{ ...field, mode: 'check', defaultChecked: false }] },
    {
      basis: settings([], 2).basis,
      fields: [{ ...field, mode: 'fixed', fixedText: '최신 1 바꿈' }],
    },
  ]);
  expect(new Set(attempts.map((a) => a.key)).size).toBe(2);
});

it('F01과 X08 저장 초점을 유지하며 끊긴 응답을 확인하고 미저장 이동을 막는다', async () => {
  const user = start(() => settings([field]));
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let requestKey: string | null = null;
  let finishCheck!: () => void;
  const waitingForCheck = new Promise<void>((resolve) => {
    finishCheck = resolve;
  });
  const checkRequest = vi.fn(async ({ params }: { params: { requestId: string } }) => {
    expect(params.requestId).toBe(requestKey);
    await waitingForCheck;
    return HttpResponse.json({
      status: 'done',
      resultStatus: 200,
      result: { ...confirmation, revisionNo: 1, undecidedCount: 0 },
    });
  });
  server.use(
    http.put(path + '/settings', async ({ request }) => {
      requestKey = request.headers.get('idempotency-key');
      await waiting;
      return HttpResponse.error();
    }),
    http.post(origin + '/requests/:requestId/check', checkRequest),
  );
  await ready();
  await user.selectOptions(screen.getByRole('combobox', { name: /동의 칸.*처리/ }), 'check');
  await user.click(screen.getByRole('link', { name: '취소' }));
  expect(
    within(screen.getByRole('dialog', { name: '저장하지 않은 설정이 있습니다' })).getByRole(
      'button',
      { name: '저장하고 나가기' },
    ),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  await user.click(save());
  const busy = button(/저장하는 중/);
  expect(busy).toHaveAttribute('aria-busy', 'true');
  expect(busy).toHaveFocus();
  await user.click(screen.getByRole('link', { name: '취소' }));
  expect(
    screen.getByRole('dialog', { name: /저장 결과를 아직 확인하지 못했습니다/ }),
  ).toBeVisible();
  await user.keyboard('{Escape}');
  finish();
  await waitFor(() => expect(checkRequest).toHaveBeenCalledOnce());
  try {
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('combobox', { name: /동의 칸.*처리/ })).toBeDisabled();
  } finally {
    finishCheck();
  }
  expect(await screen.findByText('저장된 것을 확인했습니다.')).toBeVisible();
});

it('이메일 인증이 필요한 동안 기존 설정을 읽기 전용으로 보인다', async () => {
  const user = start(() => settings([field]));
  server.use(
    http.put(path + '/settings', () =>
      HttpResponse.json(
        {
          error: {
            code: 'SETUP_REQUIRED',
            traceId: 'verify-test',
            details: { step: 'verify_email' },
          },
        },
        { status: 403 },
      ),
    ),
  );
  await ready();
  await user.selectOptions(screen.getByRole('combobox', { name: /동의 칸.*처리/ }), 'check');
  await user.click(save());
  await screen.findByRole('dialog');
  expect(screen.getByText('가상 공용 양식', { selector: 'h1' })).toBeInTheDocument();
  const controls = screen.getAllByRole('combobox', { hidden: true });
  const mode = controls.find((element) =>
    element.getAttribute('aria-label')?.endsWith('동의 칸 처리'),
  );
  expect(mode).toBeDisabled();
  expect(mode).toHaveValue('check');
});

it('H05 저장 중 관리자 권한이 해제되면 마이페이지로 이동한다', async () => {
  const user = start(() => settings([field]));
  server.use(
    http.put(path + '/settings', () =>
      HttpResponse.json(
        { error: { code: 'ADMIN_REQUIRED', traceId: 'test' } },
        { status: 403, headers: { 'x-wccm-role': 'staff' } },
      ),
    ),
  );
  await ready();
  await user.selectOptions(screen.getByRole('combobox', { name: /동의 칸.*처리/ }), 'check');
  await user.click(save());
  expect(await screen.findByText('관리자 권한이 해제되었습니다.')).toBeVisible();
  expect(screen.queryByRole('heading', { name: '가상 공용 양식' })).not.toBeInTheDocument();
});
