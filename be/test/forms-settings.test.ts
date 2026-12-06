import { randomUUID } from 'node:crypto';
import { readFile, readdir, access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import initRhwp, { HwpDocument } from '@rhwp/core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { BODY_LIMITS } from '../src/config/limits.js';
import type { ObjectStorage } from '../src/lib/object-storage.js';
import { validateHwpx } from '../src/modules/forms/hwpx.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, type ErrorBody, testEnv } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';
import { CaseSeeds, countLockWaiters } from './helpers/cases.js';

const commonItems = '/api/v1/common-items';
const forms = '/api/v1/forms';
let app: AppInstance;
let db: PrismaClient;
let fixtures: Fixtures;
let admin: Awaited<ReturnType<Fixtures['account']>>;
let adminCookie: string;
let adminSessionId: string;
let staffCookie: string;
let dateId: string;
const savedObjects = new Map<string, Buffer>();
const uploadPaths: string[] = [];
let rejectUpload = false;
const formStorage: ObjectStorage = {
  async put({ key, path }) {
    uploadPaths.push(path);
    savedObjects.set(key, await readFile(path));
    if (rejectUpload) throw new Error('시험 저장소 응답 끊김');
  },
  remove(key) {
    savedObjects.delete(key);
    return Promise.resolve();
  },
  get(key) {
    const bytes = savedObjects.get(key);
    return bytes ? Promise.resolve(bytes) : Promise.reject(new Error('시험 저장소에 없음'));
  },
};

function request(
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  url: string,
  payload?: unknown,
  key: string = randomUUID(),
  cookie = adminCookie,
) {
  return app.inject(appRequest(method, url, { cookie, key, payload }));
}

function audit() {
  return {
    createdBy: admin.id,
    lastSavedBy: admin.id,
    lastSavedByName: admin.loginName,
    lastSavedAt: new Date(),
  };
}

async function seedForm(name = '시험 양식', groupCode: number | null = 1) {
  const id = randomUUID();
  await db.form.create({
    data: {
      id,
      name,
      groupCode,
      editionLabel: '시험 판',
      fileFormat: 'hwp',
      fileKey: `forms/${id}`,
      fileSize: 30,
      fileSha256: Buffer.from(id.replaceAll('-', '').repeat(2), 'hex'),
      pageCount: 1,
      ...audit(),
    },
  });
  return id;
}

beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fixtures = new Fixtures();
  await fixtures.connect();
  await fixtures.ensureInstalled();
  admin = await fixtures.account({ role: 'admin' });
  const session = await fixtures.session(admin.id);
  adminCookie = session.cookie;
  adminSessionId = session.id;
  staffCookie = (await fixtures.session((await fixtures.account()).id)).cookie;
  app = await buildApp({ env: testEnv(), prisma: db, formStorage });
  await app.ready();
});

beforeEach(async () => {
  const date = await db.commonItem.create({
    data: { kind: 'date', name: '작성 날짜', sortOrder: 0, ...audit() },
  });
  dateId = date.id;
  await db.commonItemList.create({ data: { id: 1, ...audit() } });
});

afterEach(async () => {
  savedObjects.clear();
  uploadPaths.length = 0;
  rejectUpload = false;
  if (!admin) return;
  const where = { createdBy: admin.id };
  await db.form.updateMany({ where, data: { draftRevisionId: null, appliedRevisionId: null } });
  await db.formField.deleteMany({ where: { revision: where } });
  await db.formRevision.deleteMany({ where });
  await db.form.deleteMany({ where });
  await db.commonItem.deleteMany({ where });
  await db.commonItemList.deleteMany({ where });
});

afterAll(async () => {
  await app?.close();
  await fixtures?.cleanup();
  await db?.$disconnect();
});

describe('C1~C3 공통 입력 항목', () => {
  it('C1 returns the date item separately and denies staff access', async () => {
    const success = await request('GET', commonItems);
    expect(success.statusCode).toBe(200);
    expect(success.json()).toMatchObject({
      version: 1,
      dateItem: { id: dateId, name: '작성 날짜' },
      items: [],
    });
    const staff = await request('GET', commonItems, undefined, undefined, staffCookie);
    expect(staff.statusCode).toBe(403);
    expect(staff.json<ErrorBody>().error.code).toBe('ADMIN_REQUIRED');
  });

  it('C2 adds, reorders and swaps names under one list version', async () => {
    const first = randomUUID();
    const second = randomUUID();
    const initial = await request('PUT', commonItems, {
      version: 1,
      items: [
        { id: first, name: '첫째' },
        { id: second, name: '둘째' },
      ],
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({ version: 2, savedByName: admin.loginName });

    const key = randomUUID();
    const payload = {
      version: 2,
      items: [
        { id: second, name: '첫째' },
        { id: first, name: '둘째' },
      ],
    };
    const swapped = await request('PUT', commonItems, payload, key);
    expect(swapped.statusCode).toBe(200);
    const replay = await request('PUT', commonItems, payload, key);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(swapped.json());
    const list = await request('GET', commonItems);
    expect(list.json()).toMatchObject({
      version: 3,
      items: [
        { id: second, name: '첫째' },
        { id: first, name: '둘째' },
      ],
    });
    const stale = await request('PUT', commonItems, payload);
    expect(stale.statusCode).toBe(409);
    expect(stale.json<ErrorBody>().error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { latestVersion: 3 },
    });
  });

  it('C2 rejects case-insensitive duplicate names without changing the list', async () => {
    const duplicate = await request('PUT', commonItems, {
      version: 1,
      items: [
        { id: randomUUID(), name: ' Team ' },
        { id: randomUUID(), name: 'team' },
      ],
    });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json<ErrorBody>().error.code).toBe('DUPLICATE_VALUE');
    expect(await db.commonItemList.findUnique({ where: { id: 1 } })).toMatchObject({ version: 1 });
  });

  it('C2 rejects an omitted item, the date item, long names and control characters', async () => {
    const text = await db.commonItem.create({
      data: { kind: 'text', name: '기존 항목', sortOrder: 1, ...audit() },
    });
    const inputs = [
      { reason: 'missing_item', items: [] },
      { reason: 'date_item', items: [{ id: dateId, name: '날짜' }] },
      { reason: 'too_long', items: [{ id: text.id, name: '가'.repeat(11) }] },
      { reason: 'invalid_char', items: [{ id: text.id, name: '줄\n바꿈' }] },
    ];
    for (const { items, reason } of inputs) {
      const response = await request('PUT', commonItems, { version: 1, items });
      expect(response.statusCode).toBe(400);
      expect(response.json<ErrorBody>().error).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ reason }] },
      });
    }
    expect(await db.commonItemList.findUnique({ where: { id: 1 } })).toMatchObject({ version: 1 });
  });

  it('C2 saves only one of two concurrent writes against the same version', async () => {
    const [left, right] = await Promise.all([
      request('PUT', commonItems, { version: 1, items: [{ id: randomUUID(), name: '왼쪽' }] }),
      request('PUT', commonItems, { version: 1, items: [{ id: randomUUID(), name: '오른쪽' }] }),
    ]);
    expect([left.statusCode, right.statusCode].sort()).toEqual([200, 409]);
    const conflict = left.statusCode === 409 ? left : right;
    expect(conflict.json<ErrorBody>().error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { latestVersion: 2 },
    });
    expect(await db.commonItem.count({ where: { kind: 'text', deletedAt: null } })).toBe(1);
  });

  it('C3 protects the date item and increments the version for a text item deletion', async () => {
    const date = await request('DELETE', `${commonItems}/${dateId}`);
    expect(date.statusCode).toBe(400);
    expect(date.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED');
    const text = await db.commonItem.create({
      data: { kind: 'text', name: '시험 값', sortOrder: 1, ...audit() },
    });
    const id = `${commonItems}/${text.id}`;
    const key = randomUUID();
    const deleted = await request('DELETE', id, undefined, key);
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ previousListVersion: 1, listVersion: 2 });
    expect((await request('DELETE', id, undefined, key)).json()).toEqual(deleted.json());
    const missing = await request('DELETE', id);
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ErrorBody>().error.code).toBe('TARGET_DELETED');
  });

  it('C1 and C3 only count live forms linked through the draft or applied revision', async () => {
    const item = await db.commonItem.create({
      data: { kind: 'text', name: '연결할 값', sortOrder: 1, ...audit() },
    });
    const formId = await seedForm();
    const revision = await db.formRevision.create({ data: { formId, revisionNo: 1, ...audit() } });
    await db.formField.create({
      data: {
        revisionId: revision.id,
        fieldRef: 'test',
        fieldLabel: '시험 칸',
        pageNo: 1,
        sortOrder: 1,
        mode: 'value',
        sourceKey: 'common',
        commonItemId: item.id,
      },
    });
    await db.form.update({ where: { id: formId }, data: { draftRevisionId: revision.id } });
    const linkedForms = [{ id: formId, name: '시험 양식' }];
    const list = await request('GET', commonItems);
    expect(list.json()).toMatchObject({ items: [{ id: item.id, linkedForms }] });
    const itemUrl = `${commonItems}/${item.id}`;
    const rejected = await request('DELETE', itemUrl);
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json<ErrorBody>().error).toMatchObject({
      code: 'COMMON_ITEM_LINKED',
      details: { forms: linkedForms },
    });
    await db.form.update({ where: { id: formId }, data: { draftRevisionId: null } });
    expect((await request('DELETE', itemUrl)).statusCode).toBe(200);
    expect(await db.formField.count({ where: { commonItemId: item.id } })).toBe(1);
  });

  it('C3 removes the last value for the deleted item and preserves saved and started work', async () => {
    const seeds = new CaseSeeds(db, () => app);
    const caseId = randomUUID();
    try {
      const patientId = await seeds.patient(admin.id);
      const created = await request('POST', '/api/v1/cases', {
        id: caseId,
        patientId,
        name: '공통 값 시험',
        diagnoses: [{ major: 'injury', sub: 'shoulder', text: '시험' }],
      });
      expect(created.statusCode).toBe(201);
      const attached = await seeds.attachments(caseId, admin.id, adminSessionId);
      const keep = await db.commonItem.create({
        data: { kind: 'text', name: '남길 항목', sortOrder: 2, ...audit() },
      });
      await db.caseLastCommonValueItem.create({
        data: { caseId, commonItemId: keep.id, value: '남길 값' },
      });
      const response = await request('DELETE', `${commonItems}/${attached.commonItemId}`);
      expect(response.statusCode).toBe(200);
      expect(
        await db.caseLastCommonValueItem.findMany({
          where: { caseId },
          select: { commonItemId: true },
        }),
      ).toEqual([{ commonItemId: keep.id }]);
      expect(
        await db.documentCommonValue.count({
          where: { documentId: attached.documentId, commonItemId: attached.commonItemId },
        }),
      ).toBe(1);
      expect(
        await db.documentJobItem.count({
          where: { jobId: attached.jobId, commonItemId: attached.commonItemId },
        }),
      ).toBe(1);
    } finally {
      await seeds.cleanup();
    }
  });

  it('checks session and setup before opening the administrator routes', async () => {
    const suspended = await fixtures.account({ role: 'admin', status: 'suspended' });
    const setup = await fixtures.account({ role: 'admin', mustChangePassword: true });
    const suspendedCookie = (await fixtures.session(suspended.id)).cookie;
    const setupCookie = (await fixtures.session(setup.id)).cookie;
    for (const url of [commonItems, forms]) {
      const noSession = await request('GET', url, undefined, undefined, '');
      expect(noSession.statusCode).toBe(401);
      expect(noSession.json<ErrorBody>().error.code).toBe('SESSION_ENDED');
      const ended = await request('GET', url, undefined, undefined, suspendedCookie);
      expect(ended.statusCode).toBe(401);
      expect(ended.json<ErrorBody>().error).toMatchObject({
        code: 'SESSION_ENDED',
        details: { reason: 'account_suspended' },
      });
      const incomplete = await request('GET', url, undefined, undefined, setupCookie);
      expect(incomplete.statusCode).toBe(403);
      expect(incomplete.json<ErrorBody>().error.code).toBe('SETUP_REQUIRED');
    }
  });

  it('C2 rechecks the administrator role after waiting on the account lock', async () => {
    const actor = await fixtures.account({ role: 'admin' });
    const { cookie } = await fixtures.session(actor.id);
    await fixtures.q('BEGIN');
    try {
      await fixtures.q('SELECT id FROM staff_accounts WHERE id = $1 FOR UPDATE', [actor.id]);
      await fixtures.q(
        'UPDATE staff_accounts SET role = $2, recovery_email = NULL, recovery_email_verified_at = NULL WHERE id = $1',
        [actor.id, 'staff'],
      );
      const pending = request('PUT', commonItems, { version: 1, items: [] }, undefined, cookie);
      await expect.poll(() => countLockWaiters(fixtures), { timeout: 2500 }).toBeGreaterThan(0);
      await fixtures.q('COMMIT');
      const response = await pending;
      expect(response.statusCode).toBe(403);
      expect(response.json<ErrorBody>().error.code).toBe('ADMIN_REQUIRED');
      expect(await db.commonItemList.findUnique({ where: { id: 1 } })).toMatchObject({
        version: 1,
      });
    } finally {
      await fixtures.q('ROLLBACK');
    }
  });
});

describe('C4, C6~C8 공용 양식 목록과 상태', () => {
  it('C4 filters deleted forms, sorts grouped and ungrouped forms, and hides storage fields', async () => {
    const otherGroup = await seedForm('가 그룹 둘', 2);
    const second = await seedForm('나');
    const first = await seedForm('가');
    const secondUngrouped = await seedForm('다 그룹 없는 양식', null);
    const firstUngrouped = await seedForm('가 그룹 없는 양식', null);
    const deleted = await seedForm('삭제된 양식');
    await db.form.update({ where: { id: deleted }, data: { deletedAt: new Date() } });
    const response = await request('GET', forms);
    expect(response.statusCode).toBe(200);
    const { items } = response.json<{ items: Record<string, unknown>[] }>();
    expect(items.map((item) => item['id'])).toEqual([
      first,
      second,
      otherGroup,
      firstUngrouped,
      secondUngrouped,
    ]);
    expect(items.slice(-2).map((item) => item['group'])).toEqual([null, null]);
    expect(items[0]).toMatchObject({ status: 'setup', hasPendingDraft: false });
    expect(items[0]).not.toHaveProperty('fileKey');
    expect(items[0]).not.toHaveProperty('fileSha256');
  });

  it('C6~C8 compare the seen status, resume setup forms, and preserve files after deletion', async () => {
    const id = await seedForm();
    const url = `${forms}/${id}`;
    const stale = await request('POST', `${url}/suspend`, { expected: { status: 'active' } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json<ErrorBody>().error.code).toBe('FORM_STATE_CHANGED');
    const suspend = await request('POST', `${url}/suspend`, { expected: { status: 'setup' } });
    expect(suspend.statusCode).toBe(200);
    expect(suspend.json()).toEqual({ status: 'suspended' });
    const resume = await request('POST', `${url}/resume`, { expected: { status: 'suspended' } });
    expect(resume.statusCode).toBe(200);
    expect(resume.json()).toEqual({ status: 'setup' });
    const key = randomUUID();
    const deleted = await request('DELETE', url, undefined, key);
    expect(deleted.statusCode).toBe(204);
    expect((await request('DELETE', url, undefined, key)).statusCode).toBe(204);
    const row = await db.form.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).toBeInstanceOf(Date);
    expect(row.fileKey).toBe(`forms/${id}`);
  });

  it('C6~C8 treat a deleted form as unavailable without changing its state', async () => {
    const id = await seedForm();
    await db.form.update({ where: { id }, data: { deletedAt: new Date() } });
    const url = `${forms}/${id}`;
    for (const response of [
      await request('POST', `${url}/suspend`, { expected: { status: 'setup' } }),
      await request('POST', `${url}/resume`, { expected: { status: 'suspended' } }),
      await request('DELETE', url),
    ]) {
      expect(response.statusCode).toBe(404);
      expect(response.json<ErrorBody>().error).toMatchObject({
        code: 'TARGET_DELETED',
        details: { target: 'form' },
      });
    }
  });
});

describe('C5 공용 양식 등록', () => {
  const formsRoot = fileURLToPath(new URL('../../docs/forms/', import.meta.url));
  const metaOf = (name = '등록 시험', groupCode = 1) => ({
    id: randomUUID(),
    groupCode,
    name,
    editionLabel: '첫 판',
  });

  function upload(
    meta: unknown,
    file: Buffer,
    { key = randomUUID(), cookie = adminCookie, target = app, complete = true } = {},
  ) {
    const boundary = `test-${randomUUID()}`;
    const head = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="meta"',
      '',
      JSON.stringify(meta),
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="test.hwp"',
      'Content-Type: application/octet-stream',
      '',
      '',
    ].join('\r\n');
    const options = appRequest('POST', forms, { cookie, key });
    return target.inject({
      ...options,
      headers: { ...options.headers, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.concat([
        Buffer.from(head),
        file,
        Buffer.from(complete ? `\r\n--${boundary}--\r\n` : ''),
      ]),
    });
  }

  async function taxHwpx() {
    const folder = join(formsRoot, '01-tax');
    const file = (await readdir(folder)).find((name) => name.endsWith('.hwpx'));
    if (!file) throw new Error('시험용 빈 HWPX가 없습니다.');
    return readFile(join(folder, file));
  }

  it.each([{}, { groupCode: null }])(
    'registers an ungrouped form with meta %j and keeps its edition in C4 and C10',
    async (group) => {
      const meta = {
        id: randomUUID(),
        name: '그룹 없는 양식',
        editionLabel: '2026.11 개정',
        ...group,
      };
      const response = await upload(meta, await taxHwpx());
      expect(response.statusCode, response.body).toBe(201);

      const where = { id: meta.id };
      expect(await db.form.findUniqueOrThrow({ where })).toMatchObject({
        groupCode: null,
        editionLabel: meta.editionLabel,
      });
      const expected = {
        id: meta.id,
        group: null,
        editionLabel: meta.editionLabel,
        status: 'setup',
      };
      const list = await request('GET', forms);
      expect(list.statusCode, list.body).toBe(200);
      expect(list.json<{ items: unknown[] }>().items).toContainEqual(
        expect.objectContaining(expected),
      );
      const settings = await request('GET', `${forms}/${meta.id}/settings`);
      expect(settings.statusCode, settings.body).toBe(200);
      expect(settings.json<{ form: unknown }>().form).toMatchObject(expected);
    },
  );

  it.each([0, 9, '1', 1.5])('rejects invalid groupCode %j before uploading', async (groupCode) => {
    const meta = { ...metaOf(), groupCode };
    const response = await upload(meta, await taxHwpx());
    expect(response.statusCode, response.body).toBe(400);
    expect(response.json<ErrorBody>().error).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(uploadPaths).toHaveLength(0);
    expect(savedObjects.size).toBe(0);
    expect(await db.form.findUnique({ where: { id: meta.id } })).toBeNull();
  });

  it('still requires an edition label when groupCode is omitted', async () => {
    const meta = { id: randomUUID(), name: '판본 없는 양식', editionLabel: '' };
    const response = await upload(meta, await taxHwpx());
    expect(response.statusCode, response.body).toBe(400);
    expect(response.json<ErrorBody>().error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'editionLabel', reason: 'required' }] },
    });
    expect(await db.form.findUnique({ where: { id: meta.id } })).toBeNull();
  });

  it('rejects a PDF even when its file name says HWP', async () => {
    const meta = metaOf();
    const response = await upload(meta, Buffer.from('%PDF-1.7'));
    expect(response.statusCode).toBe(415);
    expect(response.json<ErrorBody>().error).toMatchObject({
      code: 'FILE_UNSUPPORTED',
      details: { reason: 'pdf' },
    });
    expect(await db.form.findUnique({ where: { id: meta.id } })).toBeNull();
  });

  it('rejects damaged HWP and both password-protected formats before storage', async () => {
    const damaged = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const unreadable = await upload(metaOf(), damaged);
    expect(unreadable.statusCode).toBe(415);
    expect(unreadable.json<ErrorBody>().error).toMatchObject({
      code: 'FILE_UNSUPPORTED',
      details: { reason: 'unreadable' },
    });

    await initRhwp({
      module_or_path: await readFile(new URL('rhwp_bg.wasm', import.meta.resolve('@rhwp/core'))),
    });
    const empty = HwpDocument.createEmpty();
    try {
      for (const file of [
        empty.exportHwpWithPassword('trial'),
        empty.exportHwpxWithPassword('trial'),
      ]) {
        const encrypted = await upload(metaOf(), Buffer.from(file));
        expect(encrypted.statusCode).toBe(415);
        expect(encrypted.json<ErrorBody>().error).toMatchObject({
          code: 'FILE_UNSUPPORTED',
          details: { reason: 'encrypted' },
        });
      }
    } finally {
      empty.free();
    }
    expect(savedObjects.size).toBe(0);
  });

  it('registers one blank form from each group with a draft without fields', async () => {
    const groups = (await readdir(formsRoot, { withFileTypes: true })).filter((item) =>
      item.isDirectory(),
    );
    expect(groups).toHaveLength(8);
    for (const group of groups) {
      const folder = join(formsRoot, group.name);
      const groupCode = Number(group.name.slice(0, 2));
      const files = await readdir(folder);
      const extension = groupCode === 1 ? '.hwpx' : '.hwp';
      const file = files.find((name) => name.endsWith(extension));
      if (!file) throw new Error(`그룹 ${groupCode}의 시험용 빈 양식이 없습니다.`);
      const payload = await readFile(join(folder, file));
      const meta = metaOf(`그룹 ${groupCode}`, groupCode);
      const res = await upload(meta, payload);
      expect(res.statusCode, res.body).toBe(201);
      expect(res.headers.location).toBe(`${forms}/${meta.id}`);
      expect(res.json()).toMatchObject({
        id: meta.id,
        version: 1,
        status: 'setup',
        fileFormat: extension.slice(1),
      });
      const row = await db.form.findUniqueOrThrow({
        where: { id: meta.id },
        include: { draftRevision: { include: { fields: true } } },
      });
      expect(row).toMatchObject({
        groupCode,
        appliedRevisionId: null,
        fileSize: payload.length,
        draftRevision: { revisionNo: 1, version: 1, fields: [] },
      });
      expect(row.pageCount).toBeGreaterThan(0);
      expect(savedObjects.get(row.fileKey)).toEqual(payload);
      expect(res.body).not.toContain(row.fileKey);
    }
    expect(savedObjects.size).toBe(8);
    for (const path of uploadPaths)
      await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('does not upload replayed data and cleans up the object from a duplicate form', async () => {
    const file = await taxHwpx();
    const meta = metaOf();
    const key = randomUUID();
    const created = await upload(meta, file, { key });
    expect(created.statusCode, created.body).toBe(201);
    const replay = await upload(meta, file, { key });
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.headers.location).toBe(created.headers.location);
    expect(replay.json()).toEqual(created.json());
    expect(uploadPaths).toHaveLength(1);
    const changed = await upload({ ...meta, name: '다른 이름' }, file, { key });
    expect(changed.json<ErrorBody>().error.code).toBe('REQUEST_ID_REUSED');
    const duplicate = await upload(metaOf('중복 파일'), file);
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json<ErrorBody>().error).toMatchObject({
      code: 'DUPLICATE_VALUE',
      details: { field: 'file', existingForm: { id: meta.id, name: meta.name } },
    });
    expect(savedObjects.size).toBe(1);
    for (const path of uploadPaths)
      await expect(access(path)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects a duplicate name for a different form file', async () => {
    const meta = metaOf();
    const created = await upload(meta, await taxHwpx());
    expect(created.statusCode).toBe(201);
    const folder = join(formsRoot, '02-certificate');
    const hwp = (await readdir(folder)).find((file) => file.endsWith('.hwp'));
    if (!hwp) throw new Error('시험용 빈 HWP가 없습니다.');
    const different = await readFile(join(folder, hwp));
    const duplicate = await upload(metaOf(), different);
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json<ErrorBody>().error).toMatchObject({
      code: 'DUPLICATE_VALUE',
      details: { field: 'name' },
    });
    expect(savedObjects.size).toBe(1);
    const sameId = await upload({ ...meta, name: '다른 이름' }, different);
    expect(sameId.statusCode).toBe(409);
    expect(sameId.json<ErrorBody>().error).toMatchObject({
      code: 'DUPLICATE_VALUE',
      details: { field: 'id' },
    });
    expect(savedObjects.size).toBe(1);
  });

  it('rejects a closed or other account request key before validating multipart content', async () => {
    const other = await fixtures.account({ role: 'admin' });
    const { cookie } = await fixtures.session(other.id);
    const key = randomUUID();
    const check = await app.inject(
      appRequest('POST', `/api/v1/requests/${key}/check`, { cookie: adminCookie }),
    );
    expect(check.statusCode).toBe(200);
    const file = Buffer.from('%PDF-1.7');
    const closed = await upload(null, file, { key });
    expect(closed.statusCode).toBe(409);
    expect(closed.json<ErrorBody>().error.code).toBe('REQUEST_CLOSED');
    const mismatch = await upload(null, file, { key, cookie });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json<ErrorBody>().error.code).toBe('REQUEST_ID_REUSED');
    expect(savedObjects.size).toBe(0);
  });

  it('removes a partial object and the temporary file when storage fails', async () => {
    rejectUpload = true;
    const meta = metaOf();
    const key = randomUUID();
    const response = await upload(meta, await taxHwpx(), { key });
    expect(response.statusCode, response.body).toBe(503);
    expect(response.headers['retry-after']).toBe('2');
    expect(response.json<ErrorBody>().error.code).toBe('SERVER_BUSY');
    expect(await db.form.findUnique({ where: { id: meta.id } })).toBeNull();
    expect(await fixtures.saveRequest(key)).toBeUndefined();
    expect(savedObjects.size).toBe(0);
    expect(uploadPaths).toHaveLength(1);
    await expect(access(uploadPaths[0]!)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('checks administrator access and meta before attempting storage', async () => {
    const file = Buffer.from('%PDF-1.7');
    const staff = await upload(metaOf(), file, { cookie: staffCookie });
    expect(staff.statusCode).toBe(403);
    expect(staff.json<ErrorBody>().error.code).toBe('ADMIN_REQUIRED');
    const wrong = await upload({ ...metaOf(), anotherField: true }, file);
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED');
    for (const field of ['name', 'editionLabel']) {
      const result = await upload({ ...metaOf(), [field]: '가'.repeat(31) }, file);
      expect(result.statusCode).toBe(400);
      expect(result.json<ErrorBody>().error).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field, reason: 'too_long' }] },
      });
    }
    expect(savedObjects.size).toBe(0);
  });

  it('returns an input error for an incomplete multipart file', async () => {
    const response = await upload(metaOf(), Buffer.from('%PDF-1.7'), { complete: false });
    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED');
    expect(savedObjects.size).toBe(0);
  });

  it('warns at startup and refuses new uploads early if storage is unconfigured', async () => {
    const logs = captureLogs();
    const target = await buildApp({ env: testEnv('info'), prisma: db, logStream: logs.stream });
    try {
      const result = await upload(null, Buffer.from('%PDF-1.7'), { target });
      expect(result.statusCode).toBe(503);
      expect(result.json<ErrorBody>().error.code).toBe('SERVER_BUSY');
      expect(logs.text()).toContain('공용 양식 객체 저장소가 연결되지 않아');
    } finally {
      await target.close();
    }
  });

  it('does not log multipart headers or the file payload at trace level', async () => {
    const logs = captureLogs();
    const traceApp = await buildApp({
      env: { ...testEnv(), LOG_LEVEL: 'trace' },
      prisma: db,
      formStorage,
      logStream: logs.stream,
    });
    try {
      const key = randomUUID();
      const marker = '시험용 비공개 본문';
      const response = await upload(metaOf(), Buffer.from(`%PDF-1.7 ${marker}`), {
        key,
        target: traceApp,
      });
      expect(response.statusCode).toBe(415);
      const output = logs.text();
      expect(output.includes(adminCookie)).toBe(false);
      expect(output.includes(key)).toBe(false);
      expect(output.includes(marker)).toBe(false);
      expect(output.includes('busboyOptions')).toBe(false);
    } finally {
      await traceApp.close();
    }
  });

  it('rejects an upload one byte over the form limit', async () => {
    const response = await upload(metaOf(), Buffer.alloc(BODY_LIMITS.formFileBytes + 1));
    expect(response.statusCode).toBe(413);
    expect(response.json<ErrorBody>().error).toMatchObject({
      code: 'FILE_TOO_LARGE',
      details: { maxBytes: BODY_LIMITS.formFileBytes },
    });
    expect(savedObjects.size).toBe(0);
  });

  it('bounds both the expanded size and the number of HWPX entries before rhwp reads it', async () => {
    const file = await taxHwpx();
    const error = { errorCode: 'FILE_UNSUPPORTED', details: { reason: 'unreadable' } };
    await expect(validateHwpx(file, { expandedBytes: 343_497, entries: 10 })).rejects.toMatchObject(
      error,
    );
    await expect(validateHwpx(file, { expandedBytes: 343_498, entries: 9 })).rejects.toMatchObject(
      error,
    );
    await expect(
      validateHwpx(file, { expandedBytes: 343_498, entries: 10 }),
    ).resolves.toBeUndefined();
  });
});
