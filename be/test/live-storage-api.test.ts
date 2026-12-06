import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { fromBufferPromise } from 'yauzl';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { ChromiumPdfRenderer } from '../src/lib/chromium-pdf.js';
import { configuredStorage } from '../src/lib/local-storage.js';
import { createPrisma } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { codeOf, FakeMailer } from './helpers/fake-mailer.js';
import { appHeaders, Fixtures, testEnv } from './helpers/fixtures.js';

type Save = { id: string; version: number };
type Items = { items: { id: string }[] };
type Basis = { appliedRevisionId: string | null; draftRevisionId: string; draftVersion: number };
type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

class LiveClient {
  private cookie = '';
  constructor(private readonly base: string) {}

  async request(
    code: string,
    method: Method,
    path: string,
    { body, status = 200, key }: { body?: object; status?: number; key?: string } = {},
  ) {
    const headers = new Headers(appHeaders(method));
    if (this.cookie) headers.set('cookie', this.cookie);
    if (key) headers.set('idempotency-key', key);
    if (body && !(body instanceof FormData)) headers.set('content-type', 'application/json');
    const response = await fetch(this.base + '/api/v1' + path, {
      method,
      headers,
      ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(90_000),
    });
    if (response.status !== status) {
      const error = (await response.json().catch(() => ({}))) as {
        error?: { code?: string; details?: unknown };
      };
      expect(response.status, code + ' ' + JSON.stringify(error.error)).toBe(status);
    }
    expect(response.headers.get('cache-control'), code).toBe('no-store');
    const cookie = response.headers.getSetCookie()[0]?.split(';', 1)[0];
    if (cookie) this.cookie = cookie;
    return response;
  }

  async json<T>(...args: Parameters<LiveClient['request']>): Promise<T> {
    return (await (await this.request(...args)).json()) as T;
  }
}

function multipart(meta: object, file: Uint8Array<ArrayBuffer>, name = 'blank.hwpx') {
  const data = new FormData();
  data.set('meta', JSON.stringify(meta));
  data.set('file', new Blob([file], { type: 'application/octet-stream' }), name);
  return data;
}

async function binary(response: Response) {
  const bytes = Buffer.from(await response.arrayBuffer());
  expect(Number(response.headers.get('content-length'))).toBe(bytes.length);
  return bytes;
}

function expectPdf(bytes: Buffer) {
  expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  expect(bytes.subarray(-32).toString('ascii')).toContain('%%EOF');
}

async function checkPdfZip(bytes: Buffer) {
  const zip = await fromBufferPromise(bytes, { lazyEntries: true });
  const names: string[] = [];
  try {
    for await (const entry of zip.eachEntry()) {
      names.push(entry.fileName);
      const stream = await zip.openReadStreamPromise(entry);
      expectPdf(Buffer.concat((await stream.toArray()) as Buffer[]));
    }
  } finally {
    zip.close();
  }
  expect(names.sort()).toEqual(['다른 문서.pdf', '수정한 문서.pdf']);
}

// 적용 판 보호 트리거는 행 DELETE를 거절합니다. 전용 시험 DB에서만 표를 비웁니다.
async function resetLiveData(fixtures: Fixtures) {
  await fixtures.q(`TRUNCATE staff_accounts, installation, login_throttles, access_logs, permission_changes,
    patients, cases, common_item_list, common_items, forms, form_revisions, form_fields,
    save_requests, deleted_ids, released_files CASCADE`);
}

// 기존 Chromium 시험과 함께 켭니다. Playwright Chromium이 설치되어 있어야 합니다.
it.skipIf(process.env['WCCM_CHROMIUM_TEST'] !== '1')(
  '실제 HTTP로 A1~A3, B3~B23, C1~C27과 PDF ZIP 왕복',
  async () => {
    const databaseUrl = testDatabaseUrl();
    const fixtures = new Fixtures();
    const directory = await mkdtemp(join(tmpdir(), 'wccm-live-'));
    const env = loadEnv({
      ...testEnv(),
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      STORAGE_MODE: 'local',
      LOCAL_STORAGE_DIR: directory,
    });
    const prisma = createPrisma(databaseUrl);
    const mailer = new FakeMailer();
    const pdfRenderer = new ChromiumPdfRenderer({ fontDir: env.PDF_FONT_DIR });
    const app = await buildApp({ env, prisma, mailer, pdfRenderer, ...configuredStorage(env) });
    app.addHook('onClose', () => pdfRenderer.close());
    await fixtures.connect();
    try {
      await resetLiveData(fixtures);
      const base = await app.listen({ host: '127.0.0.1', port: 0 });
      const client = new LiveClient(base);
      const { caseId, casePath } = await createCase(client, mailer);
      await createDocuments(client, caseId, casePath, directory);
      await client.request('B21', 'DELETE', casePath, { status: 204, key: randomUUID() });
      expect(await client.json('B11 삭제 후', 'GET', casePath, { status: 404 })).toMatchObject({
        error: { code: 'TARGET_DELETED' },
      });
      await client.request('A4', 'POST', '/auth/logout', { status: 204 });
    } finally {
      try {
        await app.close();
        await resetLiveData(fixtures);
      } finally {
        await Promise.all([
          prisma.$disconnect(),
          fixtures.client.end(),
          rm(directory, { recursive: true, force: true }),
        ]);
      }
    }
  },
  180_000,
);

async function createCase(client: LiveClient, mailer: FakeMailer) {
  const adminId = randomUUID();
  const password = '2468';
  expect(await client.json('A1', 'GET', '/setup')).toEqual({ installed: false });
  const admin = await client.json<{ loginName: string }>('A2', 'POST', '/setup', {
    status: 201,
    body: { id: adminId, name: '시연관리자', password, passwordConfirm: password },
  });
  expect(await client.json('A1 설정 후', 'GET', '/setup')).toEqual({ installed: true });
  expect(
    await client.json('A3', 'POST', '/auth/login', {
      body: { loginName: admin.loginName, password },
    }),
  ).toMatchObject({ id: adminId, setupStep: 'verify_email' });
  await client.request('A9', 'POST', '/me/recovery-email/code', {
    key: randomUUID(),
    body: { email: 'live-admin@example.test' },
  });
  expect(
    await client.json('A10', 'POST', '/me/recovery-email/verify', {
      key: randomUUID(),
      body: { code: codeOf(mailer.sent[0]) },
    }),
  ).toMatchObject({ setupStep: null });

  const staffId = randomUUID();
  await client.request('A15', 'POST', '/staff-accounts', {
    status: 201,
    key: randomUUID(),
    body: {
      id: staffId,
      name: '시연직원',
      initialPassword: password,
      initialPasswordConfirm: password,
    },
  });
  const patientId = randomUUID();
  const patientPath = '/patients/' + patientId;
  const rrn = '0001013000000';
  const patient = {
    name: '시연환자',
    phoneCountry: '+82',
    phoneNumber: '010-0000-0000',
    address: '시연용 주소',
    occupation: '시연용 직업',
  };
  expect(await client.json('B4', 'POST', '/patients/rrn-check', { body: { rrn } })).toEqual({
    duplicate: false,
  });
  const patientSave = await client.json<Save>('B5', 'POST', '/patients', {
    status: 201,
    key: randomUUID(),
    body: { id: patientId, rrn, ...patient },
  });
  expect(patientSave).toMatchObject({ id: patientId, version: 1 });
  expect(
    await client.json('B3', 'POST', '/patients/search', { body: { query: patient.name, page: 1 } }),
  ).toMatchObject({ items: [{ id: patientId, name: patient.name }] });
  const patientRead = await client.json('B6', 'GET', patientPath);
  expect(patientRead).toMatchObject({ id: patientId, rrnMasked: '000101-3******' });
  expect(patientRead).not.toHaveProperty('rrn');
  expect(await client.json('B7', 'POST', patientPath + '/rrn/reveal')).toEqual({ rrn });
  await client.request('B8', 'PUT', patientPath, {
    key: randomUUID(),
    body: { ...patient, occupation: '수정한 직업', version: patientSave.version },
  });
  expect(await client.json('B6 수정 후', 'GET', patientPath)).toMatchObject({
    occupation: '수정한 직업',
  });

  const caseId = randomUUID();
  const casePath = '/cases/' + caseId;
  await client.request('B10', 'POST', '/cases', {
    status: 201,
    key: randomUUID(),
    body: { id: caseId, patientId, name: '시연 사건' },
  });
  expect(await client.json('B9', 'GET', patientPath + '/cases')).toMatchObject({
    items: [{ id: caseId }],
  });
  expect(await client.json('B11', 'GET', casePath)).toMatchObject({
    id: caseId,
    status: 'in_progress',
    assignee: { id: adminId },
  });

  const basic = await client.json<Save>('B12', 'GET', casePath + '/basic');
  const caseName = '수정한 시연 사건';
  await client.request('B13', 'PUT', casePath + '/basic', {
    key: randomUUID(),
    body: { version: basic.version, name: caseName, diagnoses: [] },
  });
  expect(await client.json('B12 저장 후', 'GET', casePath + '/basic')).toMatchObject({
    name: caseName,
  });
  const progress = await client.json<{ version: number; stages: { code: string }[] }>(
    'B14',
    'GET',
    casePath + '/progress',
  );
  expect(progress.stages).toHaveLength(10);
  await client.request('B15', 'PUT', casePath + '/progress', {
    key: randomUUID(),
    body: {
      version: progress.version,
      stages: progress.stages.map(({ code }, index) => ({
        code,
        isDone: index === 0,
        doneDate: null,
        assigneeId: null,
        note: null,
      })),
    },
  });
  const savedProgress = await client.json<{ stages: { code: string; isDone: boolean }[] }>(
    'B14 저장 후',
    'GET',
    casePath + '/progress',
  );
  expect(savedProgress.stages[0]).toMatchObject({ code: progress.stages[0]?.code, isDone: true });
  const log = await client.json<Save>('B16', 'GET', casePath + '/disaster-log');
  await client.request('B17', 'PUT', casePath + '/disaster-log', {
    key: randomUUID(),
    body: { version: log.version, body: '시연 재해일지' },
  });
  expect(await client.json('B16 저장 후', 'GET', casePath + '/disaster-log')).toMatchObject({
    body: '시연 재해일지',
  });
  expect(await client.json('B23', 'GET', '/me/cases')).toMatchObject({ items: [{ id: caseId }] });

  expect(
    await client.json('B18', 'POST', casePath + '/handover', {
      key: randomUUID(),
      body: { expected: { assigneeId: adminId, status: 'in_progress' }, newAssigneeId: staffId },
    }),
  ).toMatchObject({ assignee: { id: staffId } });
  expect(
    await client.json('B19', 'POST', casePath + '/complete', {
      key: randomUUID(),
      body: { expected: { assigneeId: staffId, status: 'in_progress' } },
    }),
  ).toMatchObject({ status: 'completed' });
  expect(
    await client.json('B20', 'POST', casePath + '/reopen', {
      key: randomUUID(),
      body: { expected: { assigneeId: staffId, status: 'completed' } },
    }),
  ).toMatchObject({ status: 'in_progress' });
  expect(
    await client.json('B22', 'POST', '/cases/search', {
      body: {
        patientName: patient.name,
        diagnosisText: '',
        category: null,
        assignee: 'all',
        status: 'in_progress',
        sort: 'created_desc',
        page: 1,
      },
    }),
  ).toMatchObject({ items: [{ id: caseId, name: caseName }] });
  return { caseId, casePath };
}

async function createDocuments(
  client: LiveClient,
  caseId: string,
  casePath: string,
  directory: string,
) {
  const itemId = randomUUID();
  const unusedId = randomUUID();
  const list = await client.json<{ version: number }>('C1', 'GET', '/common-items');
  const common = await client.json<Save>('C2', 'PUT', '/common-items', {
    key: randomUUID(),
    body: {
      version: list.version,
      items: [
        { id: itemId, name: '기관' },
        { id: unusedId, name: '임시 항목' },
      ],
    },
  });
  expect(
    await client.json('C3', 'DELETE', '/common-items/' + unusedId, { key: randomUUID() }),
  ).toMatchObject({ previousListVersion: common.version });
  expect(await client.json('C1 삭제 후', 'GET', '/common-items')).toMatchObject({
    items: [{ id: itemId }],
  });

  const blank = await readFile(
    new URL('../../docs/forms/01-tax/1.(붙임) 국세 증명발급 민원신청서.hwpx', import.meta.url),
  );
  const formId = randomUUID();
  const formPath = '/forms/' + formId;
  const upload = multipart(
    { id: formId, groupCode: 1, name: '시연 양식', editionLabel: '시연판' },
    blank,
  );
  const formRequest = randomUUID();
  const blocked = join(directory, 'objects');
  await writeFile(blocked, '저장 폴더 자리에 놓인 시험 파일');
  const failure = await client.request('C5 저장소 실패', 'POST', '/forms', {
    status: 503,
    key: formRequest,
    body: upload,
  });
  expect(failure.headers.get('retry-after')).toBeTruthy();
  const failedBody = await failure.text();
  expect(JSON.parse(failedBody)).toMatchObject({ error: { code: 'SERVER_BUSY' } });
  expect(failedBody).not.toContain(JSON.stringify(directory).slice(1, -1));
  expect(await client.json('C4 실패 후', 'GET', '/forms')).toMatchObject({ items: [] });
  await rm(blocked);
  expect(
    await client.json('C5', 'POST', '/forms', {
      status: 201,
      key: formRequest,
      body: upload,
    }),
  ).toMatchObject({ id: formId, status: 'setup', fileFormat: 'hwpx' });
  expect(await client.json('C4', 'GET', '/forms')).toMatchObject({
    items: [{ id: formId, status: 'setup' }],
  });
  expect(await binary(await client.request('C9', 'GET', formPath + '/file'))).toEqual(blank);
  const settings = formPath + '/settings';
  const readBasis = async () => (await client.json<{ basis: Basis }>('C10', 'GET', settings)).basis;
  expect(
    await client.json('C11', 'PUT', settings, {
      key: randomUUID(),
      body: {
        basis: await readBasis(),
        fields: [
          {
            fieldRef: 's0.p1.t0.c1.p0',
            label: '수기 입력',
            pageNo: 1,
            sortOrder: 1,
            mode: 'manual',
            sourceKey: null,
            commonItemId: null,
            fixedText: null,
            defaultChecked: null,
          },
        ],
      },
    }),
  ).toMatchObject({ undecidedCount: 0 });
  expectPdf(
    await binary(
      await client.request('C13', 'POST', settings + '/check-pdf', {
        body: multipart({ basis: await readBasis() }, blank),
      }),
    ),
  );
  await client.request('C12', 'POST', settings + '/checks', {
    key: randomUUID(),
    body: { basis: await readBasis(), kinds: ['preview', 'hwp', 'pdf', 'print'] },
  });
  expect(
    await client.json('C14', 'POST', settings + '/apply', {
      key: randomUUID(),
      body: { basis: await readBasis() },
    }),
  ).toMatchObject({ status: 'active' });
  expect(
    await client.json('C6', 'POST', formPath + '/suspend', {
      key: randomUUID(),
      body: { expected: { status: 'active' } },
    }),
  ).toEqual({ status: 'suspended' });
  expect(await client.json('C15 중지 후', 'GET', '/selectable-forms')).toEqual({ items: [] });
  expect(
    await client.json('C7', 'POST', formPath + '/resume', {
      key: randomUUID(),
      body: { expected: { status: 'suspended' } },
    }),
  ).toEqual({ status: 'active' });
  expect(await client.json('C15', 'GET', '/selectable-forms')).toMatchObject({
    items: [{ id: formId }],
  });

  const jobId = randomUUID();
  const jobPath = '/document-jobs/' + jobId;
  await client.request('C16', 'POST', casePath + '/document-jobs', {
    status: 201,
    key: randomUUID(),
    body: { id: jobId, formIds: [formId] },
  });
  await client.request('C8', 'DELETE', formPath, { status: 204, key: randomUUID() });
  expect(await client.json('C15 삭제 후', 'GET', '/selectable-forms')).toEqual({ items: [] });
  expect(await client.json('C17', 'GET', jobPath)).toMatchObject({
    forms: [{ formId }],
    commonItems: [{ id: itemId }],
    patient: { occupation: '수정한 직업' },
  });
  expect(await binary(await client.request('C18', 'GET', jobPath + formPath + '/file'))).toEqual(
    blank,
  );

  const documents = casePath + '/documents';
  const meta = {
    authorValue: '시연 작성자',
    writeDate: '2026-11-21',
    commonValues: [{ commonItemId: itemId, value: '시연 기관' }],
  };
  async function save(name: string) {
    return client.json<Save>('C24', 'POST', documents, {
      status: 201,
      key: randomUUID(),
      body: multipart({ ...meta, name, id: randomUUID(), formId, jobId }, blank),
    });
  }
  const first = await save('첫 문서');
  const second = await save('다른 문서');
  const document = '/documents/' + first.id;
  expect(await client.json('C19', 'GET', casePath + '/last-common-values')).toMatchObject({
    items: [{ commonItemId: itemId, value: '시연 기관' }],
  });
  expect(await client.json('C21', 'GET', document)).toMatchObject({
    id: first.id,
    fileFormat: 'hwpx',
  });
  expect(await client.json('C23', 'GET', document + '/edit-values')).toMatchObject({
    document: { id: first.id },
    commonValues: meta.commonValues,
  });
  const edited = await readFile(
    new URL('../../docs/forms/01-tax/기준-카카오톡-20201101-국세증명신청서.hwp', import.meta.url),
  );
  const updated = await client.json<Save>('C25', 'PUT', document, {
    key: randomUUID(),
    body: multipart({ ...meta, name: '수정한 문서', version: first.version }, edited, 'edited.hwp'),
  });
  expect(updated.version).toBe(first.version + 1);
  const file = document + '/file?version=' + updated.version;
  expect(await binary(await client.request('C22 원본', 'GET', file + '&format=original'))).toEqual(
    edited,
  );
  expectPdf(await binary(await client.request('C22 PDF', 'GET', file + '&format=pdf')));
  const zip = await client.request('C27 PDF ZIP', 'POST', '/documents/export', {
    body: {
      caseId,
      format: 'pdf',
      allowPartial: false,
      documents: [
        { id: first.id, version: updated.version },
        { id: second.id, version: second.version },
      ],
    },
  });
  await checkPdfZip(await binary(zip));
  const copies = join(directory, 'disk-copy', 'documents');
  const stored = await readdir(copies);
  expect(stored).toHaveLength(3);
  const copyBytes = await Promise.all(stored.map((entry) => readFile(join(copies, entry))));
  expect(copyBytes.filter((bytes) => bytes.equals(blank))).toHaveLength(2);
  expect(copyBytes.filter((bytes) => bytes.equals(edited))).toHaveLength(1);

  await client.request('C26', 'DELETE', document, { status: 204, key: randomUUID() });
  const remaining = await client.json<Items>('C20', 'GET', documents);
  expect(remaining.items.map(({ id }) => id)).toEqual([second.id]);
}
