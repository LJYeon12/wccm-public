import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Locator } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { ChromiumPdfRenderer } from '../../be/src/lib/chromium-pdf';
import { TEST_APP_VERSION } from '../../be/test/helpers/fixtures';
import { startOutputServer } from './fixtures/live-document-server';

const viewports = [
  { width: 1366, height: 768 },
  { width: 1536, height: 864 },
  { width: 1920, height: 1080 },
];
const narrowViewport = { width: 1280, height: 768 };

async function edges(locator: Locator) {
  return locator.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return { left, right, contentLeft: left + Number.parseFloat(style.paddingLeft) };
  });
}

function isolatedPort(port: number) {
  return Number.isInteger(port) && port >= 1024 && port <= 65_535 && ![3000, 5173].includes(port);
}

test('업무 화면은 본문과 머리를 함께 가운데에 두고 전체 폭 작업 영역을 유지한다', async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(process.env['WCCM_LAYOUT_LIVE'] !== '1', '격리한 시험 DB와 임시 포트가 필요합니다.');
  test.setTimeout(180_000);
  const apiPort = Number(process.env['WCCM_LAYOUT_API_PORT']);
  if (
    !baseURL ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL) ||
    !isolatedPort(Number(new URL(baseURL).port)) ||
    !isolatedPort(apiPort) ||
    Number(new URL(baseURL).port) === apiPort
  ) {
    throw new Error('격리한 화면 서버와 API 서버의 포트가 필요합니다.');
  }

  const password = '2468';
  const renderer = new ChromiumPdfRenderer({ fontDir: '' });
  const captures = process.env['WCCM_LAYOUT_CAPTURES'];
  try {
    const server = await startOutputServer({
      render: renderer,
      origin: baseURL,
      password,
      role: 'admin',
      withSetupDraft: true,
      port: apiPort,
    });
    try {
      await context.addInitScript((version) => {
        Object.defineProperty(window, 'wccmShell', { value: { version, features: [] } });
      }, TEST_APP_VERSION);
      await page.goto('/login');
      await page.getByLabel('이름', { exact: true }).fill(server.loginName);
      await page.getByLabel('비밀번호', { exact: true }).fill(password);
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/me$/);

      const board = captures ? await context.newPage() : undefined;
      async function checkLayout(
        screen: string,
        body: string,
        heading: string,
        strip?: string,
        fullWidth = false,
        maxWidth = 1312,
      ) {
        const appBody = page.locator(body);
        const appHeading = page.locator(heading);
        const menu = page.getByRole('navigation', { name: '상단 메뉴' });
        await expect(appHeading.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(appBody).toBeVisible();
        if (board) {
          await board.goto(
            pathToFileURL(resolve(import.meta.dirname, '../../docs/design/ui', screen + '.dc.html'))
              .href,
          );
          await board.locator('.app').waitFor();
          await board.addStyleTag({ content: '.wf > .rv, .wf > .meta { display: none; }' });
        }

        for (const viewport of [...viewports, narrowViewport]) {
          const label = screen + ' ' + viewport.width + 'px';
          await test.step(label, async () => {
            await page.setViewportSize(viewport);
            await page.evaluate(() => document.fonts.ready);
            const { clientWidth, scrollWidth } = await page.evaluate(() => ({
              clientWidth: document.documentElement.clientWidth,
              scrollWidth: document.documentElement.scrollWidth,
            }));
            const bodyEdges = await edges(appBody);
            const headingEdges = await edges(appHeading);
            const menuEdges = await edges(menu);
            const width = fullWidth ? clientWidth : Math.min(maxWidth, clientWidth);
            expect.soft(bodyEdges.right - bodyEdges.left).toBeCloseTo(width, 0);
            expect.soft(bodyEdges.left).toBeCloseTo((clientWidth - width) / 2, 0);
            expect.soft(menuEdges.left).toBe(0);
            expect.soft(menuEdges.right).toBeCloseTo(clientWidth, 0);
            expect.soft(scrollWidth).toBeLessThanOrEqual(clientWidth);
            if (fullWidth) {
              expect.soft(headingEdges.left).toBe(bodyEdges.left);
            } else {
              expect
                .soft(headingEdges.contentLeft, label + ' 머리말 시작선')
                .toBeCloseTo(bodyEdges.contentLeft, 0);
            }
            if (screen === 'S20') {
              // ROOT8.7.2.4.13: 결과 표(960px)가 창 가운데에 있고 머리말과 같은 시작선입니다.
              const tableEdges = await edges(page.locator('.find-page .data-table'));
              expect
                .soft((tableEdges.left + tableEdges.right) / 2, label + ' 결과 표 가운데')
                .toBeCloseTo(clientWidth / 2, 0);
              expect
                .soft(tableEdges.left, label + ' 결과 표 시작선')
                .toBeCloseTo(headingEdges.contentLeft, 0);
            }
            if (heading === '.staff-header') {
              const firstAdminTab = page
                .getByRole('navigation', { name: '관리자 메뉴' })
                .getByRole('link', { name: '직원 계정' });
              expect
                .soft((await edges(firstAdminTab)).contentLeft, label + ' 관리자 탭 시작선')
                .toBeCloseTo(bodyEdges.contentLeft, 0);
            }
            if (strip) {
              const stripEdges = await edges(page.locator(strip));
              expect.soft(stripEdges.left).toBe(0);
              expect.soft(stripEdges.right).toBeCloseTo(clientWidth, 0);
            }
            if (board && viewport !== narrowViewport) {
              await page.screenshot({
                path: info.outputPath('captures', screen + '-app-' + viewport.width + '.png'),
              });
              await board.setViewportSize(viewport);
              await board.evaluate(() => document.fonts.ready);
              await board.screenshot({
                path: info.outputPath('captures', screen + '-board-' + viewport.width + '.png'),
              });
            }
          });
        }
      }

      const patient = '/patients/' + server.patientId;
      const incident = '/cases/' + server.caseId;
      for (const [screen, path, strip] of [
        ['S10', '/me', '.my-page-head'],
        ['S20', '/patients', '.patient-page-root .page-header'],
        ['S21', patient, '.patient-page-root .page-header'],
        ['S30', '/cases', '.case-search-head'],
        ['S32', incident + '/basic', '.case-detail .page-header'],
      ] as const) {
        await page.goto(path);
        await checkLayout(
          screen,
          '.page',
          strip + ' .page-header-inner',
          strip,
          false,
          // 2026-11-28 사용자 지시(ROOT8.7.2.4.13): S-20은 960px 묶음을 가운데에 둡니다.
          screen === 'S20' ? 960 + 48 : 1312,
        );
      }
      for (const [screen, path] of [
        ['S50', '/admin/accounts'],
        ['S51', '/admin/common-items'],
        ['S52', '/admin/forms'],
      ] as const) {
        await page.goto(path);
        await checkLayout(screen, '.page', '.staff-header', '.staff-header');
      }
      await page.goto('/admin/forms/' + server.forms[0]!.id + '/setup');
      await checkLayout('S53', '.setup-content', '.setup-page-header', '.setup-page-header');

      await page.goto(incident + '/documents/new');
      await checkLayout(
        'S41',
        '.page',
        '.document-selection-header-inner',
        '.document-selection-header',
      );
      await page.getByRole('checkbox', { name: new RegExp(server.forms[0]!.formName) }).check();
      await page.getByRole('button', { name: /값 확인으로/ }).click();
      await expect(page.getByRole('button', { name: '문서 채우기' })).toBeEnabled();
      await checkLayout(
        'S42',
        '.page',
        '.document-selection-header-inner',
        '.document-selection-header',
      );

      await page.getByRole('button', { name: '문서 채우기' }).click();
      await expect(page.getByRole('img', { name: '문서 미리보기 1쪽' })).toBeVisible();
      await checkLayout('S45', '.review-work', '.review-header', undefined, true);
    } finally {
      await server.close();
    }
  } finally {
    await renderer.close();
  }
});
