import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  _electron,
  expect,
  test as base,
  type ElectronApplication,
  type Page,
  type Response,
} from '@playwright/test';
import type { BrowserWindow } from 'electron';
import { ChromiumPdfRenderer } from '../../../be/src/lib/chromium-pdf';
import { startOutputServer } from '../fixtures/live-document-server';
import {
  expectNoExcludedStudioActions,
  expectNoStudioHistoryInCommandSearch,
} from '../fixtures/studio-commands';

const origin = process.env['WCCM_ELECTRON_TEST_ORIGIN'] ?? 'http://127.0.0.1:5173';
const apiPort = Number(process.env['WCCM_ELECTRON_TEST_API_PORT'] ?? 3000);
const password = '2468';
const patientName = 'WccmElectronPatientTest';
const unsavedText = 'WccmElectronUnsavedTest';
const excluded = /임시\s*저장|임시본|복구|휴지통|되돌리기|이전 버전/;
const studioDatabases = ['rhwpStudioAutosave', 'rhwpStudioDocHistory', 'rhwpStudioRecent'];
type TestServer = Awaited<ReturnType<typeof startOutputServer>>;

const test = base.extend<{ server: TestServer }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright fixtures require a destructured first argument.
  server: async ({}, provide) => {
    const render = new ChromiumPdfRenderer({ fontDir: '' });
    try {
      const server = await startOutputServer({
        render,
        origin,
        password,
        minAppVersion: '0.0.0',
        role: 'admin',
        withSetupDraft: true,
        patientName,
        port: apiPort,
      });
      try {
        await provide(server);
      } finally {
        await server.close();
      }
    } finally {
      await render.close();
    }
  },
});

function electronPath(): string {
  const path: unknown = createRequire(import.meta.url)('electron');
  if (typeof path !== 'string') throw new Error('Electron 실행 파일을 찾을 수 없습니다.');
  return path;
}

async function openApp(profile: string): Promise<ElectronApplication> {
  const entry = resolve(import.meta.dirname, '../../../desktop');
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[0] !== 'ELECTRON_RUN_AS_NODE' && entry[1] !== undefined,
    ),
  );
  const app = await _electron.launch({
    executablePath: electronPath(),
    args: [entry, '--user-data-dir=' + profile],
    env: { ...env, WCCM_APP_URL: origin },
    artifactsDir: join(profile, 'playwright'),
  });
  try {
    const paths = await app.evaluate(({ app }) => ({
      userData: app.getPath('userData'),
      sessionData: app.getPath('sessionData'),
    }));
    expect(resolve(paths.userData), 'Electron userData').toBe(resolve(profile));
    expect(resolve(paths.sessionData), 'Electron sessionData').toBe(resolve(profile));

    const downloads = join(profile, 'downloads');
    await mkdir(downloads, { recursive: true });
    await app.evaluate(({ app }, directory) => app.setPath('downloads', directory), downloads);
    return app;
  } catch (error) {
    await app.close();
    throw error;
  }
}

async function workPage(application: ElectronApplication): Promise<Page> {
  // 시작 로고 창은 먼저 열립니다. 업무 서버를 표시한 창에서 기존 시험을 시작합니다.
  const findPage = () =>
    application.windows().find((page) => URL.parse(page.url())?.origin === origin);
  await expect.poll(() => findPage()?.url()).toBeDefined();
  const page = findPage();
  if (!page) throw new Error('업무 창을 찾을 수 없습니다.');
  const window = await application.browserWindow(page);
  await expect.poll(() => window.evaluate((win: BrowserWindow) => win.isVisible())).toBe(true);
  return page;
}

async function login(page: Page, server: TestServer): Promise<void> {
  await page.getByLabel('이름', { exact: true }).fill(server.loginName);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '마이페이지' })).toBeVisible();
}

async function skipFirstRunIntro(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { name: '환자와 사건 관리' })).toBeVisible();
  await page.getByRole('button', { name: '건너뛰기' }).click();
}

async function expectNoExcludedActions(page: Page, screen: string) {
  for (const role of ['button', 'link', 'menuitem'] as const)
    await expect(page.getByRole(role, { name: excluded }), screen).toHaveCount(0);
}

async function openSavedEditor(page: Page, server: TestServer) {
  const casePath = '/cases/' + server.caseId;
  await page.goto(origin + casePath + '/basic');
  await expect(page.getByRole('heading', { name: /시험 출력 사건/ })).toBeVisible();
  await expectNoExcludedActions(page, 'S-32');
  await page.goto(origin + '/patients/' + server.patientId + '/edit');
  await expect(page.getByRole('heading', { name: /환자 정보 수정/ })).toBeVisible();
  await expectNoExcludedActions(page, 'S-23');

  await page.goto(origin + '/admin/common-items');
  await expect(page.getByRole('heading', { name: '공통 입력 항목' })).toBeVisible();
  await expectNoExcludedActions(page, 'S-51');

  const firstForm = server.forms[0]!;
  await page.goto(origin + '/admin/forms/' + firstForm.id + '/setup');
  await expect(page.getByRole('heading', { name: firstForm.formName })).toBeVisible();
  await expect(page.getByRole('button', { name: '가상값으로 미리보기' })).toBeEnabled();
  await expect(page.getByRole('button', { name: '가상값 인쇄' })).toHaveCount(0);
  await expectNoExcludedActions(page, 'S-53');

  await page.goto(origin + casePath + '/documents/new');
  for (const form of server.forms) {
    await page.getByRole('checkbox', { name: new RegExp(form.formName) }).check();
  }
  await page.getByRole('button', { name: /값 확인으로/ }).click();
  await expect(page.getByRole('button', { name: '문서 채우기' })).toBeVisible();
  await expectNoExcludedActions(page, 'S-42');

  await page.getByRole('button', { name: '문서 채우기' }).click();
  await expect(page.getByRole('img', { name: '문서 미리보기 1쪽' })).toBeVisible();
  await expectNoExcludedActions(page, 'S-45');

  const list = page.getByRole('navigation', { name: '이번 작업의 문서' });
  await list.getByRole('button', { name: new RegExp(firstForm.formName) }).click();
  await page.getByRole('textbox', { name: '문서 이름' }).fill(firstForm.name);
  await page.getByRole('button', { name: '전체 저장' }).click();
  await expect(
    page.getByRole('navigation', { name: '이번 작업의 문서' }).getByText('저장됨', { exact: true }),
  ).toHaveCount(server.forms.length);
  await page.getByRole('link', { name: '편집기로 열기' }).click();
  await expect(page.getByTitle('문서 편집기')).toBeVisible({ timeout: 20_000 });
  await expectNoExcludedActions(page, 'S-43');
}

async function studioState(page: Page) {
  return page.evaluate(
    async (names) => ({
      // eslint-disable-next-line no-restricted-syntax -- FR-TE-14 저장소를 읽기만 합니다.
      databases: (await window.indexedDB.databases())
        .map(({ name }) => name)
        .filter((name) => names.some((item) => item === name)),
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      // eslint-disable-next-line no-restricted-syntax -- FR-TE-14 캐시 이름을 읽기만 합니다.
      caches: await caches.keys(),
    }),
    studioDatabases,
  );
}

async function expectCleanStudio(page: Page) {
  await expect.poll(() => studioState(page)).toEqual({ databases: [], workers: 0, caches: [] });
}

async function expectCleanProfile(profile: string) {
  const files = await readdir(profile, { recursive: true, withFileTypes: true });
  const hasChromiumStorage = files.some(
    (entry) =>
      entry.isDirectory() && ['IndexedDB', 'Local Storage', 'Session Storage'].includes(entry.name),
  );
  expect(hasChromiumStorage, '시험 프로필의 Chromium 저장소 폴더').toBe(true);
  const residue = [];
  for (const file of files.filter((entry) => entry.isFile())) {
    const name = join(file.parentPath, file.name);
    if (/\.(?:hwp|hwpx|pdf|zip|crdownload|bdic)$/i.test(file.name)) residue.push(name);
    const data = await readFile(name);
    if (
      [patientName, unsavedText].some(
        (marker) =>
          data.includes(Buffer.from(marker)) || data.includes(Buffer.from(marker, 'utf16le')),
      )
    )
      residue.push(name);
  }
  expect(residue).toEqual([]);
  expect(await readdir(join(profile, 'downloads'))).toEqual([]);
}

function isGet(path: string) {
  return (response: Response) =>
    response.request().method() === 'GET' && new URL(response.url()).pathname === path;
}

test('Electron 실제 창으로 포커스가 돌아오면 A5와 B11을 부릅니다', async ({ server }, info) => {
  const app = await openApp(info.outputPath('profile'));
  try {
    const page = await workPage(app);
    await skipFirstRunIntro(page);
    await login(page, server);
    const casePath = '/cases/' + server.caseId;
    const headerPath = '/api/v1' + casePath;
    const firstB11 = page.waitForResponse(isGet(headerPath));
    await page.goto(origin + casePath + '/basic');
    expect(await (await firstB11).request().headerValue('x-wccm-auto-check')).toBeNull();
    await expect(page.getByRole('heading', { name: /시험 출력 사건/ })).toBeVisible();

    // Playwright makes every page look focused unless this override is removed.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    const window = await app.browserWindow(page);
    await window.evaluate((win: BrowserWindow) => win.blur());
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
    const a5 = page.waitForResponse(isGet('/api/v1/me'));
    const b11 = page.waitForResponse(isGet(headerPath));
    await window.evaluate((win: BrowserWindow) => win.focus());
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
    for (const [response, header] of [
      [await a5, null],
      [await b11, '1'],
    ] as const) {
      expect(response.status()).toBe(200);
      expect(await response.request().headerValue('x-wccm-auto-check')).toBe(header);
    }
  } finally {
    await app.close();
  }
});

test('Electron 실제 창이 다시 보이면 포커스 이동 없이 A5와 B11을 부릅니다', async ({
  server,
}, info) => {
  test.setTimeout(80_000);
  const profile = info.outputPath('profile');
  // 실제 창 표시 시험은 개발자 도구 없이 로그인 API를 부릅니다. 먼저 같은 프로필에서 소개를 마칩니다.
  const app = await openApp(profile);
  try {
    const page = await workPage(app);
    await skipFirstRunIntro(page);
    await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
  } finally {
    await app.close();
  }
  const entry = resolve(import.meta.dirname, '../../../desktop/dist/test/electron-auto-check.js');
  const { stdout } = await promisify(execFile)(electronPath(), [entry], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: undefined,
      WCCM_APP_URL: origin,
      WCCM_AUTO_CHECK_PROFILE: profile,
      WCCM_AUTO_CHECK_CASE_ID: server.caseId,
      WCCM_AUTO_CHECK_LOGIN: server.loginName,
      WCCM_AUTO_CHECK_PASSWORD: password,
    },
    timeout: 65_000,
    windowsHide: true,
  });
  expect(stdout).toContain('WCCM native visibility checks passed');
});

test('G01과 FS-10-07을 실제 Electron 편집기와 재실행에서 확인합니다', async ({ server }, info) => {
  test.setTimeout(120_000);
  const profile = info.outputPath('profile');
  const app = await openApp(profile);
  try {
    const page = await workPage(app);
    await skipFirstRunIntro(page);
    const downloads: string[] = [];
    page.on('download', (file) => downloads.push(file.suggestedFilename()));
    await login(page, server);
    const window = await app.browserWindow(page);
    const subframeMoves = await window.evaluateHandle((win: BrowserWindow) => {
      const observed: string[] = [];
      win.webContents.on('will-frame-navigate', ({ isMainFrame, url }) => {
        if (!isMainFrame && (url === 'about:blank' || url.startsWith('blob:')))
          observed.push(new URL(url).protocol);
      });
      return observed;
    });
    await openSavedEditor(page, server);
    const iframe = page.getByTitle('문서 편집기');
    const frame = iframe.contentFrame();
    await expectNoExcludedStudioActions(frame);
    const save = page.getByRole('button', { name: '저장', exact: true });
    await expect(save).toBeDisabled();
    const box = await iframe.boundingBox();
    if (!box) throw new Error('편집기 위치를 찾을 수 없습니다.');
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.38);
    await page.keyboard.insertText(unsavedText);
    await expect(save).toBeEnabled();
    await expectNoStudioHistoryInCommandSearch(page, frame);
    const permission = await frame.locator('body').evaluate(async () =>
      navigator.clipboard.writeText('WccmClipboardTest').then(
        () => 'allowed',
        (error: unknown) => (error instanceof DOMException ? error.name : 'unexpected error'),
      ),
    );
    expect(permission).toBe('NotAllowedError');
    expect(await studioState(page)).toMatchObject({ workers: 0, caches: [] });

    // 7.4.3에서 사본은 수정 후 약 10초 뒤 생겼습니다. 그 시간까지 편집 화면을 둡니다.
    await page.waitForTimeout(12_000);
    await page.getByRole('button', { name: '로그아웃' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /버리|저장하지 않/ })
      .click();
    await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
    await expectCleanStudio(page);
    expect(downloads).toEqual([]);
    expect(await subframeMoves.jsonValue()).toEqual([]);
    expect(
      await window.evaluate((win: BrowserWindow) =>
        win.webContents.session.getSpellCheckerLanguages(),
      ),
    ).toEqual([]);
  } finally {
    await app.close();
  }
  await expectCleanProfile(profile);

  const restarted = await openApp(profile);
  try {
    const page = await workPage(restarted);
    await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
    await expectCleanStudio(page);
    await login(page, server);
    await page.goto(origin + '/cases/' + server.caseId + '/documents');
    const original = page.waitForResponse((response) =>
      /^\/api\/v1\/documents\/[^/]+\/file$/.test(new URL(response.url()).pathname),
    );
    await page.getByRole('button', { name: server.forms[0]!.name, exact: true }).click();
    await expect(page.getByRole('img', { name: '문서 미리보기 1쪽' })).toBeVisible();
    const response = await original;
    expect(response.status()).toBe(200);
    expect(await response.headerValue('x-wccm-version')).toBe('1');
    await expectNoExcludedActions(page, 'S-45 재실행');
  } finally {
    await restarted.close();
  }
  await expectCleanProfile(profile);
});
