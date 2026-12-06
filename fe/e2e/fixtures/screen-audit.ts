import { expect, type Page } from '@playwright/test';

export const auditWidths = [683, 1366, 1920] as const;

export async function auditViewport(page: Page, screen: string, width: number) {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect.soft(overflow, screen + ' ' + width + 'px: V04 가로 넘침').toBeLessThanOrEqual(0);
  const excluded =
    /임시\s*저장|미저장\s*복구|자동\s*복구|복구\s*사본|휴지통|버전\s*되돌리기|이전\s*버전|문서\s*이력\s*관리/;
  for (const role of ['button', 'link', 'menuitem'] as const) {
    await expect
      .soft(page.getByRole(role, { name: excluded }), screen + ' ' + width + 'px: G01 ' + role)
      .toHaveCount(0);
  }
}
