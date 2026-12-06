import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';
import * as accessLog from '../src/lib/access-log.js';

let app: AppInstance;
let db: PrismaClient;
let fx: Fixtures;
let staff: string;
let admin: string;
let owner: string;
let staffId: string;
let ownerId: string;
const ids: string[] = [];
const logs = captureLogs();
interface SearchResult {
  items: { id: string; name: string; inProgressCaseCount: number; latestCaseDate: string | null }[];
  total: number;
  page: number;
  pageSize: number;
  matchKind: string;
}
const request = (method: 'POST' | 'GET', url: string, cookie = staff, payload?: object) =>
  app.inject(appRequest(method, url, { cookie, payload }));
const search = (query: string, page = 1) =>
  request('POST', '/api/v1/patients/search', staff, { query, page });
const detail = (id: string, cookie = staff) => request('GET', `/api/v1/patients/${id}`, cookie);
const reveal = (id: string, cookie = staff) =>
  request('POST', `/api/v1/patients/${id}/rrn/reveal`, cookie);
async function patient(name: string, index: number, birth6 = '800101', phone = '+821012345678') {
  const id = randomUUID();
  const rrn = `${birth6}1${String(index).padStart(6, '0')}`;
  await db.patient.create({
    data: {
      id,
      name,
      phone,
      phoneCountry: '+82',
      address: '조회 시험 주소',
      occupation: '시험 직업',
      rrnCiphertext: app.patientCrypto.encrypt(rrn),
      rrnHmac: app.patientCrypto.compare(rrn),
      rrnHead7: rrn.slice(0, 7),
      createdBy: staffId,
      lastSavedBy: staffId,
      lastSavedByName: '시험 저장자',
      lastSavedAt: new Date('2026-01-01T15:00:00Z'),
    },
  });
  ids.push(id);
  return id;
}
beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  staffId = (await fx.account()).id;
  ownerId = (await fx.account()).id;
  staff = (await fx.session(staffId)).cookie;
  owner = (await fx.session(ownerId)).cookie;
  admin = (await fx.session((await fx.account({ role: 'admin' })).id)).cookie;
  app = await buildApp({ env: testEnv('info'), prisma: db, logStream: logs.stream });
  await app.ready();
  for (let i = 0; i < 22; i++) await patient('조회 동일 이름', i);
  await patient('조회%특수_문자\\끝', 22);
  await patient('조회X특수Y문자Z끝', 23);
  await db.case.createMany({
    data: [
      { status: 'in_progress', createdAt: new Date('2026-01-01T14:59:59Z') },
      { status: 'completed', createdAt: new Date('2026-01-01T15:00:00Z') },
    ].map((c) => ({
      ...c,
      id: randomUUID(),
      patientId: ids[0]!,
      name: '',
      assigneeId: ownerId,
      createdBy: staffId,
      lastSavedBy: staffId,
      lastSavedByName: '시험',
      lastSavedAt: new Date(),
      lastChangedAt: new Date(),
    })),
  });
});
afterAll(async () => {
  await app?.close();
  await db.case.deleteMany({ where: { patientId: { in: ids } } });
  await db.patient.deleteMany({ where: { id: { in: ids } } });
  await fx.cleanup();
  await db.$disconnect();
});
it('B3 searches compact names with stable pages and counts cases in KST', async () => {
  const first = await search(' 조회 동 일 이 름 ');
  expect(first.statusCode).toBe(200);
  const a = first.json<SearchResult>();
  const b = (await search('조회동일이름', 2)).json<SearchResult>();
  expect(a).toMatchObject({ total: 22, page: 1, pageSize: 20, matchKind: 'name' });
  expect(a.items).toHaveLength(20);
  expect(b.items).toHaveLength(2);
  expect([...a.items, ...b.items].map((p) => p.id)).toEqual(ids.slice(0, 22).sort());
  expect([...a.items, ...b.items].find((p) => p.id === ids[0])).toMatchObject({
    inProgressCaseCount: 1,
    latestCaseDate: '2026-01-02',
  });
  expect([...a.items, ...b.items].find((p) => p.id === ids[1])).toMatchObject({
    inProgressCaseCount: 0,
    latestCaseDate: null,
  });
  expect((await search('조회동일이름', 3)).json<SearchResult>()).toMatchObject({
    total: 22,
    items: [],
  });
  expect(first.headers['cache-control']).toBe('no-store');
  expect(first.body).not.toContain('8001011000000');
  expect(first.body).not.toContain('rrnCiphertext');
});
it.each(['%', '_', '\\', '조회%특수_문자\\끝'])('B3 treats %s literally', async (query) => {
  const res = await search(query);
  expect(res.statusCode).toBe(200);
  expect(res.json<SearchResult>().items.map((p) => p.id)).toEqual([ids[22]]);
});
it('B3 treats exclamation marks literally in patient names', async () => {
  const id = await patient('느낌!표', 104);
  try {
    for (const query of ['!', '느낌!표']) {
      const res = await search(query);
      expect(res.statusCode).toBe(200);
      expect(res.json<SearchResult>().items.map((row) => row.id)).toEqual([id]);
    }
  } finally {
    await db.patient.deleteMany({ where: { id } });
  }
});
it.each([
  ['56-78', 'phone_last4'],
  ['80 01-01', 'birth6'],
])('B3 searches numeric input %s', async (q, kind) => {
  expect((await search(q)).json<SearchResult>()).toMatchObject({ total: 24, matchKind: kind });
});
it.each([
  ['', 'required'],
  ['   ', 'required'],
  ['12345', 'digits_length'],
  ['1234567', 'digits_length'],
  ['가'.repeat(101), 'too_long'],
  ['가\u0000', 'invalid_char'],
  ['가\n', 'invalid_char'],
])('B3 rejects invalid query %#', async (query, reason) => {
  const res = await search(query);
  expect(res.statusCode).toBe(400);
  expect(res.json<ErrorBody>().error).toMatchObject({
    code: 'VALIDATION_FAILED',
    details: { fields: [{ field: 'query', reason }] },
  });
});
it('B3 validates page and unknown fields and accepts 100 code points', async () => {
  for (const payload of [
    { query: '조회', page: 0 },
    { query: '조회', page: 1.5 },
    { query: '조회', page: 1, extra: true },
  ])
    expect((await request('POST', '/api/v1/patients/search', staff, payload)).statusCode).toBe(400);
  expect((await search('😀'.repeat(100))).statusCode).toBe(200);
});
it('B6 returns only allowed detail fields and current object permission', async () => {
  const res = await detail(ids[0]!);
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({
    id: ids[0],
    name: '조회 동일 이름',
    rrnMasked: '800101-1******',
    canAccessRrn: false,
    version: 1,
    savedAt: '2026-01-02T00:00:00+09:00',
    savedByName: '시험 저장자',
  });
  expect(Object.keys(res.json<object>()).sort()).toEqual(
    [
      'id',
      'name',
      'phone',
      'phoneCountry',
      'address',
      'occupation',
      'rrnMasked',
      'canAccessRrn',
      'version',
      'savedAt',
      'savedByName',
    ].sort(),
  );
  expect((await detail(ids[0]!, owner)).json()).toMatchObject({ canAccessRrn: true });
  expect((await detail(ids[1]!, admin)).json()).toMatchObject({ canAccessRrn: true });
  expect((await detail(ids[1]!, owner)).json()).toMatchObject({ canAccessRrn: false });
});
it('B7 permits admin and current assignee including completed cases, denies other patients', async () => {
  for (const cookie of [owner, admin]) {
    const res = await reveal(ids[0]!, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ rrn: '8001011000000' });
    expect(res.headers['cache-control']).toBe('no-store');
  }
  expect((await reveal(ids[1]!, admin)).statusCode).toBe(200);
  for (const [id, cookie] of [
    [ids[0]!, staff],
    [ids[1]!, owner],
  ]) {
    const res = await reveal(id!, cookie);
    expect(res.statusCode).toBe(403);
    expect(res.json<ErrorBody>().error.code).toBe('RRN_ACCESS_DENIED');
  }
  await db.case.updateMany({
    where: { patientId: ids[0]!, status: 'in_progress' },
    data: { assigneeId: staffId },
  });
  expect((await reveal(ids[0]!, owner)).statusCode).toBe(200);
  await db.case.updateMany({ where: { patientId: ids[0]! }, data: { assigneeId: staffId } });
  expect((await reveal(ids[0]!, owner)).statusCode).toBe(403);
  await db.case.updateMany({ where: { patientId: ids[0]! }, data: { assigneeId: ownerId } });
});
// 8.3.1 통합 검토 R1(2026-11-18 사용자 결정 b): B7 거절은 서비스가 기록하므로 공통 훅이 건너뜁니다.
it('B7 denial leaves one service-written access log and no hook error log', async () => {
  const before = (await fx.accessLogs(staffId)).length;
  logs.clear();
  const res = await reveal(ids[0]!, staff);
  expect(res.statusCode).toBe(403);
  const entries = (await fx.accessLogs(staffId)).slice(before);
  expect(entries).toEqual([
    expect.objectContaining({
      request_code: 'B7',
      action: 'reveal_rrn',
      result: 'RRN_ACCESS_DENIED',
      patient_ids: [ids[0]],
    }),
  ]);
  expect(logs.text()).not.toContain('권한 없음 기록에 요청 번호가 없음');
});
it('B6/B7 distinguish missing targets from invalid identifiers', async () => {
  for (const call of [detail, reveal]) {
    const missing = await call(randomUUID());
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ErrorBody>().error).toMatchObject({
      code: 'TARGET_DELETED',
      details: { target: 'patient' },
    });
    expect((await call('invalid')).statusCode).toBe(400);
  }
});
it('B3/B6/B7 enforce session and setup gates', async () => {
  for (const [opts, status] of [
    [{ status: 'suspended' as const }, 401],
    [{ mustChangePassword: true }, 403],
  ] as const) {
    const cookie = (await fx.session((await fx.account(opts)).id)).cookie;
    for (const res of [
      await detail(ids[0]!, cookie),
      await reveal(ids[0]!, cookie),
      await request('POST', '/api/v1/patients/search', cookie, { query: '조회', page: 1 }),
    ])
      expect(res.statusCode).toBe(status);
  }
  for (const res of [
    await detail(ids[0]!, ''),
    await reveal(ids[0]!, ''),
    await request('POST', '/api/v1/patients/search', '', { query: '조회', page: 1 }),
  ])
    expect(res.statusCode).toBe(401);
});
it.each([1, 2, 3])('B3 logs only the returned patient IDs for page %s', async (page) => {
  const before = (await fx.accessLogs(staffId)).length;
  const res = await search('조회동일이름', page);
  expect(res.statusCode).toBe(200);
  const items = res.json<SearchResult>().items;
  expect(items).toHaveLength(page === 1 ? 20 : page === 2 ? 2 : 0);
  const entries = (await fx.accessLogs(staffId)).slice(before);
  expect(entries).toEqual([
    expect.objectContaining({
      request_code: 'B3',
      action: 'search',
      result: 'ok',
      patient_ids: items.map((row) => row.id),
    }),
  ]);
});
it('B3/B6/B7 record success and denied reveal without sensitive values', async () => {
  await search('조회');
  await detail(ids[0]!);
  await reveal(ids[0]!, staff);
  await reveal(ids[0]!, owner);
  const entries = await fx.accessLogs(staffId);
  expect(entries).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ request_code: 'B3', action: 'search', result: 'ok' }),
      expect.objectContaining({ request_code: 'B6', action: 'view', patient_ids: [ids[0]] }),
      expect.objectContaining({
        request_code: 'B7',
        action: 'reveal_rrn',
        result: 'RRN_ACCESS_DENIED',
        patient_ids: [ids[0]],
      }),
    ]),
  );
  expect(await fx.accessLogs(ownerId)).toEqual(
    expect.arrayContaining([expect.objectContaining({ request_code: 'B7', result: 'ok' })]),
  );
  for (const secret of ['8001011000000', '조회 동일 이름', '조회 시험 주소', '+821012345678']) {
    expect(JSON.stringify(entries)).not.toContain(secret);
    expect(logs.text()).not.toContain(secret);
  }
});
it('B3/B6/B7 withhold all patient data if access logging fails', async () => {
  for (const call of [
    () => search('조회'),
    () => detail(ids[0]!),
    () => reveal(ids[0]!, admin),
    () => reveal(ids[1]!, staff),
  ]) {
    const failure = vi
      .spyOn(accessLog, 'writeAccessLog')
      .mockRejectedValueOnce(new Error('unavailable'));
    try {
      const res = await call();
      expect(res.statusCode).toBe(503);
      expect(res.json<ErrorBody>().error.code).toBe('SERVER_BUSY');
      expect(res.body).not.toContain('800101');
      expect(res.body).not.toContain('조회 동일 이름');
    } finally {
      failure.mockRestore();
    }
  }
});

it('B3 separates numeric filters and sorts different names, including mixed digits', async () => {
  const added: string[] = [];
  try {
    const da = await patient('분리123다', 100, '810101', '+821011114321');
    added.push(da);
    const ga = await patient('분리123가', 101, '820101', '+821011114321');
    added.push(ga);
    const na = await patient('분리123나', 102, '810101', '+821011118765');
    added.push(na);
    const other = await patient('분리123라', 103, '820101', '+821011118765');
    added.push(other);
    expect((await search('4321')).json<SearchResult>().items.map((row) => row.id)).toEqual([
      ga,
      da,
    ]);
    expect((await search('810101')).json<SearchResult>().items.map((row) => row.id)).toEqual([
      na,
      da,
    ]);
    const mixed = (await search('분리123')).json<SearchResult>();
    expect(mixed.matchKind).toBe('name');
    expect(mixed.items.map((row) => row.id)).toEqual([ga, na, da, other]);
    expect((await search('9999')).json<SearchResult>()).toMatchObject({ items: [], total: 0 });
    expect((await search("' OR 1=1 --")).json<SearchResult>()).toMatchObject({
      items: [],
      total: 0,
    });
    expect((await search('%')).json<SearchResult>().items.map((row) => row.id)).toEqual([ids[22]]);
  } finally {
    await db.patient.deleteMany({ where: { id: { in: added } } });
  }
});
