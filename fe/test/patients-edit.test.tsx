import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { patientMessages } from '../src/api/messages';
import { App, createQueryClient } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { findA11yViolations } from './helpers/axe';
import { server } from './msw/server';
vi.mock('../src/api/config', () => ({
  apiTiming: { readMs: 15000, saveMs: 30000, checkMs: 10000, checkDelaysMs: [10, 20, 30] },
}));

const api = 'http://wccm.test/api/v1';
const patient = {
  id: '20000000-0000-4000-8000-000000000002',
  version: 1,
  name: '시험 환자',
  savedAt: '2026-11-19T02:00:00+09:00',
  savedByName: '시험 직원',
  phone: '+821012345678',
  phoneCountry: '+82',
  address: '시험 주소',
  occupation: '시험 직업',
  rrnMasked: '900101-1******',
  canAccessRrn: true,
};
const rrn = '9001011234567';
const path = `/patients/${patient.id}`;
const detailUrl = `${api}${path}`;
const saved = {
  id: patient.id,
  version: 2,
  savedAt: patient.savedAt,
  savedByName: patient.savedByName,
  phone: patient.phone,
  phoneCountry: patient.phoneCountry,
};

function start(initialPath = path) {
  server.use(
    http.get(`${api}/setup`, () => HttpResponse.json({ installed: true })),
    http.get(`${api}/me`, () =>
      HttpResponse.json({
        id: '00000000-0000-4000-8000-000000000010',
        loginName: '시험 직원',
        baseName: '시험 직원',
        role: 'staff',
        status: 'active',
        setupStep: null,
        recoveryEmail: null,
        recoveryNotice: null,
      }),
    ),
    http.get(detailUrl, () => HttpResponse.json(patient)),
    http.get(`${detailUrl}/cases`, () => HttpResponse.json({ items: [] })),
  );
  const runtime = new AppRuntime(createQueryClient());
  return {
    user: userEvent.setup(),
    runtime,
    ...render(<App initialPath={initialPath} runtime={runtime} />),
  };
}

function rejection(code: string, status: number, details = {}) {
  return HttpResponse.json({ error: { code, traceId: 'T-S23', details } }, { status });
}

async function enter(user: ReturnType<typeof userEvent.setup>) {
  // 전체 검사의 부하에서는 첫 시험의 S-21 첫 화면이 1초를 넘을 수 있어 기다리는 시간을 늘립니다.
  await user.click(await screen.findByRole('link', { name: '환자 정보 수정' }, { timeout: 5000 }));
  return screen.findByLabelText('주소');
}

async function editAddress(user: ReturnType<typeof userEvent.setup>, value = '바꾼 주소') {
  const address = screen.getByLabelText('주소');
  await user.clear(address);
  await user.type(address, value);
}

describe('S-23 환자 정보 수정 (B6, B7, B8)', { timeout: 15_000 }, () => {
  it('C05. 번호는 가려 두고 번호 수정을 눌렀을 때만 B7을 보내며 편집 칸에 초점을 둔다', async () => {
    const { user, container, runtime } = start();
    let reveals = 0;
    server.use(
      http.post(`${detailUrl}/rrn/reveal`, ({ request }) => {
        expect(request.headers.has('Idempotency-Key')).toBe(false);
        reveals++;
        return HttpResponse.json({ rrn });
      }),
    );
    await enter(user);
    expect(screen.getByLabelText('주민번호')).toHaveValue(patient.rrnMasked);
    expect(reveals).toBe(0);
    expect(await findA11yViolations(container)).toEqual([]);
    await user.click(screen.getByRole('button', { name: '번호 수정' }));
    await waitFor(() => expect(screen.getByLabelText('주민번호')).toHaveValue('900101-1234567'));
    expect(screen.getByLabelText('주민번호')).toHaveFocus();
    expect(reveals).toBe(1);
    expect(
      JSON.stringify(
        runtime.queryClient
          .getQueryCache()
          .getAll()
          .map((query) => query.state.data),
      ),
    ).not.toContain(rrn);
    await user.click(screen.getByRole('link', { name: '취소' }));
    expect(await screen.findByRole('heading', { name: patient.name })).toBeVisible();
    expect(screen.queryByDisplayValue('900101-1234567')).not.toBeInTheDocument();
  });

  it('B7. 권한이 없으면 이유를 표시하고 나머지 네 항목은 저장한다', async () => {
    const { user } = start();
    const inputs: unknown[] = [];
    server.use(
      http.get(detailUrl, () => HttpResponse.json({ ...patient, canAccessRrn: false })),
      http.put(detailUrl, async ({ request }) => {
        inputs.push(await request.json());
        return HttpResponse.json(saved);
      }),
    );
    await enter(user);
    const button = screen.getByRole('button', { name: '번호 수정' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/담당자와 관리자만/);
    await editAddress(user);
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('heading', { name: '환자 정보를 저장했습니다' })).toBeVisible();
    expect(inputs).toEqual([
      {
        version: 1,
        name: patient.name,
        phoneCountry: '+82',
        phoneNumber: '010-1234-5678',
        occupation: patient.occupation,
        address: '바꾼 주소',
      },
    ]);
  });

  it('C06. 실패하면 편집 내용과 초점이 남고 다시 저장할 수 있다', async () => {
    const { user } = start();
    const requestIds: (string | null)[] = [];
    server.use(
      http.put(detailUrl, ({ request }) => {
        requestIds.push(request.headers.get('Idempotency-Key'));
        return requestIds.length === 1 ? rejection('SERVER_BUSY', 503) : HttpResponse.json(saved);
      }),
    );
    const address = await enter(user);
    await editAddress(user);
    await user.click(screen.getByRole('button', { name: '저장' }));
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent('저장하지 못했습니다. 입력 내용은 그대로 있습니다.');
    expect(notice).toHaveFocus();
    expect(address).toHaveValue('바꾼 주소');
    await user.click(within(notice).getByRole('button', { name: '다시 저장' }));
    expect(await screen.findByRole('heading', { name: '환자 정보를 저장했습니다' })).toBeVisible();
    expect(requestIds).toEqual([expect.any(String), requestIds[0]]);
  });

  it('C07. 충돌에서 두 번호를 가리고 불러오기를 선택한 뒤에만 새 버전으로 저장한다', async () => {
    const { user } = start();
    const requests: { id: string | null; input: unknown }[] = [];
    server.use(
      http.post(`${detailUrl}/rrn/reveal`, () => HttpResponse.json({ rrn })),
      http.put(detailUrl, async ({ request }) => {
        requests.push({ id: request.headers.get('Idempotency-Key'), input: await request.json() });
        return requests.length === 1
          ? rejection('VERSION_CONFLICT', 409)
          : HttpResponse.json({ ...saved, version: 3 });
      }),
      http.get(detailUrl, () =>
        HttpResponse.json(
          requests.length
            ? {
                ...patient,
                version: 2,
                address: '다른 직원이 입력한 주소',
                rrnMasked: '910202-2******',
              }
            : patient,
        ),
      ),
    );
    await enter(user);
    await user.click(screen.getByRole('button', { name: '번호 수정' }));
    await waitFor(() => expect(screen.getByLabelText('주민번호')).toHaveValue('900101-1234567'));
    await user.clear(screen.getByLabelText('주민번호'));
    await user.type(screen.getByLabelText('주민번호'), '9001021234567');
    await editAddress(user);
    await user.click(screen.getByRole('button', { name: '저장' }));
    const comparison = await screen.findByRole('table', { name: '내 입력과 최신 저장값' });
    expect(comparison).toHaveTextContent('900102-1******');
    expect(comparison).toHaveTextContent('910202-2******');
    expect(comparison).toHaveTextContent('바꾼 주소');
    expect(screen.queryByDisplayValue('900102-1234567')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장' })).toHaveAttribute('aria-disabled', 'true');
    // 시안 dlgNoSave: 충돌 중에는 저장하고 나갈 수 없어 "그냥 나가기"에 초점을 둡니다.
    const crumbs = within(screen.getByRole('navigation', { name: '이동 경로' }));
    await user.click(crumbs.getByRole('link', { name: '환자 찾기' }));
    const leave = await screen.findByRole('dialog', { name: '저장하지 않고 나갈까요?' });
    expect(leave).toHaveTextContent(patientMessages.editUnsavedConflict);
    expect(within(leave).queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
    expect(within(leave).getByRole('button', { name: '그냥 나가기' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '불러오기 취소' }));
    expect(screen.getByLabelText('주소')).toHaveValue('바꾼 주소');
    expect(screen.queryByRole('table', { name: '내 입력과 최신 저장값' })).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(patientMessages.editConflictClosed);
    await user.click(screen.getByRole('button', { name: '비교 다시 보기' }));
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    expect(screen.getByLabelText('주소')).toHaveValue('다른 직원이 입력한 주소');
    expect(screen.getByRole('complementary', { name: /내 입력/ })).toHaveTextContent('바꾼 주소');
    expect(requests).toHaveLength(1);
    await editAddress(user, '직접 옮긴 주소');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByRole('heading', { name: '환자 정보를 저장했습니다' })).toBeVisible();
    expect(requests[0]?.input).toMatchObject({ version: 1, rrn: '9001021234567' });
    expect(requests[1]?.input).toMatchObject({ version: 2, address: '직접 옮긴 주소' });
    expect(requests[1]?.input).not.toHaveProperty('rrn');
    expect(requests[1]?.id).not.toBe(requests[0]?.id);
  });

  it('X06. 최신 내용을 불러온 직후에도 이동을 확인하고, 저장을 누르면 내 입력 열을 거둔다', async () => {
    const { user } = start();
    let sends = 0;
    server.use(
      http.get(detailUrl, () =>
        HttpResponse.json(
          sends
            ? {
                ...patient,
                version: 2,
                address: '최신 주소',
              }
            : patient,
        ),
      ),
      http.put(detailUrl, () =>
        ++sends === 1 ? rejection('VERSION_CONFLICT', 409) : rejection('SERVER_BUSY', 503),
      ),
    );
    const address = await enter(user);
    await editAddress(user);
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(await screen.findByRole('button', { name: '최신 내용 불러오기' }));
    await user.click(screen.getByRole('link', { name: '취소' }));
    const dialog = await screen.findByRole('dialog', { name: '저장하지 않고 나갈까요?' });
    expect(dialog).toHaveTextContent(patientMessages.editUnsavedMessage);
    expect(dialog).toHaveTextContent(patientMessages.editUnsavedMine);
    expect(dialog).toHaveTextContent(patientMessages.editUnsavedHelp);
    expect(within(dialog).getByRole('button', { name: '그냥 나가기' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(address).toHaveValue('최신 주소');
    expect(screen.getByText(patientMessages.editDirty)).toBeVisible();
    await editAddress(user, '직접 적용한 주소');
    await user.click(screen.getByRole('button', { name: '저장' }));
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('저장하지 못했습니다. 입력 내용은 그대로 있습니다.');
    expect(error).toHaveFocus();
    expect(address).toHaveValue('직접 적용한 주소');
    expect(screen.queryByRole('heading', { name: '환자 정보를 저장했습니다' })).toBeNull();
    // 2026-11-19 지휘 결정(lane l 질문 2): 시안대로 "내 입력" 열은 불러온 상태에서만 보입니다.
    expect(screen.queryByRole('complementary', { name: /내 입력/ })).toBeNull();
    expect(screen.queryByText(patientMessages.editLoadedTitle)).toBeNull();
    await user.click(screen.getByRole('link', { name: '취소' }));
    const again = await screen.findByRole('dialog', { name: '저장하지 않고 나갈까요?' });
    expect(again).not.toHaveTextContent(patientMessages.editUnsavedMine);
  });

  it('X06. 불러온 뒤 바꾸지 않아도 입력 검사에 걸리면 내 입력 열은 남는다', async () => {
    const { user } = start();
    server.use(
      http.get(detailUrl, () =>
        HttpResponse.json({ ...patient, version: 2, address: '최신 주소' }),
      ),
      http.put(detailUrl, () => rejection('VERSION_CONFLICT', 409)),
    );
    await enter(user);
    await editAddress(user);
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(await screen.findByRole('button', { name: '최신 내용 불러오기' }));
    await user.clear(screen.getByLabelText('주소'));
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByLabelText('주소')).toHaveFocus();
    expect(screen.getByRole('complementary', { name: /내 입력/ })).toHaveTextContent('바꾼 주소');
  });

  it('B7. 상세를 읽은 뒤 권한을 잃으면 전체 번호를 표시하지 않고 번호 수정만 잠근다', async () => {
    const { user } = start();
    server.use(http.post(`${detailUrl}/rrn/reveal`, () => rejection('RRN_ACCESS_DENIED', 403)));
    await enter(user);
    await user.click(screen.getByRole('button', { name: '번호 수정' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('담당자와 관리자만');
    expect(screen.getByLabelText('주민번호')).toHaveValue(patient.rrnMasked);
    expect(screen.getByRole('button', { name: '번호 수정' })).toBeDisabled();
    expect(screen.getByLabelText('주소')).not.toHaveAttribute('readonly');
  });

  it('B8. 저장 때 권한을 잃으면 번호 입력을 지우고 나머지 수정은 새 요청 번호로 보낸다', async () => {
    const { user } = start();
    const requests: { id: string | null; body: unknown }[] = [];
    server.use(
      http.post(`${detailUrl}/rrn/reveal`, () => HttpResponse.json({ rrn })),
      http.put(detailUrl, async ({ request }) => {
        requests.push({ id: request.headers.get('Idempotency-Key'), body: await request.json() });
        return requests.length === 1
          ? rejection('RRN_ACCESS_DENIED', 403)
          : HttpResponse.json(saved);
      }),
    );
    const address = await enter(user);
    await user.click(screen.getByRole('button', { name: '번호 수정' }));
    await waitFor(() => expect(screen.getByLabelText('주민번호')).toHaveFocus());
    await user.clear(screen.getByLabelText('주민번호'));
    await user.type(screen.getByLabelText('주민번호'), '9001021234567');
    await editAddress(user);
    await user.click(screen.getByRole('button', { name: '저장' }));
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent(patientMessages.editRrnDenied);
    expect(screen.getByLabelText('주민번호')).toHaveValue(patient.rrnMasked);
    expect(screen.getByRole('button', { name: '번호 수정' })).toBeDisabled();
    expect(address).toHaveValue('바꾼 주소');
    await user.click(within(error).getByRole('button', { name: '다시 저장' }));
    expect(await screen.findByRole('heading', { name: '환자 정보를 저장했습니다' })).toBeVisible();
    expect(requests[1]?.body).toMatchObject({ address: '바꾼 주소' });
    expect(requests[1]?.body).not.toHaveProperty('rrn');
    expect(requests[1]?.id).not.toBe(requests[0]?.id);
  });

  it('B8. 중복 번호이면 수정 전체를 막고 기존 환자로 이동하기 전에 확인한다', async () => {
    const { user } = start();
    const duplicateId = '20000000-0000-4000-8000-000000000003';
    server.use(
      http.post(`${detailUrl}/rrn/reveal`, () => HttpResponse.json({ rrn })),
      http.put(detailUrl, () =>
        rejection('DUPLICATE_VALUE', 409, {
          field: 'rrn',
          existingPatient: { id: duplicateId, name: '다른 시험 환자' },
        }),
      ),
    );
    await enter(user);
    await user.click(screen.getByRole('button', { name: '번호 수정' }));
    await waitFor(() => expect(screen.getByLabelText('주민번호')).toHaveFocus());
    await user.clear(screen.getByLabelText('주민번호'));
    await user.type(screen.getByLabelText('주민번호'), '9001021234567');
    await user.click(screen.getByRole('button', { name: '저장' }));
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(
      `같은 주민번호의 환자가 이미 있습니다: 다른 시험 환자. ${patientMessages.editDuplicateTail}`,
    );
    expect(notice).toHaveFocus();
    expect(screen.getByLabelText('주민번호')).toHaveAccessibleDescription(
      /이미 등록된 주민번호입니다/,
    );
    const link = within(notice).getByRole('link', { name: '기존 환자 보기' });
    expect(link).toHaveAttribute('href', `/patients/${duplicateId}`);
    await user.click(link);
    expect(await screen.findByRole('dialog', { name: '저장하지 않고 나갈까요?' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(link).toHaveFocus();
    await user.click(screen.getByRole('link', { name: '취소' }));
    const cancel = await screen.findByRole('dialog', { name: '저장하지 않고 나갈까요?' });
    expect(within(cancel).getByRole('button', { name: '그냥 나가기' })).toHaveFocus();
  });

  it('Y01. 결과 확인 중에는 칸을 잠그고, 이동 확인을 두 번 닫은 뒤 창이 열린 채 저장됨으로 확인되면 결과로 간다', async () => {
    const { user } = start();
    let resolveCheck: () => void = () => {
      throw new Error('확인 요청이 오지 않았습니다.');
    };
    const checkGate = new Promise<void>((resolve) => {
      resolveCheck = resolve;
    });
    const requests: { id: string | null; body: unknown }[] = [];
    const confirmation = {
      id: patient.id,
      version: 3,
      savedAt: '2026-11-20T14:00:00+09:00',
      savedByName: '시험 수정자',
    };
    let current = patient;
    server.use(
      http.get(detailUrl, () => HttpResponse.json(current)),
      http.put(detailUrl, async ({ request }) => {
        requests.push({ id: request.headers.get('Idempotency-Key'), body: await request.json() });
        current = { ...patient, ...confirmation, address: '바꾼 주소' };
        return HttpResponse.error();
      }),
      http.post(`${api}/requests/:requestId/check`, async ({ params }) => {
        expect(params['requestId']).toBe(requests[0]?.id);
        await checkGate;
        return HttpResponse.json({ status: 'done', resultStatus: 200, result: confirmation });
      }),
    );
    const address = await enter(user);
    await editAddress(user);
    await user.click(screen.getByRole('button', { name: '저장' }));
    const checking = await screen.findByText(patientMessages.editChecking);
    await waitFor(() => expect(checking.closest('.notice')).toHaveFocus());
    // 2026-11-19 지휘 결정(lane l 질문 1): 시안 380행대로 결과 확인 중에는 칸과 번호 수정을 잠급니다.
    expect(address).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: '저장' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: '번호 수정' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.type(address, '더');
    expect(address).toHaveValue('바꾼 주소');
    const crumbs = within(screen.getByRole('navigation', { name: '이동 경로' }));
    for (const linkName of ['환자 찾기', '시험 환자']) {
      const link = crumbs.getByRole('link', { name: linkName });
      await user.click(link);
      const dialog = await screen.findByRole('dialog', {
        name: '저장 결과를 아직 확인하지 못했습니다',
      });
      expect(within(dialog).queryByRole('button', { name: '저장하고 나가기' })).toBeNull();
      expect(within(dialog).getByRole('button', { name: '결과 확인하기' })).toHaveFocus();
      await user.keyboard('{Escape}');
      expect(link).toHaveFocus();
    }
    await user.click(crumbs.getByRole('link', { name: '환자 찾기' }));
    await screen.findByRole('dialog', { name: '저장 결과를 아직 확인하지 못했습니다' });
    resolveCheck();
    const done = await screen.findByRole('heading', { name: '환자 정보를 저장했습니다' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(done).toHaveFocus());
    expect(screen.getByRole('heading', { name: '환자 정보 수정', level: 1 })).toBeVisible();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.id).toBeTruthy();
    expect(requests[0]?.body).toMatchObject({ version: 1, address: '바꾼 주소' });
    await user.click(screen.getByRole('link', { name: '환자 상세로 이동' }));
    expect(await screen.findByText('바꾼 주소', { exact: true })).toBeVisible();
    expect(screen.getByText(patient.rrnMasked, { exact: true })).toBeVisible();
    expect(screen.getByText('마지막 저장 시험 수정자 · 2026-11-20 14:00:00')).toBeVisible();
  });

  it('I-3. 아직 확인하지 못함에서도 칸을 잠그고, 다시 확인해 저장 안 됨이면 다시 고칠 수 있다', async () => {
    const { user } = start();
    let checks = 0;
    server.use(
      http.put(detailUrl, () => HttpResponse.error()),
      http.post(`${api}/requests/:requestId/check`, () =>
        ++checks <= 3 ? HttpResponse.error() : HttpResponse.json({ status: 'not_done' }),
      ),
    );
    const address = await enter(user);
    await editAddress(user);
    await user.click(screen.getByRole('button', { name: '저장' }));
    const unknown = await screen.findByText(new RegExp(patientMessages.editUnknown.slice(0, 20)));
    const notice = unknown.closest('.notice');
    expect(notice).toHaveTextContent(patientMessages.editUnknown);
    expect(notice).toHaveTextContent('문의 번호');
    await waitFor(() => expect(notice).toHaveFocus());
    expect(address).toHaveAttribute('readonly');
    expect(checks).toBe(3);
    await user.click(screen.getByRole('button', { name: '다시 확인' }));
    const notDone = await screen.findByText(patientMessages.editNotDone);
    await waitFor(() => expect(notDone.closest('.notice')).toHaveFocus());
    expect(address).not.toHaveAttribute('readonly');
    expect(address).toHaveValue('바꾼 주소');
    expect(
      within(notDone.closest('.notice') as HTMLElement).getByRole('button', { name: '다시 저장' }),
    ).toBeVisible();
  });

  it('C07. 비교 표와 내 입력 열은 시안 cmpVals처럼 앞뒤 공백을 지워 보인다', async () => {
    const { user } = start();
    server.use(
      http.get(detailUrl, () =>
        HttpResponse.json({ ...patient, version: 2, address: '최신 주소' }),
      ),
      http.put(detailUrl, () => rejection('VERSION_CONFLICT', 409)),
    );
    await enter(user);
    await editAddress(user, '  바꾼 주소  ');
    await user.click(screen.getByRole('button', { name: '저장' }));
    const table = await screen.findByRole('table', { name: '내 입력과 최신 저장값' });
    const row = within(table).getByRole('row', { name: /^주소/ });
    expect(row.querySelector('td')?.textContent).toBe('바꾼 주소');
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    const mine = screen.getByRole('complementary', { name: /내 입력/ });
    expect(within(mine).getByText(/바꾼 주소/).textContent).toBe('바꾼 주소');
  });

  it('B7. 전체 번호를 불러오지 못하면 알리고 다시 시도할 수 있으며, 저장하면 그 안내를 지운다', async () => {
    const { user } = start();
    let reveals = 0;
    server.use(
      http.post(`${detailUrl}/rrn/reveal`, () =>
        ++reveals === 1 ? HttpResponse.error() : HttpResponse.json({ rrn }),
      ),
    );
    await enter(user);
    await user.click(screen.getByRole('button', { name: '번호 수정' }));
    const notice = await screen.findByText(new RegExp(patientMessages.editRrnLoadError));
    await waitFor(() => expect(notice.closest('.notice')).toHaveFocus());
    await user.click(
      within(notice.closest('.notice') as HTMLElement).getByRole('button', { name: '다시 시도' }),
    );
    await waitFor(() => expect(screen.getByLabelText('주민번호')).toHaveValue('900101-1234567'));
    expect(screen.queryByText(new RegExp(patientMessages.editRrnLoadError))).toBeNull();
    expect(screen.getByLabelText('주민번호')).toHaveAttribute('autocomplete', 'off');
  });

  it('B6. 없는 환자이면 S-21처럼 "없는 환자입니다."를 보인다', async () => {
    start(`${path}/edit`);
    server.use(http.get(detailUrl, () => rejection('TARGET_DELETED', 404)));
    expect(await screen.findByText(patientMessages.detailNotFound)).toBeVisible();
    expect(screen.queryByRole('button', { name: '다시 불러오기' })).toBeNull();
  });
});
