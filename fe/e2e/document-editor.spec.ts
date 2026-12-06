import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page, type Route } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import type axeCore from 'axe-core';

const caseId = '30000000-0000-4000-8000-000000000001';
const documentId = '40000000-0000-4000-8000-000000000001';
const date = '2026-10-11';
const stamp = date + 'T15:20:11+09:00';
const staff = '박지현';
const originalName = '요양급여신청서 20261011';
const casePath = '/cases/' + caseId;
const documentPath = '/documents/' + documentId;
const fixturePath = '/e2e/fixtures/document-editor.html';
const blankFolder = resolve(import.meta.dirname, '../../docs/forms/04-special-medical');
const original = readFileSync(
  resolve(
    blankFolder,
    readdirSync(blankFolder).find((name) => name.endsWith('.hwp'))!,
  ),
);
const patient = { id: 'patient', name: '가상 환자' };
const form = {
  id: 'form',
  name: '요양·급여 신청 묶음',
  editionLabel: '2026 개정',
  group: { code: 3, label: '요양급여신청서 및 소견서' },
  pageCount: 4,
};

function written(version: number) {
  return {
    id: documentId,
    caseId,
    version,
    name: version === 2 ? originalName : '먼저 저장한 문서',
    form,
    createdDate: date,
    revisionId: 'revision',
    fileFormat: 'hwp',
    fileSize: original.length,
    savedAt: stamp,
    savedByName: staff,
  };
}

function reject(route: Route, code: string, details = {}, status = 409) {
  return route.fulfill({ status, json: { error: { code, details } } });
}

async function prepare(
  page: Page,
  options: { real?: boolean; review?: boolean; duplicateName?: boolean } = {},
) {
  const writes: { version: number; name: string; file: boolean; requestId: string }[] = [];
  const behavior: {
    version: number;
    caseDeleted: boolean;
    update?: (route: Route) => Promise<void>;
    check?: (route: Route) => Promise<void>;
  } = { version: 2, caseDeleted: false };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.slice('/api/v1'.length);
    if (path === '/setup') return route.fulfill({ json: { installed: true } });
    if (path === '/me')
      return route.fulfill({
        json: {
          id: 'staff',
          loginName: staff,
          baseName: staff,
          role: 'staff',
          status: 'active',
          setupStep: null,
          recoveryEmail: null,
          recoveryNotice: null,
        },
      });
    if (path === casePath)
      return behavior.caseDeleted
        ? reject(route, 'TARGET_DELETED', { target: 'case' }, 404)
        : route.fulfill({
            json: {
              id: caseId,
              patient,
              name: '요양급여 청구',
              status: 'in_progress',
              assignee: { id: 'staff', name: staff, suspended: false },
              canManage: true,
              createdDate: date,
              lastChangedDate: date,
              progress: { doneCount: 0, nextStage: 'planned_documents' },
            },
          });
    if (path === documentPath + '/edit-values')
      return route.fulfill({
        json: {
          document: written(behavior.version),
          patient: {
            ...patient,
            phone: '',
            phoneCountry: '',
            address: '',
            occupation: '',
            rrn: '',
            birthDate: null,
            canAccessRrn: false,
          },
          case: { name: '요양급여 청구', diagnoses: [] },
          fields: [],
          commonValues: [],
          writer: { authorValue: staff, writeDate: date },
        },
      });
    if (path === documentPath + '/file')
      return route.fulfill({
        contentType: 'application/x-hwp',
        headers: { 'X-Wccm-Version': url.searchParams.get('version')! },
        body: original,
      });
    if (path === documentPath && request.method() === 'PUT') {
      const headers = request.headers();
      const data = await new Response(Uint8Array.from(request.postDataBuffer() ?? []), {
        headers: { 'Content-Type': headers['content-type'] ?? '' },
      }).formData();
      const encoded = data.get('meta');
      if (typeof encoded !== 'string') throw new Error('저장 요청에 문서 정보가 없습니다.');
      const meta = JSON.parse(encoded) as { name: string; version: number };
      writes.push({ ...meta, file: data.has('file'), requestId: headers['idempotency-key']! });
      if (behavior.update) return behavior.update(route);
      behavior.version++;
      return route.fulfill({ json: written(behavior.version) });
    }
    if (path === documentPath) return route.fulfill({ json: written(behavior.version) });
    if (path.startsWith('/requests/') && behavior.check) return behavior.check(route);
    return route.abort('failed');
  });
  if (!options.real)
    await page.route('**/editor/sdk/index.js', (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `export async function createEditor(host, { studioUrl }) {
        const iframe = document.createElement('iframe');
        iframe.src = studioUrl;
        const loaded = new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));
        iframe.style.cssText = 'width:100%;height:100%;border:0';
        host.append(iframe);
        await loaded;
        const textbox = iframe.contentDocument.querySelector('textarea');
        let bytes, dirty = false, changeSeq = 0, documentEpoch = 0;
        textbox.addEventListener('input', () => { dirty = true; changeSeq++; });
        const exported = () => {
          if (!dirty) return bytes;
          const text = new TextEncoder().encode(textbox.value);
          const result = new Uint8Array(bytes.length + text.length);
          result.set(bytes); result.set(text, bytes.length);
          return result;
        };
        return {
          element: iframe,
          async loadFile(next) { bytes = next; textbox.value = '저장한 본문'; dirty = false; documentEpoch++; return { pageCount: 1 }; },
          async getDocumentState() { return { dirty, changeSeq, documentEpoch, documentSha256: '' }; },
          async exportHwp() { return exported(); },
          async notifySaved() { bytes = exported(); dirty = false; },
          destroy() { iframe.remove(); },
        };
      }`,
      }),
    );
  if (!options.real)
    await page.route(
      (url) => url.pathname === '/editor/',
      (route) =>
        route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<!doctype html><label>본문<textarea aria-label="문서 편집 입력"></textarea></label>',
        }),
    );
  await page.goto(
    fixturePath + (options.review ? '?review' : options.duplicateName ? '?duplicate-name' : ''),
  );
  const save = page.getByRole('button', { name: '저장', exact: true });
  const body = page
    .frameLocator('iframe[title="문서 편집기"]')
    .getByRole('textbox', { name: '문서 편집 입력' });
  return { behavior, writes, save, body };
}

test('E07 편집기 닫기에서 계속 편집, 변경 버리기, 저장하고 닫기를 선택한다', async ({ page }) => {
  const { save, body, writes } = await prepare(page);
  await expect(save).toBeDisabled();
  await body.fill('버릴 변경');
  await expect(save).toBeEnabled();
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '계속 편집' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(body).toHaveValue('버릴 변경');
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await dialog.getByRole('button', { name: '변경 버리기' }).click();
  await expect(page).toHaveURL(/\/work\/[^/]+$/);
  expect(writes).toHaveLength(0);
  await page.goBack();
  await expect(body).toHaveValue('저장한 본문');
  await body.fill('저장할 변경');
  await expect(save).toBeEnabled();
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await dialog.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page).toHaveURL(/\/work\/[^/]+$/);
  expect(
    await page.evaluate(() => (history.state as { usr?: { documentId: string } }).usr?.documentId),
  ).toBe(documentId);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ version: 2, file: true });
});

test('E08 E09 X04 충돌에서 양쪽 내용을 보존하며 최신 버전과 새 요청 번호로만 저장한다', async ({
  page,
}) => {
  const { behavior, writes, save, body } = await prepare(page);
  behavior.update = async (route) => {
    behavior.version++;
    await reject(route, 'VERSION_CONFLICT');
  };
  await body.fill('내 수정');
  await expect(save).toBeEnabled();
  await body.press('Control+s');
  await expect(page.getByRole('heading', { name: '최신 저장본 (읽기 전용)' })).toBeVisible();
  await expectPageAtNativeSize(page, '최신 저장본 (읽기 전용)');
  await expect(body).toHaveValue('내 수정');
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: '최신 저장본 불러오기' }).click();
  await expect(body).toHaveValue('저장한 본문');
  await expect(body).toBeFocused();
  await expect(page.getByRole('heading', { name: '내 수정 (옮길 내용, 읽기 전용)' })).toBeVisible();
  await expectPageAtNativeSize(page, '내 수정 (옮길 내용, 읽기 전용)');
  await expect(save).toBeDisabled();
  await body.fill('내가 옮긴 내용');
  await save.click();
  await expect(page.getByRole('heading', { name: '최신 저장본 (읽기 전용)' })).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: '최신 저장본 불러오기' }).click();
  delete behavior.update;
  await body.fill('다시 옮긴 내용');
  await save.click();
  await expect(page.getByText('저장했습니다. 미리보기에서 결과를 확인하세요.')).toBeVisible();
  expect(writes.map(({ version }) => version)).toEqual([2, 3, 4]);
  expect(new Set(writes.map(({ requestId }) => requestId)).size).toBe(3);
});

async function expectPageAtNativeSize(page: Page, name: string) {
  const paper = page.getByRole('region', { name: name + ' 문서 그림' });
  const image = paper.getByRole('img');
  await expect(image).toBeVisible();
  const { width, naturalWidth } = await image.evaluate((canvas: HTMLCanvasElement) => ({
    width: canvas.getBoundingClientRect().width,
    naturalWidth: canvas.width,
  }));
  expect(width).toBeGreaterThanOrEqual(naturalWidth);
  await paper.focus();
  await paper.press('ArrowRight');
  await expect.poll(() => paper.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
}

test('X01 H01 사건 확인이 삭제를 알리면 편집 영역을 닫는다', async ({ page }) => {
  const { behavior, body, save, writes } = await prepare(page);
  await body.fill('저장 전 수정');
  await expect(save).toBeEnabled();
  behavior.caseDeleted = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('alert')).toContainText('이 사건은 다른 직원이 삭제했습니다');
  await expect(page.getByRole('link', { name: '환자 찾기로' })).toBeVisible();
  await expect(body).toHaveCount(0);
  await expect(save).toBeDisabled();
  expect(writes).toHaveLength(0);
});

test('X02 문서 삭제는 사건을 다시 확인한 뒤 본문을 없앤다', async ({ page }) => {
  const { behavior, save, body } = await prepare(page);
  behavior.update = (route) => reject(route, 'TARGET_DELETED', { target: 'document' }, 404);
  await body.fill('저장 전 수정');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('alert')).toContainText('삭제된 문서입니다');
  await expect(
    page.getByRole('alert').getByRole('link', { name: '미리보기로 돌아가기' }),
  ).toBeVisible();
  await expect(body).toHaveCount(0);
  await expect(save).toBeDisabled();
});

test('U4 R14 미리보기에서 가져온 이름을 실패 안내에서 고쳐 파일 없이 다시 저장한다', async ({
  page,
}) => {
  const { behavior, writes, body } = await prepare(page, { duplicateName: true });
  await expect(body).toHaveValue('저장한 본문');
  behavior.update = (route) => reject(route, 'DUPLICATE_VALUE', { field: 'name' });
  await page.getByRole('button', { name: '저장', exact: true }).click();
  const alert = page.getByRole('alert');
  await expect(alert.getByRole('textbox', { name: '문서 이름' })).toBeFocused();
  await expect(alert.getByRole('textbox', { name: '문서 이름' })).toHaveValue('겹치는 이름');
  await alert.getByRole('textbox', { name: '문서 이름' }).fill('다른 이름');
  delete behavior.update;
  await alert.getByRole('button', { name: '다시 저장', exact: true }).click();
  await expect(page.getByText('저장했습니다. 미리보기에서 결과를 확인하세요.')).toBeVisible();
  expect(writes.map(({ name, file }) => [name, file])).toEqual([
    ['겹치는 이름', false],
    ['다른 이름', false],
  ]);
  expect(writes[0]?.requestId).not.toBe(writes[1]?.requestId);
});

test('S-43 닫기 창과 이름 수정 칸은 접근성 규칙을 통과한다', async ({ page }) => {
  const { behavior, body, save } = await prepare(page, { duplicateName: true });
  const assertAccessible = async () => {
    const violations = await page.evaluate(async () => {
      const axe = (window as Window & { axe?: typeof axeCore }).axe;
      if (!axe) throw new Error('접근성 검사기를 열지 못했습니다.');
      return (await axe.run({ iframes: false })).violations.map(({ id }) => id);
    });
    expect(violations).toEqual([]);
  };
  await page.addScriptTag({
    path: resolve(import.meta.dirname, '../../node_modules/axe-core/axe.min.js'),
  });
  await body.fill('가상 입력');
  await page.getByRole('button', { name: '닫기', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await assertAccessible();
  await page.keyboard.press('Escape');
  behavior.update = (route) => reject(route, 'DUPLICATE_VALUE', { field: 'name' });
  await save.click();
  await expect(page.getByRole('textbox', { name: '문서 이름' })).toBeVisible();
  await assertAccessible();
});
test('S-45에서 편집기로 비교를 넘길 때 내 이름과 이전 본문을 유지한다', async ({ page }) => {
  const { behavior, body, save } = await prepare(page, { review: true });
  behavior.update = async (route) => {
    behavior.version++;
    await reject(route, 'VERSION_CONFLICT');
  };
  await page.getByRole('textbox', { name: '문서 이름' }).fill('내 문서 이름');
  await page.getByRole('button', { name: '이 문서 저장' }).click();
  await page.getByRole('link', { name: '편집기에서 비교하기' }).click();
  await expect(page.getByRole('heading', { name: '내 문서 이름' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '최신 저장본 (읽기 전용)' })).toBeVisible();
  await expect(body).toHaveValue('저장한 본문');
  await expect(save).toBeDisabled();
  await page.getByRole('button', { name: '최신 저장본 불러오기' }).click();
  const previous = page.getByRole('complementary', { name: '내 수정 (옮길 내용, 읽기 전용)' });
  await expect(previous).toContainText('내 문서 이름');
});

for (const editWhileChecking of [false, true]) {
  test(
    '결과 확인 후 보낸 본문과 ' +
      (editWhileChecking ? '다른 수정은 유지한다' : '같은 본문은 저장됨으로 바꾼다'),
    async ({ page }) => {
      const { behavior, body, save, writes } = await prepare(page);
      let disconnect!: () => void;
      const request = new Promise<void>((resolve) => {
        disconnect = resolve;
      });
      behavior.update = async (route) => {
        await request;
        await route.abort('failed');
      };
      let confirm!: () => void;
      const result = new Promise<void>((resolve) => {
        confirm = resolve;
      });
      behavior.check = async (route) => {
        await result;
        behavior.version = 3;
        await route.fulfill({ json: { status: 'done', resultStatus: 200, result: written(3) } });
      };
      await body.fill('보낸 본문');
      await save.click();
      await expect(page.getByRole('region', { name: 'rhwp 편집기 영역' })).toHaveAttribute(
        'aria-busy',
        'true',
      );
      await expect(page.getByTitle('문서 편집기')).toHaveAttribute('inert', '');
      await expect(page.getByRole('status').filter({ hasText: '저장하는 중…' })).toHaveCount(1);
      disconnect();
      await expect(
        page.getByRole('status').filter({ hasText: '저장 결과를 확인 중' }),
      ).toBeVisible();
      await expect(save).toBeDisabled();
      if (editWhileChecking) await body.fill('그 뒤 입력한 수정');
      confirm();
      if (editWhileChecking) {
        await expect(
          page
            .locator('.toast-layer')
            .getByText('요청한 내용은 저장했습니다. 이후 수정은 아직 저장하지 않았습니다.'),
        ).toBeVisible();
        await expect(body).toHaveValue('그 뒤 입력한 수정');
        delete behavior.update;
        await save.click();
        await expect(page.getByText('저장했습니다. 미리보기에서 결과를 확인하세요.')).toBeVisible();
        expect(writes.map(({ version, file }) => [version, file])).toEqual([
          [2, true],
          [3, true],
        ]);
      } else {
        await expect(page.getByText('저장했습니다. 미리보기에서 결과를 확인하세요.')).toBeVisible();
        await expect(save).toBeDisabled();
        expect(writes).toHaveLength(1);
      }
    },
  );
}
for (const [width, height] of [
  [1366, 768],
  [1920, 1080],
] as const) {
  test(
    '실제 편집기와 S-43 시안을 나란히 캡처한다 ' + width + '×' + height,
    async ({ page, context }, info) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height });
      const { save } = await prepare(page, { real: true });
      const iframe = page.getByTitle('문서 편집기');
      await expect(iframe).toHaveAttribute('src', /\/editor\/\?chrome=embed$/);
      await expect(page.getByText('문서를 편집기로 여는 중입니다…')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const capture = async () => {
        await page.evaluate(() => document.fonts.ready);
        await page.mouse.move(0, 0);
        return page.screenshot();
      };
      const actual = await capture();
      const box = (await iframe.boundingBox())!;
      await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.38);
      await page.keyboard.insertText('시험 입력');
      await expect(save).toBeEnabled();
      await page.getByRole('button', { name: '닫기', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      const actualDialog = await capture();

      const board = await context.newPage();
      await board.setViewportSize({ width, height });
      await board.goto(
        pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui/S43.dc.html')).href,
      );
      await board.addStyleTag({ content: '.wf > .rv, .wf > .meta { display: none; }' });
      await expect(board.getByRole('heading', { name: originalName })).toBeVisible();
      await board.evaluate(() => document.fonts.ready);
      const reference = await board.screenshot();
      await board.locator('#body').fill('시험 입력');
      await board.getByRole('button', { name: '닫기', exact: true }).click();
      await expect(board.getByRole('dialog')).toBeVisible();
      await board.mouse.move(0, 0);
      const referenceDialog = await board.screenshot();
      const folder = process.env['WCCM_S43_CAPTURES'] ?? info.outputPath('captures');
      mkdirSync(folder, { recursive: true });
      await board.setViewportSize({ width: width * 2, height: height + 32 });
      for (const [state, left, right] of [
        ['기본', actual, reference],
        ['닫기', actualDialog, referenceDialog],
      ] as const) {
        const figure = (label: string, data: Buffer) =>
          '<figure style="margin:0"><figcaption style="line-height:32px;text-align:center">' +
          label +
          '</figcaption><img src="data:image/png;base64,' +
          data.toString('base64') +
          '"></figure>';
        await board.setContent(
          '<body style="display:flex;margin:0">' +
            figure('구현 화면', left) +
            figure('S-43 시안', right) +
            '</body>',
        );
        await board.screenshot({ path: resolve(folder, 'S43-' + width + '-' + state + '.png') });
      }
      await board.close();
    },
  );
}
