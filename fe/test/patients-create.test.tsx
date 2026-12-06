// S-22 환자 등록(B4, B5)과 공용 환자 입력 폼 화면 시험(FR-TE-01 시험 먼저).
// 근거: IA S-22, FS-01-01~03, FS-10-01, API B4·B5, S22·S23 시안, 시나리오 C01~C04, 사용자 결정 1~4,
// 2026-11-19 lane h 검토 R1~R9와 지휘 결정.
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';

const API = 'http://wccm.test/api/v1';

type User = ReturnType<typeof userEvent.setup>;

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

// U3에는 B5 직접 응답의 연락처와 가린 주민번호가 없습니다.
const createConfirmation = {
  id: '20000000-0000-4000-8000-000000000001',
  version: 1,
  savedAt: '2026-11-19T02:00:00+09:00',
  savedByName: '박지현',
};
const createdPatientFixture = {
  ...createConfirmation,
  name: '탁 미 경',
  phone: '+821058213307',
  phoneCountry: '+82',
  address: '인천광역시 남동구 논현로 2층',
  occupation: '자동차 부품 조립원',
  rrnMasked: '840517-2******',
  canAccessRrn: false,
};

function start(path = '/patients/new') {
  server.use(
    http.get(`${API}/setup`, () => HttpResponse.json({ installed: true })),
    http.get(`${API}/me`, () => HttpResponse.json(staffAccount)),
    http.post(`${API}/patients/rrn-check`, () => HttpResponse.json({ duplicate: false })),
    http.get(`${API}/patients/:patientId/cases`, () => HttpResponse.json({ items: [] })),
    http.get(`${API}/patients/:patientId`, ({ params }) =>
      HttpResponse.json({
        ...createdPatientFixture,
        id: String(params['patientId']),
      }),
    ),
  );
  const runtime = new AppRuntime(createQueryClient());
  return {
    runtime,
    user: userEvent.setup(),
    ...render(<App initialPath={path} runtime={runtime} />),
  };
}

function fail(code: string, details = {}, status = 400, traceId = 'R-20261011-1015') {
  return HttpResponse.json({ error: { code, message: '서버 원문', traceId, details } }, { status });
}

/** 칸을 비우고 새 값을 입력합니다. 시험 시간을 줄이려고 8자보다 긴 값은 붙여 넣습니다. */
async function replaceValue(user: User, element: HTMLElement, text: string) {
  await user.clear(element);
  if (!text) return;
  if (text.length > 8) {
    await user.click(element);
    await user.paste(text);
  } else {
    await user.type(element, text);
  }
}

async function fillValidForm(user: User) {
  await replaceValue(user, await screen.findByLabelText('이름', {}, SCREEN_WAIT), '탁 미 경');
  await replaceValue(user, screen.getByLabelText('주민번호'), '8405172345678');
  await replaceValue(user, screen.getByLabelText('전화번호'), '010-5821-3307');
  await replaceValue(user, screen.getByLabelText('직업'), '자동차 부품 조립원');
  await replaceValue(user, screen.getByLabelText('주소'), '인천광역시 남동구 논현로 2층');
}

const FIELD_LABELS = ['이름', '주민번호', '국가번호', '전화번호', '직업', '주소'] as const;

/** 화면을 열거나 이동한 뒤 서버 응답을 받아 그릴 때까지 기다립니다. */
const SCREEN_WAIT = { timeout: 5_000 };
// 모의 서버도 실제 시계를 씁니다. 정확한 2·4·8초 간격은 api/save-flow.test.tsx에서 검사합니다.
const AUTO_CHECK_WAIT = { timeout: 20_000 };
const FIRST_CHECK_AND_DETAIL_WAIT = { timeout: 8_000 };

/** 회색·노랑 안내는 role="status"입니다. 그 가운데 글이 든 것을 찾습니다. */
function statusNotice(text: string): HTMLElement {
  const found = screen
    .getAllByRole('status')
    .find((element) => element.textContent?.includes(text));
  if (!found) throw new Error(`status 안내를 찾지 못했습니다: ${text}`);
  return found;
}

// 한 시험이 제한 시간에 걸린 뒤에도 남은 입력이 다음 시험 화면에 섞이지 않도록 넉넉히 둡니다.
describe('S-22 환자 등록 화면 (B4, B5)', { timeout: 15_000 }, () => {
  it('처음 들어오면 이동 경로, 다섯 항목 입력 폼, 글자 수 카운터, 고정 status 영역을 그리고 접근성을 통과한다(frontend-a11y aria-live, FR-TE-15)', async () => {
    const { container } = start('/patients/new');

    expect(await screen.findByRole('heading', { name: '환자 등록' })).toBeVisible();
    const crumbs = screen.getByRole('navigation', { name: '이동 경로' });
    expect(within(crumbs).getByRole('link', { name: '환자 찾기' })).toHaveAttribute(
      'href',
      '/patients',
    );
    expect(screen.getByLabelText('이름')).toHaveValue('');
    expect(screen.getByLabelText('주민번호')).toHaveValue('');
    expect(screen.getByLabelText('국가번호')).toHaveValue('+82');
    expect(screen.getByLabelText('전화번호')).toHaveValue('');
    expect(screen.getByLabelText('직업')).toHaveValue('');
    expect(screen.getByLabelText('주소')).toHaveValue('');
    expect(screen.getAllByText('0 / 100')).toHaveLength(2);
    expect(screen.getByText('0 / 50')).toBeVisible();
    expect(screen.getByText('0 / 300')).toBeVisible();
    // 알림(status) 영역은 비어 있어도 처음부터 DOM에 있어야 바뀐 글을 읽어 줍니다(frontend-a11y aria-live).
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(await findA11yViolations(container)).toEqual([]);
  });

  it('[C01] 필수 빈칸 등록 시 칸별 오류와 요약 안내를 보이고 첫 오류 칸으로 초점을 옮기며, 고치면 해당 오류만 지워진다(FS-01-01, I-4, I-6)', async () => {
    let createCalls = 0;
    server.use(
      http.post(`${API}/patients`, () => {
        createCalls++;
        return HttpResponse.json(createdPatientFixture, { status: 201 });
      }),
    );
    const { user, container } = start('/patients/new');
    const nameInput = await screen.findByLabelText('이름');

    // 공백만 입력한 경우도 빈 값으로 처리(FS-01-01)
    await user.type(nameInput, '   ');
    await user.click(screen.getByRole('button', { name: '등록' }));

    expect(createCalls).toBe(0);
    expect(
      await screen.findByText(
        '확인할 항목 5개: 이름, 주민번호, 연락처, 직업, 주소. 표시한 칸을 고친 뒤 다시 등록하세요.',
      ),
    ).toBeVisible();
    expect(screen.getByText('이름을 입력하세요.')).toBeVisible();
    expect(screen.getByText('주민번호를 입력하세요.')).toBeVisible();
    expect(screen.getByText('연락처를 입력하세요.')).toBeVisible();
    expect(screen.getByText('직업을 입력하세요.')).toBeVisible();
    expect(screen.getByText('주소를 입력하세요.')).toBeVisible();
    expect(nameInput).toHaveFocus();
    expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    // 검토 W4: 화면 검사 오류에는 일반 실패 안내를 띄우지 않습니다.
    expect(screen.queryByText(/등록하지 못했습니다/)).toBeNull();
    expect(await findA11yViolations(container)).toEqual([]);

    // I-6: 이름을 고치면 이름 오류만 바로 사라지고 다른 칸 오류는 남습니다.
    await user.type(nameInput, '탁미경');
    expect(screen.queryByText('이름을 입력하세요.')).toBeNull();
    expect(nameInput).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('주민번호를 입력하세요.')).toBeVisible();
    expect(
      screen.getByText(
        '확인할 항목 4개: 주민번호, 연락처, 직업, 주소. 표시한 칸을 고친 뒤 다시 등록하세요.',
      ),
    ).toBeVisible();

    // I-6: 다시 비워도 입력 중에는 새 오류가 뜨지 않다가 다음 등록 때 표시됩니다.
    await user.clear(nameInput);
    expect(screen.queryByText('이름을 입력하세요.')).toBeNull();
    await user.click(screen.getByRole('button', { name: '등록' }));
    expect(await screen.findByText('이름을 입력하세요.')).toBeVisible();
  });

  it('이름·전화번호·직업·주소의 글자 수 한도 초과 시 값을 자르지 않고 안내하며, 연락처 50자는 전화번호만 센다(FS-01-01, 결정 1·4)', async () => {
    const { user } = start('/patients/new');
    const nameInput = await screen.findByLabelText('이름');
    const rrnInput = screen.getByLabelText('주민번호');
    const phoneInput = screen.getByLabelText('전화번호');
    const jobInput = screen.getByLabelText('직업');
    const addrInput = screen.getByLabelText('주소');

    await replaceValue(user, nameInput, '가'.repeat(102));
    await replaceValue(user, rrnInput, '8405172345678');
    // 전화번호 49자는 국가번호(+82)와 합치면 52자이지만 통과해야 함(결정 1)
    await replaceValue(user, phoneInput, '010-' + '1'.repeat(45));
    await replaceValue(user, jobInput, '나'.repeat(101));
    await replaceValue(user, addrInput, '다'.repeat(305));

    expect(screen.getByText('102 / 100')).toHaveClass('is-over');
    expect(screen.getByText('49 / 50')).not.toHaveClass('is-over');
    expect(screen.getByText('101 / 100')).toHaveClass('is-over');
    expect(screen.getByText('305 / 300')).toHaveClass('is-over');

    await user.click(screen.getByRole('button', { name: '등록' }));

    expect(
      await screen.findByText('100자를 넘었습니다. 2자를 줄이세요. 자동으로 자르지 않습니다.'),
    ).toBeVisible();
    expect(
      screen.getByText('100자를 넘었습니다. 1자를 줄이세요. 자동으로 자르지 않습니다.'),
    ).toBeVisible();
    expect(
      screen.getByText('300자를 넘었습니다. 5자를 줄이세요. 자동으로 자르지 않습니다.'),
    ).toBeVisible();
    // 값을 임의로 자르지 않음
    expect(nameInput).toHaveValue('가'.repeat(102));
    expect(addrInput).toHaveValue('다'.repeat(305));

    // 전화번호 자체를 51자로 넘기면 50자 초과 안내 표시
    await replaceValue(user, phoneInput, '1'.repeat(51));
    expect(screen.getByText('51 / 50')).toHaveClass('is-over');
    await user.click(screen.getByRole('button', { name: '등록' }));
    expect(
      await screen.findByText('50자를 넘었습니다. 1자를 줄이세요. 자동으로 자르지 않습니다.'),
    ).toBeVisible();
  });

  it('주민번호 자동 하이픈, 읽은 값 표시, 자릿수·월·일·미래 날짜·세기 오류를 검사한다(FS-01-02, 결정 4)', async () => {
    const { user } = start('/patients/new');
    await fillValidForm(user);
    const rrnInput = screen.getByLabelText('주민번호');
    await user.clear(rrnInput);
    await user.type(rrnInput, '8405172345678');
    expect(rrnInput).toHaveValue('840517-2345678');

    await user.tab();
    expect(await screen.findByText(/읽은 값:/)).toHaveTextContent(
      '읽은 값: 1984-05-17 · 여 · 내국인. 신분증과 대조하세요.',
    );

    // 외국인 번호(7번째 숫자 5) 읽은 값 확인
    await replaceValue(user, rrnInput, '8805175123456');
    await user.tab();
    expect(await screen.findByText(/읽은 값:/)).toHaveTextContent(
      '읽은 값: 1988-05-17 · 남 · 외국인. 신분증과 대조하세요.',
    );

    const cases: [string, string][] = [
      ['84051', '주민번호 13자리를 입력하세요.'],
      ['8813011234567', '앞 6자리 생년월일이 올바르지 않습니다. 13월은 없습니다.'],
      ['8802315123456', '앞 6자리 생년월일이 올바르지 않습니다. 2월에는 31일이 없습니다.'],
      ['9912313123456', '앞 6자리 생년월일이 올바르지 않습니다. 아직 오지 않은 날짜입니다.'],
      // 7번째 숫자 9(1800년대)는 거절합니다.
      ['8805179123456', '앞 6자리 생년월일이 올바르지 않습니다. 다시 확인하세요.'],
    ];
    for (const [rrn, message] of cases) {
      await replaceValue(user, rrnInput, rrn);
      await user.click(screen.getByRole('button', { name: '등록' }));
      expect(await screen.findByText(message)).toBeVisible();
    }
  });

  it('주민번호 중간을 지우거나 넣어도 커서가 고친 자리에 남는다(S22 시안 358~366행, 검토 R7)', async () => {
    const { user } = start('/patients/new');
    const rrnInput = await screen.findByLabelText<HTMLInputElement>('주민번호');
    await user.type(rrnInput, '8405172345678');
    expect(rrnInput).toHaveValue('840517-2345678');

    // 세 번째 숫자 뒤(840|517)에 9를 넣으면 하이픈이 한 칸 밀리고 커서는 9 뒤에 남습니다.
    await user.type(rrnInput, '9', { initialSelectionStart: 3, initialSelectionEnd: 3 });
    expect(rrnInput).toHaveValue('840951-7234567');
    expect(rrnInput.selectionStart).toBe(4);
    expect(rrnInput.selectionEnd).toBe(4);

    // 같은 자리의 9를 지우면 커서는 지운 자리(840|517)로 돌아갑니다.
    await user.keyboard('{Backspace}');
    expect(rrnInput).toHaveValue('840517-234567');
    expect(rrnInput.selectionStart).toBe(3);

    // 하이픈 바로 앞(840517|-)에 넣으면 하이픈이 다시 붙고, 커서는 하이픈을 건너 넣은 숫자 뒤에 남습니다.
    await user.type(rrnInput, '9', { initialSelectionStart: 6, initialSelectionEnd: 6 });
    expect(rrnInput).toHaveValue('840517-9234567');
    expect(rrnInput.selectionStart).toBe(8);
  });

  it('국가번호·전화번호 형식과 제어문자(invalid_char)를 검사한다(FS-01-01, 결정 1, @wccm/shared checkPhone·hasControlChars)', async () => {
    const { user } = start('/patients/new');
    await fillValidForm(user);
    const ccInput = screen.getByLabelText('국가번호');
    const phoneInput = screen.getByLabelText('전화번호');
    const nameInput = screen.getByLabelText('이름');
    const submit = () => user.click(screen.getByRole('button', { name: '등록' }));

    // 국가번호 빈칸
    await user.clear(ccInput);
    await submit();
    expect(await screen.findByText('국가번호를 입력하세요. 예: +82')).toBeVisible();

    // 국가번호 + 누락
    await replaceValue(user, ccInput, '82');
    await submit();
    expect(
      await screen.findByText(
        '국가번호는 맨 앞 + 뒤에 숫자 1~3자리로 입력하세요. 예: +82, +84, +86',
      ),
    ).toBeVisible();

    // 없는 국가번호(+999)
    await replaceValue(user, ccInput, '+999');
    await submit();
    expect(
      await screen.findByText(
        '없는 국가번호입니다. 다시 확인하세요. 예: 한국 +82, 베트남 +84, 중국 +86',
      ),
    ).toBeVisible();

    // 전화번호 허용 외 문자
    await replaceValue(user, ccInput, '+82');
    await replaceValue(user, phoneInput, '010-abcd-1234');
    await submit();
    expect(
      await screen.findByText('전화번호에는 숫자, 공백, 하이픈, 괄호만 쓸 수 있습니다.'),
    ).toBeVisible();

    // 전화번호 글자는 허용 범위이지만 checkPhone 해석 실패('()' 또는 너무 짧은 번호)
    await replaceValue(user, phoneInput, '()');
    await submit();
    expect(
      await screen.findByText('전화번호 형식이 맞지 않습니다. 국가번호와 번호를 확인하세요.'),
    ).toBeVisible();

    // 제어문자(hasControlChars)
    await user.clear(nameInput);
    await user.click(nameInput);
    await user.paste('탁미경\u0007');
    await submit();
    expect(await screen.findByText('사용할 수 없는 문자가 들어 있습니다.')).toBeVisible();
  });

  it('주민번호 칸을 벗어날 때 미리 확인(B4)하여 중복 환자와 확인 실패를 각각 안내한다(FS-01-02, FR-SV-08, FR-SV-14)', async () => {
    const { user } = start('/patients/new');
    let checkHeaders: Headers | undefined;
    let mode: 'dup' | 'fail' | 'ok' = 'dup';
    server.use(
      http.post(`${API}/patients/rrn-check`, ({ request }) => {
        checkHeaders = request.headers;
        if (mode === 'dup') {
          return HttpResponse.json({
            duplicate: true,
            existingPatient: {
              id: '10000000-0000-4000-8000-000000000099',
              name: '박성호',
            },
          });
        }
        if (mode === 'fail') {
          return fail('SERVER_ERROR', {}, 500);
        }
        return HttpResponse.json({ duplicate: false });
      }),
    );

    const rrnInput = await screen.findByLabelText('주민번호');

    await user.type(rrnInput, '7709251234567');
    await user.tab();

    expect(await screen.findByText(/같은 주민번호로 등록된 환자가 있습니다:/)).toBeVisible();
    expect(screen.getByText('박성호')).toBeVisible();
    expect(screen.getByRole('link', { name: '기존 환자 보기' })).toHaveAttribute(
      'href',
      '/patients/10000000-0000-4000-8000-000000000099',
    );
    // FR-SV-08: B4에는 요청 번호를 붙이지 않습니다.
    expect(checkHeaders?.get('Idempotency-Key')).toBeNull();

    // 주민번호를 고치면 미리 확인 안내가 사라집니다.
    await replaceValue(user, rrnInput, '8405172345678');
    expect(screen.queryByText(/같은 주민번호로 등록된 환자가 있습니다:/)).toBeNull();

    // B4 실패 시 중립 안내 표시
    mode = 'fail';
    await user.tab();
    expect(
      await screen.findByText('지금은 중복 여부를 확인하지 못했습니다. 등록할 때 다시 확인합니다.'),
    ).toBeVisible();
  });

  it('[C02] 등록(B5) 때 주민번호가 중복이면 명세 문구와 기존 환자 보기를 보이고 입력을 유지하며, 다른 칸으로 옮겨도 초점을 다시 빼앗지 않는다(FS-01-02, 검토 R3)', async () => {
    server.use(
      http.post(`${API}/patients`, () =>
        fail(
          'DUPLICATE_VALUE',
          {
            field: 'rrn',
            existingPatient: {
              id: '10000000-0000-4000-8000-000000000099',
              name: '박성호',
            },
          },
          409,
        ),
      ),
    );
    const { user, container } = start('/patients/new');
    await fillValidForm(user);

    await user.click(screen.getByRole('button', { name: '등록' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      '같은 주민번호의 환자가 이미 있습니다: 박성호. 새로 등록하지 않았습니다. 입력 내용은 그대로 있습니다.',
    );
    expect(alert).toHaveFocus();
    expect(within(alert).getByRole('link', { name: '기존 환자 보기' })).toHaveAttribute(
      'href',
      '/patients/10000000-0000-4000-8000-000000000099',
    );
    expect(screen.getByText('이미 등록된 주민번호입니다.')).toBeVisible();
    expect(screen.getByLabelText('이름')).toHaveValue('탁 미 경');
    expect(screen.getByLabelText('전화번호')).toHaveValue('010-5821-3307');
    expect(await findA11yViolations(container)).toEqual([]);

    // R3: 배너가 있는 동안 다시 그려져도(주민번호 칸을 벗어남) 초점이 배너로 끌려가지 않습니다.
    await user.click(screen.getByLabelText('주민번호'));
    await user.tab();
    expect(screen.getByLabelText('국가번호')).toHaveFocus();
    expect(alert).not.toHaveFocus();
    await user.type(screen.getByLabelText('국가번호'), '{End}');
    expect(screen.getByLabelText('국가번호')).toHaveFocus();
  });

  it.each(['B4', 'B5'])('[C02] %s 중복 안내에서 기존 환자로 바로 이동한다', async (request) => {
    const { user } = start();
    const existingPatient = { id: '10000000-0000-4000-8000-000000000099', name: '기존 시험 환자' };
    const register = vi.fn(() => fail('DUPLICATE_VALUE', { field: 'rrn', existingPatient }, 409));
    server.use(
      http.post(`${API}/patients`, register),
      http.get(`${API}/patients/${existingPatient.id}`, () =>
        HttpResponse.json({ ...createdPatientFixture, ...existingPatient }),
      ),
    );
    if (request === 'B4') {
      server.use(
        http.post(`${API}/patients/rrn-check`, () =>
          HttpResponse.json({ duplicate: true, existingPatient }),
        ),
      );
    }
    await fillValidForm(user);
    if (request === 'B5') {
      await user.click(screen.getByRole('button', { name: '등록' }));
    }
    const existingLink = await screen.findByRole('link', { name: '기존 환자 보기' });

    await user.click(screen.getByRole('link', { name: '취소' }));
    expect(screen.getByRole('dialog', { name: '등록하지 않고 나갈까요?' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.getByLabelText('이름')).toHaveValue('탁 미 경');

    await user.click(existingLink);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      await screen.findByRole('heading', { name: existingPatient.name }, SCREEN_WAIT),
    ).toBeVisible();
    expect(register).toHaveBeenCalledTimes(request === 'B4' ? 0 : 1);
  });

  it('정상 등록 시 처리 중 버튼(aria-disabled·aria-busy)과 readOnly를 유지하고 성공 즉시 S-21로 이동한다(FS-01-01, 결정 2, FR-UI-10)', async () => {
    let releaseCreate!: () => void;
    let sentBody: Record<string, unknown> | undefined;
    let sentHeaders: Headers | undefined;
    server.use(
      http.post(`${API}/patients`, async ({ request }) => {
        sentHeaders = request.headers;
        sentBody = (await request.json()) as Record<string, unknown>;
        await new Promise<void>((resolve) => {
          releaseCreate = resolve;
        });
        return HttpResponse.json(
          {
            ...createdPatientFixture,
            id: String(sentBody['id']),
          },
          { status: 201 },
        );
      }),
    );

    const { user } = start('/patients/new');
    await fillValidForm(user);

    const submitBtn = screen.getByRole('button', { name: '등록' });
    await user.click(submitBtn);

    const busyBtn = await screen.findByRole('button', { name: '등록 중…' });
    expect(busyBtn).not.toBeDisabled();
    expect(busyBtn).toHaveAttribute('aria-disabled', 'true');
    expect(busyBtn).toHaveAttribute('aria-busy', 'true');
    for (const label of FIELD_LABELS) {
      expect(screen.getByLabelText(label)).toHaveAttribute('readonly');
    }
    expect(screen.getByText('등록 중입니다. 잠시 기다리세요.')).toBeInTheDocument();
    await waitFor(() => expect(sentHeaders?.get('Idempotency-Key')).toBeTruthy());
    expect(sentBody).toMatchObject({
      name: '탁 미 경',
      phoneCountry: '+82',
      phoneNumber: '010-5821-3307',
      occupation: '자동차 부품 조립원',
      address: '인천광역시 남동구 논현로 2층',
      rrn: '8405172345678',
    });

    act(() => releaseCreate());
    // 결정 2: 결과 판 없이 곧바로 S-21 환자 상세로 이동합니다.
    expect(await screen.findByRole('heading', { name: '탁 미 경' }, SCREEN_WAIT)).toBeVisible();
    expect(screen.getByText('010-5821-3307')).toBeVisible();
  });

  it('등록 실패 안내는 오류 코드에 전용 문구가 있을 때만 "이유:"를 붙이고, 일반 대체 문구이면 기본 실패 문구와 문의 번호만 보인다(검토 R4·P5, 지휘 결정)', async () => {
    let response: 'busy' | 'unknown-code' = 'busy';
    server.use(
      http.post(`${API}/patients`, () =>
        response === 'busy'
          ? fail('SERVER_BUSY', {}, 503, 'T-BUSY')
          : fail('SOMETHING_NEW', {}, 400, 'T-NEW'),
      ),
    );
    const { user } = start('/patients/new');
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: '등록' }));

    // 전용 문구가 있는 코드(SERVER_BUSY): 이유를 붙입니다.
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      '등록하지 못했습니다. 입력 내용은 그대로 있습니다. 이유: 잠시 뒤 다시 저장하세요. 문의 번호: T-BUSY',
    );

    // 전용 문구가 없는 코드: 일반 대체 문구를 이유로 붙이지 않습니다.
    response = 'unknown-code';
    await user.click(within(alert).getByRole('button', { name: '다시 등록' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        '등록하지 못했습니다. 입력 내용은 그대로 있습니다. 문의 번호: T-NEW',
      ),
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('이유:');
  });

  it('등록 실패(SERVER_ERROR) 안내에 기본 실패 문구와 문의 번호를 보이고, 그대로 다시 등록하면 같은 요청 번호, 값을 고치면 새 요청 번호를 쓴다(FS-10-01, FR-TE-07, 검토 R4·P5)', async () => {
    const requestIds: string[] = [];
    let shouldSucceed = false;
    server.use(
      http.post(`${API}/patients`, ({ request }) => {
        requestIds.push(request.headers.get('Idempotency-Key') ?? '');
        if (!shouldSucceed) return fail('SERVER_ERROR', {}, 500, 'TRACE-CREATE-500');
        return HttpResponse.json(createdPatientFixture, { status: 201 });
      }),
    );

    const { user } = start('/patients/new');
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: '등록' }));

    const alert = await screen.findByRole('alert');
    // 시안 bn-fail. SERVER_ERROR의 문구는 일반 대체 문구라 "이유:"를 붙이지 않습니다(지휘 결정 P5).
    expect(alert).toHaveTextContent(
      '등록하지 못했습니다. 입력 내용은 그대로 있습니다. 문의 번호: TRACE-CREATE-500',
    );
    expect(alert).not.toHaveTextContent('이유:');
    expect(alert).not.toHaveTextContent('잠시 뒤 다시 등록하세요.');
    expect(alert).toHaveFocus();

    // 고치지 않고 다시 등록 -> 같은 요청 번호
    await user.click(within(alert).getByRole('button', { name: '다시 등록' }));
    await waitFor(() => expect(requestIds).toHaveLength(2));
    expect(requestIds[0]).toBe(requestIds[1]);

    // 직업을 고친 뒤 다시 등록 -> 새 요청 번호
    shouldSucceed = true;
    const jobInput = screen.getByLabelText('직업');
    await user.type(jobInput, ' 반장');
    await user.click(screen.getAllByRole('button', { name: '다시 등록' })[1]!);

    expect(await screen.findByRole('heading', { name: '탁 미 경' }, SCREEN_WAIT)).toBeVisible();
    expect(requestIds).toHaveLength(3);
    expect(requestIds[2]).not.toBe(requestIds[1]);
  });

  it('화면 칸에 없는 입력 거절(DUPLICATE_VALUE id, 목록 밖 칸)이면 일반 실패 안내를 보이고 초점을 옮긴다(검토 R5·P5, 지휘 결정)', async () => {
    let response: 'dup-id' | 'unknown-field' = 'dup-id';
    const sentIds: string[] = [];
    server.use(
      http.post(`${API}/patients`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        sentIds.push(String(body['id']));
        if (response === 'dup-id') return fail('DUPLICATE_VALUE', { field: 'id' }, 409, 'T-ID');
        return fail(
          'VALIDATION_FAILED',
          { fields: [{ field: 'memo', reason: 'format' }] },
          400,
          'T-VF',
        );
      }),
    );
    const { user } = start('/patients/new');
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: '등록' }));

    const alert = await screen.findByRole('alert');
    // 지휘 결정 P5: DUPLICATE_VALUE id는 사용자가 고칠 수 없으므로 "이유:"를 붙이지 않습니다.
    expect(alert).toHaveTextContent(
      '등록하지 못했습니다. 입력 내용은 그대로 있습니다. 문의 번호: T-ID',
    );
    expect(alert).not.toHaveTextContent('이유:');
    expect(alert).toHaveFocus();
    for (const label of FIELD_LABELS) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute('aria-invalid');
    }

    // 값을 고쳐 다시 등록해도 환자 번호는 새로 만들지 않습니다(지휘 결정).
    response = 'unknown-field';
    await user.type(screen.getByLabelText('직업'), ' 반장');
    await user.click(within(alert).getByRole('button', { name: '다시 등록' }));
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        '등록하지 못했습니다. 입력 내용은 그대로 있습니다. 이유: 입력한 내용을 확인하세요. 문의 번호: T-VF',
      ),
    );
    expect(screen.getByRole('alert')).toHaveFocus();
    expect(sentIds).toHaveLength(2);
    expect(sentIds[1]).toBe(sentIds[0]);
  });

  it('[C04] 응답이 끊기면 세 번 확인하고, 미확인 뒤 직접 확인하거나 새 요청 번호로 다시 등록한다(FS-10-01, FR-TE-07, FR-TE-08)', async () => {
    let checkCount = 0;
    let checkMode: 'disconnect' | 'not_done' | 'done' = 'disconnect';
    const requestIds: string[] = [];
    server.use(
      http.post(`${API}/patients`, ({ request }) => {
        requestIds.push(request.headers.get('Idempotency-Key') ?? '');
        return HttpResponse.error();
      }),
      http.post(`${API}/requests/:requestId/check`, () => {
        checkCount++;
        if (checkMode === 'disconnect') return HttpResponse.error();
        if (checkMode === 'not_done') return HttpResponse.json({ status: 'not_done' });
        return HttpResponse.json({
          status: 'done',
          resultStatus: 201,
          result: createConfirmation,
        });
      }),
    );

    const { user } = start('/patients/new');
    await fillValidForm(user);

    await user.click(screen.getByRole('button', { name: '등록' }));
    expect(
      await screen.findByText(/응답이 끊겨 등록 결과를 확인 중입니다…/, {}, SCREEN_WAIT),
    ).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();

    expect(
      await screen.findByText(
        /아직 등록 결과를 확인하지 못했습니다\. 다시 등록하지 말고 잠시 뒤 다시 확인하세요\./,
        {},
        AUTO_CHECK_WAIT,
      ),
    ).toBeVisible();
    expect(checkCount).toBe(3);
    const recheckBtn = screen.getByRole('button', { name: '다시 확인' });
    expect(recheckBtn).toBeVisible();

    // 3. 다시 확인 -> not_done이면 빨간 안내와 다시 등록 버튼
    checkMode = 'not_done';
    await user.click(recheckBtn);
    const notDoneAlert = await screen.findByRole('alert', {}, SCREEN_WAIT);
    expect(notDoneAlert).toHaveTextContent(
      '확인 결과 등록되지 않았습니다. 입력 내용은 그대로 있습니다. 필요하면 고친 뒤 다시 등록하세요.',
    );

    // 4. 다시 등록(FR-TE-07: not_done 뒤에는 새 요청 번호) 후 끊김 -> 자동 확인에서 done(201)이면 S-21로 이동
    checkMode = 'done';
    await user.click(within(notDoneAlert).getByRole('button', { name: '다시 등록' }));
    expect(
      await screen.findByRole('heading', { name: '탁 미 경' }, FIRST_CHECK_AND_DETAIL_WAIT),
    ).toBeVisible();
    expect(requestIds).toHaveLength(2);
    expect(requestIds[1]).not.toBe(requestIds[0]);
  }, 35_000);

  it('[C04] 결과 확인 중과 아직 확인하지 못함에서는 칸을 잠그고 안내로 초점을 옮기며, 확인 결과 등록됐으면 S-21로 이동한다(S22 시안 lock, 검토 R1·R6)', async () => {
    let checkMode: 'disconnect' | 'hold' = 'disconnect';
    let releaseCheck: (() => void) | undefined;
    onTestFinished(() => releaseCheck?.());
    server.use(
      http.post(`${API}/patients`, () => HttpResponse.error()),
      http.post(`${API}/requests/:requestId/check`, async () => {
        if (checkMode === 'disconnect') return HttpResponse.error();
        await new Promise<void>((resolve) => {
          releaseCheck = resolve;
        });
        return HttpResponse.json({
          status: 'done',
          resultStatus: 201,
          result: createConfirmation,
        });
      }),
    );
    const { user } = start('/patients/new');
    await fillValidForm(user);

    await user.click(screen.getByRole('button', { name: '등록' }));
    await screen.findByText(/응답이 끊겨 등록 결과를 확인 중입니다…/, {}, SCREEN_WAIT);

    // R6: 결과 확인 중 안내로 초점을 옮깁니다(시안 351행 #bn-unknown).
    expect(statusNotice('응답이 끊겨 등록 결과를 확인 중입니다…')).toHaveFocus();
    // R1: 결과 확인 중에는 모든 칸이 readOnly이고 등록 버튼은 막힙니다.
    for (const label of FIELD_LABELS) {
      expect(screen.getByLabelText(label)).toHaveAttribute('readonly');
    }
    expect(screen.getByRole('button', { name: '등록' })).toHaveAttribute('aria-disabled', 'true');

    await screen.findByText(/아직 등록 결과를 확인하지 못했습니다\./, {}, AUTO_CHECK_WAIT);
    expect(statusNotice('아직 등록 결과를 확인하지 못했습니다.')).toHaveFocus();
    // R1: 아직 확인하지 못함에서도 칸은 잠긴 채입니다.
    for (const label of FIELD_LABELS) {
      expect(screen.getByLabelText(label)).toHaveAttribute('readonly');
    }
    await user.type(screen.getByLabelText('직업'), ' 반장');
    expect(screen.getByLabelText('직업')).toHaveValue('자동차 부품 조립원');

    // 다시 확인하는 동안: 회색 확인 중 안내로 돌아가고, 시안 385행과 I-3대로 누를 버튼은 없으며,
    // 사라진 버튼 대신 안내로 초점을 옮기고(검토 P3), 칸은 잠긴 채입니다(검토 W3).
    checkMode = 'hold';
    await user.click(screen.getByRole('button', { name: '다시 확인' }));
    await waitFor(() => expect(releaseCheck).toBeTypeOf('function'));
    expect(statusNotice('응답이 끊겨 등록 결과를 확인 중입니다…')).toHaveFocus();
    expect(screen.queryByRole('button', { name: '다시 확인' })).toBeNull();
    expect(screen.queryByText(/아직 등록 결과를 확인하지 못했습니다\./)).toBeNull();
    for (const label of FIELD_LABELS) {
      expect(screen.getByLabelText(label)).toHaveAttribute('readonly');
    }

    act(() => releaseCheck?.());
    expect(await screen.findByRole('heading', { name: '탁 미 경' }, SCREEN_WAIT)).toBeVisible();
  }, 35_000);

  it('미저장 이동 창의 저장하고 나가기가 끊긴 뒤 결과 확인으로 등록됐으면 원래 목적지가 아니라 S-21로 한 번 이동한다(FR-TE-08, 검토 R2·W1)', async () => {
    server.use(
      http.post(`${API}/patients`, () => HttpResponse.error()),
      http.post(`${API}/requests/:requestId/check`, () =>
        HttpResponse.json({ status: 'done', resultStatus: 201, result: createConfirmation }),
      ),
    );
    const { user, runtime } = start('/patients/new');
    await fillValidForm(user);

    await user.click(screen.getByRole('link', { name: '사건 검색' }));
    const dialog = await screen.findByRole('dialog', { name: '등록하지 않고 나갈까요?' });
    const navigate = vi.spyOn(runtime, 'forceNavigate');
    await user.click(within(dialog).getByRole('button', { name: '저장하고 나가기' }));

    // 첫 자동 확인(2초 뒤)이 등록됨을 알려 주면 S-21로 갑니다.
    expect(
      await screen.findByRole('heading', { name: '탁 미 경' }, FIRST_CHECK_AND_DETAIL_WAIT),
    ).toBeVisible();
    expect(navigate.mock.calls.map(([path]) => path)).toEqual([
      `/patients/${createdPatientFixture.id}`,
    ]);
  });

  it('[C03] 빈 양식은 바로 나가고, 입력 뒤(정상·입력 오류·실패 상태 포함) 나가려 하면 S-22 미저장 이동 창을 띄우며, 저장하고 나가기는 원래 목적지로 한 번만 이동한다(FS-01-03, 결정 3, 검토 R2)', async () => {
    let createSuccess = false;
    let detailCalls = 0;
    server.use(
      http.get(API + '/staff-directory', () =>
        HttpResponse.json({
          items: [
            { id: '00000000-0000-4000-8000-000000000012', name: '시험 담당자', suspended: false },
          ],
        }),
      ),
      http.get(API + '/diagnosis-categories', () =>
        HttpResponse.json({ majors: [{ code: 'other', label: '기타', subs: [] }] }),
      ),
      http.post(API + '/cases/search', () =>
        HttpResponse.json({ items: [], page: 1, pageSize: 20, total: 0 }),
      ),
      http.post(`${API}/patients`, () => {
        if (!createSuccess) return fail('SERVER_ERROR', {}, 500);
        return HttpResponse.json(createdPatientFixture, { status: 201 });
      }),
    );

    // 1. 빈 양식에서 이동(필수 오류만 난 상태 포함) -> 묻지 않고 이동
    const first = start('/patients/new');
    await first.user.click(await screen.findByRole('button', { name: '등록' }));
    expect(await screen.findByText('이름을 입력하세요.')).toBeVisible();
    await first.user.click(screen.getByRole('link', { name: '취소' }));
    expect(await screen.findByRole('heading', { name: '환자 찾기' })).toBeVisible();
    first.unmount();

    // 2. 입력이 있는 상태에서 입력 오류(invalid)가 난 채 이동 시도 -> 미저장 이동 창 표시(결정 3)
    const { user, runtime } = start('/patients/new');
    server.use(
      http.get(`${API}/patients/:patientId`, () => {
        detailCalls++;
        return HttpResponse.json(createdPatientFixture);
      }),
    );
    const nameInput = await screen.findByLabelText('이름');
    await user.type(nameInput, '탁 미 경');
    await user.click(screen.getByRole('button', { name: '등록' }));
    expect(await screen.findByText('주민번호를 입력하세요.')).toBeVisible();

    await user.click(screen.getByRole('link', { name: '사건 검색' }));
    const dialog = await screen.findByRole('dialog', { name: '등록하지 않고 나갈까요?' });
    expect(within(dialog).getByText('환자 등록')).toBeVisible();
    expect(within(dialog).getByRole('button', { name: '저장하고 나가기' })).toHaveFocus();

    // Esc로 닫으면 머무름
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();

    // 3. 나머지 칸을 채운 뒤 등록 실패(failed) 상태에서도 미저장 이동 창 표시(결정 3)
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: '등록' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('등록하지 못했습니다.');

    await user.click(screen.getByRole('link', { name: '사건 검색' }));
    const dialogAfterFail = await screen.findByRole('dialog', { name: '등록하지 않고 나갈까요?' });

    // R2: 저장하고 나가기가 성공하면 S-21을 거치지 않고 원래 가려던 화면(/cases)으로 한 번만 이동합니다.
    createSuccess = true;
    const navigate = vi.spyOn(runtime, 'forceNavigate');
    await user.click(within(dialogAfterFail).getByRole('button', { name: '저장하고 나가기' }));
    expect(await screen.findByRole('heading', { name: '사건 검색' })).toBeVisible();
    // 검색 조건과 결과가 화면에 들어온 뒤 시험을 끝내야 다음 시험에 조회가 넘어가지 않습니다.
    expect(await screen.findByRole('option', { name: '시험 담당자' })).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: '기타' })).toBeInTheDocument();
    expect(await screen.findByText('조건에 맞는 사건이 없습니다')).toBeVisible();
    expect(navigate.mock.calls.map(([path]) => path)).toEqual(['/cases']);
    expect(detailCalls).toBe(0);
  });

  it.each(['취소', '기존 환자 보기'])(
    '등록 중 %s를 누르면 결과 확인 창을 띄우고, Esc로 머문 뒤 등록되면 S-21로 이동한다(FR-SV-17, FR-TE-08)',
    async (linkName) => {
      let releaseCreate!: () => void;
      onTestFinished(() => releaseCreate?.());
      server.use(
        http.post(`${API}/patients`, async () => {
          await new Promise<void>((resolve) => {
            releaseCreate = resolve;
          });
          return HttpResponse.json(createdPatientFixture, { status: 201 });
        }),
      );
      const { user } = start('/patients/new');
      if (linkName === '기존 환자 보기') {
        server.use(
          http.post(`${API}/patients/rrn-check`, () =>
            HttpResponse.json({
              duplicate: true,
              existingPatient: {
                id: '10000000-0000-4000-8000-000000000099',
                name: '기존 시험 환자',
              },
            }),
          ),
        );
      }
      await fillValidForm(user);
      const leaveLink = await screen.findByRole('link', { name: linkName });
      await user.click(screen.getByRole('button', { name: '등록' }));
      expect(await screen.findByRole('button', { name: '등록 중…' })).toBeVisible();

      await user.click(leaveLink);
      const dialog = await screen.findByRole('dialog', {
        name: '등록 결과를 아직 확인하지 못했습니다',
      });
      expect(dialog).toHaveTextContent('등록 요청을 보냈고 결과를 기다리는 중입니다.');
      expect(within(dialog).getByRole('button', { name: '결과 확인하기' })).toHaveFocus();

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('heading', { name: '환자 등록' })).toBeVisible();

      await waitFor(() => expect(releaseCreate).toBeTypeOf('function'));
      act(() => releaseCreate());
      expect(await screen.findByRole('heading', { name: '탁 미 경' }, SCREEN_WAIT)).toBeVisible();
    },
  );

  it('결과 확인 중에 나가려 하면 "등록 결과를 아직 확인하지 못했습니다" 창을 띄운다(FR-SV-17, 결정 3)', async () => {
    let checkCalls = 0;
    server.use(
      http.post(`${API}/patients`, () => HttpResponse.error()),
      http.post(`${API}/requests/:requestId/check`, () => {
        checkCalls++;
        return HttpResponse.json({ status: 'not_done' });
      }),
    );

    const { user } = start('/patients/new');
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: '등록' }));
    expect(
      await screen.findByText(/응답이 끊겨 등록 결과를 확인 중입니다…/, {}, SCREEN_WAIT),
    ).toBeVisible();

    await user.click(screen.getByRole('link', { name: '취소' }));
    const dialog = await screen.findByRole('dialog', {
      name: '등록 결과를 아직 확인하지 못했습니다',
    });
    expect(within(dialog).getByText('환자 등록')).toBeVisible();
    expect(within(dialog).queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
    const checkBtn = within(dialog).getByRole('button', { name: '결과 확인하기' });
    expect(checkBtn).toHaveFocus();

    await user.click(checkBtn);
    expect(await screen.findByRole('alert', {}, SCREEN_WAIT)).toHaveTextContent(
      '확인 결과 등록되지 않았습니다.',
    );
    expect(checkCalls).toBe(1);
  });

  it('결과 확인 중 이동 창의 "결과 확인하기"에서 등록됐으면 S-21로 한 번 이동한다(FR-SV-17, FR-TE-08, 검토 W2)', async () => {
    server.use(
      http.post(`${API}/patients`, () => HttpResponse.error()),
      http.post(`${API}/requests/:requestId/check`, () =>
        HttpResponse.json({ status: 'done', resultStatus: 201, result: createConfirmation }),
      ),
    );
    const { user, runtime } = start('/patients/new');
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: '등록' }));
    expect(
      await screen.findByText(/응답이 끊겨 등록 결과를 확인 중입니다…/, {}, SCREEN_WAIT),
    ).toBeVisible();

    await user.click(screen.getByRole('link', { name: '사건 검색' }));
    const dialog = await screen.findByRole('dialog', {
      name: '등록 결과를 아직 확인하지 못했습니다',
    });
    const navigate = vi.spyOn(runtime, 'forceNavigate');
    await user.click(within(dialog).getByRole('button', { name: '결과 확인하기' }));

    expect(await screen.findByRole('heading', { name: '탁 미 경' }, SCREEN_WAIT)).toBeVisible();
    expect(navigate.mock.calls.map(([path]) => path)).toEqual([
      `/patients/${createdPatientFixture.id}`,
    ]);
  });

  it('서버가 VALIDATION_FAILED를 돌려주면 해당 칸에 이유에 맞는 문구를 표시하고 첫 오류 칸으로 초점을 옮긴다(FR-SV-12, I-4)', async () => {
    server.use(
      http.post(`${API}/patients`, () =>
        fail('VALIDATION_FAILED', {
          fields: [
            { field: 'phoneNumber', reason: 'format' },
            { field: 'address', reason: 'too_long' },
          ],
        }),
      ),
    );

    const { user } = start('/patients/new');
    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: '등록' }));

    expect(
      await screen.findByText('전화번호 형식이 맞지 않습니다. 국가번호와 번호를 확인하세요.'),
    ).toBeVisible();
    expect(screen.getByText(/300자를 넘었습니다\..*자동으로 자르지 않습니다\./)).toBeVisible();
    expect(
      screen.getByText('확인할 항목 2개: 연락처, 주소. 표시한 칸을 고친 뒤 다시 등록하세요.'),
    ).toBeVisible();
    expect(screen.getByLabelText('전화번호')).toHaveFocus();
    // 검토 W4: 칸을 가리키는 거절에는 일반 실패 안내를 함께 띄우지 않습니다.
    expect(screen.queryByText(/등록하지 못했습니다/)).toBeNull();
  });
});
