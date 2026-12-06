import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import {
  appRequest,
  Fixtures,
  testEnv,
  TEST_RRN_COMPARISON_KEY,
  type ErrorBody,
} from './helpers/fixtures.js';
import { requestHash } from '../src/lib/tx.js';
import { captureLogs } from './helpers/log-capture.js';
import * as accessLog from '../src/lib/access-log.js';
import * as patientRepo from '../src/modules/patients/repo.js';

let app: AppInstance;
let db: PrismaClient;
let fx: Fixtures;
let staffId: string;
let adminId: string;
let staff: string;
let admin: string;
const ids: string[] = [];
const logs = captureLogs();
const body = {
  version: 1,
  name: ' 수정 이름 ',
  phoneCountry: '+82',
  phoneNumber: '010-9876-5432',
  address: '수정 시험 주소',
  occupation: '수정 직업',
};
const put = (id: string, payload: object = body, cookie = staff, key = randomUUID()) =>
  app.inject(appRequest('PUT', `/api/v1/patients/${id}`, { cookie, key, payload }));
async function patient() {
  const id = randomUUID();
  const rrn = `8001011${String(ids.length + 700000).padStart(6, '0')}`;
  await db.patient.create({
    data: {
      id,
      name: '원래 이름',
      phone: '+821012345678',
      phoneCountry: '+82',
      address: '원래 주소',
      occupation: '원래 직업',
      rrnCiphertext: app.patientCrypto.encrypt(rrn),
      rrnHmac: app.patientCrypto.compare(rrn),
      rrnHead7: rrn.slice(0, 7),
      createdBy: staffId,
      lastSavedBy: staffId,
      lastSavedByName: '원래 저장자',
      lastSavedAt: new Date('2026-01-01T00:00:00Z'),
    },
  });
  ids.push(id);
  return { id, rrn };
}
async function assignedCase(patientId: string, assigneeId = staffId) {
  return db.case.create({
    data: {
      id: randomUUID(),
      patientId,
      name: '',
      status: 'completed',
      assigneeId,
      createdBy: staffId,
      lastSavedBy: staffId,
      lastSavedByName: '시험',
      lastSavedAt: new Date(),
      lastChangedAt: new Date(),
    },
  });
}
function error(response: Awaited<ReturnType<typeof put>>, status: number, code: string) {
  expect(response.statusCode).toBe(status);
  expect(response.json<ErrorBody>().error.code).toBe(code);
  expectPrivate(response);
  expect(response.headers['cache-control']).toBe('no-store');
}
function expectPrivate(response: Awaited<ReturnType<typeof put>>) {
  for (const field of ['rrn', 'rrnMasked', 'rrnCiphertext', 'rrnHmac', 'address'])
    expect(response.body).not.toContain(`"${field}":`);
  for (const secret of [body.address, body.phoneNumber, '8002301234567'])
    expect(response.body).not.toContain(secret);
}
afterEach(() => vi.restoreAllMocks());
beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  staffId = (await fx.account()).id;
  adminId = (await fx.account({ role: 'admin' })).id;
  staff = (await fx.session(staffId)).cookie;
  admin = (await fx.session(adminId)).cookie;
  app = await buildApp({ env: testEnv('info'), prisma: db, logStream: logs.stream });
  await app.ready();
});
afterAll(async () => {
  await app?.close();
  await db.case.deleteMany({ where: { patientId: { in: ids } } });
  await db.patient.deleteMany({ where: { id: { in: ids } } });
  await fx.cleanup();
  await db.$disconnect();
});
it('B8 saves ordinary fields without reading or changing the full rrn and leaves cases unchanged', async () => {
  const p = await patient();
  const c = await assignedCase(p.id, adminId);
  const before = await db.patient.findUniqueOrThrow({ where: { id: p.id } });
  const decrypt = vi.spyOn(app.patientCrypto, 'decrypt');
  const key = randomUUID();
  const response = await put(p.id, body, staff, key);
  expect(response.statusCode).toBe(200);
  expectPrivate(response);
  expect(Object.keys(response.json<object>()).sort()).toEqual([
    'id',
    'phone',
    'phoneCountry',
    'savedAt',
    'savedByName',
    'version',
  ]);
  expect(response.json()).toMatchObject({
    id: p.id,
    version: 2,
    phone: '+821098765432',
    phoneCountry: '+82',
  });
  expect(decrypt).not.toHaveBeenCalled();
  decrypt.mockRestore();
  const after = await db.patient.findUniqueOrThrow({ where: { id: p.id } });
  expect(after).toMatchObject({
    name: '수정 이름',
    address: body.address,
    occupation: body.occupation,
    lastSavedBy: staffId,
    version: 2,
    rrnCiphertext: before.rrnCiphertext,
    rrnHmac: before.rrnHmac,
  });
  expect(await db.case.findUnique({ where: { id: c.id } })).toEqual(c);
  const record = await fx.saveRequest(key);
  expect(Object.keys(record?.['result'] as object).sort()).toEqual([
    'id',
    'savedAt',
    'savedByName',
    'version',
  ]);
  expect(await fx.accessLogs(staffId)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ request_code: 'B8', action: 'update', patient_ids: [p.id] }),
    ]),
  );
  for (const secret of [p.rrn, body.address, body.phoneNumber, '+821098765432']) {
    expect(JSON.stringify(record)).not.toContain(secret);
    expect(logs.text()).not.toContain(secret);
  }
  expect(response.body).not.toContain(p.rrn);
  expect(response.body).not.toContain(body.address);
});
it.each(['admin', 'owner'] as const)(
  'B8 allows %s to replace rrn and refreshes generated search fields',
  async (role) => {
    const p = await patient();
    if (role === 'owner') await assignedCase(p.id);
    const rrn = role === 'admin' ? '8102021234567' : '8202021234567';
    const key = randomUUID();
    const response = await put(
      p.id,
      { ...body, rrn: `${rrn.slice(0, 6)}-${rrn.slice(6)}` },
      role === 'admin' ? admin : staff,
      key,
    );
    expect(response.statusCode).toBe(200);
    expectPrivate(response);
    const recorded = JSON.stringify(await fx.saveRequest(key));
    for (const secret of [
      rrn,
      `${rrn.slice(0, 6)}-${rrn.slice(6)}`,
      body.address,
      body.phoneNumber,
      '+821098765432',
    ]) {
      expect(recorded).not.toContain(secret);
      expect(logs.text()).not.toContain(secret);
    }
    const saved = await db.patient.findUniqueOrThrow({ where: { id: p.id } });
    expect(app.patientCrypto.decrypt(saved.rrnCiphertext)).toBe(rrn);
    expect(Buffer.from(saved.rrnHmac)).toEqual(app.patientCrypto.compare(rrn));
    expect(saved).toMatchObject({
      birth6: rrn.slice(0, 6),
      phoneLast4: '5432',
      nameCompact: '수정이름',
    });
    expect(response.body).not.toContain(rrn);
  },
);
it('B8 checks target, permission, version, then duplicate and rolls back every field', async () => {
  const p = await patient();
  const other = await patient();
  error(await put(randomUUID(), { ...body, rrn: other.rrn }), 404, 'TARGET_DELETED');
  error(await put(p.id, { ...body, version: 9, rrn: other.rrn }), 403, 'RRN_ACCESS_DENIED');
  await expectDeniedRecord(p.id);
  const conflict = await put(p.id, { ...body, version: 9, rrn: other.rrn }, admin);
  error(conflict, 409, 'VERSION_CONFLICT');
  expect(conflict.json<ErrorBody>().error.details).toMatchObject({
    latestVersion: 1,
    savedByName: '원래 저장자',
    savedAt: '2026-01-01T09:00:00+09:00',
  });
  expect(conflict.body).not.toContain(other.rrn);
  const duplicate = await put(p.id, { ...body, rrn: other.rrn }, admin);
  error(duplicate, 409, 'DUPLICATE_VALUE');
  expect(duplicate.json<ErrorBody>().error.details).toMatchObject({
    field: 'rrn',
    existingPatient: { id: other.id, name: '원래 이름' },
  });
  expect(await db.patient.findUnique({ where: { id: p.id } })).toMatchObject({
    name: '원래 이름',
    version: 1,
  });
  expect((await put(p.id, { ...body, rrn: p.rrn }, admin)).statusCode).toBe(200);
});
it.each([
  { rrn: '' },
  { rrn: '8002301234567' },
  { rrn: null },
  { name: ' ' },
  { version: 0 },
  { extra: 'unknown' },
])('B8 rejects invalid input atomically: %j', async (change) => {
  const p = await patient();
  const key = randomUUID();
  const response = await put(p.id, { ...body, ...change }, admin, key);
  error(response, 400, 'VALIDATION_FAILED');
  expect(await db.patient.findUnique({ where: { id: p.id } })).toMatchObject({
    name: '원래 이름',
    version: 1,
  });
  expect(await fx.saveRequest(key)).toBeUndefined();
});
it('B8 enforces session, suspended account and setup gates before input', async () => {
  const p = await patient();
  error(await put(p.id, {}, ''), 401, 'SESSION_ENDED');
  const suspended = await fx.account({ status: 'suspended' });
  error(await put(p.id, {}, (await fx.session(suspended.id)).cookie), 401, 'SESSION_ENDED');
  const setup = await fx.account({ mustChangePassword: true });
  error(await put(p.id, {}, (await fx.session(setup.id)).cookie), 403, 'SETUP_REQUIRED');
});
it('B8 replays once, rejects reused and closed keys, and requires a key', async () => {
  const p = await patient();
  const key = randomUUID();
  const first = await put(p.id, body, staff, key);
  expect(first.statusCode).toBe(200);
  const replay = await put(p.id, body, staff, key);
  expect(replay.statusCode).toBe(200);
  expect(replay.headers['idempotent-replayed']).toBe('true');
  expect(replay.json()).toEqual(first.json());
  error(await put(p.id, { ...body, name: '다름' }, staff, key), 409, 'REQUEST_ID_REUSED');
  const closed = randomUUID();
  const closedResponse = await app.inject(
    appRequest('POST', `/api/v1/requests/${closed}/check`, { cookie: staff }),
  );
  expect(closedResponse.statusCode).toBe(200);
  expect(closedResponse.json()).toMatchObject({ status: 'not_done' });
  error(await put(p.id, body, staff, closed), 409, 'REQUEST_CLOSED');
  const missing = await app.inject(
    appRequest('PUT', `/api/v1/patients/${p.id}`, { cookie: staff, payload: body }),
  );
  error(missing, 400, 'VALIDATION_FAILED');
  expect(await db.patient.findUnique({ where: { id: p.id } })).toMatchObject({ version: 2 });
});
it('B8 replays the original response after another save changes rrn and phone', async () => {
  const p = await patient();
  const key = randomUUID();
  const first = await put(p.id, body, staff, key);
  expect(first.statusCode).toBe(200);
  expectPrivate(first);
  const next = await put(
    p.id,
    { ...body, version: 2, rrn: '8606061234567', phoneNumber: '010-2222-3333' },
    admin,
  );
  expect(next.statusCode).toBe(200);
  expectPrivate(next);
  const replay = await put(p.id, body, staff, key);
  expect(replay.statusCode).toBe(200);
  expect(replay.headers['idempotent-replayed']).toBe('true');
  expect(replay.json()).toEqual(first.json());
  expectPrivate(replay);
  expect(await db.patient.findUnique({ where: { id: p.id } })).toMatchObject({
    version: 3,
    phone: '+821022223333',
    rrnHead7: '8606061',
  });
});
it('B8 permits only one concurrent save with the same version', async () => {
  const p = await patient();
  await fx.q('BEGIN');
  let pending: Promise<Awaited<ReturnType<typeof put>>[]> | undefined;
  let results: Awaited<ReturnType<typeof put>>[];
  try {
    await fx.q('SELECT id FROM patients WHERE id=$1 FOR NO KEY UPDATE', [p.id]);
    pending = Promise.all([put(p.id), put(p.id, { ...body, name: '다른 수정' })]);
    await waitForBlockedSave(2);
    await fx.q('COMMIT');
    results = await pending;
  } finally {
    await fx.q('ROLLBACK');
    if (pending) await pending;
  }
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  error(
    results.find((r) => r.statusCode === 409)!,
    409,
    'VERSION_CONFLICT',
  );
});
it('B8 prevents two patients acquiring the same rrn concurrently', async () => {
  const a = await patient();
  const b = await patient();
  // 실제 DB에서 두 사전 조회가 모두 빈 결과를 읽은 뒤 저장하게 합니다.
  // 고유 제약 위반을 기존 환자 안내로 바꾸는 경로를 반드시 거칩니다.
  const original = patientRepo.findPatientByHmac;
  const lookup: {
    findPatientByHmac: (
      ...args: Parameters<typeof original>
    ) => PromiseLike<Awaited<ReturnType<typeof original>>>;
  } = patientRepo;
  let release!: () => void;
  const bothChecked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let checks = 0;
  vi.spyOn(lookup, 'findPatientByHmac').mockImplementation(async (...args) => {
    const result = await original(...args);
    if (!result && checks < 2) {
      checks += 1;
      if (checks === 2) release();
      await bothChecked;
    }
    return result;
  });
  const results = await Promise.all([
    put(a.id, { ...body, rrn: '8303031234567' }, admin),
    put(b.id, { ...body, rrn: '8303031234567' }, admin),
  ]);
  expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  expect(checks).toBe(2);
  error(
    results.find((r) => r.statusCode === 409)!,
    409,
    'DUPLICATE_VALUE',
  );
});
it('B8 rolls back patient and request when access logging fails', async () => {
  const p = await patient();
  const key = randomUUID();
  const spy = vi
    .spyOn(accessLog, 'writeAccessLog')
    .mockRejectedValueOnce(new Error('test failure'));
  try {
    error(await put(p.id, body, staff, key), 500, 'SERVER_ERROR');
  } finally {
    spy.mockRestore();
  }
  expect(await db.patient.findUnique({ where: { id: p.id } })).toMatchObject({
    version: 1,
    name: '원래 이름',
  });
  expect(await fx.saveRequest(key)).toBeUndefined();
});

// DB가 실제로 대기 중임을 확인한 뒤 락을 풉니다. 일정 시간 재우는 방식은 쓰지 않습니다.
async function waitForBlockedSave(expected = 1) {
  await vi.waitFor(
    async () => {
      await fx.q('SELECT pg_stat_clear_snapshot()');
      const r = await fx.q(
        // 두 번째 저장은 첫 번째 저장의 튜플 락 뒤에서 기다릴 수 있어 대기 연결 전체를 셉니다.
        `WITH RECURSIVE blocked(pid) AS (
          SELECT pg_backend_pid()
          UNION
          SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
          WHERE a.datname=current_database()
        ) SELECT (count(*) - 1)::int AS n FROM blocked`,
      );
      expect((r.rows[0] as { n: number }).n).toBe(expected);
    },
    { timeout: 1800, interval: 20 },
  );
}
it('B8 rechecks assignment after a handover commits while saving', async () => {
  const p = await patient();
  const c = await assignedCase(p.id);
  await fx.q('BEGIN');
  let pending: ReturnType<typeof put> | undefined;
  try {
    await fx.q('SELECT id FROM cases WHERE id=$1 FOR NO KEY UPDATE', [c.id]);
    await fx.q('UPDATE cases SET assignee_id=$2 WHERE id=$1', [c.id, adminId]);
    pending = put(p.id, { ...body, rrn: '8404041234567' });
    // inject는 then을 불러야 요청을 시작합니다.
    pending = pending.then((r) => r);
    await waitForBlockedSave();
    await fx.q('COMMIT');
    error(await pending, 403, 'RRN_ACCESS_DENIED');
    await expectDeniedRecord(p.id);
    expect(await db.patient.findUnique({ where: { id: p.id } })).toMatchObject({
      version: 1,
      name: '원래 이름',
    });
  } finally {
    await fx.q('ROLLBACK');
    if (pending) await pending;
  }
});
it.each(['suspend', 'demote'] as const)(
  'B8 rechecks the account after concurrent %s',
  async (action) => {
    const p = await patient();
    const actor = await fx.account({ role: 'admin' });
    const cookie = (await fx.session(actor.id)).cookie;
    await fx.q('BEGIN');
    let pending: ReturnType<typeof put> | undefined;
    try {
      await fx.q('SELECT id FROM staff_accounts WHERE id=$1 FOR UPDATE', [actor.id]);
      if (action === 'suspend')
        await fx.q("UPDATE staff_accounts SET status='suspended' WHERE id=$1", [actor.id]);
      else await fx.q("UPDATE staff_accounts SET role='staff' WHERE id=$1", [actor.id]);
      pending = put(p.id, { ...body, rrn: '8505051234567' }, cookie).then((r) => r);
      await waitForBlockedSave();
      await fx.q('COMMIT');
      error(
        await pending,
        action === 'suspend' ? 401 : 403,
        action === 'suspend' ? 'SESSION_ENDED' : 'RRN_ACCESS_DENIED',
      );
      expect(await db.patient.findUnique({ where: { id: p.id } })).toMatchObject({ version: 1 });
    } finally {
      await fx.q('ROLLBACK');
      if (pending) await pending;
    }
  },
);

async function expectDeniedRecord(patientId: string) {
  expect(await fx.accessLogs(staffId)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        request_code: 'B8',
        result: 'RRN_ACCESS_DENIED',
        action: 'update',
        patient_ids: [patientId],
      }),
    ]),
  );
}
it.each(['B5', 'B8'] as const)(
  '%s hashes the raw rrn with the comparison key before recording the request hash',
  async (code) => {
    const p = await patient();
    const key = randomUUID();
    const rrn = code === 'B5' ? '870707-1234567' : '880808-1234567';
    const { version, ...fields } = body;
    const id = code === 'B5' ? randomUUID() : p.id;
    if (code === 'B5') ids.push(id);
    const payload = code === 'B5' ? { ...fields, id, rrn } : { version, ...fields, rrn };
    const method = code === 'B5' ? 'POST' : 'PUT';
    const path =
      code === 'B5'
        ? '/api/v1/patients {}'
        : `/api/v1/patients/:patientId ${JSON.stringify({ patientId: id })}`;
    const response =
      code === 'B5'
        ? await app.inject(appRequest('POST', '/api/v1/patients', { cookie: admin, key, payload }))
        : await put(id, payload, admin, key);
    expect(response.statusCode).toBe(code === 'B5' ? 201 : 200);
    const stored = (await fx.saveRequest(key))?.['body_sha256'];
    const keyed = createHmac('sha256', Buffer.from(TEST_RRN_COMPARISON_KEY, 'base64'))
      .update(rrn)
      .digest('hex');
    expect(stored).not.toBe(requestHash(method, path, payload));
    expect(stored).toBe(requestHash(method, path, { ...payload, rrn: keyed }));
    const normalizedKeyed = createHmac('sha256', Buffer.from(TEST_RRN_COMPARISON_KEY, 'base64'))
      .update(rrn.replace('-', ''))
      .digest('hex');
    expect(stored).not.toBe(requestHash(method, path, { ...payload, rrn: normalizedKeyed }));
    if (code === 'B8') {
      const replay = await put(id, payload, admin, key);
      expect(replay.json()).toEqual(response.json());
      expect(replay.headers['idempotent-replayed']).toBe('true');
      error(
        await put(id, { ...payload, rrn: '880808-1234568' }, admin, key),
        409,
        'REQUEST_ID_REUSED',
      );
      error(
        await put(id, { ...payload, rrn: rrn.replace('-', '') }, admin, key),
        409,
        'REQUEST_ID_REUSED',
      );
    }
  },
);
