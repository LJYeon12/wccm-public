// 실제 서버(be)와 시험용 메일함 Mailpit을 거치는 업무 진입 전 흐름(ROOT8.2.4.3 완료기준).
// 개발 DB를 바꾸므로 평소에는 건너뜁니다. 처음 설정 전인 개발 DB에서 아래처럼 실행합니다.
//   WCCM_LIVE=1 npx playwright test e2e/live-mail.spec.ts
// 준비: npm run db:up(Postgres, Mailpit), be에서 npm run dev. 시험 값은 가상 이름과 example.test 주소입니다.
// 서버의 출처 검사(APP_ORIGIN 기본값 http://localhost:5173)에 맞게 localhost로 엽니다.
// 앱 버전 머리글은 설치형 앱 껍데기가 붙이는 값이라, 업무 앱 화면의 요청에만 붙입니다. /reset은 붙이지 않습니다.
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { test } from './fixtures/returning-profile';

const ORIGIN = 'http://localhost:5173';
const MAILPIT = 'http://127.0.0.1:8025/api/v1';
const API = 'http://127.0.0.1:3000/api/v1';
const VERSION = '1.0.0';
// 앞 실행에서 만든 계정으로 뒤 흐름만 다시 돌릴 때는 WCCM_LIVE_RUN에 그때의 실행 번호를 줍니다(-g로 시험 선택).
const run = process.env['WCCM_LIVE_RUN'] ?? randomUUID().slice(0, 8);
const admin = { name: `시험관리자${run}`, password: '2580', email: `admin-${run}@example.test` };
const staff = { name: `시험직원${run}`, initial: '1357', next: '2468' };

test.skip(!process.env['WCCM_LIVE'], 'WCCM_LIVE=1일 때만 실제 서버와 Mailpit으로 돕니다.');
test.use({ baseURL: ORIGIN });
test.describe.configure({ mode: 'serial' });

async function appHeaders(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const fromReset = new URL(route.request().frame().url()).pathname.startsWith('/reset');
    const headers = { ...route.request().headers() };
    if (!fromReset) headers['x-wccm-app-version'] = VERSION;
    await route.continue({ headers });
  });
}
/** 받는 주소로 온 가장 최근 메일의 본문. 메일은 서버가 커밋 뒤에 보내므로 잠시 기다립니다. */
async function latestMail(request: APIRequestContext, to: string, after: number): Promise<string> {
  let text = '';
  await expect
    .poll(
      async () => {
        const list = (await (
          await request.get(`${MAILPIT}/search?query=${encodeURIComponent(`to:${to}`)}`)
        ).json()) as { messages: { ID: string; Created: string }[] };
        const fresh = list.messages.find((m) => Date.parse(m.Created) >= after);
        if (!fresh) return '';
        const message = (await (await request.get(`${MAILPIT}/message/${fresh.ID}`)).json()) as {
          Text: string;
        };
        text = message.Text;
        return text;
      },
      { timeout: 20_000 },
    )
    .not.toBe('');
  return text;
}
async function login(page: Page, name: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('이름', { exact: true }).fill(name);
  await page.getByLabel('비밀번호', { exact: true }).fill(password);
  await page.keyboard.press('Enter');
}

test('처음 설정 뒤 실제 메일의 인증번호로 복구 이메일을 등록한다', async ({ page, request }) => {
  const setup = await request.get(`${API}/setup`, { headers: { 'X-Wccm-App-Version': VERSION } });
  expect(await setup.json(), '처음 설정 전인 개발 DB에서만 돌립니다').toEqual({ installed: false });
  await appHeaders(page);
  await page.goto('/');
  await page.getByLabel('이름', { exact: true }).fill(admin.name);
  await page.getByLabel('비밀번호', { exact: true }).fill(admin.password);
  await page.getByLabel('비밀번호 확인').fill(admin.password);
  await page.getByRole('button', { name: '관리자 계정 만들기' }).click();
  await expect(page.getByRole('heading', { name: '복구 이메일 등록' })).toBeVisible();
  const sentAt = Date.now() - 1000;
  await page.getByLabel('복구 이메일 주소').fill(admin.email);
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('인증번호 6자리')).toBeFocused();
  const mail = await latestMail(request, admin.email, sentAt);
  const code = /\b(\d{6})\b/.exec(mail)?.[1];
  expect(code, '메일 본문에 인증번호 6자리').toBeTruthy();
  await page.getByLabel('인증번호 6자리').fill(code!);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '업무 시작 (마이페이지)' }).click();
  await expect(page.getByRole('heading', { name: '마이페이지' })).toBeVisible();

  // 직원 계정 만들기(A15)는 화면(S-50, 8.2.5)이 아직 없어 같은 로그인으로 요청만 보냅니다.
  const created = await page.evaluate(
    async ({ name, initial, version }) => {
      // eslint-disable-next-line no-restricted-globals -- 화면이 없는 A15를 시험에서만 직접 부릅니다.
      const response = await fetch('/api/v1/staff-accounts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Wccm-Client': 'app',
          'X-Wccm-App-Version': version,
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify({
          id: crypto.randomUUID(),
          name,
          initialPassword: initial,
          initialPasswordConfirm: initial,
        }),
      });
      return response.status;
    },
    { name: staff.name, initial: staff.initial, version: VERSION },
  );
  expect(created).toBe(201);
  await page.getByRole('button', { name: '로그아웃' }).click();
  await expect(page.getByRole('heading', { name: '로그인' })).toBeVisible();
});

test('새 직원은 첫 비밀번호를 바꾼 뒤 업무를 시작한다', async ({ page }) => {
  await appHeaders(page);
  await login(page, staff.name, staff.initial);
  await expect(page.getByRole('heading', { name: '새 비밀번호 정하기' })).toBeVisible();
  await page.getByLabel('새 비밀번호', { exact: true }).fill(staff.initial);
  await page.getByLabel('새 비밀번호 확인').fill(staff.initial);
  await page.keyboard.press('Enter');
  await expect(
    page.getByText('관리자에게 받은 비밀번호와 같습니다. 다른 번호를 입력하세요.'),
  ).toBeVisible();
  await page.getByLabel('새 비밀번호', { exact: true }).fill(staff.next);
  await page.getByLabel('새 비밀번호 확인').fill(staff.next);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: '업무 시작 (마이페이지)' }).click();
  await expect(page.getByRole('heading', { name: '마이페이지' })).toBeVisible();
});

test('관리자는 실제 메일의 링크로 새 비밀번호를 정하고 그 비밀번호로 로그인한다', async ({
  page,
  request,
}) => {
  await appHeaders(page);
  await page.goto('/login');
  await page.getByRole('link', { name: '관리자 비밀번호 찾기' }).click();
  const sentAt = Date.now() - 1000;
  await page.getByLabel('복구 이메일 주소').fill(admin.email);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '메일을 확인하세요' })).toBeVisible();
  const mail = await latestMail(request, admin.email, sentAt);
  const link = /https?:\/\/\S+\/reset#[^\s"<>]+/.exec(mail)?.[0];
  expect(link, '메일 본문에 /reset# 링크').toBeTruthy();
  await page.goto(link!);
  await expect(page.getByLabel('새 비밀번호', { exact: true })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  await page.getByLabel('새 비밀번호', { exact: true }).fill('3690');
  await page.getByLabel('새 비밀번호 확인').fill('3690');
  await page.keyboard.press('Enter');
  await expect(page.getByText('새 비밀번호로 바꿨습니다.')).toBeVisible();
  // 같은 링크를 다시 열면 쓸 수 없다고 알립니다(15분 한 번만). # 뒤만 같은 주소는 페이지를 다시 읽지 않으므로
  // 다른 주소를 거쳐 메일 링크를 새로 엽니다.
  await page.goto('about:blank');
  await page.goto(link!);
  await expect(page.getByRole('alert')).toContainText('이미 사용했거나');
  await login(page, admin.name, '3690');
  await expect(page.getByRole('heading', { name: '마이페이지' })).toBeVisible();
});
