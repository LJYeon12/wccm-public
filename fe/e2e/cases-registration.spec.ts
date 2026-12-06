// S-21에서 사건 등록과 상세 진입, 삭제까지 한 번에 확인합니다.
import { expect } from '@playwright/test';
import { test } from './fixtures/returning-profile';
import { pathToFileURL, fileURLToPath } from 'node:url';
import type { DiagnosisRow } from '../src/api/cases';

const staffId = '10000000-0000-4000-8000-000000000001';
const patientId = '20000000-0000-4000-8000-000000000001';
const patientPath = `/patients/${patientId}`;
const patient = {
  id: patientId,
  name: '박성호',
  phone: '+821044182075',
  phoneCountry: '+82',
  rrnMasked: '770925-1******',
  address: '시험 주소',
  occupation: '시험 직업',
  version: 1,
  savedAt: '2026-11-19T02:00:00+09:00',
  savedByName: '박지현',
  canAccessRrn: false,
};
const existing = {
  id: '30000000-0000-4000-8000-000000000001',
  name: '작업 중 넘어짐',
  createdDate: '2026-11-18',
  lastChangedDate: '2026-11-20',
  status: 'in_progress',
  assignee: { id: '10000000-0000-4000-8000-000000000002', name: '정하은', suspended: false },
  progress: { doneCount: 2, nextStage: 'planned_documents' },
  canManage: false,
  documentCount: 1,
  hasDisasterLog: true,
};

for (const viewport of [
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
]) {
  test(`S-21·S-31 시안 비교와 등록·삭제 ${viewport.width}`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    let items = [existing];
    let createdId = '';
    let createdDiagnoses: DiagnosisRow[] = [];
    const unexpectedPaths: string[] = [];
    const saved = { version: 1, savedAt: patient.savedAt, savedByName: '박지현' };
    await page.route('**/api/v1/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      switch (pathname) {
        case '/api/v1/setup':
          return route.fulfill({ json: { installed: true } });
        case '/api/v1/me':
          return route.fulfill({
            json: {
              id: staffId,
              loginName: '박지현',
              baseName: '박지현',
              role: 'staff',
              status: 'active',
              setupStep: null,
              recoveryEmail: null,
              recoveryNotice: null,
            },
          });
        case `/api/v1${patientPath}`:
          return route.fulfill({ json: patient });
        case `/api/v1${patientPath}/cases`:
          return route.fulfill({ json: { items } });
        case '/api/v1/diagnosis-categories':
          return route.fulfill({
            json: {
              majors: [
                {
                  code: 'injury',
                  label: '사고로 인한 부상',
                  subs: [{ code: 'head', label: '머리·얼굴' }],
                },
                { code: 'disease', label: '질환', subs: [{ code: 'skin', label: '피부 질환' }] },
                { code: 'other', label: '기타', subs: [] },
              ],
            },
          });
        case '/api/v1/cases': {
          expect(route.request().method()).toBe('POST');
          const body = route.request().postDataJSON() as {
            id: string;
            name: string;
            diagnoses: DiagnosisRow[];
          };
          createdId = body.id;
          createdDiagnoses = body.diagnoses;
          expect(route.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/i);
          items = [
            {
              ...existing,
              id: createdId,
              name: body.name,
              assignee: { id: staffId, name: '박지현', suspended: false },
              progress: { doneCount: 0, nextStage: 'planned_documents' },
              canManage: true,
              documentCount: 0,
              hasDisasterLog: false,
            },
            ...items,
          ];
          return route.fulfill({
            status: 201,
            json: {
              id: createdId,
              ...saved,
            },
          });
        }
        case `/api/v1/cases/${createdId}/basic`: {
          if (!createdId || route.request().method() !== 'GET') break;
          const created = items.find((item) => item.id === createdId)!;
          return route.fulfill({
            json: { ...saved, name: created.name, diagnoses: createdDiagnoses },
          });
        }
        case `/api/v1/cases/${createdId}`:
          if (!createdId) break;
          if (route.request().method() === 'GET') {
            const created = items.find((item) => item.id === createdId)!;
            return route.fulfill({
              json: { ...created, patient: { id: patientId, name: patient.name } },
            });
          }
          if (route.request().method() !== 'DELETE') break;
          expect(route.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/i);
          items = items.filter((item) => item.id !== createdId);
          return route.fulfill({ status: 204 });
      }
      unexpectedPaths.push(pathname);
      return route.fulfill({ status: 500, json: { error: { code: 'SERVER_ERROR' } } });
    });

    await page.goto(patientPath);
    await expect(page.getByRole('table', { name: '이 환자의 사건 목록' })).toBeVisible();
    await expect(page.getByRole('button', { name: '사건 삭제: 작업 중 넘어짐' })).toBeDisabled();
    await expect(page.getByRole('heading', { name: patient.name })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    await page.screenshot({ path: info.outputPath('S21-app.png'), fullPage: true });

    await page.getByRole('link', { name: '사건 등록' }).click();
    await expect(page.getByRole('heading', { name: '사건 등록', level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: '+ 행 추가' })).toBeEnabled();
    await page.screenshot({ path: info.outputPath('S31-app.png'), fullPage: true });
    await page.getByLabel('사건 이름 (선택)').fill('시험 사건');
    await page.getByRole('button', { name: '+ 행 추가' }).click();
    await page.getByLabel('1번째 행 큰 분류').selectOption('injury');
    await page.getByLabel('1번째 행 하위 카테고리').selectOption('head');
    await page.getByLabel('1번째 행 병명·부위').fill('시험 병명');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    await page.screenshot({ path: info.outputPath('S31-app-row.png'), fullPage: true });
    await page.getByRole('button', { name: '사건 등록' }).click();
    await expect(page).toHaveURL(/\/cases\/[0-9a-f-]+\/basic$/);
    expect(new URL(page.url()).pathname).toBe(`/cases/${createdId}/basic`);
    await expect(page.getByRole('heading', { name: '사건을 등록했습니다' })).toBeFocused();
    await expect(page.getByRole('textbox', { name: '사건 이름', exact: true })).toHaveValue(
      '시험 사건',
    );
    await expect(page.getByRole('textbox', { name: '1번째 행 병명·부위' })).toHaveValue(
      '시험 병명',
    );

    await page.getByRole('link', { name: '환자 상세로' }).click();
    await page.getByRole('button', { name: '사건 삭제: 시험 사건' }).click();
    const dialog = page.getByRole('dialog', { name: '시험 사건' });
    await expect(dialog.getByRole('button', { name: '취소' })).toBeFocused();
    await page.screenshot({ path: info.outputPath('S21-app-delete.png'), fullPage: true });
    await page.keyboard.press('Enter');
    await expect(page.getByRole('link', { name: '시험 사건' })).toBeVisible();
    await page.getByRole('button', { name: '사건 삭제: 시험 사건' }).click();
    await dialog.getByRole('button', { name: '사건 삭제', exact: true }).click();
    await expect(page.getByText('사건을 삭제했습니다.')).toBeVisible();
    await expect(page.getByRole('link', { name: '시험 사건' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: existing.name })).toBeVisible();

    for (const [board, title] of [
      ['S21', '박성호'],
      ['S31', '사건 등록'],
    ] as const) {
      const path = fileURLToPath(new URL(`../../docs/design/ui/${board}.dc.html`, import.meta.url));
      await page.goto(pathToFileURL(path).href);
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      await page.screenshot({ path: info.outputPath(`${board}-board.png`), fullPage: true });
    }
    expect(unexpectedPaths, '모의 응답이 없는 요청 경로').toEqual([]);
  });
}
