import { disableStudioRecovery, studioStorage } from './recovery';
import {
  loadStudioSdk,
  type StudioDocumentState,
  type StudioFormat,
  type StudioLoadOptions,
} from './sdk';

const fileName = 'document.hwp';
const pollIntervalMs = 300;

export class StudioOpenError extends Error {
  constructor() {
    super('편집기로 문서를 열지 못했습니다.');
    this.name = 'StudioOpenError';
  }
}

interface StudioEditorOptions {
  signal?: AbortSignal;
  announceSaving?: boolean;
  onSaveShortcut?: () => void;
  onDocumentState?: (state: StudioDocumentState) => void;
}

export async function createStudioEditor(host: HTMLElement, options: StudioEditorOptions = {}) {
  const container = document.createElement('div');
  Object.assign(container.style, { position: 'relative', width: '100%', height: '100%' });
  let releaseStorage: (() => void) | undefined;
  let clientToDispose: { destroy(): void } | undefined;
  try {
    releaseStorage = await studioStorage.reserve(options.signal);
    host.append(container);
    disableStudioRecovery();
    const sdk = await loadStudioSdk();
    const client = await sdk.createEditor(container, {
      studioUrl: location.origin + '/editor/?chrome=embed',
    });
    clientToDispose = client;
    options.signal?.throwIfAborted();
    const iframe = client.element;
    iframe.title = '문서 편집기';
    const frame = iframe.contentWindow!;
    const cover = document.createElement('div');
    Object.assign(cover.style, {
      position: 'absolute',
      inset: '0',
      display: 'grid',
      placeItems: 'center',
    });
    let disposed = false;
    let locked = false;
    let loading = false;
    let opened = false;
    let revision = 0;
    let pollingStarted = false;
    let timer: number | undefined;

    function onKeyDown(event: KeyboardEvent): void {
      const saveModifier = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
      if (!saveModifier || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (opened && !loading && !locked && !event.repeat) options.onSaveShortcut?.();
    }
    frame.addEventListener('keydown', onKeyDown, true);

    async function publishState(): Promise<void> {
      if (!options.onDocumentState) return;
      const current = revision;
      const state = await client.getDocumentState();
      if (!disposed && current === revision) options.onDocumentState(state);
    }

    async function poll(): Promise<void> {
      if (disposed) return;
      try {
        if (opened && !loading) await publishState();
      } catch {
        // 일시적으로 상태를 읽지 못하면 기존 표시를 유지합니다(FR-ED-05).
      } finally {
        if (!disposed) timer = window.setTimeout(() => void poll(), pollIntervalMs);
      }
    }

    async function loadFile(bytes: Uint8Array, loadOptions?: StudioLoadOptions): Promise<number> {
      if (disposed || loading) throw new StudioOpenError();
      revision++;
      loading = true;
      let pageCount: number;
      try {
        ({ pageCount } = await client.loadFile(bytes, fileName, loadOptions));
        if (disposed) throw new StudioOpenError();
        opened = true;
      } catch {
        throw new StudioOpenError();
      } finally {
        loading = false;
      }
      if (options.onDocumentState && !pollingStarted) {
        pollingStarted = true;
        void poll();
      } else if (options.onDocumentState) {
        try {
          await publishState();
        } catch {
          // 문서는 이미 열렸습니다. 다음 상태 읽기에서 다시 확인합니다.
        }
      }
      return pageCount;
    }

    function setInputLock(value: boolean, saving: boolean): void {
      if (disposed || locked === value) return;
      locked = value;
      iframe.toggleAttribute('inert', value);
      if (value) {
        if (document.activeElement === iframe) iframe.blur();
        cover.textContent = saving ? '저장하는 중…' : '';
        const announce = saving && options.announceSaving !== false;
        if (announce) cover.setAttribute('role', 'status');
        else cover.removeAttribute('role');
        if (announce) cover.removeAttribute('aria-hidden');
        else cover.setAttribute('aria-hidden', 'true');
        container.append(cover);
      } else cover.remove();
    }

    return {
      loadFile,
      getDocumentState: () => client.getDocumentState(),
      exportDocument: (format: StudioFormat) =>
        format === 'hwp' ? client.exportHwp() : client.exportHwpx(),
      notifySaved: () => client.notifySaved(fileName),
      setSaving: (value: boolean) => setInputLock(value, true),
      setInputLocked: (value: boolean) => setInputLock(value, false),
      focusBody() {
        if (disposed || locked) return;
        // 고정한 Studio 빌드가 본문 입력에 쓰는 요소입니다(FR-ED-01).
        const body =
          iframe.contentDocument?.querySelector<HTMLElement>('[aria-label="문서 편집 입력"]');
        (body ?? iframe).focus({ preventScroll: true });
      },
      destroy() {
        if (disposed) return;
        disposed = true;
        window.clearTimeout(timer);
        frame.removeEventListener('keydown', onKeyDown, true);
        try {
          client.destroy();
        } finally {
          container.remove();
          releaseStorage?.();
        }
      },
    };
  } catch {
    try {
      clientToDispose?.destroy();
    } catch {
      // SDK 정리 중 오류가 나도 열기 실패 문구는 그대로 보입니다.
    } finally {
      container.remove();
      releaseStorage?.();
    }
    throw new StudioOpenError();
  }
}

export type StudioEditor = Awaited<ReturnType<typeof createStudioEditor>>;
