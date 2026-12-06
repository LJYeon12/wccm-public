import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type * as StudioModule from '../src/editor/studio/editor';
import type * as EngineModule from '../src/editor/engine/document-engine';
import type * as RecoveryModule from '../src/editor/studio/recovery';
import {
  expectNoExcludedStudioActions,
  expectNoStudioHistoryInCommandSearch,
} from './fixtures/studio-commands';

const modules = {
  editor: '/src/editor/studio/editor.ts',
  engine: '/src/editor/engine/document-engine.ts',
  recovery: '/src/editor/studio/recovery.ts',
};

test('G01은 연결된 접근성 이름의 제외 명령도 잡는다', async ({ page }) => {
  await page.setContent(
    '<iframe title="시험 편집기" srcdoc="<button>복사하기</button>' +
      '<div hidden class=tb-split-menu><div data-cmd=edit:find-replace>찾아 바꾸기</div></div>' +
      '<span id=excluded-name>휴지통</span><button aria-labelledby=excluded-name></button>"></iframe>',
  );
  const frame = page.getByTitle('시험 편집기').contentFrame();
  await expect(expectNoExcludedStudioActions(frame)).rejects.toThrow('S-43의 접근성 이름과 역할');
});

declare global {
  interface Window {
    studioTest: {
      editor: Awaited<ReturnType<typeof StudioModule.createStudioEditor>>;
      dirty: boolean;
      shortcuts: number;
    };
  }
}

test('같은 출처 편집기에서 문서를 읽고 편집하고 저장한다', async ({ page }) => {
  test.setTimeout(60_000);
  const external: string[] = [];
  page.on('request', (request) => {
    if (/^https?:\/\//.test(request.url()) && !request.url().startsWith('http://127.0.0.1:5173/'))
      external.push(request.url());
  });
  await page.route('**/__studio-test', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><title>편집기 시험</title><main style="width:100%;height:95vh"></main>',
    }),
  );
  await page.goto('/__studio-test');

  // 공개 빈 양식으로 실제 입력을 확인합니다. 환자 자료는 쓰지 않습니다.
  const forms = join(import.meta.dirname, '../../docs/forms/04-special-medical');
  const form = readdirSync(forms).find((file) => file.endsWith('.hwp'))!;
  const base64 = readFileSync(join(forms, form)).toString('base64');
  const opened = await page.evaluate(
    async ({ modules, base64 }) => {
      const { createStudioEditor } = (await import(modules.editor)) as typeof StudioModule;
      const { clearStudioStorage } = (await import(modules.recovery)) as typeof RecoveryModule;
      await clearStudioStorage();
      const editor = await createStudioEditor(document.querySelector('main')!, {
        onDocumentState: ({ dirty }) => (window.studioTest.dirty = dirty),
        onSaveShortcut: () => window.studioTest.shortcuts++,
      });
      window.studioTest = { editor, dirty: false, shortcuts: 0 };
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      return editor.loadFile(bytes);
    },
    { modules, base64 },
  );
  expect(opened).toBeGreaterThan(0);

  const frame = page.getByTitle('문서 편집기');
  await expect(frame).toHaveAttribute('src', /\/editor\/\?chrome=embed$/);
  await expectNoExcludedStudioActions(frame.contentFrame());
  const box = (await frame.boundingBox())!;
  const clickDocument = () => page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.38);
  await expect.poll(() => page.evaluate(() => window.studioTest.dirty)).toBe(false);
  await clickDocument();
  await page.keyboard.insertText('시험 입력');
  await expect.poll(() => page.evaluate(() => window.studioTest.dirty)).toBe(true);
  await page.keyboard.press('Control+Shift+h');
  await expect(frame.contentFrame().locator('.history-dialog')).toHaveCount(0);
  await expectNoStudioHistoryInCommandSearch(page, frame.contentFrame());
  await clickDocument();
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => window.studioTest.shortcuts)).toBe(1);

  const exports = await page.evaluate(async (engineModule) => {
    const { editor } = window.studioTest;
    const hash = async (data: Uint8Array) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data))))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    const { openDocument } = (await import(engineModule)) as typeof EngineModule;
    const hwpx = await editor.exportDocument('hwpx');
    const doc = await openDocument(hwpx);
    try {
      return {
        hwp: await hash(await editor.exportDocument('hwp')),
        repeat: await hash(await editor.exportDocument('hwp')),
        stateSha: (await editor.getDocumentState()).documentSha256,
        hwpxSignature: Array.from(hwpx.subarray(0, 4)),
        pages: doc.pageCount,
      };
    } finally {
      doc.close();
    }
  }, modules.engine);
  expect(exports.hwp).toBe(exports.repeat);
  expect(exports.pages).toBe(opened);
  expect(exports.hwp).toBe(exports.stateSha);
  expect(exports.hwpxSignature).toEqual([0x50, 0x4b, 0x03, 0x04]);

  const beforeSave = await page.evaluate(
    async () => (await window.studioTest.editor.getDocumentState()).changeSeq,
  );
  await page.evaluate(() => window.studioTest.editor.setSaving(true));
  await expect(page.getByRole('status')).toHaveText('저장하는 중…');
  await expect(frame).toHaveAttribute('inert', '');
  await page.keyboard.insertText('키보드 입력 차단');
  await clickDocument();
  await page.keyboard.insertText('마우스 입력 차단');
  await page.keyboard.press('Control+s');
  const duringSave = await page.evaluate(async () => ({
    changeSeq: (await window.studioTest.editor.getDocumentState()).changeSeq,
    shortcuts: window.studioTest.shortcuts,
  }));
  expect(duringSave).toEqual({ changeSeq: beforeSave, shortcuts: 1 });
  await page.evaluate(() => window.studioTest.editor.setSaving(false));
  await expect(frame).not.toHaveAttribute('inert', '');
  await clickDocument();
  await page.keyboard.insertText('저장 잠금 해제');
  await expect
    .poll(() =>
      page.evaluate(async () => (await window.studioTest.editor.getDocumentState()).changeSeq),
    )
    .toBeGreaterThan(beforeSave);

  // 앞선 실제 시험에서 복구 사본은 수정 뒤 약 10초에 만들어졌습니다.
  await page.waitForTimeout(12_000);
  const recoveryRows = await page.evaluate(async () => {
    // eslint-disable-next-line no-restricted-syntax -- FR-TE-14 편집기 저장소에 행이 없는지 읽습니다.
    const factory = window.indexedDB;
    const counts = [];
    for (const { name } of await factory.databases()) {
      if (name !== 'rhwpStudioAutosave' && name !== 'rhwpStudioDocHistory') continue;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = factory.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(new Error(request.error?.message));
      });
      try {
        const stores = [...db.objectStoreNames];
        if (stores.length === 0) continue;
        const transaction = db.transaction(stores, 'readonly');
        for (const store of stores) {
          counts.push(
            new Promise<number>((resolve, reject) => {
              const request = transaction.objectStore(store).count();
              request.onsuccess = () => resolve(request.result);
              request.onerror = () => reject(new Error(request.error?.message));
            }),
          );
        }
      } finally {
        db.close();
      }
    }
    return Promise.all(counts);
  });
  expect(recoveryRows.every((count) => count === 0)).toBe(true);
  expect(
    await page.evaluate(() =>
      navigator.serviceWorker.getRegistrations().then((items) => items.length),
    ),
  ).toBe(0);
  expect(external).toEqual([]);

  await page.evaluate(() => window.studioTest.editor.notifySaved());
  await expect.poll(() => page.evaluate(() => window.studioTest.dirty)).toBe(false);
  await clickDocument();
  await page.keyboard.insertText('최신 저장본을 넣기 전 입력');
  await expect.poll(() => page.evaluate(() => window.studioTest.dirty)).toBe(true);
  await page.evaluate(
    async ({ base64, recovery }) => {
      const { editor } = window.studioTest;
      const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
      await editor.loadFile(bytes, { skipUnsavedGuard: true });
      editor.destroy();
      const { clearStudioStorage } = (await import(recovery)) as typeof RecoveryModule;
      await clearStudioStorage();
    },
    { base64, recovery: modules.recovery },
  );
  await expect(frame).toHaveCount(0);
  // eslint-disable-next-line no-restricted-syntax -- FR-TE-14 편집기 저장소 삭제를 확인합니다.
  expect(await page.evaluate(() => window.indexedDB.databases())).toEqual([]);
});
