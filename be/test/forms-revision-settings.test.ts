// C9~C14 공용 폼 설정(S-53) 요청 시험. 근거: 양식·문서 API 6절, DB 설계 03 3~4절, FS-04-02.
// 객체 저장소와 PDF 만들기는 같은 계약의 시험 구현으로 대신합니다(바깥 서비스를 부르지 않음).
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { access, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import type { ObjectStorage } from '../src/lib/object-storage.js';
import { PdfQueue, type PdfRenderer } from '../src/lib/pdf.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { countLockWaiters } from './helpers/cases.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appHeaders, appRequest, Fixtures, type ErrorBody, testEnv } from './helpers/fixtures.js';

const forms = '/api/v1/forms';
const formsRoot = fileURLToPath(new URL('../../docs/forms/', import.meta.url));
const KINDS = ['preview', 'hwp', 'pdf', 'print'] as const;

let app: AppInstance;
let db: PrismaClient;
let fixtures: Fixtures;
let admin: Awaited<ReturnType<Fixtures['account']>>;
let adminCookie: string;
let staffCookie: string;
let dateId: string;

const savedObjects = new Map<string, Buffer>();
let failRead = false;
const formStorage: ObjectStorage = {
  async put({ key, path }) {
    savedObjects.set(key, await readFile(path));
  },
  remove(key) {
    savedObjects.delete(key);
    return Promise.resolve();
  },
  get(key) {
    const bytes = savedObjects.get(key);
    if (failRead || !bytes) return Promise.reject(new Error(`시험 저장소 읽기 실패 ${key}`));
    return Promise.resolve(bytes);
  },
};

/** hang은 중단 신호에 멈추고, stuck은 중단 신호를 무시해 끝날 때까지 자리를 잡습니다. */
type RenderMode = 'ok' | 'fail' | 'hang' | 'stuck';
let renderMode: RenderMode = 'ok';
const renderedPaths: string[] = [];
const renderedFormats: string[] = [];
let notifyRenderStarted: ((signal: AbortSignal) => void) | undefined;
let releaseRender: (() => void) | undefined;
const pdfRenderer: PdfRenderer = {
  async render({ path, format }, signal) {
    renderedPaths.push(path);
    renderedFormats.push(format);
    await access(path);
    if (renderMode === 'fail') throw new Error('시험 렌더 실패');
    if (renderMode === 'stuck' || renderMode === 'hang') {
      await new Promise<void>((resolve, reject) => {
        releaseRender = resolve;
        if (renderMode === 'hang') {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }
        notifyRenderStarted?.(signal);
      });
    }
    return Buffer.from('%PDF-1.7 시험 PDF');
  },
};

interface FieldInput {
  fieldRef: string;
  label: string;
  pageNo: number;
  sortOrder: number;
  mode: 'value' | 'fixed' | 'check' | 'manual' | null;
  sourceKey: string | null;
  commonItemId: string | null;
  fixedText: string | null;
  defaultChecked: boolean | null;
}
interface Basis {
  appliedRevisionId: string | null;
  draftRevisionId: string | null;
  draftVersion: number | null;
}
interface Settings {
  form: Record<string, unknown>;
  applied: { revisionNo: number; appliedAt: string; appliedByName: string } | null;
  draft: {
    revisionId: string;
    revisionNo: number;
    version: number;
    savedAt: string;
    savedByName: string;
    checks: Record<(typeof KINDS)[number], string | null>;
    undecidedCount: number;
  } | null;
  basis: Basis;
  fields: FieldInput[];
  commonItems: { id: string; name: string; sortOrder: number }[];
}

const ref = (cell: number, inner?: number) =>
  `s0.p1.t0.c${cell}.p0${inner === undefined ? '' : `.t0.c${inner}.p0`}`;

function field(cell: number, overrides: Partial<FieldInput> = {}): FieldInput {
  return {
    fieldRef: ref(cell),
    label: `칸 ${cell}`,
    pageNo: 1,
    sortOrder: cell,
    mode: 'manual',
    sourceKey: null,
    commonItemId: null,
    fixedText: null,
    defaultChecked: null,
    ...overrides,
  };
}

function request(
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  url: string,
  payload?: unknown,
  options: { key?: string | undefined; cookie?: string; target?: AppInstance } = {},
) {
  const { key = randomUUID(), cookie = adminCookie, target = app } = options;
  return target.inject(appRequest(method, url, { cookie, ...(key ? { key } : {}), payload }));
}

function audit(by = admin) {
  return {
    createdBy: by.id,
    lastSavedBy: by.id,
    lastSavedByName: by.loginName,
    lastSavedAt: new Date(),
  };
}

async function blankForm(group: string, extension: '.hwp' | '.hwpx') {
  const folder = join(formsRoot, group);
  const file = (await readdir(folder)).find((name) => name.endsWith(extension));
  if (!file) throw new Error(`시험용 빈 양식이 없습니다: ${group}${extension}`);
  return readFile(join(folder, file));
}

/** C5가 만드는 모양(양식과 칸 없는 판 1)을 DB에 직접 만듭니다. */
async function seedForm({ pageCount = 2, bytes = Buffer.from('HWP 시험 파일') } = {}) {
  const id = randomUUID();
  const fileKey = `forms/${id}.hwp`;
  await db.form.create({
    data: {
      id,
      name: `설정${id.slice(0, 8)}`,
      groupCode: 3,
      editionLabel: '시험 판',
      fileFormat: 'hwp',
      fileKey,
      fileSize: bytes.length,
      fileSha256: Buffer.from(id.replaceAll('-', '').repeat(2), 'hex'),
      pageCount,
      ...audit(),
    },
  });
  const revision = await db.formRevision.create({
    data: { formId: id, revisionNo: 1, ...audit() },
  });
  await db.form.update({ where: { id }, data: { draftRevisionId: revision.id } });
  savedObjects.set(fileKey, bytes);
  return { id, draftId: revision.id, fileKey, bytes };
}

async function settings(id: string): Promise<Settings> {
  const response = await request('GET', `${forms}/${id}/settings`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Settings>();
}

const save = (id: string, basis: Basis, fields: FieldInput[], key?: string) =>
  request('PUT', `${forms}/${id}/settings`, { basis, fields }, { key });
const check = (id: string, basis: Basis, kinds: readonly string[] = KINDS, key?: string) =>
  request('POST', `${forms}/${id}/settings/checks`, { basis, kinds }, { key });
const apply = (id: string, basis: Basis, key?: string) =>
  request('POST', `${forms}/${id}/settings/apply`, { basis }, { key });

/** 저장, 네 가지 대조, 적용을 차례로 해서 사용 중인 양식으로 만듭니다. */
async function activate(id: string, fields = [field(1)]) {
  expect((await save(id, (await settings(id)).basis, fields)).statusCode).toBe(200);
  expect((await check(id, (await settings(id)).basis)).statusCode).toBe(200);
  const applied = await apply(id, (await settings(id)).basis);
  expect(applied.statusCode, applied.body).toBe(200);
  return applied;
}

async function commonItem(name: string) {
  return db.commonItem.create({ data: { kind: 'text', name, sortOrder: 1, ...audit() } });
}

beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fixtures = new Fixtures();
  await fixtures.connect();
  await fixtures.ensureInstalled();
  admin = await fixtures.account({ role: 'admin' });
  adminCookie = (await fixtures.session(admin.id)).cookie;
  staffCookie = (await fixtures.session((await fixtures.account()).id)).cookie;
  app = await buildApp({ env: testEnv(), prisma: db, formStorage, pdfRenderer });
  await app.ready();
});

beforeEach(async () => {
  dateId = (
    await db.commonItem.create({
      data: { kind: 'date', name: '작성 날짜', sortOrder: 0, ...audit() },
    })
  ).id;
  await db.commonItemList.create({ data: { id: 1, ...audit() } });
});

afterEach(async () => {
  vi.useRealTimers();
  savedObjects.clear();
  failRead = false;
  renderMode = 'ok';
  renderedPaths.length = 0;
  renderedFormats.length = 0;
  notifyRenderStarted = undefined;
  releaseRender?.();
  releaseRender = undefined;
  if (!admin) return;
  // 적용한 판은 보호 트리거가 지우기(DELETE)를 막습니다. TRUNCATE는 행 트리거를 부르지 않으므로 시험 정리에서만
  // 양식 표를 비웁니다(2026-11-19 지휘 결정 R10). 시험 파일은 하나씩 돌고(fileParallelism: false) 이 lane 전용
  // 시험 DB이므로, 양식에 딸린 표(문서 등)가 함께 비워져도 다른 시험에 영향이 없습니다.
  await fixtures.q('TRUNCATE form_fields, form_revisions, forms CASCADE');
  await fixtures.q('DELETE FROM common_items WHERE created_by = $1', [admin.id]);
  await fixtures.q('DELETE FROM common_item_list WHERE created_by = $1', [admin.id]);
});

afterAll(async () => {
  await app?.close();
  await fixtures?.cleanup();
  await db?.$disconnect();
});

describe('C9 양식 파일', () => {
  it('sends the stored file with its type and no storage name', async () => {
    const { id, bytes, fileKey } = await seedForm();
    const response = await request('GET', `${forms}/${id}/file`);
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/x-hwp');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.rawPayload).toEqual(bytes);
    expect(JSON.stringify(response.headers)).not.toContain(fileKey);
  });

  it('sends the HWPX type for an HWPX form', async () => {
    const { id } = await seedForm();
    await db.form.update({ where: { id }, data: { fileFormat: 'hwpx' } });
    const response = await request('GET', `${forms}/${id}/file`);
    expect(response.headers['content-type']).toBe('application/hwp+zip');
  });

  it('refuses deleted forms and staff accounts', async () => {
    const { id } = await seedForm();
    const staff = await request('GET', `${forms}/${id}/file`, undefined, { cookie: staffCookie });
    expect(staff.statusCode).toBe(403);
    expect(staff.json<ErrorBody>().error.code).toBe('ADMIN_REQUIRED');
    await db.form.update({ where: { id }, data: { deletedAt: new Date() } });
    const deleted = await request('GET', `${forms}/${id}/file`);
    expect(deleted.statusCode).toBe(404);
    expect(deleted.json<ErrorBody>().error).toMatchObject({
      code: 'TARGET_DELETED',
      details: { target: 'form' },
    });
  });

  it('answers a storage read failure as a server error without the storage name (Q6)', async () => {
    const { id, fileKey } = await seedForm();
    failRead = true;
    const response = await request('GET', `${forms}/${id}/file`);
    expect(response.statusCode).toBe(500);
    expect(response.json<ErrorBody>().error.code).toBe('SERVER_ERROR');
    expect(response.body).not.toContain(fileKey);
  });
});

describe('C10 설정 읽기', () => {
  it('returns the setup draft with empty fields and only live text common items', async () => {
    const { id, draftId, fileKey } = await seedForm();
    const live = await commonItem('살아있음');
    const gone = await commonItem('지운 항목');
    await db.commonItem.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    const response = await request('GET', `${forms}/${id}/settings`);
    expect(response.statusCode).toBe(200);
    const body = response.json<Settings>();
    expect(body).toMatchObject({
      form: { id, fileFormat: 'hwp', pageCount: 2, status: 'setup' },
      applied: null,
      draft: {
        revisionId: draftId,
        revisionNo: 1,
        version: 1,
        savedByName: admin.loginName,
        checks: { preview: null, hwp: null, pdf: null, print: null },
        undecidedCount: 0,
      },
      basis: { appliedRevisionId: null, draftRevisionId: draftId, draftVersion: 1 },
      fields: [],
      commonItems: [{ id: live.id, name: '살아있음', sortOrder: 1 }],
    });
    expect(response.body).not.toContain(fileKey);
    expect(response.body).not.toContain(dateId);
  });

  it('returns the applied fields and no draft for an active form', async () => {
    const { id, draftId } = await seedForm();
    await activate(id, [field(2, { pageNo: 2, sortOrder: 1 }), field(1)]);
    const body = await settings(id);
    expect(body.draft).toBeNull();
    expect(body.applied).toMatchObject({ revisionNo: 1, appliedByName: admin.loginName });
    expect(body.basis).toEqual({
      appliedRevisionId: draftId,
      draftRevisionId: null,
      draftVersion: null,
    });
    expect(body.form['status']).toBe('active');
    expect(body.fields.map((f) => f.fieldRef)).toEqual([ref(1), ref(2)]);
  });

  it('refuses deleted forms and staff accounts', async () => {
    const { id } = await seedForm();
    const staff = await request('GET', `${forms}/${id}/settings`, undefined, {
      cookie: staffCookie,
    });
    expect(staff.json<ErrorBody>().error.code).toBe('ADMIN_REQUIRED');
    await db.form.update({ where: { id }, data: { deletedAt: new Date() } });
    const deleted = await request('GET', `${forms}/${id}/settings`);
    expect(deleted.statusCode).toBe(404);
    expect(deleted.json<ErrorBody>().error.code).toBe('TARGET_DELETED');
  });
});

describe('C11 설정 저장', () => {
  it('adds and removes fields, counts undecided fields and raises the draft version', async () => {
    const { id, draftId } = await seedForm();
    const item = await commonItem('공통값');
    const fields = [
      field(1, { mode: 'value', sourceKey: 'p.name' }),
      field(2, { mode: 'value', sourceKey: 'common', commonItemId: item.id }),
      field(3, { mode: 'fixed', fixedText: '고정\n둘째 줄' }),
      field(4, { mode: 'check', defaultChecked: true }),
      field(5, { mode: null, label: '  앞뒤 공백  ' }),
      field(6, { mode: 'value' }),
      { ...field(7, { mode: 'fixed' }), fieldRef: ref(7, 3) },
    ];
    const key = randomUUID();
    const first = await save(id, (await settings(id)).basis, fields, key);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toMatchObject({
      id: draftId,
      version: 2,
      savedByName: admin.loginName,
      revisionNo: 1,
      undecidedCount: 3,
    });
    const replay = await save(
      id,
      { appliedRevisionId: null, draftRevisionId: draftId, draftVersion: 1 },
      fields,
      key,
    );
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(first.json());

    const stored = await settings(id);
    expect(stored.fields.find((f) => f.fieldRef === ref(5))?.label).toBe('앞뒤 공백');
    expect(stored.draft).toMatchObject({ version: 2, undecidedCount: 3 });

    const fewer = await save(id, stored.basis, [field(1, { mode: 'value', sourceKey: 'w.by' })]);
    expect(fewer.statusCode).toBe(200);
    expect(fewer.json()).toMatchObject({ version: 3, undecidedCount: 0 });
    expect((await settings(id)).fields).toEqual([field(1, { mode: 'value', sourceKey: 'w.by' })]);
  });

  it('clears the four check times when the settings change', async () => {
    const { id } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    expect((await check(id, (await settings(id)).basis)).statusCode).toBe(200);
    const checked = await settings(id);
    expect(Object.values(checked.draft?.checks ?? {})).not.toContain(null);
    expect((await save(id, checked.basis, [field(1), field(2)])).statusCode).toBe(200);
    expect((await settings(id)).draft?.checks).toEqual({
      preview: null,
      hwp: null,
      pdf: null,
      print: null,
    });
  });

  it('copies the applied revision into a new draft and leaves the applied one unchanged', async () => {
    const { id, draftId } = await seedForm();
    await activate(id, [field(1, { mode: 'fixed', fixedText: '처음' })]);
    const active = await settings(id);
    const changed = await save(id, active.basis, [field(1, { mode: 'fixed', fixedText: '바꿈' })]);
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json()).toMatchObject({ revisionNo: 2, undecidedCount: 0 });
    const after = await settings(id);
    expect(after.basis.appliedRevisionId).toBe(draftId);
    expect(after.basis.draftRevisionId).toBe(changed.json<{ id: string }>().id);
    expect(after.fields[0]?.fixedText).toBe('바꿈');
    expect(after.form['status']).toBe('active');
    const old = await db.formField.findMany({ where: { revisionId: draftId } });
    expect(old.map((f) => f.fixedText)).toEqual(['처음']);
    const list = await request('GET', forms);
    expect(list.json<{ items: { id: string; hasPendingDraft: boolean }[] }>().items).toContainEqual(
      expect.objectContaining({ id, hasPendingDraft: true }),
    );
  });

  it('rejects a stale basis with the current draft version, saver and time', async () => {
    const { id } = await seedForm();
    const before = (await settings(id)).basis;
    expect((await save(id, before, [field(1)])).statusCode).toBe(200);
    const stale = await save(id, before, [field(2)]);
    expect(stale.statusCode).toBe(409);
    expect(stale.json<ErrorBody>().error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { latestVersion: 2, savedByName: admin.loginName },
    });
    expect((await settings(id)).fields.map((f) => f.fieldRef)).toEqual([ref(1)]);
  });

  it('rejects a draft basis after another administrator applied it', async () => {
    const { id } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    const seen = (await settings(id)).basis;
    await check(id, seen);
    await apply(id, (await settings(id)).basis);
    const late = await save(id, seen, [field(2)]);
    expect(late.statusCode).toBe(409);
    expect(late.json<ErrorBody>().error.code).toBe('VERSION_CONFLICT');
  });

  it('saves only one of two concurrent writes on the same basis (BR-TE-08)', async () => {
    const { id } = await seedForm();
    const basis = (await settings(id)).basis;
    const [left, right] = await Promise.all([
      save(id, basis, [field(1)]),
      save(id, basis, [field(2)]),
    ]);
    expect([left.statusCode, right.statusCode].sort()).toEqual([200, 409]);
    expect((await settings(id)).draft?.version).toBe(2);
  });

  it('creates only one new draft when two administrators start editing an active form', async () => {
    const { id } = await seedForm();
    await activate(id);
    const basis = (await settings(id)).basis;
    const results = await Promise.all([save(id, basis, [field(1)]), save(id, basis, [field(2)])]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await db.formRevision.count({ where: { formId: id } })).toBe(2);
  });

  it('rejects invalid fields with the field path and reason', async () => {
    const { id } = await seedForm({ pageCount: 2 });
    const basis = (await settings(id)).basis;
    const cases: [FieldInput[], string, string][] = [
      [[{ ...field(1), fieldRef: 's0.p1' }], 'fields[0].fieldRef', 'field_ref_invalid'],
      [[field(1), { ...field(2), fieldRef: ref(1) }], 'fields[1].fieldRef', 'duplicate_field'],
      [[field(1, { label: '   ' })], 'fields[0].label', 'required'],
      [[field(1, { label: '가'.repeat(51) })], 'fields[0].label', 'too_long'],
      [[field(1, { label: '줄\n바꿈' })], 'fields[0].label', 'invalid_char'],
      [[field(1, { pageNo: 3 })], 'fields[0].pageNo', 'page_invalid'],
      [[field(1, { pageNo: 0 })], 'fields[0].pageNo', 'page_invalid'],
      [
        [field(1, { mode: 'value', sourceKey: 'p.unknown' })],
        'fields[0].sourceKey',
        'source_invalid',
      ],
      [[field(1, { mode: 'manual', fixedText: '남은 값' })], 'fields[0].mode', 'mode_mismatch'],
      [[field(1, { mode: 'value', sourceKey: 'common' })], 'fields[0].mode', 'mode_mismatch'],
      [
        [field(1, { mode: 'value', sourceKey: 'p.name', commonItemId: randomUUID() })],
        'fields[0].mode',
        'mode_mismatch',
      ],
      [[field(1, { mode: 'check', fixedText: '글' })], 'fields[0].mode', 'mode_mismatch'],
      [[field(1, { mode: 'fixed', defaultChecked: true })], 'fields[0].mode', 'mode_mismatch'],
      [
        [field(1, { mode: 'fixed', fixedText: '가'.repeat(501) })],
        'fields[0].fixedText',
        'too_long',
      ],
      [
        [field(1, { mode: 'fixed', fixedText: '널\u0000문자' })],
        'fields[0].fixedText',
        'invalid_char',
      ],
      // 줄바꿈은 \n과 \r\n만 받습니다. 홀로 쓴 \r은 제어 문자입니다(API 03 2절).
      [
        [field(1, { mode: 'fixed', fixedText: '홀로\r쓴 CR' })],
        'fields[0].fixedText',
        'invalid_char',
      ],
    ];
    for (const [fields, path, reason] of cases) {
      const response = await save(id, basis, fields);
      expect(response.statusCode, `${path} ${reason}`).toBe(400);
      expect(response.json<ErrorBody>().error).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field: path, reason }] },
      });
    }
    const unknown = await save(id, basis, [{ ...field(1), extra: 1 } as FieldInput]);
    expect(unknown.statusCode).toBe(400);
    expect((await settings(id)).draft?.version).toBe(1);
  });

  it('stores CRLF in fixed text as LF and counts it as one character (API 03 2절)', async () => {
    const { id } = await seedForm();
    const text = `${'가'.repeat(249)}\r\n${'나'.repeat(250)}`;
    const saved = await save(id, (await settings(id)).basis, [
      field(1, { mode: 'fixed', fixedText: text }),
    ]);
    expect(saved.statusCode, saved.body).toBe(200);
    expect((await settings(id)).fields[0]?.fixedText).toBe(text.replace('\r\n', '\n'));
  });

  it('rejects a deleted or missing common item as item_deleted and the date item as date_item', async () => {
    const { id } = await seedForm();
    const basis = (await settings(id)).basis;
    const gone = await commonItem('지움');
    await db.commonItem.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });
    // 날짜 항목은 C2와 같은 이유 코드입니다(2026-11-19 지휘 결정 R3-6). 작성 날짜는 w.y, w.m, w.d로 넣습니다.
    for (const [itemId, reason] of [
      [gone.id, 'item_deleted'],
      [randomUUID(), 'item_deleted'],
      [dateId, 'date_item'],
    ] as const) {
      const response = await save(id, basis, [
        field(1),
        field(2, { mode: 'value', sourceKey: 'common', commonItemId: itemId }),
      ]);
      expect(response.statusCode).toBe(400);
      expect(response.json<ErrorBody>().error).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field: 'fields[1].commonItemId', reason }] },
      });
    }
  });

  it('shows the later of the form row and draft saves in the C4 list (R7)', async () => {
    const { id } = await seedForm();
    const other = await fixtures.account({ role: 'admin' });
    const { cookie } = await fixtures.session(other.id);
    const saved = await request(
      'PUT',
      `${forms}/${id}/settings`,
      { basis: (await settings(id)).basis, fields: [field(1)] },
      { cookie },
    );
    expect(saved.statusCode, saved.body).toBe(200);
    type Item = { id: string; savedAt: string; savedByName: string };
    const listed = (await request('GET', forms)).json<{ items: Item[] }>().items;
    expect(listed.find((item) => item.id === id)).toMatchObject({
      savedByName: other.loginName,
      savedAt: saved.json<{ savedAt: string }>().savedAt,
    });
    // 양식 행이 더 늦게 바뀌면(사용 중지) 그 기록을 보입니다.
    const suspended = await request('POST', `${forms}/${id}/suspend`, {
      expected: { status: 'setup' },
    });
    expect(suspended.statusCode).toBe(200);
    const after = (await request('GET', forms)).json<{ items: Item[] }>().items;
    expect(after.find((item) => item.id === id)?.savedByName).toBe(admin.loginName);
  });

  it('lets exactly one of a link save and the common item deletion win', async () => {
    const { id } = await seedForm();
    const item = await commonItem('경합');
    const basis = (await settings(id)).basis;
    const [saved, removed] = await Promise.all([
      save(id, basis, [field(1, { mode: 'value', sourceKey: 'common', commonItemId: item.id })]),
      request('DELETE', `/api/v1/common-items/${item.id}`),
    ]);
    if (saved.statusCode === 200) {
      expect(removed.statusCode).toBe(409);
      expect(removed.json<ErrorBody>().error.code).toBe('COMMON_ITEM_LINKED');
    } else {
      expect(removed.statusCode).toBe(200);
      expect(saved.json<ErrorBody>().error.details).toMatchObject({
        fields: [{ field: 'fields[0].commonItemId', reason: 'item_deleted' }],
      });
    }
  });

  it('refuses deleted forms, staff accounts and reused request keys', async () => {
    const { id } = await seedForm();
    const basis = (await settings(id)).basis;
    const staff = await request(
      'PUT',
      `${forms}/${id}/settings`,
      { basis, fields: [] },
      { cookie: staffCookie },
    );
    expect(staff.json<ErrorBody>().error.code).toBe('ADMIN_REQUIRED');
    const key = randomUUID();
    expect((await save(id, basis, [field(1)], key)).statusCode).toBe(200);
    const reused = await save(id, basis, [field(2)], key);
    expect(reused.json<ErrorBody>().error.code).toBe('REQUEST_ID_REUSED');
    await db.form.update({ where: { id }, data: { deletedAt: new Date() } });
    const deleted = await save(id, basis, [field(1)]);
    expect(deleted.statusCode).toBe(404);
    expect(deleted.json<ErrorBody>().error).toMatchObject({
      code: 'TARGET_DELETED',
      details: { target: 'form' },
    });
    // 빈 글자이면 머리글을 붙이지 않습니다(request의 key 처리).
    const missingKey = await request(
      'PUT',
      `${forms}/${id}/settings`,
      { basis, fields: [] },
      {
        key: '',
      },
    );
    expect(missingKey.statusCode).toBe(400);
    expect(missingKey.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED');
  });

  it('answers REQUEST_CLOSED for a request number closed by a result check (BR-TE-05)', async () => {
    const { id } = await seedForm();
    const key = randomUUID();
    const closed = await request('POST', `/api/v1/requests/${key}/check`, undefined, {
      key: '',
    });
    expect(closed.statusCode).toBe(200);
    const response = await save(id, (await settings(id)).basis, [field(1)], key);
    expect(response.statusCode).toBe(409);
    expect(response.json<ErrorBody>().error.code).toBe('REQUEST_CLOSED');
    expect((await settings(id)).draft?.version).toBe(1);
  });

  it('ends the session when the account is suspended while waiting on its lock (BR-TE-10)', async () => {
    const { id } = await seedForm();
    const basis = (await settings(id)).basis;
    const actor = await fixtures.account({ role: 'admin' });
    const { cookie } = await fixtures.session(actor.id);
    await fixtures.q('BEGIN');
    try {
      await fixtures.q('SELECT id FROM staff_accounts WHERE id = $1 FOR UPDATE', [actor.id]);
      await fixtures.q(`UPDATE staff_accounts SET status = 'suspended' WHERE id = $1`, [actor.id]);
      const pending = request(
        'PUT',
        `${forms}/${id}/settings`,
        { basis, fields: [field(1)] },
        { cookie },
      );
      await expect.poll(() => countLockWaiters(fixtures), { timeout: 2500 }).toBeGreaterThan(0);
      await fixtures.q('COMMIT');
      const response = await pending;
      expect(response.statusCode).toBe(401);
      expect(response.json<ErrorBody>().error.code).toBe('SESSION_ENDED');
    } finally {
      await fixtures.q('ROLLBACK');
    }
    expect((await settings(id)).draft?.version).toBe(1);
  });

  it('rechecks the administrator role after waiting on the account lock (R11)', async () => {
    const { id } = await seedForm();
    const basis = (await settings(id)).basis;
    const actor = await fixtures.account({ role: 'admin' });
    const { cookie } = await fixtures.session(actor.id);
    await fixtures.q('BEGIN');
    try {
      await fixtures.q('SELECT id FROM staff_accounts WHERE id = $1 FOR UPDATE', [actor.id]);
      await fixtures.q(
        'UPDATE staff_accounts SET role = $2, recovery_email = NULL, recovery_email_verified_at = NULL WHERE id = $1',
        [actor.id, 'staff'],
      );
      const pending = request(
        'PUT',
        `${forms}/${id}/settings`,
        { basis, fields: [field(1)] },
        { cookie },
      );
      await expect.poll(() => countLockWaiters(fixtures), { timeout: 2500 }).toBeGreaterThan(0);
      await fixtures.q('COMMIT');
      const response = await pending;
      expect(response.statusCode).toBe(403);
      expect(response.json<ErrorBody>().error.code).toBe('ADMIN_REQUIRED');
    } finally {
      await fixtures.q('ROLLBACK');
    }
    expect((await settings(id)).draft?.version).toBe(1);
  });
});

describe('C12 대조 완료 기록', () => {
  it('records chosen checks, raises the version and returns all check times', async () => {
    const { id, draftId } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    const key = randomUUID();
    const partial = await check(id, (await settings(id)).basis, ['preview', 'pdf'], key);
    expect(partial.statusCode, partial.body).toBe(200);
    const body = partial.json<{ id: string; version: number; checks: Record<string, unknown> }>();
    expect(body).toMatchObject({ id: draftId, version: 3, checks: { hwp: null, print: null } });
    expect(typeof body.checks['preview']).toBe('string');
    expect(typeof body.checks['pdf']).toBe('string');
    const replay = await check(
      id,
      { appliedRevisionId: null, draftRevisionId: draftId, draftVersion: 2 },
      ['preview', 'pdf'],
      key,
    );
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(partial.json());
  });

  it('refuses while undecided fields remain and on a stale basis', async () => {
    const { id } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1), field(2, { mode: null })]);
    const basis = (await settings(id)).basis;
    const notReady = await check(id, basis);
    expect(notReady.statusCode).toBe(409);
    expect(notReady.json<ErrorBody>().error).toMatchObject({
      code: 'FORM_NOT_READY',
      details: { undecidedCount: 1 },
    });
    const stale = await check(id, { ...basis, draftVersion: 1 });
    expect(stale.json<ErrorBody>().error.code).toBe('VERSION_CONFLICT');
  });

  it('rejects empty, unknown or repeated kinds', async () => {
    const { id } = await seedForm();
    const basis = (await settings(id)).basis;
    for (const kinds of [[], ['paper'], ['pdf', 'pdf']]) {
      const response = await check(id, basis, kinds);
      expect(response.statusCode).toBe(400);
      expect(response.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED');
    }
  });

  it('requires a draft revision (the screen saves before checking)', async () => {
    const { id } = await seedForm();
    await activate(id);
    const response = await check(id, (await settings(id)).basis);
    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'basis.draftRevisionId', reason: 'required' }] },
    });
  });
});

describe('C14 직원에게 적용', () => {
  it('applies the checked draft and makes the form active for new work', async () => {
    const { id, draftId } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    await check(id, (await settings(id)).basis);
    const key = randomUUID();
    const basis = (await settings(id)).basis;
    const applied = await apply(id, basis, key);
    expect(applied.statusCode, applied.body).toBe(200);
    expect(applied.json()).toMatchObject({
      revisionNo: 1,
      appliedByName: admin.loginName,
      status: 'active',
    });
    expect(Object.keys(applied.json<Record<string, unknown>>()).sort()).toEqual([
      'appliedAt',
      'appliedByName',
      'revisionNo',
      'status',
    ]);
    const replay = await apply(id, basis, key);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.json()).toEqual(applied.json());
    const row = await db.form.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ appliedRevisionId: draftId, draftRevisionId: null });
  });

  // 2026-11-27 사용자 결정(ROOT8.7.2.4.6): 필수 대조는 미리보기 하나입니다. `missingChecks`에는 빠진 필수 대조만 담습니다.
  // 이전 기대값: 미리보기·인쇄만 한 판에서 `missingChecks: ['hwp', 'pdf']`.
  it('reports a missing preview check and undecided fields without applying', async () => {
    const { id } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1), field(2, { mode: 'value' })]);
    await db.formRevision.updateMany({
      where: { formId: id },
      data: { checkHwpAt: new Date(), checkPdfAt: new Date(), checkPrintAt: new Date() },
    });
    const response = await apply(id, (await settings(id)).basis);
    expect(response.statusCode).toBe(409);
    expect(response.json<ErrorBody>().error).toMatchObject({
      code: 'FORM_NOT_READY',
      details: { missingChecks: ['preview'], undecidedCount: 1 },
    });
    expect((await db.form.findUniqueOrThrow({ where: { id } })).appliedRevisionId).toBeNull();
  });

  it('applies with only the preview check (HWP, PDF and print are optional)', async () => {
    const { id, draftId } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    expect((await check(id, (await settings(id)).basis, ['preview'])).statusCode).toBe(200);
    const applied = await apply(id, (await settings(id)).basis);
    expect(applied.statusCode, applied.body).toBe(200);
    const row = await db.form.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ appliedRevisionId: draftId, draftRevisionId: null });
  });

  it('still refuses when nothing was checked', async () => {
    const { id } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    const response = await apply(id, (await settings(id)).basis);
    expect(response.statusCode).toBe(409);
    expect(response.json<ErrorBody>().error).toMatchObject({
      code: 'FORM_NOT_READY',
      details: { missingChecks: ['preview'], undecidedCount: 0 },
    });
  });

  it('keeps a suspended form suspended after applying', async () => {
    const { id } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    await check(id, (await settings(id)).basis);
    const suspended = await request('POST', `${forms}/${id}/suspend`, {
      expected: { status: 'setup' },
    });
    expect(suspended.statusCode).toBe(200);
    const applied = await apply(id, (await settings(id)).basis);
    expect(applied.json()).toMatchObject({ status: 'suspended' });
    const resumed = await request('POST', `${forms}/${id}/resume`, {
      expected: { status: 'suspended' },
    });
    expect(resumed.json()).toEqual({ status: 'active' });
  });

  it('rejects a stale basis, a missing draft and a deleted form', async () => {
    const { id } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    await check(id, (await settings(id)).basis);
    const basis = (await settings(id)).basis;
    const stale = await apply(id, { ...basis, draftVersion: 2 });
    expect(stale.json<ErrorBody>().error.code).toBe('VERSION_CONFLICT');
    expect((await apply(id, basis)).statusCode).toBe(200);
    const again = await apply(id, (await settings(id)).basis);
    expect(again.json<ErrorBody>().error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'basis.draftRevisionId', reason: 'required' }] },
    });
    await db.form.update({ where: { id }, data: { deletedAt: new Date() } });
    const deleted = await apply(id, basis);
    expect(deleted.statusCode).toBe(404);
    expect(deleted.json<ErrorBody>().error.code).toBe('TARGET_DELETED');
  });

  it('applies only once when two administrators apply the same draft', async () => {
    const { id } = await seedForm();
    await save(id, (await settings(id)).basis, [field(1)]);
    await check(id, (await settings(id)).basis);
    const basis = (await settings(id)).basis;
    const results = await Promise.all([apply(id, basis), apply(id, basis)]);
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
  });
});

// 어떤 시험을 단독으로 실행해도 rhwp WASM을 처음 불러오고 파일을 검사할 시간이 필요합니다.
describe('C13 가상값 PDF', { timeout: 20_000 }, () => {
  let currentForm = '';

  function waitForRenderStart() {
    // 신호가 오지 않아도 시험 시계와 앱을 정리할 수 있도록 실제 시간으로 기다립니다.
    const deadline = AbortSignal.timeout(10_000);
    return new Promise<AbortSignal>((resolve, reject) => {
      const onTimeout = () => {
        notifyRenderStarted = undefined;
        reject(new Error('C13 렌더 시작 신호를 받지 못했습니다.'));
      };
      deadline.addEventListener('abort', onTimeout, { once: true });
      notifyRenderStarted = (signal) => {
        notifyRenderStarted = undefined;
        deadline.removeEventListener('abort', onTimeout);
        resolve(signal);
      };
    });
  }

  function upload(
    meta: unknown,
    file: Buffer,
    { cookie = adminCookie, target = app, complete = true } = {},
  ) {
    const boundary = `test-${randomUUID()}`;
    const head = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="meta"',
      '',
      JSON.stringify(meta),
      `--${boundary}`,
      'Content-Disposition: form-data; name="file"; filename="check.hwpx"',
      'Content-Type: application/octet-stream',
      '',
      '',
    ].join('\r\n');
    const options = appRequest('POST', `${forms}/${currentForm}/settings/check-pdf`, { cookie });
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

  async function ready() {
    const { id } = await seedForm();
    currentForm = id;
    await save(id, (await settings(id)).basis, [field(1)]);
    return (await settings(id)).basis;
  }

  it('renders the uploaded virtual-value file to a PDF and removes the upload (BR-TE-17)', async () => {
    const basis = await ready();
    const response = await upload({ basis }, await blankForm('01-tax', '.hwpx'));
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    expect(renderedFormats).toEqual(['hwpx']);
    expect(renderedPaths).toHaveLength(1);
    await expect(access(renderedPaths[0]!)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('works without a request key because nothing is saved', async () => {
    const basis = await ready();
    const response = await upload({ basis }, await blankForm('02-certificate', '.hwp'));
    expect(response.statusCode, response.body).toBe(200);
    expect(renderedFormats).toEqual(['hwp']);
  });

  it('rejects a stale basis before rendering', async () => {
    const basis = await ready();
    const response = await upload({ basis: { ...basis, draftVersion: 1 } }, Buffer.from('x'));
    expect(response.statusCode).toBe(409);
    expect(response.json<ErrorBody>().error.code).toBe('VERSION_CONFLICT');
    expect(renderedPaths).toHaveLength(0);
  });

  it('rejects PDFs, unknown files and oversized files before rendering', async () => {
    const basis = await ready();
    const pdf = await upload({ basis }, Buffer.from('%PDF-1.7'));
    expect(pdf.statusCode).toBe(415);
    expect(pdf.json<ErrorBody>().error.details).toEqual({ reason: 'pdf' });
    const unknown = await upload({ basis }, Buffer.from('plain text'));
    expect(unknown.json<ErrorBody>().error.details).toEqual({ reason: 'format' });
    const large = await upload({ basis }, Buffer.alloc(30 * 1024 * 1024 + 1));
    expect(large.statusCode).toBe(413);
    expect(large.json<ErrorBody>().error).toMatchObject({
      code: 'FILE_TOO_LARGE',
      details: { maxBytes: 30 * 1024 * 1024 },
    });
    expect(renderedPaths).toHaveLength(0);
  });

  it('answers a render failure as CONVERT_FAILED render and removes the upload', async () => {
    const basis = await ready();
    renderMode = 'fail';
    const response = await upload({ basis }, await blankForm('01-tax', '.hwpx'));
    expect(response.statusCode).toBe(500);
    expect(response.json<ErrorBody>().error).toMatchObject({
      code: 'CONVERT_FAILED',
      details: { failures: [{ documentId: null, reason: 'render', retryable: false }] },
    });
    await expect(access(renderedPaths[0]!)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('answers a timeout as retryable CONVERT_FAILED and a full queue as SERVER_BUSY', async () => {
    const timeoutMs = 300;
    const target = await buildApp({
      env: { ...testEnv(), PDF_CONCURRENCY: 1, PDF_QUEUE_MAX: 0, PDF_TIMEOUT_MS: timeoutMs },
      prisma: db,
      formStorage,
      pdfRenderer,
    });
    let first: ReturnType<typeof upload> | undefined;
    try {
      const basis = await ready();
      const file = await blankForm('01-tax', '.hwpx');
      await target.ready();
      // 파일 검사와 WASM 초기화가 끝나도 시험에서 시계를 움직이기 전에는 시간이 흐르지 않습니다.
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      renderMode = 'hang';
      const started = waitForRenderStart();
      first = upload({ basis }, file, { target });
      const signal = await started;
      const busy = await upload({ basis }, file, { target });
      expect(busy.statusCode).toBe(503);
      expect(busy.headers['retry-after']).toBe('2');
      expect(busy.json<ErrorBody>().error.code).toBe('SERVER_BUSY');
      await vi.advanceTimersByTimeAsync(timeoutMs);
      const timedOut = await first;
      expect(timedOut.statusCode).toBe(500);
      expect(timedOut.json<ErrorBody>().error).toMatchObject({
        code: 'CONVERT_FAILED',
        details: { failures: [{ documentId: null, reason: 'timeout', retryable: true }] },
      });
      expect(signal.aborted).toBe(true);
      await expect(access(renderedPaths[0]!)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      vi.useRealTimers();
      renderMode = 'ok';
      releaseRender?.();
      await Promise.allSettled([first]);
      await target.close();
    }
  });

  it('counts the wait in the limit and answers CONVERT_FAILED timeout instead of waiting on (R2)', async () => {
    const timeoutMs = 400;
    const target = await buildApp({
      env: { ...testEnv(), PDF_CONCURRENCY: 1, PDF_QUEUE_MAX: 1, PDF_TIMEOUT_MS: timeoutMs },
      prisma: db,
      formStorage,
      pdfRenderer,
    });
    const renderSpy = vi.spyOn(PdfQueue.prototype, 'render');
    let first: ReturnType<typeof upload> | undefined;
    let second: ReturnType<typeof upload> | undefined;
    try {
      const basis = await ready();
      const file = await blankForm('01-tax', '.hwpx');
      await target.ready();
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      // 첫 렌더가 시간을 넘겨도 끝나지 않고 자리를 잡고 있게 합니다. 두 번째는 기다리기만 하다 시간을 넘깁니다.
      renderMode = 'stuck';
      const startTime = Date.now();
      const started = waitForRenderStart();
      first = upload({ basis }, file, { target });
      await started;
      const queueEvents = new EventTarget();
      const queued = once(queueEvents, 'queued', { signal: AbortSignal.timeout(10_000) });
      renderSpy.mockImplementationOnce(function (this: PdfQueue, file, options) {
        // 원래 함수는 첫 await 전에 대기열에 요청을 넣습니다.
        renderSpy.mockRestore();
        const rendering = this.render(file, options);
        queueEvents.dispatchEvent(new Event('queued'));
        return rendering;
      });
      second = upload({ basis }, file, { target });
      await queued;
      expect(Date.now()).toBe(startTime);
      await vi.advanceTimersByTimeAsync(timeoutMs);
      const waited = await second;
      expect(waited.statusCode).toBe(500);
      expect(waited.json<ErrorBody>().error).toMatchObject({
        code: 'CONVERT_FAILED',
        details: { failures: [{ documentId: null, reason: 'timeout', retryable: true }] },
      });
      // 기다리던 요청은 렌더를 시작하지 않고 빠집니다.
      expect(renderedPaths).toHaveLength(1);
      expect((await first).statusCode).toBe(500);
    } finally {
      renderSpy.mockRestore();
      vi.useRealTimers();
      // 실패 뒤 늦게 렌더를 시작한 요청도 끝낼 수 있게 합니다.
      renderMode = 'ok';
      releaseRender?.();
      await Promise.allSettled([first, second]);
      await target.close();
    }
  });

  it('aborts the render when the client disconnects over real HTTP (R2)', async () => {
    const target = await buildApp({ env: testEnv(), prisma: db, formStorage, pdfRenderer });
    const client = new AbortController();
    try {
      const basis = await ready();
      await target.listen({ host: '127.0.0.1', port: 0 });
      const address = target.server.address();
      if (!address || typeof address === 'string') throw new Error('시험 서버 주소가 없습니다.');
      renderMode = 'hang';
      const boundary = `test-${randomUUID()}`;
      const body = Buffer.concat([
        Buffer.from(
          [
            `--${boundary}`,
            'Content-Disposition: form-data; name="meta"',
            '',
            JSON.stringify({ basis }),
            `--${boundary}`,
            'Content-Disposition: form-data; name="file"; filename="check.hwpx"',
            'Content-Type: application/octet-stream',
            '',
            '',
          ].join('\r\n'),
        ),
        await blankForm('01-tax', '.hwpx'),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const started = waitForRenderStart();
      const sent = fetch(
        `http://127.0.0.1:${address.port}${forms}/${currentForm}/settings/check-pdf`,
        {
          method: 'POST',
          headers: {
            ...appHeaders('POST'),
            cookie: adminCookie,
            'content-type': `multipart/form-data; boundary=${boundary}`,
          },
          body,
          signal: client.signal,
        },
      ).catch(() => undefined);
      const signal = await started;
      expect(signal.aborted).toBe(false);
      const aborted = once(signal, 'abort', { signal: AbortSignal.timeout(5_000) });
      client.abort();
      await Promise.all([sent, aborted]);
      expect(signal.aborted).toBe(true);
    } finally {
      client.abort();
      renderMode = 'ok';
      releaseRender?.();
      await target.close();
    }
  });

  it('refuses staff accounts and requires a draft', async () => {
    const basis = await ready();
    const staff = await upload({ basis }, Buffer.from('x'), { cookie: staffCookie });
    expect(staff.statusCode).toBe(403);
    expect(staff.json<ErrorBody>().error.code).toBe('ADMIN_REQUIRED');
    await check(currentForm, basis);
    await apply(currentForm, (await settings(currentForm)).basis);
    const noDraft = await upload({ basis: (await settings(currentForm)).basis }, Buffer.from('x'));
    expect(noDraft.statusCode).toBe(400);
    expect(noDraft.json<ErrorBody>().error.details).toMatchObject({
      fields: [{ field: 'basis.draftRevisionId', reason: 'required' }],
    });
  });

  it('rejects malformed meta before reading the file', async () => {
    await ready();
    const response = await upload({ basis: null }, Buffer.from('x'));
    expect(response.statusCode).toBe(400);
    expect(response.json<ErrorBody>().error.code).toBe('VALIDATION_FAILED');
  });
});
