import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { ChromiumPdfRenderer } from '../../be/src/lib/chromium-pdf';
import { testDatabaseUrl } from '../../be/test/helpers/db';
import { appHeaders, TEST_APP_VERSION } from '../../be/test/helpers/fixtures';
import type * as Engine from '../src/editor/engine/document-engine';
import { startOutputServer } from './fixtures/live-document-server';

const caseId = '30000000-0000-4000-8000-000000000001';
const documentId = '40000000-0000-4000-8000-000000000001';
const cases = '/cases/' + caseId;
const doc = '/documents/' + documentId;
const date = '2026-10-11';
const stamp = date + 'T15:20:11+09:00';
const nameRef = 's0.p0.t2.c11.p0';
const manualRef = 's0.p0.t2.c2.p0';
const field = {
  fieldRef: nameRef,
  label: '환자 이름',
  pageNo: 1,
  sortOrder: 0,
  mode: 'value',
  sourceKey: 'p.name',
  commonItemId: null,
  fixedText: null,
  defaultChecked: null,
};
const commonItems = [
  '사업장명',
  '사업장번호',
  '재해 장소',
  '대리인',
  '은행명',
  '계좌번호',
  '비고',
].map((name, index) => ({ id: 'item-' + index, name, sortOrder: index }));
const commonFields = commonItems.slice(0, -1).map(({ id, name, sortOrder }) => ({
  ...field,
  fieldRef: 's0.p999.t2.c' + sortOrder + '.p0',
  label: name,
  commonItemId: id,
  sourceKey: 'common',
  sortOrder: sortOrder + 1,
}));
const patient = {
  name: '가상 환자',
  phone: '+821012345678',
  phoneCountry: '+82',
  address: '가상시 시험구',
  occupation: '물류센터 분류 작업원',
  rrn: '880214-6234567',
  birthDate: '1988-02-14',
  canAccessRrn: true,
};
const caseValues = {
  name: '요양급여 청구 (요추·우측 어깨)',
  diagnoses: [{ major: 'other', sub: null, text: '요추 추간판 탈출증 (L4-5)' }],
};
const staffName = '박지현';
const form = {
  id: 'form-1',
  name: '요양·급여 신청 묶음',
  editionLabel: '2026 개정',
  group: null,
  pageCount: 4,
};
const form2 = {
  ...form,
  id: 'form-2',
  name: '장해급여 청구 묶음',
  group: { code: 7, label: '장해급여 관련 서류 묶음' },
  pageCount: 7,
};
const fixture = resolve(import.meta.dirname, '../../docs/forms/04-special-medical');
const blank = readFileSync(
  resolve(
    fixture,
    readdirSync(fixture).find((name) => name.endsWith('.hwp'))!,
  ),
);
const board = pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S42.dc.html')).href;
const captures = process.env['WCCM_S42_CAPTURES'];
const reviewBoard = pathToFileURL(
  resolve(import.meta.dirname, '../../docs/design/ui/S45.dc.html'),
).href;
const reviewSizes = [
  [1366, 768],
  [1920, 1080],
] as const;

async function compareReviewImages(page: Page, path: string, actual: Buffer, reference: Buffer) {
  await page.setContent(
    '<style>body{margin:0;display:flex;font:14px sans-serif} figure{margin:0} figcaption{height:32px;line-height:32px;text-align:center} img{display:block}</style>' +
      '<figure><figcaption>구현 화면</figcaption><img alt="구현 화면" src="data:image/png;base64,' +
      actual.toString('base64') +
      '"></figure>' +
      '<figure><figcaption>S-45 시안</figcaption><img alt="S-45 시안" src="data:image/png;base64,' +
      reference.toString('base64') +
      '"></figure>',
  );
  await page.screenshot({ path });
}

async function mockApi(
  page: Page,
  archived: Buffer,
  mode: 'normal' | 'comparison' | 'partial' | 'review' = 'normal',
  onSave?: (file: Uint8Array) => void,
) {
  const comparison = mode === 'comparison';
  const twoForms = mode !== 'normal';
  const body = (version?: number) => ({
    contentType: 'application/x-hwp',
    ...(version === undefined ? {} : { headers: { 'X-Wccm-Version': String(version) } }),
    body: version === undefined ? blank : archived,
  });
  const editFields = comparison
    ? [
        field,
        { ...field, fieldRef: manualRef, label: '환자 주소', sourceKey: 'p.addr', sortOrder: 1 },
      ]
    : [field, commonFields[0]];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1', '');
    if (path === '/setup') return route.fulfill({ json: { installed: true } });
    if (path === '/me')
      return route.fulfill({
        json: {
          id: 'staff',
          loginName: staffName,
          baseName: staffName,
          role: 'staff',
          status: 'active',
          setupStep: null,
          recoveryEmail: null,
          recoveryNotice: null,
        },
      });
    if (path === cases)
      return route.fulfill({
        json: {
          id: caseId,
          patient: { id: 'patient', name: patient.name },
          name: caseValues.name,
          status: 'in_progress',
          assignee: { id: 'staff', name: staffName, suspended: false },
          canManage: true,
          createdDate: date,
          lastChangedDate: date,
          progress: { doneCount: 0, nextStage: 'planned_documents' },
        },
      });
    if (path === cases + '/documents' && request.method() === 'POST' && onSave) {
      const headers = request.headers();
      expect(headers['idempotency-key']).toBeTruthy();
      const posted = request.postDataBuffer();
      expect(posted).not.toBeNull();
      const payload = await new Response(Uint8Array.from(posted ?? []), {
        headers: { 'Content-Type': headers['content-type'] ?? '' },
      }).formData();
      const meta = payload.get('meta');
      if (typeof meta !== 'string') throw new Error('저장 요청에 문서 정보가 없습니다.');
      const { id, name } = JSON.parse(meta) as { id: string; name: string };
      expect(name).toBe('시험 저장 이름');
      const file = payload.get('file');
      if (typeof file === 'string' || !file) throw new Error('저장 요청에 HWP가 없습니다.');
      onSave(new Uint8Array(await file.arrayBuffer()));
      return route.fulfill({
        status: 201,
        json: { id, version: 1, savedAt: stamp, savedByName: staffName, createdDate: date },
      });
    }
    if (path === '/selectable-forms')
      return route.fulfill({ json: { items: twoForms ? [form, form2] : [form] } });
    if (path === cases + '/document-jobs') {
      const input = request.postDataJSON() as { id: string; formIds: string[] };
      expect(request.headers()['idempotency-key']).toBeTruthy();
      return route.fulfill({ status: 201, json: { id: input.id, startedAt: stamp } });
    }
    if (mode === 'partial' && path.endsWith('/forms/' + form2.id + '/file'))
      return route.fulfill({ status: 500, json: { error: { code: 'SERVER_ERROR' } } });
    if (path.startsWith('/document-jobs/') && path.endsWith('/file')) return route.fulfill(body());
    if (path.startsWith('/document-jobs/'))
      return route.fulfill({
        json: {
          patient,
          case: caseValues,
          dateItemId: 'date',
          commonItems,
          writer: { authorDefault: staffName, writeDateDefault: date },
          forms: (twoForms ? [form, form2] : [form]).map((item, index) => ({
            ...item,
            formId: item.id,
            revisionId: 'revision',
            fileFormat: 'hwp',
            fields: comparison ? [field, ...commonFields.slice(index * 4, index * 4 + 4)] : [field],
          })),
        },
      });
    if (path === cases + '/last-common-values')
      return route.fulfill({
        json: {
          savedAt: stamp,
          savedByName: '정하은',
          items: [{ commonItemId: 'item-0', value: '시험 사업장' }],
        },
      });
    if (path === doc + '/edit-values')
      return route.fulfill({
        json: {
          document: {
            id: documentId,
            caseId,
            version: 2,
            name: '요양급여신청서 20261008',
            form,
            createdDate: date,
            revisionId: 'revision',
            fileFormat: 'hwp',
            fileSize: archived.length,
            savedAt: stamp,
            savedByName: staffName,
          },
          patient,
          case: caseValues,
          fields: editFields,
          commonValues: commonItems.map(({ id, name, sortOrder }) => ({
            commonItemId: id,
            name,
            sortOrder,
            deleted: id === 'item-0',
            value: '',
          })),
          writer: { authorValue: '정하은', writeDate: '2026-10-08' },
        },
      });
    if (path === doc + '/file') {
      expect(new URL(request.url()).searchParams.get('version')).toBe('2');
      return route.fulfill(body(2));
    }
    return route.abort('failed');
  });
}

async function prepareArchived(page: Page): Promise<Buffer> {
  await page.goto('/e2e/fixtures/document-values.html');
  const encoded = await page.evaluate(
    async ({ bytes, nameRef, manualRef }) => {
      const module = '/src/editor/engine/document-engine.ts';
      const { openDocument } = (await import(module)) as typeof Engine;
      const engine = await openDocument(Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0)));
      try {
        engine.fillField(nameRef, { mode: 'value', text: '저장된 이름' });
        engine.fillField(manualRef, { mode: 'value', text: '수기 보존' });
        const output = engine.export('hwp');
        return Array.from(output);
      } finally {
        engine.close();
      }
    },
    { bytes: blank.toString('base64'), nameRef, manualRef },
  );
  return Buffer.from(encoded);
}

async function enterNew(page: Page, two = false, realReview = false) {
  await page.goto(
    '/e2e/fixtures/document-values.html?path=' +
      encodeURIComponent(cases + '/documents/new') +
      (realReview ? '&review=real' : ''),
  );
  await page.getByRole('checkbox', { name: /요양·급여 신청 묶음/ }).check();
  if (two) await page.getByRole('checkbox', { name: /장해급여 청구 묶음/ }).check();
  await page.getByRole('button', { name: /값 확인으로/ }).click();
  await expect(page.getByRole('button', { name: '문서 채우기' })).toBeVisible();
}

async function enterRefill(page: Page) {
  await page.goto(
    '/e2e/fixtures/document-values.html?path=' + encodeURIComponent(cases + doc + '/refill'),
  );
  await expect(page.getByRole('table', { name: '바뀐 값' })).toBeVisible();
}

test('S-42가 실제 HWP를 채워 S-45에 전하고 바이트에서 입력값을 다시 읽는다', async ({ page }) => {
  await mockApi(page, blank);
  await enterNew(page);
  await page.getByRole('textbox', { name: /^이름/ }).fill('채운 가상 이름');
  await page.getByRole('button', { name: '문서 채우기' }).click();
  await expect(page).toHaveURL(/\/work\/[0-9a-f-]+$/);
  await expect(page.getByRole('status', { name: '문서의 실제 값' })).toHaveText(
    '채운 가상 이름 /  / 1',
  );
});

test('실제 서버의 새 문서에서 연락처와 전체 주민번호를 미리 보고 저장한다', async ({
  page,
  baseURL,
}, info) => {
  test.skip(process.env['WCCM_S42_LIVE'] !== '1', '격리한 시험 DB와 임시 포트가 필요합니다.');
  test.setTimeout(120_000);
  page.setDefaultTimeout(20_000);
  const port = Number(process.env['WCCM_S42_API_PORT']);
  if (
    !baseURL ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL) ||
    /:(3000|5173)$/.test(baseURL) ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65_535 ||
    [3000, 5173, Number(new URL(baseURL).port)].includes(port)
  ) {
    throw new Error('S-42 실제 시험에는 별도의 화면 및 API 포트가 필요합니다.');
  }
  testDatabaseUrl();
  const folder = captures ?? info.outputPath('captures');
  mkdirSync(folder, { recursive: true });
  const render = new ChromiumPdfRenderer({
    fontDir: resolve(import.meta.dirname, '../public/fonts'),
  });
  const password = '2468';
  try {
    const live = await startOutputServer({
      render,
      origin: baseURL,
      password,
      role: 'admin',
      port,
    });
    try {
      const [phoneField, rrnField] = [
        { ...field, fieldRef: 's0.p0.t2.c8.p1', label: '연락처', sourceKey: 'p.phone' },
        {
          ...field,
          // 번호 칸 제목 뒤에 넣고 아래 문단의 원래 입력 줄을 보존합니다.
          fieldRef: 's0.p0.t2.c5.p0.o8',
          label: '주민번호',
          sourceKey: 'p.rrn',
          sortOrder: 1,
        },
      ] as const;
      await page.addInitScript((version) => {
        Object.defineProperty(window, 'wccmShell', { value: { version, features: [] } });
      }, TEST_APP_VERSION);
      await page.goto('/login');
      await page.getByLabel('이름', { exact: true }).fill(live.loginName);
      await page.getByLabel('비밀번호', { exact: true }).fill(password);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/me$/);

      const template = live.forms[2]!;
      const settings = '/api/v1/forms/' + template.id + '/settings';
      async function basis() {
        const response = await page.request.get(settings, { headers: appHeaders('GET') });
        expect(response.ok(), 'C10').toBe(true);
        return ((await response.json()) as { basis: object }).basis;
      }
      const updated = await page.request.put(settings, {
        headers: appHeaders('PUT', { origin: baseURL, 'idempotency-key': randomUUID() }),
        data: { basis: await basis(), fields: [phoneField, rrnField] },
      });
      expect(updated.ok(), 'C11').toBe(true);
      const checked = await page.request.post(settings + '/checks', {
        headers: appHeaders('POST', { origin: baseURL, 'idempotency-key': randomUUID() }),
        data: { basis: await basis(), kinds: ['preview'] },
      });
      expect(checked.ok(), 'C12').toBe(true);
      const applied = await page.request.post(settings + '/apply', {
        headers: appHeaders('POST', { origin: baseURL, 'idempotency-key': randomUUID() }),
        data: { basis: await basis() },
      });
      expect(applied.ok(), 'C14').toBe(true);

      await page.goto('/cases/' + live.caseId + '/documents/new');
      await page.getByRole('checkbox', { name: new RegExp(template.formName) }).check();
      await page.getByRole('button', { name: /값 확인으로/ }).click();
      await expect(page.getByRole('textbox', { name: '연락처' })).toHaveValue('010-5555-6666');
      const number = page.getByRole('textbox', { name: /^주민번호/ });
      await expect(number).toHaveValue(/^700101-1\d{6}$/);
      const rrn = await number.inputValue();
      await page.screenshot({ path: resolve(folder, 'live-s42.png') });

      await page.getByRole('button', { name: '문서 채우기' }).click();
      const preview = page.getByRole('img', { name: '문서 미리보기 1쪽' });
      await expect(preview).toBeVisible();
      await preview.screenshot({ path: resolve(folder, 'live-preview.png') });
      await page.getByRole('button', { name: '이 문서 저장' }).click();
      const editor = page.getByRole('link', { name: '편집기로 열기' });
      await expect(editor).toBeEnabled();
      await expect(page.getByText('저장됨', { exact: true }).first()).toBeVisible();
      await editor.click();
      const iframe = page.frameLocator('iframe[title="문서 편집기"]');
      await expect(iframe.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText('문서를 편집기로 여는 중입니다…', { exact: true })).toHaveCount(
        0,
      );
      await page.screenshot({ path: resolve(folder, 'live-editor.png') });
      await page.getByRole('button', { name: '닫기', exact: true }).click();

      const [hwp] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('button', { name: 'HWP 내려받기' }).click(),
      ]);
      const values = await page.evaluate(
        async ({ bytes, refs }) => {
          const module = '/src/editor/engine/document-engine.ts';
          const { openDocument } = (await import(module)) as typeof Engine;
          const document = await openDocument(Uint8Array.from(bytes));
          try {
            return refs.map((ref) => document.readField(ref));
          } finally {
            document.close();
          }
        },
        {
          bytes: Array.from(readFileSync(await hwp.path())),
          refs: [phoneField.fieldRef, rrnField.fieldRef],
        },
      );
      expect(values).toEqual(['010-5555-6666', rrn]);
      const [pdf] = await Promise.all([
        page.waitForEvent('download', { timeout: 60_000 }),
        page.getByRole('button', { name: 'PDF 내려받기' }).click(),
      ]);
      expect(
        readFileSync(await pdf.path())
          .subarray(0, 5)
          .toString(),
      ).toBe('%PDF-');
      await pdf.saveAs(resolve(folder, 'live-document.pdf'));
    } finally {
      await live.close();
    }
  } finally {
    await render.close();
  }
});

for (const [width, height] of reviewSizes) {
  test(
    'S-45 실제 HWP 저장과 시안 비교 ' + width + '×' + height,
    async ({ page, context }, info) => {
      const folder = process.env['WCCM_S45_CAPTURES'] ?? info.outputPath('captures');
      mkdirSync(folder, { recursive: true });
      await page.setViewportSize({ width, height });
      let postedFile: Uint8Array | undefined;
      await mockApi(page, blank, 'review', (file) => {
        postedFile = file;
      });
      await enterNew(page, true, true);
      await page.getByRole('textbox', { name: /^이름/ }).fill('채운 가상 이름');
      await page.getByRole('button', { name: '문서 채우기' }).click();
      await expect(page).toHaveURL(/\/work\/[0-9a-f-]+$/);
      const preview = page.getByRole('img', { name: '문서 미리보기 1쪽' });
      await expect(preview).toBeInViewport();
      await expect(page.getByRole('button', { name: '전체 저장' })).toBeInViewport();
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const actual = await page.screenshot({
        path: resolve(folder, 'S45-actual-' + width + '.png'),
      });
      await page.getByRole('button', { name: '문서 작업 끝내기' }).click();
      const finish = page.getByRole('dialog', { name: '저장하지 않은 문서가 2개 있습니다' });
      await expect(finish.getByRole('button', { name: '계속 편집' })).toBeFocused();
      const actualFinish = await page.screenshot({
        path: resolve(folder, 'S45-actual-finish-' + width + '.png'),
      });
      await page.keyboard.press('Escape');
      await expect(finish).toHaveCount(0);
      await page.getByRole('button', { name: '쪽 전체 맞춤' }).click();
      await expect(page.getByRole('button', { name: '쪽 전체 맞춤' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await page.getByRole('textbox', { name: '문서 이름' }).fill('시험 저장 이름');
      await page.getByRole('button', { name: '이 문서 저장' }).click();
      await expect(page.getByText('저장했습니다.', { exact: true })).toBeVisible();
      expect(postedFile?.byteLength).toBeGreaterThan(0);
      const writtenName = await page.evaluate(
        async (bytes) => {
          const path = '/src/editor/engine/document-engine.ts';
          const { openDocument } = (await import(path)) as typeof Engine;
          const opened = await openDocument(Uint8Array.from(bytes));
          try {
            return opened.readField('s0.p0.t2.c11.p0');
          } finally {
            opened.close();
          }
        },
        [...(postedFile ?? [])],
      );
      expect(writtenName).toBe('채운 가상 이름');

      const mockup = await context.newPage();
      await mockup.setViewportSize({ width, height });
      await mockup.goto(reviewBoard);
      await expect(mockup.getByRole('button', { name: '전체 저장' })).toBeVisible();
      await mockup.addStyleTag({
        content: '.wf > .rv, .wf > .meta { visibility: hidden; position: absolute; }',
      });
      await mockup.evaluate(() => document.fonts.ready);
      const reference = await mockup.screenshot({
        path: resolve(folder, 'S45-board-' + width + '.png'),
      });
      await mockup.getByRole('button', { name: '문서 작업 끝내기' }).click();
      await expect(
        mockup.getByRole('dialog', { name: '저장하지 않은 문서가 2개 있습니다' }),
      ).toBeVisible();
      const referenceFinish = await mockup.screenshot({
        path: resolve(folder, 'S45-board-finish-' + width + '.png'),
      });
      await mockup.setViewportSize({ width: width * 2, height: height + 32 });
      await compareReviewImages(
        mockup,
        resolve(folder, 'S45-comparison-' + width + '.png'),
        actual,
        reference,
      );
      await compareReviewImages(
        mockup,
        resolve(folder, 'S45-comparison-finish-' + width + '.png'),
        actualFinish,
        referenceFinish,
      );
      await mockup.close();
    },
  );
}

for (const [width, height] of reviewSizes) {
  test(
    'S-45 이름 충돌과 미저장 종료 시안 비교 ' + width + '×' + height,
    async ({ page, context }, info) => {
      const folder = process.env['WCCM_S45_CAPTURES'] ?? info.outputPath('captures');
      mkdirSync(folder, { recursive: true });
      await page.setViewportSize({ width, height });
      const archived = await prepareArchived(page);
      await mockApi(page, archived);
      const originalName = '요양급여신청서 20261008';
      const mine = '내가 고친 문서 이름';
      const latest = '먼저 저장한 문서 이름';
      const record = {
        id: documentId,
        caseId,
        name: originalName,
        form,
        createdDate: date,
        revisionId: 'revision',
        fileFormat: 'hwp',
        fileSize: archived.length,
        savedAt: stamp,
        savedByName: staffName,
        version: 2,
      };
      await page.route('**/api/v1' + cases + '/documents', (route) =>
        route.fulfill({ json: { items: [record] } }),
      );
      await page.route('**/api/v1' + doc, (route) =>
        route.request().method() === 'PUT'
          ? route.fulfill({ status: 409, json: { error: { code: 'VERSION_CONFLICT' } } })
          : route.fulfill({ json: { ...record, name: latest, version: 3 } }),
      );
      await page.route(
        (url) =>
          url.pathname === '/api/v1' + doc + '/file' && url.searchParams.get('version') === '3',
        (route) =>
          route.fulfill({
            contentType: 'application/x-hwp',
            headers: { 'X-Wccm-Version': '3' },
            body: archived,
          }),
      );
      await page.goto(
        '/e2e/fixtures/document-values.html?path=' +
          encodeURIComponent(cases + '/documents') +
          '&review=real',
      );
      await page.getByRole('button', { name: originalName, exact: true }).click();
      const preview = page.getByRole('img', { name: '문서 미리보기 1쪽' });
      await expect(preview).toBeInViewport();
      const leaveMine =
        '최신 내용을 불러온 뒤 아직 저장하지 않은 문서가 있습니다. 나가면 옆에 남겨 둔 "내 입력"도 남지 않습니다.';
      const conflictEnd = '덮어쓰거나 자동으로 합치지 않습니다.';
      await page.getByRole('textbox', { name: '문서 이름' }).fill(mine);
      await page.getByRole('button', { name: '이 문서 저장' }).click();
      await expect(page.getByRole('alert')).toContainText(conflictEnd);
      await expect(page.getByRole('columnheader', { name: '내 입력 (저장 안 됨)' })).toBeVisible();
      const comparison = page.getByRole('table', { name: '내 입력과 최신 저장값' });
      const fits = await comparison.evaluate((table) => {
        const panel = table.parentElement;
        return panel !== null && panel.scrollWidth <= panel.clientWidth;
      });
      expect(fits).toBe(true);
      await page.evaluate(() => document.fonts.ready);
      await page.mouse.move(0, 0);
      const actualConflict = await page.screenshot();
      await page.getByRole('button', { name: '최신 내용 불러오기' }).click();
      await expect(page.getByRole('textbox', { name: '문서 이름' })).toHaveValue(latest);
      await expect(page.getByRole('textbox', { name: /내 입력/ })).toHaveValue(mine);
      await expect(preview).toBeInViewport();
      await page.getByRole('button', { name: '문서 작업 끝내기' }).click();
      await expect(page.getByRole('dialog')).toContainText(leaveMine);
      await page.mouse.move(0, 0);
      const actualFinish = await page.screenshot();

      const mockup = await context.newPage();
      await mockup.setViewportSize({ width, height });
      await mockup.goto(reviewBoard);
      await mockup.getByLabel('들어온 경로').selectOption('reopen');
      await mockup.getByLabel('다음 저장 결과').selectOption('conflict');
      await mockup.getByRole('textbox', { name: '문서 이름' }).fill(mine);
      await mockup.getByRole('button', { name: '이 문서 저장' }).click();
      await expect(mockup.getByRole('alert')).toContainText(conflictEnd);
      await mockup.addStyleTag({
        content: '.wf > .rv, .wf > .meta { visibility: hidden; position: absolute; }',
      });
      await mockup.evaluate(() => document.fonts.ready);
      await mockup.mouse.move(0, 0);
      const referenceConflict = await mockup.screenshot();
      await mockup.getByRole('button', { name: '최신 내용 불러오기' }).click();
      await mockup.getByRole('button', { name: '문서 작업 끝내기' }).click();
      await expect(mockup.getByRole('dialog')).toContainText(leaveMine);
      await mockup.mouse.move(0, 0);
      const referenceFinish = await mockup.screenshot();
      await mockup.setViewportSize({ width: width * 2, height: height + 32 });
      await compareReviewImages(
        mockup,
        resolve(folder, 'S45-comparison-conflict-' + width + '.png'),
        actualConflict,
        referenceConflict,
      );
      await compareReviewImages(
        mockup,
        resolve(folder, 'S45-comparison-finish-mine-' + width + '.png'),
        actualFinish,
        referenceFinish,
      );
      await mockup.close();
    },
  );
}

test('S-42가 반영한 HWP를 실제 S-43에서 U2 버전으로 저장한다', async ({ page }) => {
  const archived = await prepareArchived(page);
  await mockApi(page, archived);
  let saved: number[] | undefined;
  await page.route('**/api/v1' + doc, async (route) => {
    const request = route.request();
    expect(request.method()).toBe('PUT');
    const payload = await new Response(Uint8Array.from(request.postDataBuffer() ?? []), {
      headers: { 'Content-Type': request.headers()['content-type'] ?? '' },
    }).formData();
    const meta = payload.get('meta');
    if (typeof meta !== 'string') throw new Error('저장 요청에 문서 정보가 없습니다.');
    expect(JSON.parse(meta)).toMatchObject({ version: 2 });
    const file = payload.get('file');
    if (!(file instanceof Blob)) throw new Error('반영한 본문을 보내지 않았습니다.');
    saved = Array.from(new Uint8Array(await file.arrayBuffer()));
    await route.fulfill({
      json: { id: documentId, version: 3, savedAt: stamp, savedByName: staffName },
    });
  });
  await enterRefill(page);
  await expect(page.getByText('이 칸을 찾지 못해 반영할 수 없습니다')).toBeVisible();
  await page.getByRole('textbox', { name: /^이름/ }).fill('반영한 가상 이름');
  await expect(page.getByRole('table', { name: '바뀐 값' })).toContainText('반영한 가상 이름');
  await page.getByRole('button', { name: '바뀐 값 반영' }).click();
  await expect(page).toHaveURL(/\/work\/[0-9a-f-]+\/documents\//);
  await expect(page.getByText('저장하지 않은 수정이 있습니다')).toBeVisible();
  const save = page.getByRole('button', { name: '저장', exact: true });
  await expect(save).toBeEnabled({ timeout: 15_000 });
  await save.click();
  await expect(page.getByText('저장했습니다. 미리보기에서 결과를 확인하세요.')).toBeVisible();
  const contents = await page.evaluate(
    async ({ saved, nameRef, manualRef }) => {
      const module = '/src/editor/engine/document-engine.ts';
      const { openDocument } = (await import(module)) as typeof Engine;
      const engine = await openDocument(Uint8Array.from(saved ?? []));
      try {
        return [engine.readField(nameRef), engine.readField(manualRef)];
      } finally {
        engine.close();
      }
    },
    { saved, nameRef, manualRef },
  );
  expect(contents).toEqual(['반영한 가상 이름', '수기 보존']);
});

test('S-43에서 바뀐 값 반영을 버리면 S-45에 반영 전 저장본이 남는다', async ({ page }) => {
  const archived = await prepareArchived(page);
  await mockApi(page, archived);
  await enterRefill(page);
  await page.getByRole('textbox', { name: /^이름/ }).fill('저장하지 않을 이름');
  await page.getByRole('button', { name: '바뀐 값 반영' }).click();
  await expect(page.getByText('저장하지 않은 수정이 있습니다')).toBeVisible();
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '변경 버리기' }).click();
  await expect(page).toHaveURL(/\/work\/[^/]+$/);
  await expect(page.getByRole('status', { name: '문서의 실제 값' })).toHaveText(
    '저장된 이름 / 수기 보존 / 2',
  );
});
test('S-45에서 가져온 새 문서를 본문을 수정하지 않아도 S-43에서 처음 저장한다', async ({
  page,
}) => {
  let written: Uint8Array | undefined;
  await mockApi(page, blank, 'normal', (file) => {
    written = file;
  });
  await enterNew(page, false, true);
  await page.getByRole('textbox', { name: /^이름/ }).fill('시험에서 채운 이름');
  await page.getByRole('button', { name: '문서 채우기' }).click();
  await page.getByRole('textbox', { name: '문서 이름' }).fill('시험 저장 이름');
  await page.getByRole('link', { name: '편집기로 열기' }).click();
  await expect(page.getByRole('heading', { name: '시험 저장 이름' })).toBeVisible();
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('저장했습니다. 미리보기에서 결과를 확인하세요.')).toBeVisible();
  expect(written?.byteLength).toBeGreaterThan(0);
});
for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test('S-42 두 모드 시안 비교 ' + width + '×' + height, async ({ page }, info) => {
    const folder = captures ?? info.outputPath('captures');
    mkdirSync(folder, { recursive: true });
    await page.setViewportSize({ width, height });
    const archived = await prepareArchived(page);
    await mockApi(page, archived, 'comparison');
    for (const mode of ['new', 'refill'] as const) {
      if (mode === 'new') {
        await enterNew(page, true);
        await expect(page.getByText(/지난 값: 정하은/)).toBeVisible();
        await expect(page.getByRole('button', { name: '문서 채우기' })).toBeInViewport();
      } else {
        await enterRefill(page);
        await expect(page.getByRole('button', { name: '바뀐 값 반영' })).toBeInViewport();
      }
      await expect(page.getByRole('textbox', { name: /^연락처/ })).toHaveValue('010-1234-5678');
      await expect(page.getByRole('textbox', { name: /^주민번호/ })).toHaveValue('880214-6234567');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      expect(
        await page.locator('.document-values-date-row').evaluate((row) => {
          const formColumn = row.closest('.document-values-section-body');
          return (
            formColumn !== null &&
            row.scrollWidth <= row.clientWidth &&
            row.getBoundingClientRect().right <= formColumn.getBoundingClientRect().right
          );
        }),
      ).toBe(true);
      await page.mouse.move(0, 0);
      await page.screenshot({ path: resolve(folder, mode + '-actual-' + width + '.png') });
      await page.goto(board);
      await expect(
        page.locator('.app').getByRole('heading', { name: '새 문서 작성' }),
      ).toBeVisible();
      if (mode === 'refill')
        await page.getByRole('combobox', { name: '작업 종류' }).selectOption('reopen');
      await expect(page.getByRole('textbox', { name: /^연락처/ })).toHaveValue('010-1234-5678');
      await expect(page.getByRole('textbox', { name: /^주민번호/ })).toHaveValue('880214-6234567');
      await page.addStyleTag({
        content: '.wf > .rv, .wf > .meta { display: none; } .app { min-height: 100vh; }',
      });
      await page.screenshot({ path: resolve(folder, mode + '-board-' + width + '.png') });
    }
  });
}

test('지연된 C16 거절 뒤 S-41에서 쓸 수 있는 양식의 선택을 유지한다', async ({ page }, info) => {
  await mockApi(page, blank, 'partial');
  let finish: (() => void) | undefined;
  const response = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route('**/document-jobs', async (route) => {
    await response;
    await route.fulfill({
      status: 409,
      json: {
        error: { code: 'FORM_UNAVAILABLE', details: { formIds: [form2.id] } },
      },
    });
  });
  await page.goto(
    '/e2e/fixtures/document-values.html?path=' + encodeURIComponent(cases + '/documents/new'),
  );
  await page.getByRole('checkbox', { name: /요양·급여 신청 묶음.*2026 개정/ }).check();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath('s41-actual.png') });
  await page.getByRole('checkbox', { name: /장해급여 청구 묶음/ }).check();
  await page.getByRole('button', { name: /값 확인으로/ }).click();
  await expect(page).toHaveURL(/\/new\/values$/);
  await expect(page.getByText('불러오는 중입니다…')).toBeVisible();
  finish?.();
  await expect(page).toHaveURL(/\/documents\/new$/);
  await expect(page.getByRole('checkbox', { name: /요양·급여 신청 묶음/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /장해급여 청구 묶음/ })).toHaveCount(0);

  await page.goto(
    pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S41.dc.html')).href,
  );
  await page
    .locator('.app')
    .getByRole('checkbox', { name: /가상 업무 확인서.*2026.11 개정/ })
    .check();
  await page.addStyleTag({
    content: '.wf > .rv, .wf > .meta { display: none; } .app { min-height: 100vh; }',
  });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath('s41-board.png') });
});

for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test('S-42 보완 상태 시안 비교 ' + width + '×' + height, async ({ page }, info) => {
    const folder = captures ?? info.outputPath('captures');
    mkdirSync(folder, { recursive: true });
    await page.setViewportSize({ width, height });
    const archived = await prepareArchived(page);
    await mockApi(page, archived, 'partial');
    const capture = async (state: string, surface: 'actual' | 'board') => {
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: resolve(folder, state + '-' + surface + '-' + width + '.png'),
      });
    };
    const hideControls = () =>
      page.addStyleTag({
        content:
          '.wf > .rv, .wf > .meta { visibility: hidden; position: absolute; } .app { min-height: 100vh; }',
      });
    await enterNew(page, true);
    const primary = page.getByRole('button', { name: '문서 채우기' });
    const name = page.getByRole('textbox', { name: /^이름/ });
    await name.fill('');
    await primary.click();
    await expect(page.getByRole('alert')).toContainText('고칠 칸 1개: 이름.');
    await capture('new-errors', 'actual');
    await name.fill('가상 환자');
    await primary.click();
    await expect(page.getByRole('alert')).toContainText('2개 중 1개를 채우지 못했습니다.');
    await name.fill('고친 가상 환자');
    await expect(page.getByRole('alert')).toContainText('고치기 전 값으로 채워져 있습니다.');
    await capture('partial-stale', 'actual');
    await page.getByRole('link', { name: '작성 그만두기' }).click();
    await expect(page.getByRole('dialog')).toContainText(
      '채운 문서 1건이 아직 저장되지 않았습니다',
    );
    await capture('leave-filled', 'actual');
    await page.getByRole('button', { name: '계속 입력' }).click();

    await enterRefill(page);
    await page.getByRole('textbox', { name: /^이름/ }).fill('');
    await page.getByRole('button', { name: '바뀐 값 반영' }).click();
    await expect(page.getByRole('alert')).toContainText('고칠 칸 1개: 이름.');
    await capture('refill-errors', 'actual');

    await page.goto(board);
    await page.getByRole('combobox', { name: '다음 채우기 결과' }).selectOption('partial');
    await hideControls();
    const app = page.locator('.app');
    await app.locator('#p-nm').fill('');
    await app.getByRole('button', { name: '채우기', exact: true }).click();
    await expect(app.getByRole('alert')).toContainText('고칠 칸 1개: 이름.');
    await capture('new-errors', 'board');
    await app.locator('#p-nm').fill('가상 환자');
    await app.getByRole('button', { name: '채우기', exact: true }).click();
    await expect(app.getByRole('alert')).toContainText('2개 중 1개를 채우지 못했습니다.');
    await app.locator('#p-nm').fill('고친 가상 환자');
    await expect(app.getByRole('alert')).toContainText('고치기 전 값으로 채워져 있습니다.');
    await capture('partial-stale', 'board');
    await app.getByRole('link', { name: '작성 그만두기' }).click();
    await expect(app.getByRole('dialog')).toContainText('채운 문서 1건이 아직 저장되지 않았습니다');
    await capture('leave-filled', 'board');

    await page.goto(board);
    await page.getByRole('combobox', { name: '작업 종류' }).selectOption('reopen');
    await hideControls();
    await app.locator('#p-nm').fill('');
    await app.getByRole('button', { name: '반영', exact: true }).click();
    await expect(app.getByRole('alert')).toContainText('고칠 칸 1개: 이름.');
    await capture('refill-errors', 'board');
  });
}
