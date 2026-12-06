import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkPhone, checkRrn } from '@wccm/shared';
import {
  assertDemoEnvironment,
  demoDatabaseUrl,
  demoStoragePath,
  prepareDemoStorage,
} from './demo-target.js';
import { demoCases, demoForms, newPatient } from './demo-data.js';
import { readDemoForms, writeDemoDocument } from './demo-hwp.js';
import { seedDemo, type DemoRequest, type DemoSession } from './demo-seed.js';

const testPin = String(randomInt(1000, 10_000));

void test('운영 모드에서는 시연 명령을 거절한다', () => {
  const previous = process.env['NODE_ENV'];
  try {
    process.env['NODE_ENV'] = 'production';
    assert.throws(assertDemoEnvironment, /운영 모드/u);
    process.env['NODE_ENV'] = 'development';
    assert.doesNotThrow(assertDemoEnvironment);
  } finally {
    if (previous === undefined) delete process.env['NODE_ENV'];
    else process.env['NODE_ENV'] = previous;
  }
});

void test('이미 있는 시연 저장 폴더와 파일을 보존한다', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wccm-demo-storage-'));
  try {
    const storage = join(root, 'storage');
    const previous = join(storage, 'existing.txt');
    await mkdir(storage);
    await writeFile(previous, 'existing');
    await prepareDemoStorage(false, storage);
    await assert.rejects(prepareDemoStorage(true, storage), /시연 저장소를 새로 만들 수 없습니다/u);
    assert.equal(await readFile(previous, 'utf8'), 'existing');
    await prepareDemoStorage(true, join(root, 'new-storage'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

void test('시연 전용 DB 이름과 로컬 주소만 받는다', () => {
  const local = 'postgresql://demo:example@127.0.0.1:54329';
  assert.equal(demoDatabaseUrl(`${local}/wccm_mvp_demo`), `${local}/wccm_mvp_demo`);
  for (const value of [
    undefined,
    `${local}/wccm_dev`,
    `${local}/wccm_demo`,
    `${local}/wccm_ao_test`,
    `${local}/wccm_mvp_demo_extra`,
    `${local}/wccm_mvp_demo?dbname=wccm_dev`,
    `${local}/wccm_mvp_demo?host=elsewhere`,
    'postgresql://demo:example@server:54329/wccm_mvp_demo',
    'postgresql://demo:example@localhost:54329/wccm_mvp_demo',
    'postgresql://demo:example@127.0.0.1/wccm_mvp_demo',
    'postgresql://demo@127.0.0.1:54329/wccm_mvp_demo',
  ]) {
    assert.throws(() => demoDatabaseUrl(value), /시연 전용 DB/u);
  }
  assert.match(demoStoragePath, /[\\/]be[\\/]\.local-storage[\\/]wccm_mvp_demo$/u);
});

void test('두 환자와 신규 등록용 값이 서로 다르고 서버 입력 검사를 통과한다', () => {
  assert.equal(demoCases.length, 2);
  const patients = [...demoCases.map(({ patient }) => patient), newPatient];
  assert.equal(new Set(patients.map(({ rrn }) => rrn)).size, 3);
  assert.equal(new Set(patients.map(({ phoneNumber }) => phoneNumber)).size, 3);
  for (const patient of patients) {
    assert.match(patient.name, /^시연/u);
    assert.match(patient.rrn, /^000101100000[3-5]$/u);
    assert.equal(checkRrn(patient.rrn).ok, true);
    assert.equal(checkPhone(patient.phoneCountry, patient.phoneNumber).ok, true);
  }
});

void test('지원 양식 여덟 그룹의 빈 HWP를 읽고 시연용 사본에 표시를 넣는다', async () => {
  assert.deepEqual(
    demoForms.map(({ groupCode }) => groupCode),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  for (const { form, blank } of await readDemoForms()) {
    const filled = writeDemoDocument(form, blank, '시연');
    assert.notDeepEqual(filled, blank, form.name);
    assert.deepEqual([...filled.subarray(0, 4)], [0xd0, 0xcf, 0x11, 0xe0], form.name);
  }
});

void test('API로 계정, 환자·사건, 공통 항목, 여덟 양식과 문서를 만든다', async () => {
  const requests: DemoRequest[] = [];
  let commonItems: { id: string; name: string }[] = [];
  const stats = await seedDemo({
    request(request) {
      requests.push(request);
      const { action, path, body } = request;
      if (action === 'A1') return Promise.resolve({ installed: false });
      if (action === 'A15') return Promise.resolve({ loginName: '시연담당자' });
      if (action === 'B14')
        return Promise.resolve({ version: 1, stages: [{ code: 'planned_opinion' }] });
      if (action === 'C1') return Promise.resolve({ version: 1 });
      if (action === 'C2') {
        commonItems = (body as { items: typeof commonItems }).items;
        assert.deepEqual(
          commonItems.map(({ name }) => name),
          ['계좌번호', '은행명'],
        );
      }
      if (action === 'C10') return Promise.resolve({ basis: {} });
      if (action === 'C14') return Promise.resolve({ status: 'active' });
      if (action === 'C17') return Promise.resolve({ commonItems });
      if (action === 'C24') {
        const meta = JSON.parse((body as FormData).get('meta') as string) as {
          commonValues: unknown;
        };
        assert.deepEqual(meta.commonValues, [
          { commonItemId: commonItems[0]?.id, value: '시연 계좌' },
          { commonItemId: commonItems[1]?.id, value: '시연 은행' },
        ]);
      }
      if (action === 'C20') {
        assert.match(path, /\/documents$/u);
        return Promise.resolve({
          items: requests
            .filter(({ action }) => action === 'C24')
            .map((r) => ({
              id: (JSON.parse((r.body as FormData).get('meta') as string) as { id: string }).id,
            })),
        });
      }
      return Promise.resolve({});
    },
    readCode: () => '123456',
    password: testPin,
    reserveStorage: () => Promise.resolve(),
  });
  assert.deepEqual(stats, { accounts: 4, patients: 2, cases: 2, items: 2, forms: 8, documents: 8 });
  const expected: Record<string, readonly [boolean, DemoSession]> = {
    A1: [false, 'admin'],
    A2: [false, 'admin'],
    A3: [false, 'staff'],
    A6: [true, 'staff'],
    A9: [true, 'admin'],
    A10: [true, 'admin'],
    A15: [true, 'admin'],
    B5: [true, 'staff'],
    B10: [true, 'staff'],
    B14: [false, 'staff'],
    B15: [true, 'staff'],
    C1: [false, 'admin'],
    C2: [true, 'admin'],
    C5: [true, 'admin'],
    C10: [false, 'admin'],
    C11: [true, 'admin'],
    C12: [true, 'admin'],
    C14: [true, 'admin'],
    C16: [true, 'staff'],
    C17: [false, 'staff'],
    C20: [false, 'staff'],
    C24: [true, 'staff'],
  };
  const apiCalls = requests.filter(({ action }) => action !== 'A4');
  assert.deepEqual(new Set(apiCalls.map(({ action }) => action)), new Set(Object.keys(expected)));
  for (const { action, save = false, session = 'admin' } of apiCalls) {
    assert.deepEqual([save, session], expected[action], action);
  }
  assert.deepEqual(
    requests
      .filter(({ action }) => action === 'A4')
      .map(({ save = false, session = 'admin' }) => [save, session]),
    [
      [false, 'staff'],
      [false, 'admin'],
    ],
  );
  for (const [action, count] of Object.entries({
    A2: 1,
    A15: 3,
    B5: 2,
    B10: 2,
    C2: 1,
    C5: 8,
    C14: 8,
    C24: 8,
  })) {
    assert.equal(requests.filter((request) => request.action === action).length, count, action);
  }
  assert.deepEqual(
    requests
      .filter((r) => r.action === 'C5')
      .map(
        ({ body }) =>
          (JSON.parse((body as FormData).get('meta') as string) as { groupCode: number }).groupCode,
      ),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  const editable = requests.find(
    ({ action, body }) =>
      action === 'C11' &&
      (body as { fields: { sourceKey: string | null }[] }).fields[0]?.sourceKey === 'p.name',
  );
  assert.ok(editable, '저장한 문서의 환자 이름을 다시 반영할 수 있어야 한다');
});

void test('최초 설정을 마친 DB에는 쓰기 요청을 보내지 않는다', async () => {
  const actions: string[] = [];
  await assert.rejects(
    seedDemo({
      request({ action }) {
        actions.push(action);
        return Promise.resolve({ installed: true });
      },
      readCode: () => undefined,
      password: testPin,
      reserveStorage: () => Promise.reject(new Error('기존 DB에서 폴더를 예약하면 안 됩니다.')),
    }),
    /이미 최초 설정/u,
  );
  assert.deepEqual(actions, ['A1']);
});
