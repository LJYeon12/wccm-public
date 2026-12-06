import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStudioEditor } from '../../src/editor/studio/editor';
import { loadStudioSdk } from '../../src/editor/studio/sdk';

vi.mock('../../src/editor/studio/sdk', () => ({ loadStudioSdk: vi.fn() }));

const clean = { dirty: false, changeSeq: 0, documentEpoch: 1, documentSha256: 'hash' };
const bytes = Uint8Array.of(1, 2, 3);

function setup(onCreate?: () => void) {
  const host = document.createElement('div');
  document.body.append(host);
  const iframe = document.createElement('iframe');
  const client = {
    element: iframe,
    loadFile: vi.fn(() => Promise.resolve({ pageCount: 1 })),
    getDocumentState: vi.fn(() => Promise.resolve(clean)),
    exportHwp: vi.fn(() => Promise.resolve(bytes)),
    exportHwpx: vi.fn(() => Promise.resolve(bytes)),
    notifySaved: vi.fn(() => Promise.resolve()),
    destroy: vi.fn(() => iframe.remove()),
  };
  const createEditor = vi.fn((container: HTMLElement) => {
    onCreate?.();
    container.append(iframe);
    return Promise.resolve(client);
  });
  vi.mocked(loadStudioSdk).mockResolvedValue({ createEditor });
  return { host, iframe, client, createEditor };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function sendSaveKey(iframe: HTMLIFrameElement, modifiers: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { key: 's', cancelable: true, ...modifiers });
  iframe.contentWindow!.dispatchEvent(event);
  return event;
}

describe('편집기 연결', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
    document.body.replaceChildren();
  });

  it('같은 출처 편집기를 열고 고정 파일명과 교체 옵션을 전달한다', async () => {
    const { host, client, createEditor } = setup();
    const editor = await createStudioEditor(host);
    expect(createEditor).toHaveBeenCalledWith(expect.any(HTMLElement), {
      studioUrl: location.origin + '/editor/?chrome=embed',
    });
    expect(JSON.parse(localStorage.getItem('rhwp-settings')!)).toMatchObject({
      autosave: { recoveryEnabled: false, idleSaveEnabled: false },
    });
    await editor.loadFile(bytes);
    expect(client.loadFile).toHaveBeenLastCalledWith(bytes, 'document.hwp', undefined);
    await editor.loadFile(bytes, { skipUnsavedGuard: true });
    expect(client.loadFile).toHaveBeenLastCalledWith(bytes, 'document.hwp', {
      skipUnsavedGuard: true,
    });
    expect(await editor.exportDocument('hwp')).toEqual(bytes);
    expect(await editor.exportDocument('hwpx')).toEqual(bytes);
    expect(client.exportHwp).toHaveBeenCalledOnce();
    expect(client.exportHwpx).toHaveBeenCalledOnce();
    await editor.notifySaved();
    expect(client.notifySaved).toHaveBeenCalledWith('document.hwp');
    editor.destroy();
  });

  it('사람 입력의 상태를 반복해 읽고 틀을 없애면 읽기를 멈춘다', async () => {
    const { host, client } = setup();
    const onDocumentState = vi.fn();
    const editor = await createStudioEditor(host, { onDocumentState });
    await editor.loadFile(bytes);
    expect(onDocumentState).toHaveBeenLastCalledWith(clean);
    const dirty = { ...clean, dirty: true, changeSeq: 1 };
    client.getDocumentState.mockResolvedValue(dirty);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onDocumentState).toHaveBeenLastCalledWith(dirty);
    const reads = client.getDocumentState.mock.calls.length;
    editor.destroy();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(client.getDocumentState).toHaveBeenCalledTimes(reads);
    expect(client.destroy).toHaveBeenCalledOnce();
    expect(host.childElementCount).toBe(0);
  });

  it('틀 안 Ctrl+S를 한 번 받고 저장 중에는 키 입력을 차단한다', async () => {
    const { host, iframe } = setup();
    const onSaveShortcut = vi.fn();
    const editor = await createStudioEditor(host, { onSaveShortcut });
    await editor.loadFile(bytes);
    const frame = iframe.contentWindow!;
    const pressSave = (repeat = false) => {
      const event = new KeyboardEvent('keydown', {
        key: 's',
        ctrlKey: true,
        cancelable: true,
        repeat,
      });
      frame.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    pressSave();
    pressSave(true);
    expect(onSaveShortcut).toHaveBeenCalledOnce();
    editor.setSaving(true);
    expect(iframe.hasAttribute('inert')).toBe(true);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('저장하는 중…');
    pressSave();
    expect(onSaveShortcut).toHaveBeenCalledOnce();
    editor.setSaving(false);
    expect(iframe.hasAttribute('inert')).toBe(false);
    expect(host.querySelector('[role="status"]')).toBeNull();
    editor.destroy();
  });

  it('문서 열기 실패를 정해진 문구로 알리고 다시 열 수 있다', async () => {
    const { host, client } = setup();
    const editor = await createStudioEditor(host);
    client.loadFile.mockRejectedValueOnce(new Error('SDK payload'));
    await expect(editor.loadFile(bytes)).rejects.toThrow('편집기로 문서를 열지 못했습니다');
    await expect(editor.loadFile(bytes)).resolves.toBe(1);
    editor.destroy();
  });

  it('틀을 열지 못하면 안내하고 컨테이너를 정리한다', async () => {
    const { host, createEditor } = setup();
    createEditor.mockRejectedValueOnce(new Error('SDK payload'));
    await expect(createStudioEditor(host)).rejects.toThrow('편집기로 문서를 열지 못했습니다');
    expect(host.childElementCount).toBe(0);
  });

  it('첫 상태 응답 전에 문서를 바꿔도 상태 읽기 반복은 하나만 남는다', async () => {
    const { host, client } = setup();
    const oldRead = deferred<typeof clean>();
    client.getDocumentState.mockReturnValueOnce(oldRead.promise);
    const editor = await createStudioEditor(host, { onDocumentState: vi.fn() });
    await editor.loadFile(bytes);
    await editor.loadFile(bytes, { skipUnsavedGuard: true });
    oldRead.resolve(clean);
    await vi.advanceTimersByTimeAsync(0);
    const reads = client.getDocumentState.mock.calls.length;
    await vi.runOnlyPendingTimersAsync();
    expect(client.getDocumentState).toHaveBeenCalledTimes(reads + 1);
    editor.destroy();
  });

  it('이전 문서의 늦은 상태를 버린다', async () => {
    const { host, client } = setup();
    const oldRead = deferred<typeof clean>();
    const newest = { ...clean, documentEpoch: 2, documentSha256: 'second' };
    client.getDocumentState.mockReturnValueOnce(oldRead.promise).mockResolvedValue(newest);
    const onDocumentState = vi.fn();
    const editor = await createStudioEditor(host, { onDocumentState });
    await editor.loadFile(bytes);
    await editor.loadFile(bytes, { skipUnsavedGuard: true });
    oldRead.resolve(clean);
    await vi.advanceTimersByTimeAsync(0);
    expect(onDocumentState).toHaveBeenCalledExactlyOnceWith(newest);
    editor.destroy();
  });

  it('문서를 넣는 중에 다시 넣으면 거절한다', async () => {
    const { host, client } = setup();
    const pending = deferred<{ pageCount: number }>();
    client.loadFile.mockReturnValueOnce(pending.promise);
    const editor = await createStudioEditor(host);
    const first = editor.loadFile(bytes);
    await expect(editor.loadFile(bytes)).rejects.toThrow('편집기로 문서를 열지 못했습니다');
    expect(client.loadFile).toHaveBeenCalledOnce();
    pending.resolve({ pageCount: 1 });
    await expect(first).resolves.toBe(1);
    editor.destroy();
  });

  it.each([
    ['Cmd+S', { metaKey: true }, true],
    ['Ctrl+Shift+S', { ctrlKey: true, shiftKey: true }, false],
    ['Ctrl+Alt+S', { ctrlKey: true, altKey: true }, false],
  ])('%s의 저장 단축키 처리 여부를 구분한다', async (_label, modifiers, handled) => {
    const { host, iframe } = setup();
    const onSaveShortcut = vi.fn();
    const editor = await createStudioEditor(host, { onSaveShortcut });
    await editor.loadFile(bytes);
    const event = sendSaveKey(iframe, modifiers);
    expect(event.defaultPrevented).toBe(handled);
    expect(onSaveShortcut).toHaveBeenCalledTimes(handled ? 1 : 0);
    editor.destroy();
  });

  it('파일을 열기 전에는 Ctrl+S로 저장하지 않는다', async () => {
    const { host, iframe } = setup();
    const onSaveShortcut = vi.fn();
    const editor = await createStudioEditor(host, { onSaveShortcut });
    expect(sendSaveKey(iframe, { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(onSaveShortcut).not.toHaveBeenCalled();
    editor.destroy();
  });

  it('저장할 때 이미 초점을 가진 편집기 틀을 흐리게 한다', async () => {
    const { host, iframe } = setup();
    const editor = await createStudioEditor(host);
    await editor.loadFile(bytes);
    iframe.focus();
    expect(document.activeElement).toBe(iframe);
    const blur = vi.spyOn(iframe, 'blur');
    editor.setSaving(true);
    expect(blur).toHaveBeenCalledOnce();
    editor.destroy();
  });

  it('SDK가 틀을 만들기 전에 복구 사본을 끈다', async () => {
    localStorage.setItem(
      'rhwp-settings',
      JSON.stringify({ autosave: { recoveryEnabled: true, idleSaveEnabled: true } }),
    );
    const { host, createEditor } = setup(() => {
      expect(JSON.parse(localStorage.getItem('rhwp-settings')!)).toMatchObject({
        autosave: { recoveryEnabled: false, idleSaveEnabled: false },
      });
    });
    const editor = await createStudioEditor(host);
    expect(createEditor).toHaveBeenCalledOnce();
    editor.destroy();
  });

  it('SDK가 틀을 만든 뒤 연결에 실패하면 SDK와 컨테이너를 정리한다', async () => {
    const { host, iframe, client } = setup();
    Object.defineProperty(iframe, 'title', {
      set() {
        throw new Error('frame setup failed');
      },
    });
    await expect(createStudioEditor(host)).rejects.toThrow('편집기로 문서를 열지 못했습니다');
    expect(client.destroy).toHaveBeenCalledOnce();
    expect(host.childElementCount).toBe(0);
  });
});
