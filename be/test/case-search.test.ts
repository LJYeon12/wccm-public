// B22 사건 검색, B23 내 담당 사건(환자·사건 API 9절, FS-03-02, FS-03-04)을 실제 DB로 확인합니다.
// 시험 DB에는 다른 시험 파일의 자료가 남을 수 있으므로, 검색은 이 파일이 만든 이름과 병명의 고유 글자로 좁힙니다.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import * as accessLog from '../src/lib/access-log.js';
import { CaseSeeds, STAGE_ORDER } from './helpers/cases.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';

type Account = { id: string; loginName: string };
type Response = Awaited<ReturnType<AppInstance['inject']>>;
interface StaffRef {
  id: string;
  name: string;
  suspended: boolean;
}
interface SearchDiagnosis {
  major: string | null;
  sub: string | null;
  text: string;
  matched: boolean;
}
interface SearchItem {
  id: string;
  name: string;
  createdDate: string;
  status: string;
  patient: { id: string; name: string };
  assignee: StaffRef;
  diagnoses: SearchDiagnosis[];
}
interface SearchResult {
  items: SearchItem[];
  page: number;
  pageSize: number;
  total: number;
}
interface MyCaseItem {
  id: string;
  name: string;
  createdDate: string;
  lastChangedDate: string;
  status: string;
  patient: { id: string; name: string };
  stagesDone: boolean[];
  progress: { doneCount: number; nextStage: string | null };
}
interface MyCasesResult {
  items: MyCaseItem[];
  page: number;
  pageSize: number;
  total: number;
  assignedTotal: number;
}

/** 환자 이름과 병명에 넣는 이 파일만의 글자. 다른 시험 자료와 섞이지 않게 합니다. */
const T = `찾${randomUUID().slice(0, 6)}`;
const D = `병${randomUUID().slice(0, 6)}`;
const logs = captureLogs();

let app: AppInstance;
let db: PrismaClient;
let fx: Fixtures;
let seeds: CaseSeeds;
let me: Account;
let cookie: string;
let other: Account;
let suspended: Account;
let adminCookie: string;

const patients = { a: '', b: '', c: '' };
const names = { a: `가 ${T} 환자`, b: `나${T}환자`, c: `다${T}` };
/** c1~c4는 B22 시험의 사건입니다. 등록일은 c3 < c2 < c1 < c4 순입니다. */
const cases = { c1: randomUUID(), c2: randomUUID(), c3: randomUUID(), c4: randomUUID() };
const rows = {
  c1: [
    { major: 'disease', sub: 'musculoskeletal', text: `허리 디스크 ${D}` },
    { major: 'injury', sub: 'leg_knee', text: `오른 무릎 ${D} 염좌` },
  ],
  c2: [
    { major: null, sub: null, text: `왼 무릎 ${D}` },
    { major: 'injury', sub: 'leg_knee', text: '' },
  ],
  c3: [{ major: 'other', sub: null, text: `기타 증상 ${D}` }],
} as const;

const blank = {
  patientName: '',
  diagnosisText: '',
  category: null,
  assignee: 'all',
  status: 'all',
  sort: 'created_desc',
  page: 1,
} as const;

function search(payload: object, sessionCookie = cookie) {
  return app.inject(
    appRequest('POST', '/api/v1/cases/search', {
      cookie: sessionCookie,
      payload: { ...blank, ...payload },
    }),
  );
}
async function found(payload: object): Promise<SearchResult> {
  const res = await search(payload);
  expect(res.statusCode).toBe(200);
  return res.json<SearchResult>();
}
const ids = (result: { items: { id: string }[] }) => result.items.map((i) => i.id);
function myCases(query = '', sessionCookie = cookie) {
  return app.inject(appRequest('GET', `/api/v1/me/cases${query}`, { cookie: sessionCookie }));
}
async function mine(query = '', sessionCookie = cookie): Promise<MyCasesResult> {
  const res = await myCases(query, sessionCookie);
  expect(res.statusCode).toBe(200);
  return res.json<MyCasesResult>();
}
function errorOf(res: Response) {
  return res.json<ErrorBody>().error;
}
function expectInvalid(res: Response, field: string, reason?: string) {
  expect(res.statusCode).toBe(400);
  const error = errorOf(res);
  expect(error.code).toBe('VALIDATION_FAILED');
  const fields = (error.details as { fields: { field: string; reason: string }[] }).fields;
  expect(fields.map((f) => f.field)).toContain(field);
  if (reason) expect(fields).toContainEqual({ field, reason });
}

/** B10으로 사건을 만듭니다. 담당자는 부른 사람입니다. */
async function register(
  patientId: string,
  opts: { id?: string; name?: string; diagnoses?: readonly object[]; by?: string } = {},
): Promise<string> {
  const id = opts.id ?? randomUUID();
  const res = await app.inject(
    appRequest('POST', '/api/v1/cases', {
      cookie: opts.by ?? cookie,
      key: randomUUID(),
      payload: { id, patientId, name: opts.name ?? '', diagnoses: opts.diagnoses ?? [] },
    }),
  );
  expect(res.statusCode).toBe(201);
  return id;
}
/** 시험 준비로 담당자, 상태, 등록 시각, 마지막 변경 시각을 직접 바꿉니다. */
async function arrange(
  id: string,
  set: { assigneeId?: string; status?: string; createdAt?: string; lastChangedAt?: string },
) {
  await db.case.update({
    where: { id },
    data: {
      ...(set.assigneeId ? { assigneeId: set.assigneeId } : {}),
      ...(set.status ? { status: set.status } : {}),
      ...(set.createdAt ? { createdAt: new Date(set.createdAt) } : {}),
      ...(set.lastChangedAt ? { lastChangedAt: new Date(set.lastChangedAt) } : {}),
    },
  });
}
async function newStaff(opts: Parameters<Fixtures['account']>[0] = {}) {
  const account = await fx.account(opts);
  return { account, cookie: (await fx.session(account.id)).cookie };
}
async function logsOf(accountId: string, code: string) {
  const res = await fx.q(
    `SELECT action, request_code, result, patient_ids, case_id FROM access_logs
      WHERE account_id=$1 AND request_code=$2 ORDER BY id`,
    [accountId, code],
  );
  return res.rows as Record<string, unknown>[];
}

beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  me = await fx.account();
  cookie = (await fx.session(me.id)).cookie;
  other = await fx.account();
  suspended = await fx.account({ status: 'suspended' });
  adminCookie = (await fx.session((await fx.account({ role: 'admin' })).id)).cookie;
  app = await buildApp({ env: testEnv('info'), prisma: db, logStream: logs.stream });
  await app.ready();
  seeds = new CaseSeeds(db, () => app);
  patients.a = await seeds.patient(me.id, names.a);
  patients.b = await seeds.patient(me.id, names.b);
  patients.c = await seeds.patient(me.id, names.c);

  await register(patients.a, { id: cases.c1, name: '첫 사건', diagnoses: rows.c1 });
  await register(patients.b, { id: cases.c2, name: '둘째 사건', diagnoses: rows.c2 });
  await register(patients.c, { id: cases.c3, name: '셋째 사건', diagnoses: rows.c3 });
  await register(patients.a, { id: cases.c4, name: '넷째 사건' });
  await arrange(cases.c1, { createdAt: '2030-01-03T00:00:00Z' });
  await arrange(cases.c2, {
    createdAt: '2030-01-02T00:00:00Z',
    assigneeId: other.id,
    status: 'completed',
  });
  await arrange(cases.c3, { createdAt: '2030-01-01T00:00:00Z', assigneeId: suspended.id });
  // 한국 시간 날짜 계산: 1월 3일 15시(UTC)는 한국 시간 1월 4일 0시입니다.
  await arrange(cases.c4, { createdAt: '2030-01-03T15:00:00Z', status: 'completed' });
});
afterAll(async () => {
  await app?.close();
  await seeds?.cleanup();
  await fx.cleanup();
  await db.$disconnect();
});

describe('B22 case search', () => {
  it('lists every case newest first when all conditions are empty (FS-03-02 처음 값)', async () => {
    const result = await found({});
    const count = await fx.q('SELECT count(*)::int AS n FROM cases');
    const top = await fx.q('SELECT id FROM cases ORDER BY created_at DESC, id DESC LIMIT 20');
    expect(result).toMatchObject({
      page: 1,
      pageSize: 20,
      total: (count.rows[0] as { n: number }).n,
    });
    expect(ids(result)).toEqual(top.rows.map((r: { id: string }) => r.id));
    // 공백뿐인 조건은 빈 조건과 같습니다(공백을 모두 뺀 입력으로 찾음).
    const spaces = await found({ patientName: '   ', diagnosisText: ' \t ' });
    expect(spaces.total).toBe(result.total);
  });

  it('finds cases by a part of the patient name ignoring spaces and returns only the listed fields', async () => {
    const result = await found({ patientName: ` ${T} 환 자` });
    expect(result.total).toBe(3);
    expect(ids(result)).toEqual([cases.c4, cases.c1, cases.c2]);
    for (const item of result.items)
      expect(Object.keys(item).sort()).toEqual(
        ['assignee', 'createdDate', 'diagnoses', 'id', 'name', 'patient', 'status'].sort(),
      );
    const [c4, c1, c2] = result.items as [SearchItem, SearchItem, SearchItem];
    expect(c4).toEqual({
      id: cases.c4,
      name: '넷째 사건',
      createdDate: '2030-01-04',
      status: 'completed',
      patient: { id: patients.a, name: names.a },
      assignee: { id: me.id, name: me.loginName, suspended: false },
      diagnoses: [],
    });
    // 병명 조건이 없으면 일치한 행이 없고, 행은 추가한 순서 그대로입니다.
    expect(c1.diagnoses).toEqual(rows.c1.map((r) => ({ ...r, matched: false })));
    expect(c2).toMatchObject({
      status: 'completed',
      assignee: { id: other.id, name: other.loginName, suspended: false },
    });
  });

  it('finds cases by a part of a diagnosis text and puts matched rows first', async () => {
    const result = await found({ diagnosisText: `무 릎${D}` });
    expect(ids(result)).toEqual([cases.c1, cases.c2]);
    const [c1, c2] = result.items as [SearchItem, SearchItem];
    expect(c1.diagnoses).toEqual([
      { ...rows.c1[1], matched: true },
      { ...rows.c1[0], matched: false },
    ]);
    expect(c2.diagnoses).toEqual([
      { ...rows.c2[0], matched: true },
      { ...rows.c2[1], matched: false },
    ]);
  });

  it('shows a case once even when several of its rows match', async () => {
    const result = await found({ diagnosisText: D });
    expect(result.total).toBe(3);
    expect(ids(result)).toEqual([cases.c1, cases.c2, cases.c3]);
    expect(result.items[0]!.diagnoses).toEqual(rows.c1.map((r) => ({ ...r, matched: true })));
  });

  it.each([
    [{ major: 'injury', sub: null }, ['c1', 'c2']],
    [{ major: 'injury', sub: 'leg_knee' }, ['c1', 'c2']],
    [{ major: 'disease', sub: 'musculoskeletal' }, ['c1']],
    [{ major: 'other', sub: null }, ['c3']],
    [{ major: 'disease', sub: 'mental' }, []],
  ] as const)('filters by category %j', async (category, expected) => {
    const result = await found({ patientName: T, category });
    expect(ids(result)).toEqual(expected.map((k) => cases[k]));
  });

  it('marks rows matched by the category and keeps the rest in order', async () => {
    const result = await found({ patientName: T, category: { major: 'injury', sub: null } });
    expect(result.items[0]!.diagnoses).toEqual([
      { ...rows.c1[1], matched: true },
      { ...rows.c1[0], matched: false },
    ]);
  });

  it('includes a case whose different rows meet the text and the category, and needs every condition', async () => {
    // c1: 글자는 0행(질환), 분류는 1행(부상)이 맞습니다. c2는 분류만 맞고 글자가 맞는 행이 없습니다.
    const result = await found({
      diagnosisText: `허리 디스크${D}`,
      category: { major: 'injury', sub: 'leg_knee' },
    });
    expect(ids(result)).toEqual([cases.c1]);
    expect(result.items[0]!.diagnoses.every((d) => d.matched)).toBe(true);
    const narrowed = await found({ patientName: names.b, diagnosisText: `오른무릎${D}` });
    expect(narrowed.total).toBe(0);
  });

  it('filters by assignee: me, a staff id including a suspended one', async () => {
    expect(ids(await found({ patientName: T, assignee: 'me' }))).toEqual([cases.c4, cases.c1]);
    expect(ids(await found({ patientName: T, assignee: other.id }))).toEqual([cases.c2]);
    const bySuspended = await found({ patientName: T, assignee: suspended.id });
    expect(ids(bySuspended)).toEqual([cases.c3]);
    expect(bySuspended.items[0]!.assignee).toEqual({
      id: suspended.id,
      name: suspended.loginName,
      suspended: true,
    });
  });

  it('filters by status and combines it with the other conditions', async () => {
    expect(ids(await found({ patientName: T, status: 'in_progress' }))).toEqual([
      cases.c1,
      cases.c3,
    ]);
    expect(ids(await found({ patientName: T, status: 'completed' }))).toEqual([cases.c4, cases.c2]);
    expect(ids(await found({ patientName: T, status: 'completed', assignee: 'me' }))).toEqual([
      cases.c4,
    ]);
  });

  it('sorts by registration oldest first and by patient name then newest registration', async () => {
    expect(ids(await found({ patientName: T, sort: 'created_asc' }))).toEqual([
      cases.c3,
      cases.c2,
      cases.c1,
      cases.c4,
    ]);
    expect(ids(await found({ patientName: T, sort: 'patient_name' }))).toEqual([
      cases.c4,
      cases.c1,
      cases.c2,
      cases.c3,
    ]);
  });

  it('pages by 20 with id as the last sort key and returns an empty page past the end', async () => {
    const token = `쪽${randomUUID().slice(0, 6)}`;
    const patientId = await seeds.patient(me.id, token);
    const made: string[] = [];
    for (let i = 0; i < 22; i += 1) made.push(await register(patientId));
    await db.case.updateMany({
      where: { id: { in: made } },
      data: { createdAt: new Date('2030-05-05T00:00:00Z') },
    });
    const desc = [...made].sort().reverse();
    const first = await found({ patientName: token });
    const second = await found({ patientName: token, page: 2 });
    const third = await found({ patientName: token, page: 3 });
    expect(first).toMatchObject({ total: 22, page: 1, pageSize: 20 });
    expect(ids(first)).toEqual(desc.slice(0, 20));
    expect(ids(second)).toEqual(desc.slice(20));
    expect(third).toEqual({ items: [], total: 22, page: 3, pageSize: 20 });
    expect(ids(await found({ patientName: token, sort: 'created_asc' }))).toEqual(
      [...made].sort().slice(0, 20),
    );
  });

  it('treats %, _ and ! literally in the name and the diagnosis text', async () => {
    const token = `특${randomUUID().slice(0, 6)}`;
    const patientId = await seeds.patient(me.id, `${token}%수_!끝`);
    const id = await register(patientId, {
      diagnoses: [{ major: null, sub: null, text: `통%증_!${token}` }],
    });
    expect(ids(await found({ patientName: `${token}%수_!` }))).toEqual([id]);
    expect((await found({ patientName: `${token}_수` })).total).toBe(0);
    expect((await found({ patientName: `${token}%_` })).total).toBe(0);
    expect(ids(await found({ diagnosisText: `통%증_!${token}` }))).toEqual([id]);
    expect((await found({ diagnosisText: `통_증%${token}` })).total).toBe(0);
  });

  it('counts the length by code points and accepts the limits', async () => {
    expect((await search({ patientName: '😀'.repeat(100) })).statusCode).toBe(200);
    expect((await search({ diagnosisText: '😀'.repeat(50) })).statusCode).toBe(200);
  });

  it.each([
    [{ patientName: '가'.repeat(101) }, 'patientName', 'too_long'],
    [{ diagnosisText: '가'.repeat(51) }, 'diagnosisText', 'too_long'],
    [{ patientName: '가\n' }, 'patientName', 'invalid_char'],
    [{ diagnosisText: '가\u0000' }, 'diagnosisText', 'invalid_char'],
    [{ category: { major: 'injury', sub: 'mental' } }, 'category.sub', 'category_invalid'],
    [{ category: { major: 'other', sub: 'other' } }, 'category.sub', 'category_invalid'],
    [{ category: { major: 'disease', sub: 'nothing' } }, 'category.sub', 'category_invalid'],
  ])('rejects invalid input %#', async (payload, field, reason) => {
    expectInvalid(await search(payload), field, reason);
  });

  it('keeps the search words out of error responses (BR-TE-07)', async () => {
    const res = await search({ patientName: `${T}\n`, diagnosisText: `${D}${'가'.repeat(50)}` });
    expectInvalid(res, 'patientName', 'invalid_char');
    expectInvalid(res, 'diagnosisText', 'too_long');
    expect(res.body).not.toContain(T);
    expect(res.body).not.toContain(D);
  });

  it('rejects an assignee id that is not an account', async () => {
    expectInvalid(await search({ assignee: randomUUID() }), 'assignee', 'invalid_value');
  });

  it.each([
    [{ assignee: 'someone' }, 'assignee'],
    [{ status: 'done' }, 'status'],
    [{ sort: 'name' }, 'sort'],
    [{ page: 0 }, 'page'],
    [{ page: 1.5 }, 'page'],
    [{ category: { major: 'bad', sub: null } }, 'category'],
    [{ extra: true }, 'extra'],
  ])('rejects a malformed request by schema %#', async (payload, field) => {
    const res = await search(payload);
    expect(res.statusCode).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_FAILED');
    const fields = (errorOf(res).details as { fields: { field: string }[] }).fields;
    expect(fields[0]!.field.startsWith(field)).toBe(true);
  });

  it('rejects a request missing a condition', async () => {
    const res = await app.inject(
      appRequest('POST', '/api/v1/cases/search', { cookie, payload: { page: 1 } }),
    );
    expect(res.statusCode).toBe(400);
  });

  it('records a search with the patients of the returned cases and no search words', async () => {
    const before = (await logsOf(me.id, 'B22')).length;
    await found({ patientName: T });
    const entries = (await logsOf(me.id, 'B22')).slice(before);
    expect(entries).toEqual([
      {
        action: 'search',
        request_code: 'B22',
        result: 'ok',
        // c4, c1(환자 a), c2(b), c3(c) 순서의 환자를 한 번씩 남깁니다.
        patient_ids: [patients.a, patients.b, patients.c],
        case_id: null,
      },
    ]);
  });

  it('records an empty result with no patients', async () => {
    const before = (await logsOf(me.id, 'B22')).length;
    await found({ patientName: `${T}없음` });
    expect((await logsOf(me.id, 'B22')).slice(before)).toEqual([
      expect.objectContaining({ action: 'search', patient_ids: [] }),
    ]);
  });

  it('does not show cases when the access log cannot be stored', async () => {
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('log unavailable'));
    try {
      const res = await search({ patientName: T });
      expect(res.statusCode).toBe(503);
      expect(errorOf(res).code).toBe('SERVER_BUSY');
      expect(res.body).not.toContain(T);
      expect(res.body).not.toContain(D);
    } finally {
      failure.mockRestore();
    }
  });

  it('keeps patient names and diagnosis texts out of the server log (BR-SE-05)', async () => {
    logs.clear();
    const res = await search({ patientName: T, diagnosisText: D });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(D);
    expect(logs.text().length).toBeGreaterThan(0);
    expect(logs.text()).not.toContain(T);
    expect(logs.text()).not.toContain(D);
  });

  it('lets any staff in work search, and rejects missing sessions and the setup gate', async () => {
    expect((await search({ patientName: T }, adminCookie)).statusCode).toBe(200);
    const gated = (await newStaff({ mustChangePassword: true })).cookie;
    expect((await search({ patientName: T }, gated)).statusCode).toBe(403);
    const anonymous = await app.inject(
      appRequest('POST', '/api/v1/cases/search', { payload: { ...blank, patientName: T } }),
    );
    expect(anonymous.statusCode).toBe(401);
  });
});

describe('B23 my cases', () => {
  /** 담당자 한 명과 그의 사건 세 건, 다른 직원의 사건 한 건. */
  async function arrangeMine() {
    const owner = await newStaff();
    const someone = await newStaff();
    const px = await seeds.patient(me.id, `엑스${T}`);
    const py = await seeds.patient(me.id, `와이${T}`);
    const m1 = await register(px, { name: '뒤 구간만', by: owner.cookie });
    const m2 = await register(py, { name: '모두 완료', by: owner.cookie });
    const m3 = await register(px, { name: '완료 사건', by: owner.cookie });
    const o1 = await register(px, { name: '남의 사건', by: someone.cookie });
    // 1월 31일 15시(UTC)는 한국 시간 2월 1일 0시입니다.
    await arrange(m1, {
      createdAt: '2030-01-31T15:00:00Z',
      lastChangedAt: '2030-03-05T00:00:00Z',
    });
    await arrange(m2, {
      createdAt: '2030-02-03T00:00:00Z',
      lastChangedAt: '2030-02-04T00:00:00Z',
    });
    await arrange(m3, {
      createdAt: '2030-02-02T00:00:00Z',
      lastChangedAt: '2030-03-10T00:00:00Z',
      status: 'completed',
    });
    await arrange(o1, { createdAt: '2030-02-05T00:00:00Z' });
    await fx.q(
      `UPDATE case_stages SET is_done=true WHERE case_id=$1 AND stage_code='claimed_committee'`,
      [m1],
    );
    await fx.q(`UPDATE case_stages SET is_done=true WHERE case_id=$1`, [m2]);
    return { owner, someone, px, py, m1, m2, m3, o1 };
  }

  it('lists my in-progress cases newest first by default with the listed fields', async () => {
    const s = await arrangeMine();
    const result = await mine('', s.owner.cookie);
    expect(result).toMatchObject({ page: 1, pageSize: 20, total: 2, assignedTotal: 3 });
    expect(ids(result)).toEqual([s.m2, s.m1]);
    for (const item of result.items)
      expect(Object.keys(item).sort()).toEqual(
        [
          'createdDate',
          'id',
          'lastChangedDate',
          'name',
          'patient',
          'progress',
          'stagesDone',
          'status',
        ].sort(),
      );
    const [m2, m1] = result.items as [MyCaseItem, MyCaseItem];
    expect(m1).toEqual({
      id: s.m1,
      name: '뒤 구간만',
      createdDate: '2030-02-01',
      lastChangedDate: '2030-03-05',
      status: 'in_progress',
      patient: { id: s.px, name: `엑스${T}` },
      stagesDone: STAGE_ORDER.map((code) => code === 'claimed_committee'),
      // 다음 할 일은 뒤 구간만 체크돼도 처음 미완료 구간입니다(FS-03-04 검수 기준).
      progress: { doneCount: 1, nextStage: 'planned_documents' },
    });
    expect(m2).toMatchObject({
      stagesDone: STAGE_ORDER.map(() => true),
      progress: { doneCount: 10, nextStage: null },
    });
  });

  it('filters completed and all, never showing cases assigned to others', async () => {
    const s = await arrangeMine();
    expect(ids(await mine('?status=completed', s.owner.cookie))).toEqual([s.m3]);
    const all = await mine('?status=all', s.owner.cookie);
    expect(ids(all)).toEqual([s.m2, s.m3, s.m1]);
    expect(all).toMatchObject({ total: 3, assignedTotal: 3 });
    expect(ids(all)).not.toContain(s.o1);
    expect(ids(await mine('?status=all', s.someone.cookie))).toEqual([s.o1]);
  });

  it('sorts by last change newest first and by registration oldest first', async () => {
    const s = await arrangeMine();
    expect(ids(await mine('?status=all&sort=last_changed_desc', s.owner.cookie))).toEqual([
      s.m3,
      s.m1,
      s.m2,
    ]);
    expect(ids(await mine('?status=all&sort=created_asc', s.owner.cookie))).toEqual([
      s.m1,
      s.m3,
      s.m2,
    ]);
    expect(ids(await mine('?sort=created_desc&page=1', s.owner.cookie))).toEqual([s.m2, s.m1]);
  });

  it('tells the two empty states apart with assignedTotal', async () => {
    const nobody = await newStaff();
    expect(await mine('', nobody.cookie)).toEqual({
      items: [],
      page: 1,
      pageSize: 20,
      total: 0,
      assignedTotal: 0,
    });
    const doneOnly = await newStaff();
    const px = await seeds.patient(me.id, `완료만${T}`);
    const id = await register(px, { by: doneOnly.cookie });
    await arrange(id, { status: 'completed' });
    expect(await mine('', doneOnly.cookie)).toMatchObject({
      items: [],
      total: 0,
      assignedTotal: 1,
    });
  });

  it('moves a handed-over case to the new assignee (FS-03-04 검수 기준)', async () => {
    const from = await newStaff();
    const to = await newStaff();
    const px = await seeds.patient(me.id, `인계${T}`);
    const id = await register(px, { by: from.cookie });
    const res = await app.inject(
      appRequest('POST', `/api/v1/cases/${id}/handover`, {
        cookie: from.cookie,
        key: randomUUID(),
        payload: {
          newAssigneeId: to.account.id,
          expected: { assigneeId: from.account.id, status: 'in_progress' },
        },
      }),
    );
    expect(res.statusCode).toBe(200);
    expect(await mine('?status=all', from.cookie)).toMatchObject({ total: 0, assignedTotal: 0 });
    expect(ids(await mine('', to.cookie))).toEqual([id]);
  });

  it('shows an admin only the cases assigned to the admin', async () => {
    const admin = await newStaff({ role: 'admin' });
    const s = await arrangeMine();
    const result = await mine('?status=all', admin.cookie);
    expect(result).toMatchObject({ total: 0, assignedTotal: 0 });
    expect(ids(result)).not.toContain(s.m1);
  });

  it('pages by 20 with id as the last sort key and returns an empty page past the end', async () => {
    const owner = await newStaff();
    const px = await seeds.patient(me.id, `많음${T}`);
    const made: string[] = [];
    for (let i = 0; i < 22; i += 1) made.push(await register(px, { by: owner.cookie }));
    await db.case.updateMany({
      where: { id: { in: made } },
      data: { createdAt: new Date('2030-06-06T00:00:00Z') },
    });
    const desc = [...made].sort().reverse();
    expect(ids(await mine('', owner.cookie))).toEqual(desc.slice(0, 20));
    expect(ids(await mine('?page=2', owner.cookie))).toEqual(desc.slice(20));
    expect(await mine('?page=3', owner.cookie)).toEqual({
      items: [],
      page: 3,
      pageSize: 20,
      total: 22,
      assignedTotal: 22,
    });
  });

  it.each([
    ['?status=done', 'status'],
    ['?sort=name', 'sort'],
    ['?page=0', 'page'],
    ['?page=abc', 'page'],
    ['?q=x', 'q'],
  ])('rejects malformed query %s', async (query, field) => {
    expectInvalid(await myCases(query), field);
  });

  it('records a view with the patients of the returned cases', async () => {
    const s = await arrangeMine();
    await mine('', s.owner.cookie);
    expect(await logsOf(s.owner.account.id, 'B23')).toEqual([
      {
        action: 'view',
        request_code: 'B23',
        result: 'ok',
        patient_ids: [s.py, s.px],
        case_id: null,
      },
    ]);
  });

  it('does not show cases when the access log cannot be stored', async () => {
    const s = await arrangeMine();
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('log unavailable'));
    try {
      const res = await myCases('', s.owner.cookie);
      expect(res.statusCode).toBe(503);
      expect(errorOf(res).code).toBe('SERVER_BUSY');
      expect(res.body).not.toContain(T);
    } finally {
      failure.mockRestore();
    }
  });

  it('rejects missing sessions and the setup gate', async () => {
    const gated = (await newStaff({ mustChangePassword: true })).cookie;
    expect((await myCases('', gated)).statusCode).toBe(403);
    expect((await app.inject(appRequest('GET', '/api/v1/me/cases'))).statusCode).toBe(401);
  });
});
