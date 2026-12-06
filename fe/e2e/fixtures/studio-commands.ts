import { expect, type FrameLocator, type Page } from '@playwright/test';

export async function expectNoExcludedStudioActions(frame: FrameLocator) {
  const knownTool = /복사\s*하기|글자\s*모양/;
  // 문서 버전 되돌리기만 제외합니다. 편집 내용 되돌리기(Ctrl+Z)는 쓸 수 있습니다.
  const excluded =
    /임시\s*저장|임시\s*본|복구|휴지통|버전\s*되돌리기|이전\s*버전|문서\s*이력\s*관리/;
  const commands = frame.locator('button, a, [role="menuitem"], [data-cmd]');
  const namedTool = frame.getByRole('button', { name: knownTool });
  const toolByText = commands.filter({ hasText: knownTool, visible: true });
  await expect(namedTool.or(toolByText).first(), 'S-43의 기존 편집 도구').toBeVisible();
  const collapsedCommand = frame.locator('.tb-split-menu [data-cmd="edit:find-replace"]');
  await expect(collapsedCommand, '접힌 찾기 메뉴의 편집 명령').toHaveCount(1);
  await expect(collapsedCommand).toBeHidden();

  for (const role of ['button', 'link', 'menuitem'] as const) {
    await expect(
      frame.getByRole(role, { name: excluded }),
      'S-43의 접근성 이름과 역할',
    ).toHaveCount(0);
  }
  const labels = await commands.evaluateAll((elements) =>
    elements.map((item) =>
      [item.textContent, item.getAttribute('title'), item.getAttribute('aria-label')].join(' '),
    ),
  );
  expect(
    labels.filter((label) => excluded.test(label)),
    '편집 명령과 접힌 메뉴 항목',
  ).toEqual([]);
  await expect(frame.locator('[data-cmd="edit:document-history"]')).toHaveCount(0);
}

export async function expectNoStudioHistoryInCommandSearch(page: Page, frame: FrameLocator) {
  await page.keyboard.press('Control+/');
  const search = frame.getByPlaceholder('커맨드 검색...');
  const commands = frame.locator('.cp-item-label');
  await search.fill('edit:copy');
  await expect(commands.filter({ hasText: /복사/ })).toBeVisible();
  await search.fill('이력');
  await expect(commands).toHaveCount(0);
  await expect(frame.getByText('검색 결과 없음', { exact: true })).toBeVisible();
  await expect(frame.locator('.history-dialog')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(search).toHaveCount(0);
}
