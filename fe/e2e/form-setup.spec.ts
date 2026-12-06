import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { ChromiumPdfRenderer } from '../../be/src/lib/chromium-pdf';
import { TEST_APP_VERSION } from '../../be/test/helpers/fixtures';
import type { FormSettings, SettingsInput } from '../src/api/formSetup';
import type * as DocumentEngineModule from '../src/editor/engine/document-engine';
import { startOutputServer } from './fixtures/live-document-server';
import { readForm } from './fixtures/number-cell-rows';

const parts = resolve(import.meta.dirname, '../../docs/forms/04-special-medical');
const files = readdirSync(parts);
const original = readFileSync(
  resolve(
    parts,
    files.find((name) => name.endsWith('.hwp'))!,
  ),
);
const pdf = readFileSync(
  resolve(
    parts,
    files.find((name) => name.endsWith('.pdf'))!,
  ),
);
const captures = resolve(
  process.env['WCCM_FORM_SETUP_CAPTURES'] ?? resolve(import.meta.dirname, '.captures/form-setup'),
);
const id = '00000000-0000-4000-8000-000000000051';
const revisionId = '00000000-0000-4000-8000-000000000052';
const itemId = '00000000-0000-4000-8000-000000000053';
const fieldRef = 's0.p0.t2.c18.p0';
const name = '특진의료기관 선택확인서';
const savedAt = '2026-11-22T01:00:00Z';
const savedByName = '이서준';
const checked = { preview: savedAt, hwp: savedAt, pdf: savedAt, print: savedAt };
const unmarked = { preview: null, hwp: null, pdf: null, print: null };

async function clickAt(canvas: Locator, point: { x: number; y: number }) {
  const position = await canvas.evaluate((element: HTMLCanvasElement, { x, y }) => {
    const rect = element.getBoundingClientRect();
    return { x: (x * rect.width) / element.width, y: (y * rect.height) / element.height };
  }, point);
  await canvas.click({ position });
}

function settings(): FormSettings {
  return {
    form: { id, name, fileFormat: 'hwp', pageCount: 1, status: 'setup', editionLabel: '2026.11' },
    basis: { appliedRevisionId: null, draftRevisionId: revisionId, draftVersion: 1 },
    draft: {
      revisionId,
      revisionNo: 1,
      version: 1,
      savedAt,
      savedByName,
      checks: unmarked,
      undecidedCount: 0,
    },
    applied: null,
    fields: [
      {
        fieldRef,
        label: '선택 확인 칸',
        pageNo: 1,
        sortOrder: 0,
        mode: 'check',
        defaultChecked: true,
        sourceKey: null,
        commonItemId: null,
        fixedText: null,
      },
    ],
    commonItems: [{ id: itemId, name: '사업장명', sortOrder: 0 }],
  };
}

async function openSetup(page: Page, data = settings(), source = original) {
  let current = data;
  await page.route('**/api/v1/setup', (route) => route.fulfill({ json: { installed: true } }));
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({
      json: {
        id,
        role: 'admin',
        status: 'active',
        loginName: savedByName,
        baseName: savedByName,
        setupStep: null,
        recoveryEmail: null,
        recoveryNotice: null,
      },
    }),
  );
  await page.route('**/api/v1/forms', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            ...data.form,
            group: { code: 4, label: '특진의료기관 선택확인서' },
            savedAt,
            savedByName,
            hasPendingDraft: true,
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/forms/' + id + '/file', (route) =>
    route.fulfill({
      body: source,
      headers: {
        'content-type':
          data.form.fileFormat === 'hwp' ? 'application/x-hwp' : 'application/hwp+zip',
        'content-length': String(source.length),
      },
    }),
  );
  await page.route('**/api/v1/forms/' + id + '/settings', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: current });
    const posted = route.request().postDataJSON() as SettingsInput;
    expect(posted.basis).toEqual(data.basis);
    expect(posted.fields[0]).toMatchObject({
      fieldRef: fieldRef + '.o0',
      label: '고른 칸',
      mode: 'check',
      defaultChecked: true,
    });
    expect(route.request().headers()['idempotency-key']).toBeTruthy();
    current = {
      ...data,
      basis: { ...data.basis, draftVersion: 2 },
      draft: { ...settings().draft!, version: 2 },
      fields: posted.fields,
    };
    await route.fulfill({
      json: { id: revisionId, version: 2, savedAt, savedByName, revisionNo: 1, undecidedCount: 0 },
    });
  });
  const wasm = page.waitForResponse(
    (response) =>
      /rhwp_bg.*\.wasm/.test(response.url()) &&
      response.headers()['content-type']?.startsWith('application/wasm') === true,
  );
  await page.goto('/admin/forms');
  await page.getByRole('link', { name: '설정하기' }).click();
  await expect(page.getByRole('heading', { name: data.form.name })).toBeVisible();
  await expect(page.getByRole('img', { name: /양식 쪽 미리보기/ })).toBeVisible();
  expect((await wasm).headers()['content-type']).toContain('application/wasm');
}

test('국세증명 위임장의 한글 자리와 용도 하나를 채우고 실제 PDF와 편집기로 연다', async ({
  page,
  baseURL,
}, info) => {
  test.skip(process.env['WCCM_S53_TAX_LIVE'] !== '1', '격리한 시험 DB와 임시 포트가 필요합니다.');
  test.setTimeout(180_000);
  page.setDefaultTimeout(20_000);
  if (!baseURL || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL) || /:(3000|5173)$/.test(baseURL))
    throw new Error('S-53 국세 시험은 공유 개발 포트를 사용할 수 없습니다.');
  const apiPort = Number(process.env['WCCM_S53_API_PORT']);
  if (
    !Number.isInteger(apiPort) ||
    apiPort < 1024 ||
    apiPort > 65_535 ||
    [3000, 5173].includes(apiPort)
  )
    throw new Error('임시 API 포트에 연결한 Vite 시험 서버가 필요합니다.');

  const password = '2468';
  const captureDir = resolve(process.env['WCCM_S53_TAX_CAPTURES'] ?? info.outputPath('captures'));
  mkdirSync(captureDir, { recursive: true });
  const renderer = new ChromiumPdfRenderer({
    fontDir: resolve(import.meta.dirname, '../public/fonts'),
  });
  try {
    const server = await startOutputServer({
      render: renderer,
      origin: baseURL,
      password,
      role: 'admin',
      withSetupDraft: true,
      localOutputDir: info.outputPath('files'),
      port: apiPort,
    });
    try {
      const tax = server.forms.find(({ groupCode }) => groupCode === 1)!;
      await page.addInitScript((version) => {
        Object.defineProperty(window, 'wccmShell', { value: { version, features: [] } });
      }, TEST_APP_VERSION);
      await page.goto('/login');
      await page.getByLabel('이름', { exact: true }).fill(server.loginName);
      await page.getByLabel('비밀번호', { exact: true }).fill(password);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/me$/);
      await page.goto('/admin/forms/' + tax.id + '/setup');

      const nameRef = 's0.p0.t2.c5.p0.o5';
      const checkRef = 's0.p0.t2.c71.p0.o8';
      const template = page.getByRole('img', { name: '양식 쪽 미리보기 1쪽' });
      await expect(template).toBeVisible({ timeout: 20_000 });
      await capturePage(template, resolve(captureDir, 'tax-original.png'));
      await page.getByRole('button', { name: '쪽에서 칸 고르기' }).click();
      await clickAt(template, { x: 275, y: 186 });
      await expect(page.getByRole('textbox', { name: '칸 이름' })).toBeFocused();
      await expect(page.locator('.setup-paper span.setup-mark')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: resolve(captureDir, 'tax-name-position.png') });
      await page.getByRole('textbox', { name: '칸 이름' }).fill('성명 한글');
      await page.getByRole('button', { name: '이 칸 더하기' }).click();
      await page.getByRole('combobox', { name: /성명 한글.*처리/ }).selectOption('value');
      await page.getByRole('combobox', { name: /성명 한글.*값의 출처/ }).selectOption('p.name');

      await page.getByRole('button', { name: '쪽에서 칸 고르기' }).click();
      // 기준 HWP의 용도 줄에서 두 번째 □ 안의 위치입니다.
      await clickAt(template, { x: 191, y: 673 });
      await expect(page.getByRole('textbox', { name: '칸 이름' })).toBeFocused();
      await expect(page.locator('.setup-paper span.setup-mark')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: resolve(captureDir, 'tax-check-position.png') });
      await page.getByRole('textbox', { name: '칸 이름' }).fill('수금용');
      await page.getByRole('button', { name: '이 칸 더하기' }).click();
      await page.getByRole('combobox', { name: /수금용.*처리/ }).selectOption('check');
      await page.getByRole('checkbox', { name: '새 문서에서 체크한 상태로 시작' }).check();

      const saved = page.waitForResponse(
        (res) => res.url().endsWith('/settings') && res.request().method() === 'PUT',
      );
      await page.getByRole('button', { name: '설정 저장' }).click();
      const settings = await saved;
      expect(settings.ok()).toBe(true);
      expect(settings.request().postDataJSON()).toMatchObject({
        fields: [
          { fieldRef: nameRef, sourceKey: 'p.name' },
          { fieldRef: checkRef, defaultChecked: true },
        ],
      });

      await page.getByRole('button', { name: '가상값으로 미리보기' }).click();
      await capturePage(
        page.getByRole('img', { name: '가상값 쪽 미리보기 1쪽' }),
        resolve(captureDir, 'tax-preview.png'),
      );
      const hwpDownload = page.waitForEvent('download');
      await page.getByRole('button', { name: '가상값 HWP 내려받기' }).click();
      const hwp = readFileSync(await (await hwpDownload).path());
      const values = await page.evaluate(
        async ({ engineModule, bytes, refs }) => {
          const { openDocument } = (await import(engineModule)) as typeof DocumentEngineModule;
          const filled = await openDocument(
            Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0)),
          );
          try {
            return refs.map((ref) => filled.readField(ref));
          } finally {
            filled.close();
          }
        },
        {
          engineModule: '/src/editor/engine/document-engine.ts',
          bytes: hwp.toString('base64'),
          refs: [nameRef, checkRef, 's0.p0.t2.c71.p0.o0'],
        },
      );
      expect(values).toEqual(['홍길동(가상)', '☑', null]);
      const pdfDownload = page.waitForEvent('download', { timeout: 80_000 });
      await page.getByRole('button', { name: '가상값 PDF 내려받기' }).click();
      const pdf = await pdfDownload;
      const pdfPath = resolve(captureDir, 'tax-preview.pdf');
      await pdf.saveAs(pdfPath);
      expect(readFileSync(pdfPath).subarray(0, 5).toString()).toBe('%PDF-');

      await page.getByRole('button', { name: '대조를 마쳤습니다' }).click();
      await page.getByRole('button', { name: '직원에게 적용' }).click();
      await expect(page.getByText(/직원에게 적용했습니다/)).toBeVisible();

      await page.goto('/cases/' + server.caseId + '/documents/new');
      await page.getByRole('checkbox', { name: new RegExp(tax.formName) }).check();
      await page.getByRole('button', { name: /값 확인으로/ }).click();
      await page.getByRole('button', { name: '문서 채우기' }).click();
      await capturePage(
        page.getByRole('img', { name: '문서 미리보기 1쪽' }),
        resolve(captureDir, 'tax-created.png'),
      );
      await page.getByRole('link', { name: '편집기로 열기' }).click();
      await expect(page.getByTitle('문서 편집기')).toBeVisible({ timeout: 35_000 });
      await expect(page.getByText('문서를 편집기로 여는 중입니다…')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '저장', exact: true })).toBeEnabled();
      await page.screenshot({ path: resolve(captureDir, 'tax-editor.png') });
      const editorPages = page
        .frameLocator('iframe[title="문서 편집기"]')
        .getByRole('region', { name: '문서 페이지' });
      await editorPages.evaluate(async (element) => {
        element.scrollTop = 480;
        await new Promise<void>((painted) =>
          requestAnimationFrame(() => requestAnimationFrame(() => painted())),
        );
      });
      await page.screenshot({ path: resolve(captureDir, 'tax-editor-check.png') });
    } finally {
      await server.close();
    }
  } finally {
    await renderer.close();
  }
});

async function capturePage(canvas: Locator, path: string) {
  await expect(canvas).toBeVisible();
  await expect
    .poll(() =>
      canvas.evaluate(
        (element: HTMLCanvasElement) => element.getContext('2d')?.getImageData(0, 0, 1, 1).data[3],
      ),
    )
    .toBeGreaterThan(0);
  const data = await canvas.evaluate((element: HTMLCanvasElement) => element.toDataURL());
  writeFileSync(path, Buffer.from(data.split(',')[1]!, 'base64'));
}

for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test('S-53 시안과 실제 쪽 화면 ' + width + '×' + height, async ({ page }) => {
    mkdirSync(captures, { recursive: true });
    await page.setViewportSize({ width, height });
    await openSetup(page);
    const image = page.getByRole('img', { name: /양식 쪽 미리보기/ });
    const fillsPreview = await image.evaluate((canvas) => {
      const preview = canvas.closest('.setup-preview-scroll')!;
      return canvas.getBoundingClientRect().width / preview.clientWidth;
    });
    expect(fillsPreview).toBeGreaterThan(0.85);
    await expect(page.getByRole('button', { name: '직원에게 적용' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    await expect(page.getByRole('button', { name: '보통 값', pressed: true })).toBeVisible();
    await page.screenshot({ path: resolve(captures, 'actual-expanded-' + width + '.png') });
    await page.getByRole('button', { name: '대조 목록 접기' }).click();
    await page.screenshot({ path: resolve(captures, 'actual-' + width + '.png') });
    await page.goto(
      pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S53.dc.html')).href,
    );
    await expect(
      page.locator('.app').getByRole('heading', { name: /요양·급여 신청 묶음/ }),
    ).toBeVisible();
    await page.getByRole('combobox', { name: '양식 상태' }).selectOption('setup');
    await page.addStyleTag({
      content: '.wf > .rv, .wf > .meta { display: none; } .app { min-height: 100vh; }',
    });
    await page.screenshot({ path: resolve(captures, 'board-' + width + '.png') });
    await page.locator('.app').getByRole('button', { name: '펼치기', exact: true }).click();
    await expect(page.locator('.app').getByRole('button', { name: '보통 값' })).toBeVisible();
    await page.screenshot({ path: resolve(captures, 'board-expanded-' + width + '.png') });
    await page.getByRole('button', { name: '쪽에서 칸 고르기' }).click();
    await expect(page.getByRole('img', { name: /한글 줄의 입력 자리만 고른 예시/ })).toBeVisible();
    await page.screenshot({ path: resolve(captures, 'board-pick-' + width + '.png') });
  });
}

test('칸이 많아도 창 아래에 빈 스크롤 영역이 생기지 않는다', async ({ page }) => {
  const data = settings();
  data.fields = Array.from({ length: 110 }, (_, index) => ({
    ...data.fields[0]!,
    fieldRef: 's0.p0.t2.c' + index + '.p0',
    label: '시험 칸 ' + (index + 1),
    sortOrder: index,
    mode: 'manual',
    defaultChecked: null,
  }));
  await openSetup(page, data);
  const list = page.locator('.setup-fields-scroll');
  const last = list.getByRole('combobox', { name: '시험 칸 110 처리' });
  await expect(last).toBeAttached();
  const sizes = await list.evaluate((element) => ({
    listHeight: element.clientHeight,
    listScrollHeight: element.scrollHeight,
    contentBottom: Math.max(
      document.documentElement.clientHeight,
      Math.ceil(document.body.getBoundingClientRect().bottom + window.scrollY),
    ),
    windowScrollHeight: document.documentElement.scrollHeight,
  }));
  expect(sizes.listScrollHeight).toBeGreaterThan(sizes.listHeight);
  expect(sizes.windowScrollHeight).toBeLessThanOrEqual(sizes.contentBottom);
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(page.getByRole('button', { name: '직원에게 적용' })).toBeInViewport();
});

test('선택한 글자 자리를 한 칸씩 옮겨 조정한 위치를 저장한다', async ({ page }, info) => {
  const data = settings();
  const existing = { ...data.fields[0]!, fieldRef: fieldRef + '.o2' };
  data.fields = [existing];
  await openSetup(page, data);
  const canvas = page.getByRole('img', { name: /양식 쪽 미리보기/ });
  await page.getByRole('button', { name: '쪽에서 칸 고르기' }).click();
  await clickAt(canvas, { x: 689, y: 425 });
  const previous = page.getByRole('button', { name: '한 글자 앞으로' });
  const next = page.getByRole('button', { name: '한 글자 뒤로' });
  await expect(previous).toBeDisabled();
  const label = page.getByRole('textbox', { name: '칸 이름' });
  await label.fill('옮긴 칸');
  const outline = page.locator('.setup-paper span.setup-mark');
  const originalPosition = await outline.getAttribute('style');
  await next.click();
  await expect(next).toBeFocused();
  await expect(previous).toBeEnabled();
  await expect(outline).not.toHaveAttribute('style', originalPosition!);
  await previous.click();
  await expect(outline).toHaveAttribute('style', originalPosition!);
  await next.click();
  await expect(label).toHaveValue('옮긴 칸');
  await page.screenshot({ path: info.outputPath('adjusted-position.png') });
  const add = page.getByRole('button', { name: '이 칸 더하기' });
  await next.click();
  const overlap = '이미 설정한 칸입니다: ' + existing.label;
  await expect(page.getByText(overlap)).toBeVisible();
  await expect(add).toBeDisabled();
  await expect(add).toHaveAccessibleDescription(overlap);
  await page.screenshot({ path: info.outputPath('overlap-position.png') });
  await previous.click();
  await expect(page.getByText(overlap)).toHaveCount(0);
  await expect(label).toHaveValue('옮긴 칸');
  await add.click();
  const saved = page.waitForRequest(
    (request) => request.url().endsWith('/settings') && request.method() === 'PUT',
  );
  await page.route('**/api/v1/forms/' + id + '/settings', (route) =>
    route.fulfill({
      json:
        route.request().method() === 'GET'
          ? data
          : { id: revisionId, version: 2, savedAt, savedByName, revisionNo: 1, undecidedCount: 0 },
    }),
  );
  await page.getByRole('button', { name: '설정 저장' }).click();
  const fields = ((await saved).postDataJSON() as SettingsInput).fields;
  expect(fields).toHaveLength(2);
  expect(fields).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ fieldRef: fieldRef + '.o1', label: '옮긴 칸' }),
      expect.objectContaining({ fieldRef: existing.fieldRef, label: existing.label }),
    ]),
  );
});

test('특진 원본에서 연월일을 따로 연결하고 내려받은 가상값을 다시 읽는다', async ({ page }) => {
  let data = settings();
  data.fields = [];
  await openSetup(page, data);
  await page.route('**/api/v1/forms/' + id + '/settings', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: data });
    const { fields } = route.request().postDataJSON() as SettingsInput;
    data = {
      ...data,
      basis: { ...data.basis, draftVersion: 2 },
      draft: { ...data.draft!, version: 2 },
      fields,
    };
    return route.fulfill({
      json: { id: revisionId, version: 2, savedAt, savedByName, revisionNo: 1, undecidedCount: 0 },
    });
  });

  const rows = [
    { x: 599, name: '연', source: 'w.y', table: 0 },
    { x: 654, name: '월', source: 'w.m', table: 4 },
    { x: 710, name: '일', source: 'w.d', table: 6 },
  ];
  const canvas = page.getByRole('img', { name: /양식 쪽 미리보기/ });
  for (const { x, name, source } of rows) {
    await page.getByRole('button', { name: '쪽에서 칸 고르기' }).click();
    await clickAt(canvas, { x, y: 222 });
    await expect(page.getByRole('button', { name: '한 글자 앞으로' })).toHaveCount(0);
    await page.getByRole('textbox', { name: '칸 이름' }).fill(name + ' 숫자 칸');
    await page.getByRole('button', { name: '이 칸 더하기' }).click();
    await page.getByRole('combobox', { name: name + ' 숫자 칸 처리' }).selectOption('value');
    await page.getByRole('combobox', { name: name + ' 숫자 칸 값의 출처' }).selectOption(source);
  }
  await page.getByRole('button', { name: '설정 저장' }).click();
  await expect(page.getByText('설정 저장을 마쳤습니다.')).toBeVisible();
  const refs = rows.map(({ table }) => 's0.p0.t2.c6.p1.t' + table + '.c0.p0');
  expect(data.fields.map(({ fieldRef }) => fieldRef)).toEqual(refs);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '가상값 HWP 내려받기' }).click();
  const encoded = readFileSync(await (await download).path()).toString('base64');
  const reread = await page.evaluate(
    async ({ encoded, refs }) => {
      const modulePath = '/src/editor/engine/document-engine.ts';
      const { openDocument } = (await import(modulePath)) as typeof DocumentEngineModule;
      const doc = await openDocument(Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0)));
      try {
        return refs.map((ref) => doc.readField(ref));
      } finally {
        doc.close();
      }
    },
    { encoded, refs },
  );
  expect(reread).toEqual(['2026', '10', '11']);
});

test('본인부담치료비 청구서의 공통 재해일자를 저장하고 가상값을 표시한다', async ({
  page,
}, info) => {
  const source = Buffer.from(readForm('06-treatment-cost'));
  const parent = 's0.p1.t0.c24.p0';
  const parts = [
    { label: '재해일자-연', table: 0, x: 455, sample: '2026' },
    { label: '재해일자-월', table: 4, x: 562, sample: '10' },
    { label: '재해일자-일', table: 6, x: 623, sample: '11' },
  ];
  const refs = parts.map(({ table }) => `${parent}.t${table}.c0.p0`);
  const itemIds = parts.map((_, i) => `00000000-0000-4000-8000-00000000006${i}`);
  let data = settings();
  data.form.name = '본인부담치료비 청구서';
  data.fields = [];
  data.commonItems = parts.map(({ label }, i) => ({ id: itemIds[i]!, name: label, sortOrder: i }));
  await openSetup(page, data, source);
  await page.route('**/api/v1/forms/' + id + '/settings', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: data });
    const { fields } = route.request().postDataJSON() as SettingsInput;
    data = {
      ...data,
      basis: { ...data.basis, draftVersion: 2 },
      draft: { ...data.draft!, version: 2 },
      fields,
    };
    return route.fulfill({
      json: { id: revisionId, version: 2, savedAt, savedByName, revisionNo: 1, undecidedCount: 0 },
    });
  });

  const canvas = page.getByRole('img', { name: '양식 쪽 미리보기 1쪽' });
  for (const [i, { label, x }] of parts.entries()) {
    await page.getByRole('button', { name: '쪽에서 칸 고르기' }).click();
    await clickAt(canvas, { x, y: 300 });
    await page.getByRole('textbox', { name: '칸 이름' }).fill(label);
    await page.getByRole('button', { name: '이 칸 더하기' }).click();
    await page.getByRole('combobox', { name: label + ' 처리' }).selectOption('value');
    await page
      .getByRole('combobox', { name: label + ' 값의 출처' })
      .selectOption('common:' + itemIds[i]);
  }
  await page.getByRole('button', { name: '설정 저장' }).click();
  await expect(page.getByText('설정 저장을 마쳤습니다.')).toBeVisible();
  expect(
    data.fields.map(({ fieldRef, sourceKey, commonItemId }) => ({
      fieldRef,
      sourceKey,
      commonItemId,
    })),
  ).toEqual(
    refs.map((fieldRef, i) => ({ fieldRef, sourceKey: 'common', commonItemId: itemIds[i] })),
  );

  await page.reload();
  await capturePage(canvas, info.outputPath('original.png'));
  await page.getByRole('button', { name: '가상값으로 미리보기' }).click();
  const preview = page.getByRole('img', { name: '가상값 쪽 미리보기 1쪽' });
  await capturePage(preview, info.outputPath('preview.png'));
  const inkByDigit = (canvas: Locator) =>
    canvas.evaluate((surface: HTMLCanvasElement) => {
      const context = surface.getContext('2d')!;
      // 기준 HWP의 연·월·일 칸 안쪽만 읽어 빨간 테두리를 제외합니다.
      return [445, 468, 490, 513, 552, 574, 613, 636].map((left) => {
        const { data } = context.getImageData(left + 2, 291, 13, 19);
        let ink = 0;
        for (let offset = 0; offset < data.length; offset += 4) {
          if (
            data[offset]! < 130 &&
            data[offset + 1]! < 130 &&
            data[offset + 2]! < 130 &&
            data[offset + 3]!
          )
            ink++;
        }
        return ink;
      });
    });
  expect(Math.min(...(await inkByDigit(preview)))).toBeGreaterThan(5);

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '가상값 HWP 내려받기' }).click();
  const encoded = readFileSync(await (await download).path()).toString('base64');
  const reread = await page.evaluate(
    async ({ encoded, refs }) => {
      const modulePath = '/src/editor/engine/document-engine.ts';
      const { openDocument } = (await import(modulePath)) as typeof DocumentEngineModule;
      const doc = await openDocument(Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0)));
      try {
        return refs.map((ref) => doc.readField(ref));
      } finally {
        doc.close();
      }
    },
    { encoded, refs },
  );
  expect(reread).toEqual(parts.map(({ sample }) => sample));
});

test('실제 HWP 칸을 선택하고 미리보기와 선택 출력 두 개를 기록해 적용한다', async ({ page }) => {
  await openSetup(page);
  expect(
    await page.evaluate(() =>
      [...document.fonts].some(
        (face) => face.family.includes('한양중고딕') && face.status === 'loaded',
      ),
    ),
  ).toBe(true);
  const canvas = page.getByRole('img', { name: /양식 쪽 미리보기/ });
  await page.getByRole('button', { name: /이 칸 빼기/ }).click();
  await page.getByRole('button', { name: '쪽에서 칸 고르기' }).click();
  // 기준 특진 HWP의 두 공백이 든 대괄호 체크 안을 누릅니다.
  await clickAt(canvas, { x: 689, y: 425 });
  await page.getByRole('textbox', { name: '칸 이름' }).fill('고른 칸');
  await page.getByRole('button', { name: '이 칸 더하기' }).click();
  await page.getByRole('combobox', { name: /고른 칸.*처리/ }).selectOption('check');
  await page.getByRole('checkbox', { name: '새 문서에서 체크한 상태로 시작' }).check();
  await page.getByRole('button', { name: '설정 저장' }).click();
  await expect(page.getByText('설정 저장을 마쳤습니다.')).toBeVisible();

  await page.route('**/api/v1/forms/' + id + '/settings/check-pdf', async (route) => {
    expect(route.request().headers()['idempotency-key']).toBeUndefined();
    expect(route.request().headers()['x-wccm-client']).toBe('app');
    const upload = route.request().postDataBuffer()!;
    const fileAt = upload.indexOf('name="file"');
    expect(fileAt).toBeGreaterThan(0);
    const meta = upload.subarray(0, fileAt).toString();
    expect(meta).toContain('name="meta"');
    expect(meta).toContain('"draftVersion":2');
    await route.fulfill({
      body: pdf,
      headers: {
        'content-type': 'application/pdf',
        'content-length': String(pdf.length),
        'content-disposition': "attachment; filename*=UTF-8''sample.pdf",
      },
    });
  });
  await page.route('**/api/v1/forms/' + id + '/settings/checks', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      basis: { appliedRevisionId: null, draftRevisionId: revisionId, draftVersion: 2 },
      kinds: ['preview', 'hwp', 'pdf'],
    });
    await route.fulfill({
      json: {
        id: revisionId,
        version: 3,
        savedAt,
        savedByName,
        checks: { ...checked, print: null },
      },
    });
  });
  await page.route('**/api/v1/forms/' + id + '/settings/apply', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      basis: { appliedRevisionId: null, draftRevisionId: revisionId, draftVersion: 3 },
    });
    await route.fulfill({
      json: { revisionNo: 1, appliedAt: savedAt, appliedByName: savedByName, status: 'active' },
    });
  });
  await page.getByRole('button', { name: '긴 값' }).click();
  await expect(page.getByRole('img', { name: /가상값 쪽 미리보기/ })).toBeVisible();
  await page.getByRole('button', { name: '설정 보기로 돌아가기' }).click();
  await expect(page.getByRole('img', { name: /양식 쪽 미리보기/ })).toBeVisible();
  await page.getByRole('button', { name: '가상값으로 미리보기' }).click();
  await expect(page.getByRole('img', { name: /가상값 쪽 미리보기/ })).toBeVisible();
  const hwpDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '가상값 HWP 내려받기' }).click();
  expect((await hwpDownload).suggestedFilename()).toBe('가상값.hwp');
  const pdfDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '가상값 PDF 내려받기' }).click();
  expect((await pdfDownload).suggestedFilename()).toBe('sample.pdf');
  await expect(page.getByRole('button', { name: '가상값 인쇄' })).toHaveCount(0);
  await page.getByRole('button', { name: '대조를 마쳤습니다' }).click();
  const apply = page.getByRole('button', { name: '직원에게 적용' });
  await expect(apply).toBeFocused();
  await apply.click();
  await expect(page.getByText(/직원에게 적용했습니다/)).toBeVisible();
  await expect(page.getByRole('heading', { name: '적용 순서' })).toBeFocused();
  await expect(page.getByText(/2026-11-22 10:00:00 이서준 적용\. 새 문서부터/)).toBeVisible();
});

test('실제 HWPX 양식을 원래 형식으로 내려받고 C13에 같은 MIME으로 보낸다', async ({ page }) => {
  const folder = resolve(import.meta.dirname, '../../docs/forms/01-tax');
  const filename = readdirSync(folder).find((entry) => entry.endsWith('.hwpx'));
  if (!filename) throw new Error('빈 HWPX 시험 자료를 찾을 수 없습니다.');
  const setup = settings();
  await openSetup(
    page,
    {
      ...setup,
      form: { ...setup.form, fileFormat: 'hwpx', name: '국세 증명발급 민원신청서' },
      fields: [],
    },
    readFileSync(resolve(folder, filename)),
  );
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '가상값 HWPX 내려받기' }).click();
  const originalFormat = await download;
  expect(originalFormat.suggestedFilename()).toBe('가상값.hwpx');
  expect(
    readFileSync(await originalFormat.path())
      .subarray(0, 2)
      .toString(),
  ).toBe('PK');
  await page.route('**/api/v1/forms/' + id + '/settings/check-pdf', async (route) => {
    const multipart = route.request().postDataBuffer()?.toString('latin1') ?? '';
    expect(multipart).toContain('filename="sample.hwpx"');
    expect(multipart).toContain('Content-Type: application/hwp+zip');
    await route.fulfill({ body: pdf, contentType: 'application/pdf' });
  });
  const pdfDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: '가상값 PDF 내려받기' }).click();
  expect((await pdfDownload).suggestedFilename()).toBe('가상값.pdf');
});
