// I-5, FR-UI-12: Tab 순환에서 음수 tabindex와 보이지 않는 행동을 뺍니다(검토 R16).
// jsdom에는 실제 배치와 checkVisibility가 없어 기존 부품 견본을 Chromium으로 확인합니다.
import { expect, test } from '@playwright/test';

for (const mode of [
  'tabindex-minus-one',
  'tabindex-minus-two',
  'hidden',
  'hidden-parent',
] as const) {
  test(`확인 창의 Tab은 제외된 마지막 버튼을 건너뛴다: ${mode}`, async ({ page }) => {
    await page.goto('/ds-sample/index.html?dialog=unsaved');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const close = dialog.getByRole('button', { name: '닫기', exact: true });
    const leave = dialog.getByRole('button', { name: '그냥 나가기', exact: true });
    const save = dialog.getByRole('button', { name: '저장하고 나가기', exact: true });
    // Dialog의 actions는 호출 화면이 정합니다. 견본 DOM에 그 속성 조건만 적용합니다.
    await save.evaluate((button, condition) => {
      if (condition === 'tabindex-minus-one') button.tabIndex = -1;
      else if (condition === 'tabindex-minus-two') button.tabIndex = -2;
      else if (condition === 'hidden') button.style.visibility = 'hidden';
      else {
        const wrapper = document.createElement('span');
        wrapper.style.visibility = 'hidden';
        button.replaceWith(wrapper);
        wrapper.append(button);
      }
    }, mode);

    await leave.focus();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(leave).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(leave).toBeFocused();
  });
}
