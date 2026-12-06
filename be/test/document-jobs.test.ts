// C15~C27 작성 작업과 문서 API. 실제 PostgreSQL에서 보관한 정의와 락 순서를 확인합니다.
import { randomBytes, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromBufferPromise } from 'yauzl';
import { inspectFormFile } from '../src/modules/forms/inspect-file.js';
import { readdir, readFile } from 'node:fs/promises';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { ChromiumPdfRenderer } from '../src/lib/chromium-pdf.js';
import { BODY_LIMITS } from '../src/config/limits.js';
import type { ObjectStorage } from '../src/lib/object-storage.js';
import type { PdfRenderer } from '../src/lib/pdf.js';
import { formatKst } from '../src/lib/save-info.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { CaseSeeds, countLockWaiters } from './helpers/cases.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appHeaders, appRequest, Fixtures, type ErrorBody, testEnv } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';

const api = '/api/v1';
const selectable = api + '/selectable-forms';
const jobs = api + '/document-jobs';
const logs = captureLogs();
const objects = new Map<string, Buffer>();
const readObject = vi.fn((key: string) => {
  const bytes = objects.get(key);
  if (!bytes) return Promise.reject(new Error('시험 저장소 오류: ' + key));
  return Promise.resolve(bytes);
});
const storage = { get: readObject, put: vi.fn(), remove: vi.fn() } satisfies ObjectStorage;

const documentObjects = new Map<string, Buffer>();
const documentIds = new Set<string>();
const releasedKeys = new Set<string>();
const documentStorage = {
  put: vi.fn(async ({ key, body }: { key: string; body: Readable }) => {
    releasedKeys.add(key);
    documentObjects.set(key, Buffer.concat((await body.toArray()) as Buffer[]));
  }),
  get: vi.fn((key: string) => {
    const content = documentObjects.get(key);
    if (!content) return Promise.reject(new Error('missing ' + key));
    return Promise.resolve(Readable.from([content]));
  }),
  remove: vi.fn((key: string) => {
    documentObjects.delete(key);
    return Promise.resolve();
  }),
};
const renderPdf = vi.fn<PdfRenderer['render']>(async (file) =>
  Buffer.concat([Buffer.from('%PDF-'), await readFile(file.path)]),
);
const documentDiskCopy = {
  put: vi.fn(async (_key: string, body: Readable) => {
    await body.toArray();
  }),
};

let app: AppInstance;
let db: PrismaClient;
let fixtures: Fixtures;
let seeds: CaseSeeds;
let employee: Awaited<ReturnType<Fixtures['account']>>;
let admin: Awaited<ReturnType<Fixtures['account']>>;
let session: Awaited<ReturnType<Fixtures['session']>>;
let adminSession: Awaited<ReturnType<Fixtures['session']>>;
let dateId: string;
let patientId: string;
let caseId: string;

function audit() {
  return {
    createdBy: admin.id,
    lastSavedBy: admin.id,
    lastSavedByName: admin.loginName,
    lastSavedAt: new Date(),
  };
}

async function seedCase(assigneeId = admin.id) {
  return db.case.create({
    data: {
      ...audit(),
      patientId,
      assigneeId,
      name: '작성 시험 사건',
      status: 'completed',
      lastChangedAt: new Date(),
      diagnoses: {
        create: [
          { position: 2, freeText: '둘째 병명' },
          { position: 1, freeText: '첫 병명' },
        ],
      },
    },
    select: { id: true },
  });
}

async function seedItem(name: string, sortOrder: number, deleted = false) {
  return db.commonItem.create({
    data: {
      ...audit(),
      name,
      sortOrder,
      kind: 'text',
      ...(deleted ? { deletedAt: new Date() } : {}),
    },
  });
}

async function seedRevision(formId: string, revisionNo: number, commonItemId?: string) {
  const now = new Date();
  const rev = await db.formRevision.create({
    data: {
      ...audit(),
      formId,
      revisionNo,
      checkPreviewAt: now,
      checkHwpAt: now,
      checkPdfAt: now,
      checkPrintAt: now,
      fields: {
        create: {
          fieldRef: 's0.p3.t0.c12.p0',
          fieldLabel: '원래 칸',
          pageNo: 1,
          sortOrder: 1,
          ...(commonItemId
            ? { mode: 'value', sourceKey: 'common', commonItemId }
            : { mode: 'manual' }),
        },
      },
    },
  });
  await db.formRevision.update({
    where: { id: rev.id },
    data: { appliedAt: now, appliedBy: admin.id },
  });
  return rev.id;
}

async function seedForm(
  name: string,
  {
    groupCode = 3,
    state = 'active',
    fileFormat = 'hwp',
    commonItemId,
  }: {
    groupCode?: number | null;
    state?: 'active' | 'setup' | 'suspended' | 'deleted';
    fileFormat?: string;
    commonItemId?: string;
  } = {},
) {
  const id = randomUUID();
  const fileKey = 'forms/test-' + id;
  const bytes = Buffer.from('시험용 파일 바이트');
  const hash = randomBytes(32);
  await db.form.create({
    data: {
      ...audit(),
      id,
      name,
      groupCode,
      editionLabel: '시험 판',
      fileFormat,
      fileKey,
      fileSize: bytes.length,
      fileSha256: hash,
      pageCount: 2,
      isSuspended: state === 'suspended',
      ...(state === 'deleted' ? { deletedAt: new Date() } : {}),
    },
  });
  objects.set(fileKey, bytes);
  const revisionId = state === 'setup' ? null : await seedRevision(id, 1, commonItemId);
  if (revisionId) await db.form.update({ where: { id }, data: { appliedRevisionId: revisionId } });
  return { id, name, revisionId, fileKey, bytes, hash };
}

async function seedJob(form: Awaited<ReturnType<typeof seedForm>>) {
  if (!form.revisionId) throw new Error('시험 양식을 적용해야 합니다.');
  return db.documentJob.create({
    data: {
      id: randomUUID(),
      caseId,
      startedAt: new Date(),
      startedBy: employee.id,
      sessionId: session.id,
      forms: { create: { formId: form.id, revisionId: form.revisionId } },
    },
  });
}

const get = (url: string, cookie = session.cookie) =>
  app.inject(appRequest('GET', url, { cookie }));
const startUrl = (id = caseId) => api + '/cases/' + id + '/document-jobs';
const lastUrl = (id = caseId) => api + '/cases/' + id + '/last-common-values';
const jobUrl = (id: string) => jobs + '/' + id;
const fileUrl = (jobId: string, formId: string) => jobUrl(jobId) + '/forms/' + formId + '/file';
const start = (body: unknown, key = randomUUID(), id = caseId, cookie = session.cookie) =>
  app.inject(appRequest('POST', startUrl(id), { cookie, key, payload: body }));
const check = (key: string) =>
  app.inject(appRequest('POST', api + '/requests/' + key + '/check', { cookie: session.cookie }));

function error(
  response: Awaited<ReturnType<typeof start>>,
  status: number,
  code: string,
  details?: object,
) {
  expect(response.statusCode).toBe(status);
  expect(response.json<ErrorBody>().error).toMatchObject({ code, ...(details ? { details } : {}) });
}

beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fixtures = new Fixtures();
  await fixtures.connect();
  await fixtures.ensureInstalled();
  employee = await fixtures.account();
  admin = await fixtures.account({ role: 'admin' });
  session = await fixtures.session(employee.id);
  adminSession = await fixtures.session(admin.id);
  app = await buildApp({
    env: testEnv('info'),
    prisma: db,
    formStorage: storage,
    documentStorage,
    documentDiskCopy,
    pdfRenderer: { render: renderPdf },
    logStream: logs.stream,
  });
  await app.ready();
});

beforeEach(async () => {
  logs.clear();
  seeds = new CaseSeeds(db, () => app);
  patientId = await seeds.patient(admin.id);
  caseId = (await seedCase()).id;
  dateId = (
    await db.commonItem.create({
      data: { ...audit(), name: '작성 날짜', sortOrder: 0, kind: 'date' },
    })
  ).id;
  await db.commonItemList.create({ data: { ...audit(), id: 1 } });
});

afterEach(async () => {
  // 이 파일은 lane 전용 시험 DB에서 직렬 실행합니다. 보호 트리거는 적용한 판의 행 DELETE를 막습니다.
  await fixtures.q('TRUNCATE form_fields, form_revisions, forms CASCADE');
  await seeds.cleanup();
  await db.commonItem.deleteMany({ where: { createdBy: admin.id } });
  await db.commonItemList.deleteMany({ where: { createdBy: admin.id } });
  objects.clear();
  await db.deletedId.deleteMany({ where: { id: { in: [...documentIds] } } });
  await db.releasedFile.deleteMany({ where: { fileKey: { in: [...releasedKeys] } } });
  documentIds.clear();
  releasedKeys.clear();
  documentObjects.clear();
  vi.clearAllMocks();
  readObject.mockClear();
});

afterAll(async () => {
  await app?.close();
  await fixtures?.cleanup();
  await db?.$disconnect();
});

describe('C15 선택 목록', () => {
  it('직원은 그룹 유무에 관계없이 적용된 양식을 그룹과 이름순으로 받는다', async () => {
    const empty = await get(selectable);
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ items: [] });
    const second = await seedForm('나 양식');
    const first = await seedForm('가 양식');
    const otherGroup = await seedForm('하 양식', { groupCode: 1 });
    const secondUngrouped = await seedForm('다 양식', { groupCode: null });
    const firstUngrouped = await seedForm('가 그룹 없는 양식', { groupCode: null });
    await seedForm('설정 전', { state: 'setup' });
    await seedForm('중지', { state: 'suspended' });
    await seedForm('삭제', { state: 'deleted' });

    const response = await get(selectable);
    expect(response.statusCode).toBe(200);
    const groupLabels = await db.formGroup.findMany({ where: { code: { in: [1, 3] } } });
    const ordered = [
      [otherGroup, 1],
      [first, 3],
      [second, 3],
      [firstUngrouped, null],
      [secondUngrouped, null],
    ] as const;
    expect(response.json()).toEqual({
      items: ordered.map(([form, code]) => {
        return {
          id: form.id,
          name: form.name,
          editionLabel: '시험 판',
          pageCount: 2,
          group:
            code === null
              ? null
              : { code, label: groupLabels.find((group) => group.code === code)!.label },
        };
      }),
    });
    expect(response.headers['cache-control']).toBe('no-store');
  });
});

describe('C16 작업 시작', () => {
  it('비담당 직원도 완료 사건에서 여러 양식과 공통 항목을 스냅샷으로 저장하고 재전송한다', async () => {
    const a = await seedForm('작업 양식 가');
    const b = await seedForm('작업 양식 나', { groupCode: null });
    const live = await seedItem('현재 항목', 1);
    await seedItem('삭제 항목', 2, true);
    const id = randomUUID();
    const key = randomUUID();
    const payload = { id, formIds: [b.id, a.id] };

    const response = await start(payload, key);
    expect(response.statusCode).toBe(201);
    expect(response.headers.location).toBe(jobUrl(id));
    const body = response.json<{ id: string; startedAt: string }>();
    expect(body).toEqual({ id, startedAt: body.startedAt });
    expect(body.startedAt).toMatch(/\+09:00$/);
    const record = await db.documentJob.findUniqueOrThrow({
      where: { id },
      include: { forms: true, items: true },
    });
    expect(record).toMatchObject({
      caseId,
      sessionId: session.id,
      startedBy: employee.id,
      items: [{ jobId: id, commonItemId: live.id, name: live.name, sortOrder: live.sortOrder }],
    });
    expect(record.forms.sort((left, right) => left.formId.localeCompare(right.formId))).toEqual(
      [a, b]
        .map((form) => ({ jobId: id, formId: form.id, revisionId: form.revisionId }))
        .sort((left, right) => left.formId.localeCompare(right.formId)),
    );
    const replay = await start(payload, key);
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.headers.location).toBe(jobUrl(id));
    expect(replay.json()).toEqual(response.json());
    expect((await fixtures.saveRequest(key))?.['result']).toEqual(response.json());
    expect(
      (await fixtures.accessLogs(employee.id)).filter(
        (entry) =>
          entry['request_code'] === 'C16' && (entry['patient_ids'] as string[]).includes(patientId),
      ),
    ).toEqual([
      expect.objectContaining({ action: 'create', result: 'ok', patient_ids: [patientId] }),
    ]);
    error(await start({ ...payload, id: randomUUID() }, key), 409, 'REQUEST_ID_REUSED');
    error(await start(payload), 409, 'DUPLICATE_VALUE', { field: 'id' });
    const checked = await check(key);
    expect(checked.statusCode).toBe(200);
    expect(checked.json()).toEqual({ status: 'done', resultStatus: 201, result: body });
    const closed = randomUUID();
    expect((await check(closed)).statusCode).toBe(200);
    error(await start({ ...payload, id: randomUUID() }, closed), 409, 'REQUEST_CLOSED');
  });

  it('빈 선택, UUID 형식 오류, 중복 UUID와 모르는 필드를 거절한다', async () => {
    const id = randomUUID();
    const formId = randomUUID();
    for (const payload of [
      { id, formIds: [] },
      { id: 'bad', formIds: [formId] },
      { id, formIds: ['bad'] },
      { id, formIds: [formId, formId] },
      { id, formIds: [formId, formId.toUpperCase()] },
      { id, formIds: [formId], extra: true },
    ]) {
      error(await start(payload), 400, 'VALIDATION_FAILED');
    }
  });

  it('없는 사건과 사용할 수 없는 양식을 구분하고 작업을 저장하지 않는다', async () => {
    const active = await seedForm('사용 가능');
    const a = await seedForm('중지 양식', { state: 'suspended' });
    const b = await seedForm('삭제 양식', { state: 'deleted' });
    const c = await seedForm('설정 중 양식', { state: 'setup' });
    const unknown = randomUUID();
    const id = randomUUID();
    const unavailable = [a.id, b.id, c.id, unknown];

    error(
      await start({ id, formIds: [unknown] }, randomUUID(), randomUUID()),
      404,
      'TARGET_DELETED',
      { target: 'case' },
    );
    error(await start({ id, formIds: [active.id, ...unavailable] }), 409, 'FORM_UNAVAILABLE', {
      formIds: unavailable,
    });
    expect(await db.documentJob.count({ where: { id } })).toBe(0);
  });

  it('모든 요청에서 로그인, 계정 중지와 업무 진입 조건을 먼저 검사한다', async () => {
    const suspended = await fixtures.session((await fixtures.account({ status: 'suspended' })).id);
    const setup = await fixtures.session((await fixtures.account({ mustChangePassword: true })).id);
    const random = randomUUID();
    for (const [method, url] of [
      ['GET', selectable],
      ['POST', startUrl()],
      ['GET', jobUrl(random)],
      ['GET', fileUrl(random, random)],
      ['GET', lastUrl()],
    ] as const) {
      const request = (cookie: string) => app.inject(appRequest(method, url, { cookie }));
      error(await request(''), 401, 'SESSION_ENDED');
      error(await request(suspended.cookie), 401, 'SESSION_ENDED', { reason: 'account_suspended' });
      error(await request(setup.cookie), 403, 'SETUP_REQUIRED', { step: 'change_password' });
    }
  });

  it('관리자가 목록을 바꾸는 중이면 기다렸다가 커밋된 전체 목록을 기억한다', async () => {
    const a = await seedItem('항목 가', 1);
    const b = await seedItem('항목 나', 2);
    const form = await seedForm('동시 변경 양식');
    const id = randomUUID();
    await fixtures.q('BEGIN');
    let pending: ReturnType<typeof start> | undefined;
    try {
      await fixtures.q('SELECT id FROM common_item_list WHERE id = 1 FOR UPDATE');
      await fixtures.q('UPDATE common_items SET name = $2, sort_order = 2 WHERE id = $1', [
        a.id,
        '변경 뒤 가',
      ]);
      await fixtures.q('UPDATE common_items SET deleted_at = now() WHERE id = $1', [b.id]);
      pending = start({ id, formIds: [form.id] });
      await expect.poll(() => countLockWaiters(fixtures)).toBeGreaterThan(0);
      await fixtures.q('COMMIT');
    } finally {
      await fixtures.q('ROLLBACK');
      if (pending) await pending;
    }
    expect((await pending).statusCode).toBe(201);
    expect(await db.documentJobItem.findMany({ where: { jobId: id } })).toEqual([
      { jobId: id, commonItemId: a.id, name: '변경 뒤 가', sortOrder: 2 },
    ]);
  });

  it('사건 확인 뒤 사건 삭제가 커밋되면 연결 제약 오류를 사건 삭제로 바꾼다', async () => {
    const form = await seedForm('삭제 경쟁 양식');
    const id = randomUUID();
    await fixtures.q('BEGIN');
    let pending: ReturnType<typeof start> | undefined;
    try {
      await fixtures.q('DELETE FROM cases WHERE id = $1', [caseId]);
      pending = start({ id, formIds: [form.id] });
      await expect.poll(() => countLockWaiters(fixtures)).toBeGreaterThan(0);
      await fixtures.q('COMMIT');
    } finally {
      await fixtures.q('ROLLBACK');
      if (pending) await pending;
    }
    error(await pending, 404, 'TARGET_DELETED', { target: 'case' });
    expect(await db.documentJob.count({ where: { id } })).toBe(0);
  });

  it('계정 중지가 먼저 커밋되면 계정 락 뒤에 다시 확인해 저장을 거절한다', async () => {
    const actor = await fixtures.account();
    const login = await fixtures.session(actor.id);
    const form = await seedForm('중지 경쟁 양식');
    const id = randomUUID();
    await fixtures.q('BEGIN');
    let pending: ReturnType<typeof start> | undefined;
    try {
      await fixtures.q('SELECT id FROM staff_accounts WHERE id = $1 FOR UPDATE', [actor.id]);
      await fixtures.q("UPDATE staff_accounts SET status = 'suspended' WHERE id = $1", [actor.id]);
      pending = start({ id, formIds: [form.id] }, randomUUID(), caseId, login.cookie);
      await expect.poll(() => countLockWaiters(fixtures)).toBeGreaterThan(0);
      await fixtures.q('COMMIT');
    } finally {
      await fixtures.q('ROLLBACK');
      if (pending) await pending;
    }
    error(await pending, 401, 'SESSION_ENDED', { reason: 'account_suspended' });
    expect(await db.documentJob.count({ where: { id } })).toBe(0);
  });
});

describe('C17 작업 값', () => {
  it('이전 판과 항목 정의를 유지하고 문서용 값, 날짜, 접속기록만 필요한 곳에 보낸다', async () => {
    const item = await seedItem('시작 항목', 1);
    const form = await seedForm('작업용 양식', { commonItemId: item.id });
    const job = await seedJob(form);
    await db.documentJobItem.create({
      data: { jobId: job.id, commonItemId: item.id, name: item.name, sortOrder: item.sortOrder },
    });
    const newer = await seedRevision(form.id, 2);
    await db.form.update({
      where: { id: form.id },
      data: { appliedRevisionId: newer, deletedAt: new Date() },
    });
    await db.commonItem.update({
      where: { id: item.id },
      data: { name: '바꾼 항목', sortOrder: 2, deletedAt: new Date() },
    });
    const patient = await db.patient.findUniqueOrThrow({ where: { id: patientId } });
    const rrn = app.patientCrypto.decrypt(patient.rrnCiphertext);
    const writeDateDefault = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(
      new Date(),
    );
    const response = await get(jobUrl(job.id));

    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({
      forms: [
        {
          formId: form.id,
          revisionId: form.revisionId,
          name: form.name,
          editionLabel: '시험 판',
          fileFormat: 'hwp',
          pageCount: 2,
          fields: [
            {
              fieldRef: 's0.p3.t0.c12.p0',
              label: '원래 칸',
              pageNo: 1,
              sortOrder: 1,
              mode: 'value',
              sourceKey: 'common',
              commonItemId: item.id,
              fixedText: null,
              defaultChecked: null,
            },
          ],
        },
      ],
      commonItems: [{ id: item.id, name: item.name, sortOrder: 1 }],
      dateItemId: dateId,
      patient: {
        name: patient.name,
        phone: patient.phone,
        phoneCountry: patient.phoneCountry,
        address: patient.address,
        occupation: patient.occupation,
        rrn,
        birthDate: '19' + rrn.slice(0, 2) + '-01-01',
        canAccessRrn: false,
      },
      case: {
        name: '작성 시험 사건',
        diagnoses: [
          { major: null, sub: null, text: '첫 병명' },
          { major: null, sub: null, text: '둘째 병명' },
        ],
      },
      writer: { authorDefault: employee.baseName, writeDateDefault },
    });
    for (const value of [
      rrn,
      patient.name,
      patient.phone,
      session.id,
      session.cookie,
      form.fileKey,
      form.hash.toString('hex'),
    ]) {
      expect(logs.text()).not.toContain(value);
    }
    const audit = (await fixtures.accessLogs(employee.id)).filter(
      (entry) =>
        entry['request_code'] === 'C17' && (entry['patient_ids'] as string[]).includes(patientId),
    );
    expect(audit).toEqual([
      expect.objectContaining({ action: 'view', result: 'ok', patient_ids: [patientId] }),
    ]);
    expect(JSON.stringify(audit)).not.toContain(rrn);
  });

  it('같은 환자의 다른 사건 담당자는 수정 권한이 있고, 산출할 수 없는 생년월일은 비운다', async () => {
    const form = await seedForm('날짜 양식');
    const job = await seedJob(form);
    await seedCase(employee.id);
    // 암호문과 길이는 올바르나 날짜가 없는 가상 시험 값입니다.
    const rrn = '0013323000000';
    await db.patient.update({
      where: { id: patientId },
      data: { rrnCiphertext: app.patientCrypto.encrypt(rrn) },
    });

    const response = await get(jobUrl(job.id));
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      patient: { rrn, canAccessRrn: true, birthDate: null },
    });
  });
});

describe('C17·C18 세션과 작업 범위', () => {
  it('없는 작업, 같은 계정의 다른 세션, 다른 사람과 사건 삭제는 JOB_ENDED이다', async () => {
    const form = await seedForm('세션 양식');
    const job = await seedJob(form);
    const second = await fixtures.session(employee.id);
    for (const cookie of [second.cookie, adminSession.cookie]) {
      error(await get(jobUrl(job.id), cookie), 409, 'JOB_ENDED');
      error(await get(fileUrl(job.id, form.id), cookie), 409, 'JOB_ENDED');
    }
    error(await get(jobUrl(randomUUID())), 409, 'JOB_ENDED');
    await db.case.delete({ where: { id: caseId } });
    error(await get(jobUrl(job.id)), 409, 'JOB_ENDED');
    error(await get(fileUrl(job.id, form.id)), 409, 'JOB_ENDED');
    expect(readObject).not.toHaveBeenCalled();
  });
});

describe('C18 작업 양식 파일', () => {
  it.each([
    ['suspended', 'hwp', 'application/x-hwp'],
    ['deleted', 'hwpx', 'application/hwp+zip'],
  ] as const)(
    '이미 시작한 작업은 %s 뒤에도 %s 파일을 받는다',
    async (state, format, contentType) => {
      const form = await seedForm('파일 양식', { fileFormat: format });
      const job = await seedJob(form);
      const other = await seedForm('선택하지 않은 양식');
      await db.form.update({
        where: { id: form.id },
        data: state === 'suspended' ? { isSuspended: true } : { deletedAt: new Date() },
      });

      const response = await get(fileUrl(job.id, form.id));
      expect(response.statusCode).toBe(200);
      expect(response.rawPayload).toEqual(form.bytes);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-type']).toBe(contentType);
      expect(response.headers['content-disposition']).toContain(
        "filename*=UTF-8''" + encodeURIComponent(form.name + '.' + format),
      );
      expect(JSON.stringify(response.headers)).not.toContain(form.fileKey);
      error(await get(fileUrl(job.id, other.id)), 400, 'VALIDATION_FAILED', {
        fields: [expect.objectContaining({ field: 'formId' })],
      });
      expect(readObject).toHaveBeenCalledTimes(1);
    },
  );

  it('저장소 오류에서 내부 파일 이름을 로그나 응답에 남기지 않는다', async () => {
    const form = await seedForm('저장소 오류 양식');
    const job = await seedJob(form);
    objects.delete(form.fileKey);
    const response = await get(fileUrl(job.id, form.id));
    error(response, 500, 'SERVER_ERROR');
    expect(response.body).not.toContain(form.fileKey);
    expect(logs.text()).not.toContain(form.fileKey);
  });
});

describe('C19 지난 공통 입력값', () => {
  it('없는 사건, 없는 세트, 다른 직원이 남긴 최신 세트를 구분한다', async () => {
    error(await get(lastUrl(randomUUID())), 404, 'TARGET_DELETED', { target: 'case' });
    const empty = await get(lastUrl());
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ items: null });
    const live = await seedItem('일반 항목', 1);
    const deleted = await seedItem('삭제 값', 2, true);
    const savedAt = new Date('2026-11-21T15:20:30Z');
    await db.caseLastCommonValue.create({
      data: {
        caseId,
        savedBy: admin.id,
        savedByName: admin.loginName,
        savedAt,
        items: {
          create: [
            { commonItemId: live.id, value: '001 가상 값' },
            { commonItemId: deleted.id, value: '지운 값' },
            { commonItemId: dateId, value: '그때 작성 날짜' },
          ],
        },
      },
    });

    const response = await get(lastUrl());
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      savedByName: admin.loginName,
      savedAt: '2026-11-22T00:20:30+09:00',
      items: [{ commonItemId: live.id, value: '001 가상 값' }],
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(logs.text()).not.toContain('001 가상 값');
  });
});

const documentsUrl = (target = caseId) => api + '/cases/' + target + '/documents';
const documentUrl = (id: string) => api + '/documents/' + id;
const hwp = Buffer.from('d0cf11e0a1b11ae100010203', 'hex');
const hwpChanged = Buffer.concat([hwp, Buffer.from([1])]);

function saveDocument(
  method: 'POST' | 'PUT',
  url: string,
  meta: object,
  file?: Buffer,
  key = randomUUID(),
  cookie = session.cookie,
) {
  if ('id' in meta && typeof meta.id === 'string') documentIds.add(meta.id);
  const boundary = 'wccm-document-test';
  const chunks: Buffer[] = [
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="meta"\r\n\r\n${JSON.stringify(meta)}\r\n`,
    ),
  ];
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="incoming.pdf"\r\nContent-Type: application/pdf\r\n\r\n`,
      ),
      file,
      Buffer.from('\r\n'),
    );
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const req = appRequest(method, url, { cookie, key });
  return app.inject({
    ...req,
    headers: { ...req.headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat(chunks),
  });
}

async function documentInput() {
  const item = await seedItem('시작 당시 항목', 1);
  const form = await seedForm('문서 양식');
  const job = await seedJob(form);
  await db.documentJobItem.create({
    data: { jobId: job.id, commonItemId: item.id, name: item.name, sortOrder: 1 },
  });
  return {
    item,
    form,
    job,
    meta: {
      id: randomUUID(),
      formId: form.id,
      jobId: job.id,
      name: ' 첫 문서 ',
      authorValue: '기존 작성자',
      writeDate: '2026-11-21',
      commonValues: [{ commonItemId: item.id, value: '처음 값' }],
    },
  };
}

function updateMeta(meta: Awaited<ReturnType<typeof documentInput>>['meta'], version = 1) {
  return {
    version,
    name: meta.name,
    authorValue: meta.authorValue,
    writeDate: meta.writeDate,
    commonValues: meta.commonValues,
  };
}

async function seedWrittenDocument(
  input: Awaited<ReturnType<typeof documentInput>>,
  createdAt = new Date('2026-11-20T16:01:02Z'),
) {
  const { item, form, job, meta } = input;
  documentIds.add(meta.id);
  releasedKeys.add('documents/test-' + meta.id);
  if (!form.revisionId) throw new Error('시험 양식을 적용해야 합니다.');
  return db.document.create({
    data: {
      ...audit(),
      id: meta.id,
      caseId,
      formId: form.id,
      formRevisionId: form.revisionId,
      createdJobId: job.id,
      name: meta.name.trim(),
      authorValue: meta.authorValue,
      writeDate: new Date(meta.writeDate),
      createdAt,
      fileFormat: 'hwpx',
      fileSize: 123,
      fileKey: 'documents/test-' + meta.id,
      fileSha256: randomBytes(32),
      commonValues: {
        create: { commonItemId: item.id, itemName: item.name, sortOrder: 1, value: '보관 값' },
      },
    },
  });
}

describe('C20~C23 작성 문서 조회', () => {
  it('C20은 최초 저장순으로 문서를 나열하며 삭제한 양식의 이름도 보여 준다', async () => {
    expect((await get(documentsUrl())).json()).toEqual({ items: [] });
    const input = await documentInput();
    const first = await seedWrittenDocument(input);
    const second = await seedWrittenDocument(
      { ...input, meta: { ...input.meta, id: randomUUID(), name: '둘째' } },
      new Date('2026-11-21T16:01:02Z'),
    );
    await db.form.update({ where: { id: input.form.id }, data: { deletedAt: new Date() } });
    const result = await get(documentsUrl());
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({
      items: [
        {
          id: second.id,
          name: '둘째',
          form: { id: input.form.id, name: input.form.name, editionLabel: '시험 판' },
          createdDate: '2026-11-22',
        },
        {
          id: first.id,
          name: '첫 문서',
          form: { id: input.form.id, name: input.form.name, editionLabel: '시험 판' },
          createdDate: '2026-11-21',
        },
      ],
    });
    error(await get(documentsUrl(randomUUID())), 404, 'TARGET_DELETED', { target: 'case' });
  });

  it('C21과 C23은 현재 버전과 보관한 판을 쓰고 원본 환자와 사건은 최신으로 읽는다', async () => {
    const input = await documentInput();
    const row = await seedWrittenDocument(input);
    const newer = await seedRevision(input.form.id, 2);
    await db.form.update({
      where: { id: input.form.id },
      data: { appliedRevisionId: newer, deletedAt: new Date() },
    });
    await db.commonItem.update({
      where: { id: input.item.id },
      data: { name: '바뀐 이름', deletedAt: new Date() },
    });
    const patient = await db.patient.update({
      where: { id: patientId },
      data: { name: '지금 환자 이름' },
    });
    await db.case.update({ where: { id: caseId }, data: { name: '지금 사건 이름' } });
    const detail = await get(documentUrl(row.id));
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      id: row.id,
      caseId,
      name: '첫 문서',
      fileFormat: 'hwpx',
      fileSize: 123,
      revisionId: row.formRevisionId,
      version: 1,
      createdDate: '2026-11-21',
    });
    const response = await get(documentUrl(row.id) + '/edit-values');
    expect(response.statusCode).toBe(200);
    const rrn = app.patientCrypto.decrypt(patient.rrnCiphertext);
    expect(response.json()).toMatchObject({
      document: detail.json<unknown>(),
      fields: [{ fieldRef: 's0.p3.t0.c12.p0' }],
      writer: { authorValue: '기존 작성자', writeDate: input.meta.writeDate },
      commonValues: [
        {
          commonItemId: input.item.id,
          name: input.item.name,
          sortOrder: 1,
          value: '보관 값',
          deleted: true,
        },
      ],
      patient: { name: '지금 환자 이름', rrn, canAccessRrn: false },
      case: { name: '지금 사건 이름' },
    });
    for (const url of [documentUrl(row.id), documentUrl(row.id) + '/edit-values']) {
      const body = await get(url);
      expect(body.body).not.toContain(row.fileKey);
      expect(body.body).not.toContain('fileSha256');
      expect(body.body).not.toContain(session.id);
    }
    expect(detail.body).not.toContain(rrn);
    expect(logs.text()).not.toContain(rrn);
    error(await get(documentUrl(randomUUID())), 404, 'TARGET_DELETED', { target: 'document' });
    error(await get(documentUrl(randomUUID()) + '/edit-values'), 404, 'TARGET_DELETED', {
      target: 'document',
    });
  });
});

describe('C24~C26 작성 문서 저장과 삭제', () => {
  it('C24는 비담당 직원도 완료 사건에 저장하고 작업의 판과 시작 당시 정의를 남긴다', async () => {
    const { item, form, meta } = await documentInput();
    await db.commonItem.update({ where: { id: item.id }, data: { name: '다른 이름' } });
    const key = randomUUID();
    const response = await saveDocument('POST', documentsUrl(), meta, hwp, key);
    expect(response.statusCode).toBe(201);
    expect(response.headers.location).toBe(documentUrl(meta.id));
    const created = response.json<{ id: string; version: number; createdDate: string }>();
    expect(created).toMatchObject({ id: meta.id, version: 1 });
    expect(created.createdDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const written = await db.document.findUniqueOrThrow({
      where: { id: meta.id },
      include: { commonValues: true },
    });
    expect(written).toMatchObject({
      name: '첫 문서',
      formRevisionId: form.revisionId,
      fileFormat: 'hwp',
      commonValues: [{ commonItemId: item.id, itemName: item.name, value: '처음 값' }],
    });
    expect((await get(lastUrl())).json()).toMatchObject({ items: meta.commonValues });
    const replay = await saveDocument('POST', documentsUrl(), meta, hwp, key);
    expect(replay.statusCode).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toBe(response.body);
    expect(replay.headers.location).toBe(response.headers.location);
    error(
      await saveDocument('POST', documentsUrl(), meta, hwpChanged, key),
      409,
      'REQUEST_ID_REUSED',
    );
    expect((await check(key)).body).not.toContain(written.fileKey);
  });

  it('C24는 세션, 공통값 전체 집합, 문서 이름·번호 중복과 파일 형식을 검사한다', async () => {
    const input = await documentInput();
    const { meta } = input;
    const otherSession = await fixtures.session(employee.id);
    error(
      await saveDocument('POST', documentsUrl(), meta, hwp, randomUUID(), otherSession.cookie),
      409,
      'JOB_ENDED',
    );
    error(
      await saveDocument('POST', documentsUrl(), { ...meta, commonValues: [] }, hwp),
      400,
      'VALIDATION_FAILED',
    );
    error(
      await saveDocument('POST', documentsUrl(), { ...meta, extra: true }, hwp),
      400,
      'VALIDATION_FAILED',
    );
    error(
      await saveDocument('POST', documentsUrl(), { ...meta, writeDate: '2026-02-30' }, hwp),
      400,
      'VALIDATION_FAILED',
    );
    error(
      await saveDocument('POST', documentsUrl(), meta, Buffer.from('%PDF-1.5')),
      415,
      'FILE_UNSUPPORTED',
      { reason: 'pdf' },
    );
    const stored = await seedWrittenDocument({ ...input, meta: { ...meta, name: 'Name' } });
    error(
      await saveDocument(
        'POST',
        documentsUrl(),
        { ...meta, id: randomUUID(), name: ' nAME ' },
        hwp,
      ),
      409,
      'DUPLICATE_VALUE',
      { field: 'name' },
    );
    error(
      await saveDocument('POST', documentsUrl(), { ...meta, id: stored.id }, hwp),
      409,
      'DUPLICATE_VALUE',
      { field: 'id' },
    );
  });

  it('C25는 이름과 파일을 함께 바꾸고 작업 안에서만 지난 값을 갱신한다', async () => {
    const { meta, item } = await documentInput();
    expect((await saveDocument('POST', documentsUrl(), meta, hwp)).statusCode).toBe(201);
    const original = await db.document.findUniqueOrThrow({ where: { id: meta.id } });
    const rename = {
      ...updateMeta(meta),
      jobId: meta.jobId,
      name: '바뀐 문서',
      commonValues: [{ commonItemId: item.id, value: '작업 속 새 값' }],
    };
    const url = documentUrl(meta.id);
    const response = await saveDocument('PUT', url, rename, hwpChanged);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: meta.id, version: 2 });
    const saved = await db.document.findUniqueOrThrow({ where: { id: meta.id } });
    expect(saved.name).toBe(rename.name);
    expect(saved.fileKey).not.toBe(original.fileKey);
    expect(saved.fileSize).toBe(hwpChanged.length);
    expect(
      await db.releasedFile.findUnique({ where: { fileKey: original.fileKey } }),
    ).not.toBeNull();
    expect((await get(lastUrl())).json()).toMatchObject({ items: rename.commonValues });
    const unchanged = await saveDocument('PUT', url, { ...rename, version: 2 }, hwpChanged);
    expect(unchanged.statusCode).toBe(200);
    expect(unchanged.json()).toMatchObject({ unchanged: true, version: 2 });
    expect(await db.document.findUniqueOrThrow({ where: { id: meta.id } })).toEqual(saved);
    const conflict = await saveDocument('PUT', url, rename, hwpChanged);
    error(conflict, 409, 'VERSION_CONFLICT', { latestVersion: 2 });
    expect(conflict.body).not.toContain(saved.fileKey);
    const reopened = await saveDocument('PUT', url, {
      ...updateMeta(meta, 2),
      name: '다시 연 문서',
    });
    expect(reopened.statusCode).toBe(200);
    expect((await db.document.findUniqueOrThrow({ where: { id: meta.id } })).fileKey).toBe(
      saved.fileKey,
    );
    expect((await get(lastUrl())).json()).toMatchObject({ items: rename.commonValues });
  });

  it('C26은 다른 직원의 문서를 목록에서 지우고 지운 ID와 이전 파일을 남긴다', async () => {
    const input = await documentInput();
    const original = await seedWrittenDocument(input);
    const before = await db.case.findUniqueOrThrow({ where: { id: caseId } });
    const key = randomUUID();
    const remove = (requestId: string) =>
      app.inject(
        appRequest('DELETE', documentUrl(original.id), { cookie: session.cookie, key: requestId }),
      );
    expect((await remove(key)).statusCode).toBe(204);
    const replay = await remove(key);
    expect(replay.statusCode).toBe(204);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    error(await remove(randomUUID()), 404, 'TARGET_DELETED', { target: 'document' });
    error(await get(documentUrl(original.id)), 404, 'TARGET_DELETED', { target: 'document' });
    expect((await get(documentsUrl())).json()).toEqual({ items: [] });
    expect(await db.documentCommonValue.count({ where: { documentId: original.id } })).toBe(0);
    expect(await db.deletedId.findUnique({ where: { id: original.id } })).not.toBeNull();
    expect(
      await db.releasedFile.findUnique({ where: { fileKey: original.fileKey } }),
    ).not.toBeNull();
    expect(await db.case.findUniqueOrThrow({ where: { id: caseId } })).toEqual(before);
    error(await saveDocument('POST', documentsUrl(), input.meta, hwp), 404, 'TARGET_DELETED', {
      target: 'document',
    });
    error(
      await saveDocument('PUT', documentUrl(original.id), updateMeta(input.meta), hwp),
      404,
      'TARGET_DELETED',
      { target: 'document' },
    );
  });
});

describe('작성 문서 업로드와 실제 DB 경합', () => {
  it('R8은 처음 결과부터 확인하고 재전송과 닫힌 번호에서 객체를 올리지 않는다', async () => {
    const { meta } = await documentInput();
    const key = randomUUID();
    expect((await saveDocument('POST', documentsUrl(), meta, hwp, key)).statusCode).toBe(201);
    expect((await saveDocument('POST', documentsUrl(), meta, hwp, key)).statusCode).toBe(201);
    error(
      await saveDocument('POST', documentsUrl(), meta, hwpChanged, key),
      409,
      'REQUEST_ID_REUSED',
    );
    error(
      await saveDocument('POST', documentsUrl(), meta, hwp, key, adminSession.cookie),
      409,
      'REQUEST_ID_REUSED',
    );
    const closed = randomUUID();
    await check(closed);
    error(
      await saveDocument('POST', documentsUrl(), meta, undefined, closed),
      409,
      'REQUEST_CLOSED',
    );
    expect(documentStorage.put).toHaveBeenCalledTimes(1);
    expect(documentDiskCopy.put).toHaveBeenCalledTimes(1);
  });

  it('객체 올리기와 트랜잭션 실패는 새 파일을 지우고 사본 실패는 커밋 응답을 유지한다', async () => {
    const { meta } = await documentInput();
    documentStorage.put.mockRejectedValueOnce(new Error('저장소 민감 오류'));
    const failed = await saveDocument('POST', documentsUrl(), meta, hwp);
    error(failed, 503, 'SERVER_BUSY');
    expect(failed.headers['retry-after']).toBeDefined();
    expect(documentStorage.remove).toHaveBeenCalledTimes(1);
    const key = randomUUID();
    error(
      await saveDocument('POST', documentsUrl(), { ...meta, jobId: randomUUID() }, hwp, key),
      409,
      'JOB_ENDED',
    );
    expect(documentObjects.size).toBe(0);
    expect(await db.saveRequest.findUnique({ where: { requestId: key } })).toBeNull();
    documentDiskCopy.put.mockRejectedValueOnce(new Error('사본 민감 오류'));
    const success = await saveDocument('POST', documentsUrl(), meta, hwp, key);
    expect(success.statusCode).toBe(201);
    expect(documentObjects.size).toBe(1);
    const [fileKey] = documentObjects.keys();
    expect(success.body).not.toContain(fileKey!);
    expect(logs.text()).not.toContain(fileKey!);
    expect(logs.text()).not.toContain('민감 오류');
  });

  it('BR-TE-12 공통 항목 삭제와 저장은 교착하지 않고 지운 값을 지난 값으로 되살리지 않는다', async () => {
    const { meta, item } = await documentInput();
    await db.caseLastCommonValue.create({
      data: {
        caseId,
        jobId: meta.jobId,
        savedBy: admin.id,
        savedByName: admin.loginName,
        savedAt: new Date(),
        items: { create: { commonItemId: item.id, value: '지난 값' } },
      },
    });
    await fixtures.q('BEGIN');
    let saving: ReturnType<typeof saveDocument> | undefined;
    let deleting: PromiseLike<Awaited<ReturnType<typeof saveDocument>>> | undefined;
    try {
      await fixtures.q(
        'SELECT case_id FROM case_last_common_value_items WHERE case_id = $1 FOR UPDATE',
        [caseId],
      );
      deleting = app
        .inject(
          appRequest('DELETE', api + '/common-items/' + item.id, {
            cookie: adminSession.cookie,
            key: randomUUID(),
          }),
        )
        .then((result) => result);
      await expect.poll(() => countLockWaiters(fixtures)).toBeGreaterThan(0);
      saving = saveDocument('POST', documentsUrl(), meta, hwp).then((result) => result);
      await expect.poll(() => countLockWaiters(fixtures)).toBeGreaterThan(1);
      // 저장이 공통 항목에서 기다리는 동안 사건은 잠겨 있지 않습니다.
      await fixtures.q('SELECT id FROM cases WHERE id = $1 FOR NO KEY UPDATE NOWAIT', [caseId]);
      await fixtures.q('COMMIT');
    } finally {
      await fixtures.q('ROLLBACK');
      if (deleting) await deleting;
      if (saving) await saving;
    }
    expect((await deleting)?.statusCode).toBe(200);
    expect((await saving)?.statusCode).toBe(201);
    expect((await get(lastUrl())).json()).toMatchObject({ items: [] });
    expect(
      await db.documentCommonValue.count({ where: { documentId: meta.id, commonItemId: item.id } }),
    ).toBe(1);
  });
});

describe('작성 문서 입력 경계와 경합', () => {
  it('필수 값 누락, 탭 문서명, 모르는 필드와 겹친 공통 번호는 파일을 보내기 전에 거절한다', async () => {
    const { meta } = await documentInput();
    error(
      await saveDocument('POST', documentsUrl(), { ...meta, jobId: undefined }, hwp),
      400,
      'VALIDATION_FAILED',
      { fields: [{ field: 'jobId', reason: 'required' }] },
    );
    error(
      await saveDocument('POST', documentsUrl(), { ...meta, name: '이름\t중간' }, hwp),
      400,
      'VALIDATION_FAILED',
      { fields: [{ field: 'name', reason: 'invalid_char' }] },
    );
    error(
      await saveDocument('POST', documentsUrl(), { ...meta, extra: 1 }, hwp),
      400,
      'VALIDATION_FAILED',
      { fields: [{ field: 'extra', reason: 'unknown_field' }] },
    );
    error(
      await saveDocument(
        'POST',
        documentsUrl(),
        { ...meta, commonValues: [...meta.commonValues, ...meta.commonValues] },
        hwp,
      ),
      400,
      'VALIDATION_FAILED',
      { fields: [{ field: 'commonValues', reason: 'item_duplicate' }] },
    );
    expect(documentStorage.put).not.toHaveBeenCalled();
  });

  it('HWPX mimetype으로 파일을 가르고 잘못된 ZIP과 30MB 초과의 업로드를 정리한다', async () => {
    const { meta } = await documentInput();
    const formDir = new URL('../../docs/forms/01-tax/', import.meta.url);
    const filename = (await readdir(formDir)).find((file) => file.endsWith('.hwpx'));
    if (!filename) throw new Error('시험용 빈 HWPX가 없습니다.');
    const hwpx = await readFile(new URL(encodeURIComponent(filename), formDir));
    const invalidZip = Buffer.from(hwpx);
    const mimeAt = hwpx.indexOf('application/hwp+zip', 4);
    if (mimeAt < 0) throw new Error('시험용 HWPX의 mimetype을 찾지 못했습니다.');
    invalidZip[mimeAt] = 0x78;
    error(await saveDocument('POST', documentsUrl(), meta, invalidZip), 415, 'FILE_UNSUPPORTED', {
      reason: 'format',
    });
    expect(documentStorage.remove).toHaveBeenCalledTimes(1);
    const tooBig = Buffer.alloc(BODY_LIMITS.documentFileBytes + 1);
    hwp.copy(tooBig);
    error(await saveDocument('POST', documentsUrl(), meta, tooBig), 413, 'FILE_TOO_LARGE', {
      maxBytes: BODY_LIMITS.documentFileBytes,
    });
    expect(documentStorage.remove).toHaveBeenCalledTimes(2);
    expect(documentObjects.size).toBe(0);
    expect((await saveDocument('POST', documentsUrl(), meta, hwpx)).statusCode).toBe(201);
    const row = await db.document.findUniqueOrThrow({ where: { id: meta.id } });
    expect(row.fileFormat).toBe('hwpx');
    expect(documentObjects.get(row.fileKey)).toEqual(hwpx);
  }, 15_000);

  it('문서 라우트는 로그인, 계정 상태와 업무 진입 단계를 본문 전에 확인한다', async () => {
    const { meta } = await documentInput();
    const stopped = await fixtures.session((await fixtures.account({ status: 'suspended' })).id);
    const setup = await fixtures.session((await fixtures.account({ mustChangePassword: true })).id);
    const endpoints = [
      ['GET', documentsUrl()],
      ['GET', documentUrl(meta.id)],
      ['GET', documentUrl(meta.id) + '/edit-values'],
      ['POST', documentsUrl()],
      ['PUT', documentUrl(meta.id)],
      ['DELETE', documentUrl(meta.id)],
    ] as const;
    for (const [method, url] of endpoints) {
      const request = (cookie?: string) =>
        app.inject(appRequest(method, url, { ...(cookie && { cookie }), key: randomUUID() }));
      error(await request(), 401, 'SESSION_ENDED');
      error(await request(stopped.cookie), 401, 'SESSION_ENDED', { reason: 'account_suspended' });
      error(await request(setup.cookie), 403, 'SETUP_REQUIRED', { step: 'change_password' });
    }
    expect(documentStorage.put).not.toHaveBeenCalled();
  });

  it('C25는 같은 버전으로 들어온 저장 한 건만 반영한다', async () => {
    const input = await documentInput();
    const doc = await seedWrittenDocument(input);
    const url = documentUrl(doc.id);
    const [a, b] = await Promise.all([
      saveDocument('PUT', url, { ...updateMeta(input.meta), name: '동시 저장 가' }),
      saveDocument('PUT', url, { ...updateMeta(input.meta), name: '동시 저장 나' }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    error(a.statusCode === 409 ? a : b, 409, 'VERSION_CONFLICT', { latestVersion: 2 });
    expect((await db.document.findUniqueOrThrow({ where: { id: doc.id } })).version).toBe(2);
  });

  it('C26은 사건이 먼저 삭제되는 동안에는 사건 삭제로 답한다', async () => {
    const doc = await seedWrittenDocument(await documentInput());
    await fixtures.q('BEGIN');
    let pending: Promise<Awaited<ReturnType<typeof saveDocument>>> | undefined;
    try {
      await fixtures.q('DELETE FROM cases WHERE id = $1', [caseId]);
      pending = app
        .inject(
          appRequest('DELETE', documentUrl(doc.id), { cookie: session.cookie, key: randomUUID() }),
        )
        .then((result) => result);
      await expect.poll(() => countLockWaiters(fixtures)).toBeGreaterThan(0);
      await fixtures.q('COMMIT');
    } finally {
      await fixtures.q('ROLLBACK');
      if (pending) await pending;
    }
    error(await pending, 404, 'TARGET_DELETED', { target: 'case' });
  });

  it('R8은 두 업로드가 한 요청 번호로 만나면 재전송의 객체만 지운다', async () => {
    const { meta } = await documentInput();
    const key = randomUUID();
    const originalPut = documentStorage.put.getMockImplementation()!;
    let release!: () => void;
    const bothArrived = new Promise<void>((resolve) => {
      release = resolve;
    });
    let arrived = 0;
    const gate = async (object: Parameters<typeof originalPut>[0]) => {
      if (++arrived === 2) release();
      await bothArrived;
      await originalPut(object);
    };
    documentStorage.put.mockImplementationOnce(gate).mockImplementationOnce(gate);
    const [a, b] = await Promise.all([
      saveDocument('POST', documentsUrl(), meta, hwp, key),
      saveDocument('POST', documentsUrl(), meta, hwp, key),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([201, 201]);
    expect(
      [a, b].filter((result) => result.headers['idempotent-replayed'] === 'true'),
    ).toHaveLength(1);
    expect(documentStorage.remove).toHaveBeenCalledTimes(1);
    expect(documentObjects.size).toBe(1);
    const row = await db.document.findUniqueOrThrow({ where: { id: meta.id } });
    expect(documentObjects.has(row.fileKey)).toBe(true);
    expect(documentDiskCopy.put).toHaveBeenCalledTimes(1);
  });
});

const exportUrl = api + '/documents/export';
const storedFileUrl = (id: string) => api + '/documents/' + id + '/file';
const getVersion = (doc: { id: string; version: number }) => ({
  id: doc.id,
  version: doc.version,
});

function downloadName(header: string | string[] | undefined): string {
  expect(header).toMatch(/^attachment; filename\*=UTF-8''/);
  return decodeURIComponent(String(header).split("''")[1]!);
}

async function storedDocuments(names: string[], contents?: Buffer[]) {
  const input = await documentInput();
  const rows = [];
  for (const [index, name] of names.entries()) {
    const bytes = contents?.[index] ?? Buffer.from('저장한 원본 ' + index);
    const row = await seedWrittenDocument({
      ...input,
      meta: { ...input.meta, id: randomUUID(), name },
    });
    documentObjects.set(row.fileKey, bytes);
    rows.push(
      await db.document.update({
        where: { id: row.id },
        data: { fileSize: bytes.length },
      }),
    );
  }
  return rows;
}

async function blankForm(group: string, format: 'hwp' | 'hwpx') {
  const folder = fileURLToPath(new URL('../../docs/forms/' + group + '/', import.meta.url));
  const name = (await readdir(folder)).find((file) => file.endsWith('.' + format));
  if (!name) throw new Error('시험용 빈 양식이 없습니다.');
  const path = join(folder, name);
  return { path, bytes: await readFile(path) };
}

async function storedPdfDocuments(names: string[]) {
  const { bytes } = await blankForm('01-tax', 'hwpx');
  return storedDocuments(
    names,
    names.map(() => bytes),
  );
}

const exportRequest = (docs: { id: string; version: number }[], options = {}) =>
  appRequest('POST', exportUrl, {
    cookie: session.cookie,
    payload: { caseId, format: 'original', documents: docs.map(getVersion), ...options },
  });

async function zipContents(bytes: Buffer) {
  const archive = await fromBufferPromise(bytes, { lazyEntries: true });
  const files = new Map<string, Buffer>();
  try {
    for await (const entry of archive.eachEntry()) {
      const stream = await archive.openReadStreamPromise(entry);
      files.set(entry.fileName, Buffer.concat((await stream.toArray()) as Buffer[]));
    }
    return files;
  } finally {
    archive.close();
  }
}

const downloadTemps = async () =>
  (await readdir(tmpdir())).filter((name) => name.startsWith('wccm-document-download-')).sort();

describe('C22 저장 문서 파일', () => {
  it('업무에 들어간 비담당 직원이 저장한 원본을 열고 안전한 이름으로 받는다', async () => {
    const [doc] = await storedDocuments(['CON.txt...']);
    const url = storedFileUrl(doc!.id) + '?version=' + doc!.version;
    const opened = await get(url);
    expect(opened.statusCode).toBe(200);
    expect(opened.headers).toMatchObject({
      'content-type': 'application/hwp+zip',
      'x-wccm-version': String(doc!.version),
      'cache-control': 'no-store',
    });
    expect(opened.headers['content-disposition']).toBeUndefined();
    expect(opened.rawPayload).toEqual(documentObjects.get(doc!.fileKey));

    const saved = await get(url + '&download=true');
    expect(saved.statusCode).toBe(200);
    expect(downloadName(saved.headers['content-disposition'])).toBe('_CON.txt.hwpx');
    expect((await db.document.findUniqueOrThrow({ where: { id: doc!.id } })).name).toBe(
      'CON.txt...',
    );
    const records = await db.accessLog.findMany({
      where: { requestCode: 'C22', documentId: doc!.id },
      orderBy: { id: 'asc' },
    });
    expect(
      records.map(({ action, caseId, patientIds, result }) => ({
        action,
        caseId,
        patientIds,
        result,
      })),
    ).toEqual([
      { action: 'view', caseId, patientIds: [patientId], result: 'ok' },
      { action: 'download', caseId, patientIds: [patientId], result: 'ok' },
    ]);
  });

  it('잘못된 입력, 삭제, 저장 버전 충돌에는 파일을 읽지 않는다', async () => {
    const [doc] = await storedDocuments(['문서']);
    const url = storedFileUrl(doc!.id);
    error(await get(url), 400, 'VALIDATION_FAILED');
    error(await get(url + '?version=1&format=zip'), 400, 'VALIDATION_FAILED');
    error(await get(url + '?version=1&extra=true'), 400, 'VALIDATION_FAILED');
    error(await get(url + '?version=2'), 409, 'VERSION_CONFLICT', {
      latestVersion: doc!.version,
      savedByName: doc!.lastSavedByName,
      savedAt: formatKst(doc!.lastSavedAt),
    });
    await db.document.delete({ where: { id: doc!.id } });
    error(await get(url + '?version=1'), 404, 'TARGET_DELETED', { target: 'document' });
    expect(documentStorage.get).not.toHaveBeenCalled();
  });

  it('PDF 변환 성공과 실패에서 임시 원본을 지우고 실패 이유를 돌려준다', async () => {
    const [doc] = await storedPdfDocuments(['한/글:출력.']);
    const baseline = await downloadTemps();
    const request = storedFileUrl(doc!.id) + '?version=1&format=pdf&download=true';
    const result = await get(request);
    expect(result.statusCode).toBe(200);
    expect(result.headers['content-type']).toBe('application/pdf');
    expect(result.headers['x-wccm-version']).toBe('1');
    expect(downloadName(result.headers['content-disposition'])).toBe('한_글_출력.pdf');
    expect(result.rawPayload).toEqual(
      Buffer.concat([Buffer.from('%PDF-'), documentObjects.get(doc!.fileKey)!]),
    );
    const path = renderPdf.mock.calls[0]![0].path;
    await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });

    renderPdf.mockRejectedValueOnce(new Error('비공개 ' + doc!.fileKey));
    error(await get(request), 500, 'CONVERT_FAILED', {
      failures: [{ documentId: doc!.id, reason: 'render', retryable: false }],
    });
    expect(await downloadTemps()).toEqual(baseline);
    expect(logs.text()).not.toContain(doc!.fileKey);
  });

  it('저장소가 파일을 열지 못하면 내부 키 없이 재시도 응답을 보낸다', async () => {
    const [doc] = await storedDocuments(['문서']);
    documentObjects.delete(doc!.fileKey);
    const result = await get(storedFileUrl(doc!.id) + '?version=1');
    error(result, 503, 'SERVER_BUSY');
    expect(result.headers['retry-after']).toBeDefined();
    expect(result.body).not.toContain(doc!.fileKey);
  });
});

describe('C27 저장 문서 ZIP', () => {
  it('입력, 삭제, 충돌 순서로 검사하며 allowPartial이 파일 검사에만 적용된다', async () => {
    const [doc, otherDoc, second] = await storedDocuments([
      '첫 문서',
      '다른 사건 문서',
      '같은 사건 문서',
    ]);
    const another = await seedCase();
    await db.document.update({ where: { id: otherDoc!.id }, data: { caseId: another.id } });
    const stale = { id: doc!.id, version: doc!.version + 1 };
    const gone = { id: randomUUID(), version: 1 };
    error(await app.inject(exportRequest([stale, stale])), 400, 'VALIDATION_FAILED');
    error(await app.inject(exportRequest([stale, doc!])), 400, 'VALIDATION_FAILED');
    error(await app.inject(exportRequest([stale])), 400, 'VALIDATION_FAILED');
    error(
      await app.inject(exportRequest([stale, gone], { extra: true })),
      400,
      'VALIDATION_FAILED',
    );
    error(
      await app.inject(
        exportRequest(Array.from({ length: 51 }, () => ({ id: randomUUID(), version: 1 }))),
      ),
      400,
      'VALIDATION_FAILED',
    );
    error(await app.inject(exportRequest([stale, gone, otherDoc!])), 400, 'VALIDATION_FAILED');
    error(
      await app.inject(exportRequest([stale, gone], { allowPartial: true })),
      404,
      'TARGET_DELETED',
      {
        target: 'document',
        documentIds: [gone.id],
      },
    );
    error(
      await app.inject(exportRequest([stale, { id: second!.id, version: 2 }])),
      409,
      'VERSION_CONFLICT',
      {
        conflicts: [doc!, second!].map((row) => ({
          documentId: row.id,
          latestVersion: row.version,
          savedByName: row.lastSavedByName,
          savedAt: formatKst(row.lastSavedAt),
        })),
      },
    );
    expect(documentStorage.get).not.toHaveBeenCalled();
  });

  it('원본을 각각 담고 Windows에서 겹치는 이름을 ZIP에서만 바꾼다', async () => {
    const baseline = await downloadTemps();
    const docs = await storedDocuments(['신청/서', '신청:서', '신청_서 (2)']);
    const result = await app.inject(exportRequest(docs));
    expect(result.statusCode).toBe(200);
    expect(result.headers).toMatchObject({
      'content-type': 'application/zip',
      'content-length': String(result.rawPayload.length),
      'cache-control': 'no-store',
    });
    expect(result.headers['x-wccm-export-excluded']).toBeUndefined();
    expect(downloadName(result.headers['content-disposition'])).toMatch(
      /^작성 시험 사건_\d{4}-\d{2}-\d{2}\.zip$/,
    );
    const files = await zipContents(result.rawPayload);
    expect([...files.keys()]).toEqual(['신청_서.hwpx', '신청_서 (2).hwpx', '신청_서 (2) (2).hwpx']);
    expect([...files.values()]).toEqual(docs.map(({ fileKey }) => documentObjects.get(fileKey)));
    await expect.poll(downloadTemps).toEqual(baseline);
    expect(
      await db.accessLog.findFirst({
        where: { requestCode: 'C27', caseId },
        select: { action: true, result: true, patientIds: true },
      }),
    ).toEqual({ action: 'download', result: 'ok', patientIds: [patientId] });
  });

  it('부분 실패를 알리고 다시 변환해 성공한 PDF를 묶으며 빈 ZIP은 막는다', async () => {
    const docs = await storedPdfDocuments(['첫째', '둘째']);
    const baseline = await downloadTemps();
    const fail = () => new Error('비공개');
    const request = (allowPartial: boolean) =>
      app.inject(exportRequest(docs, { format: 'pdf', allowPartial }));
    renderPdf.mockRejectedValueOnce(fail());
    error(await request(false), 500, 'CONVERT_FAILED', {
      failures: [{ documentId: docs[0]!.id, reason: 'render', retryable: false }],
    });
    expect(await downloadTemps()).toEqual(baseline);

    renderPdf.mockImplementationOnce(async (file) => Buffer.from(await readFile(file.path)));
    renderPdf.mockRejectedValueOnce(fail());
    const partial = await request(true);
    expect(partial.statusCode).toBe(200);
    expect(partial.headers['x-wccm-export-excluded']).toBe(docs[1]!.id);
    expect([...(await zipContents(partial.rawPayload))]).toEqual([
      ['첫째.pdf', documentObjects.get(docs[0]!.fileKey)],
    ]);

    await expect.poll(downloadTemps).toEqual(baseline);
    renderPdf.mockRejectedValueOnce(fail()).mockRejectedValueOnce(fail());
    error(await request(true), 500, 'CONVERT_FAILED', {
      failures: docs.map(({ id }) => ({ documentId: id, reason: 'render', retryable: false })),
    });
    expect(await downloadTemps()).toEqual(baseline);
  });

  it('저장소에서 읽다 실패하면 성공 응답을 보내기 전에 ZIP을 지운다', async () => {
    const docs = await storedDocuments(['첫째', '둘째']);
    const baseline = await downloadTemps();
    const broken = Readable.from(
      (async function* () {
        yield Buffer.from('중간까지 읽은 시험 자료');
        await new Promise<void>((resolve) => setImmediate(resolve));
        throw new Error('비공개 ' + docs[0]!.fileKey);
      })(),
    );
    documentStorage.get.mockResolvedValueOnce(broken);
    const result = await app.inject(exportRequest(docs));
    error(result, 503, 'SERVER_BUSY');
    expect(result.headers['retry-after']).toBeDefined();
    expect(result.body).not.toContain(docs[0]!.fileKey);
    expect(await downloadTemps()).toEqual(baseline);
  });

  it('C22와 C27은 로그인 세션을 확인하고 C27에는 앱 머리글이 필요하다', async () => {
    const docs = await storedDocuments(['첫째', '둘째']);
    error(
      await app.inject(appRequest('GET', storedFileUrl(docs[0]!.id) + '?version=1')),
      401,
      'SESSION_ENDED',
    );
    const request = appRequest('POST', exportUrl, {
      cookie: session.cookie,
      payload: exportRequest(docs).payload,
      headers: { 'x-wccm-client': '' },
    });
    error(await app.inject(request), 400, 'VALIDATION_FAILED', {
      fields: [{ field: 'x-wccm-client', reason: 'required' }],
    });
    expect(documentStorage.get).not.toHaveBeenCalled();
  });
});

it.runIf(process.env['WCCM_CHROMIUM_TEST'] === '1')(
  'C22와 C27이 실제 Chromium으로 저장 원본의 페이지 묶음을 PDF로 출력한다',
  async () => {
    const forms = await Promise.all([
      blankForm('01-tax', 'hwpx'),
      blankForm('02-certificate', 'hwp'),
      blankForm('03-medical-care', 'hwp'),
    ]);
    const docs = await storedDocuments(
      ['실제 첫째', '실제 둘째', '실제 셋째'],
      forms.map(({ bytes }) => bytes),
    );
    await db.document.updateMany({
      where: { id: { in: docs.slice(1).map(({ id }) => id) } },
      data: { fileFormat: 'hwp' },
    });
    const pageCounts = await Promise.all(
      forms.map(async ({ path }) => (await inspectFormFile(path)).pageCount),
    );
    const renderer = new ChromiumPdfRenderer({ fontDir: '' });
    try {
      for (let i = 0; i < docs.length + 1; i += 1) {
        renderPdf.mockImplementationOnce((file, signal) => renderer.render(file, signal));
      }
      const pdf = await get(storedFileUrl(docs[0]!.id) + '?version=1&format=pdf');
      expect(pdf.statusCode).toBe(200);
      const archive = await app.inject(exportRequest(docs, { format: 'pdf' }));
      expect(archive.statusCode).toBe(200);
      const members = await zipContents(archive.rawPayload);
      expect([...members.keys()]).toEqual(['실제 첫째.pdf', '실제 둘째.pdf', '실제 셋째.pdf']);
      for (const [index, bytes] of [pdf.rawPayload, ...members.values()].entries()) {
        expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
        expect(bytes.toString('latin1').match(/\/Type\s*\/Page[^s]/g)).toHaveLength(
          pageCounts[Math.max(0, index - 1)]!,
        );
      }
      expect(await renderer.openContextCount()).toBe(0);
    } finally {
      await renderer.close();
    }
  },
  180_000,
);

it('C27은 사건 이름에 입력된 주민번호 모양을 ZIP 이름에서 가린다', async () => {
  const docs = await storedDocuments(['하나', '둘']);
  const numbers = ['000000-0000000', '1111111111111'];
  await db.case.update({
    where: { id: caseId },
    data: { name: '사건 ' + numbers.join(' ') },
  });
  const response = await app.inject(exportRequest(docs));
  expect(response.statusCode).toBe(200);
  const name = downloadName(response.headers['content-disposition']);
  expect(name).toMatch(/^사건 .*_\d{4}-\d{2}-\d{2}\.zip$/);
  for (const digits of numbers) {
    expect(name).not.toContain(digits);
    expect(logs.text()).not.toContain(digits);
  }
});

it('C27 전체 시간 한도 전에 ZIP이 완성되지 않으면 503으로 답하고 파일을 지운다', async () => {
  const docs = await storedDocuments(['하나', '둘']);
  const baseline = await downloadTemps();
  const limited = await buildApp({
    env: {
      ...testEnv('info'),
      DOCUMENT_EXPORT_MAX_DOCUMENTS: 2,
      DOCUMENT_EXPORT_TIMEOUT_MS: 500,
    },
    prisma: db,
    documentStorage,
    logStream: logs.stream,
  });
  const slow = new Readable({ read() {} });
  documentStorage.get.mockResolvedValueOnce(slow);
  try {
    const tooMany = [...docs, { id: randomUUID(), version: 1 }];
    error(await limited.inject(exportRequest(tooMany)), 400, 'VALIDATION_FAILED');
    expect(documentStorage.get).not.toHaveBeenCalled();
    const response = await limited.inject(exportRequest(docs));
    error(response, 503, 'SERVER_BUSY');
    expect(response.headers['retry-after']).toBeDefined();
    expect(response.headers['content-length']).toBe(String(response.rawPayload.length));
    expect(slow.destroyed).toBe(true);
    expect(await downloadTemps()).toEqual(baseline);
  } finally {
    slow.destroy();
    await limited.close();
  }
});

it('C27은 전체 한도에 닿아 느린 ZIP 전송을 끊고 파일을 지운다', async () => {
  const bytes = Buffer.alloc(10 * 1024 * 1024);
  const docs = await storedDocuments(['하나', '둘'], [bytes, bytes]);
  const baseline = await downloadTemps();
  const timeoutMs = 3_000;
  const limited = await buildApp({
    env: { ...testEnv('info'), DOCUMENT_EXPORT_TIMEOUT_MS: timeoutMs },
    prisma: db,
    documentStorage,
    logStream: logs.stream,
  });
  try {
    const origin = await limited.listen({ host: '127.0.0.1', port: 0 });
    const body = JSON.stringify(exportRequest(docs).payload);
    const response = await new Promise<{
      status: number | undefined;
      length: number;
      received: number;
      complete: boolean;
    }>((resolve, reject) => {
      const request = httpRequest(
        origin + exportUrl,
        {
          method: 'POST',
          headers: {
            ...appHeaders('POST'),
            cookie: session.cookie,
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
          },
        },
        (incoming) => {
          let received = 0;
          incoming.on('data', (chunk: Buffer) => {
            received += chunk.length;
          });
          incoming.pause();
          // TCP 수신 버퍼가 차도록 기다립니다. 서버의 전체 시간 한도 뒤에 읽기를 다시 시작합니다.
          const resume = setTimeout(() => incoming.resume(), timeoutMs + 150);
          incoming.on('error', () => undefined);
          incoming.once('close', () => {
            clearTimeout(resume);
            resolve({
              status: incoming.statusCode,
              length: Number(incoming.headers['content-length']),
              received,
              complete: incoming.complete,
            });
          });
        },
      );
      request.setTimeout(timeoutMs * 3, () => request.destroy(new Error('시험 연결 시간 초과')));
      request.on('error', reject);
      request.end(body);
    });
    expect(response.status).toBe(200);
    expect(response.length).toBeGreaterThan(2 * bytes.length);
    expect(response.received).toBeLessThan(response.length);
    expect(response.complete).toBe(false);
    await expect.poll(downloadTemps).toEqual(baseline);
  } finally {
    await limited.close();
  }
}, 15_000);

it('C22는 PdfQueue의 개별 시간 한도를 쓰고 재시도할 수 있는 실패를 돌려준다', async () => {
  const [doc] = await storedPdfDocuments(['시간 한도 시험']);
  const baseline = await downloadTemps();
  const limited = await buildApp({
    env: { ...testEnv('info'), PDF_TIMEOUT_MS: 500 },
    prisma: db,
    documentStorage,
    pdfRenderer: {
      render: (_file, signal) =>
        new Promise<Buffer>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('중단')), { once: true });
        }),
    },
    logStream: logs.stream,
  });
  try {
    const response = await limited.inject(
      appRequest('GET', storedFileUrl(doc!.id) + '?version=1&format=pdf', {
        cookie: session.cookie,
      }),
    );
    error(response, 500, 'CONVERT_FAILED', {
      failures: [{ documentId: doc!.id, reason: 'timeout', retryable: true }],
    });
    expect(await downloadTemps()).toEqual(baseline);
  } finally {
    await limited.close();
  }
});

it('C27은 요청 본문을 다 받기 전에 전체 시간이 지나도 재시도 응답을 보낸다', async () => {
  const limited = await buildApp({
    env: { ...testEnv('info'), DOCUMENT_EXPORT_TIMEOUT_MS: 500 },
    prisma: db,
    documentStorage,
    logStream: logs.stream,
  });
  try {
    const origin = await limited.listen({ host: '127.0.0.1', port: 0 });
    const result = await new Promise<{
      status: number | undefined;
      retry: string | undefined;
      body: string;
    }>((resolve, reject) => {
      const request = httpRequest(
        origin + exportUrl,
        {
          method: 'POST',
          headers: {
            ...appHeaders('POST'),
            cookie: session.cookie,
            'content-type': 'application/json',
            'content-length': '100',
          },
        },
        (response) => {
          let body = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => {
            body += chunk;
          });
          response.once('end', () =>
            resolve({
              status: response.statusCode,
              retry: response.headers['retry-after'],
              body,
            }),
          );
          response.once('error', reject);
        },
      );
      request.setTimeout(5_000, () => request.destroy(new Error('시험 연결 시간 초과')));
      request.on('error', reject);
      request.write('{"caseId":');
    });
    expect(result.status).toBe(503);
    expect(result.retry).toBeDefined();
    expect(JSON.parse(result.body)).toMatchObject({ error: { code: 'SERVER_BUSY' } });
    expect(documentStorage.get).not.toHaveBeenCalled();
  } finally {
    await limited.close();
  }
}, 10_000);
