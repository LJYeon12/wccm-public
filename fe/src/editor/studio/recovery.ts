const settingsKey = 'rhwp-settings';
const databases = ['rhwpStudioAutosave', 'rhwpStudioDocHistory', 'rhwpStudioRecent'];

function asSettings(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value))
    return value as Record<string, unknown>;
  return {};
}

// eslint-disable-next-line no-restricted-syntax -- FR-ED-06 편집기 설정에 복구 끄기만 기록합니다.
export function disableStudioRecovery(storage = window.localStorage): void {
  const item = storage.getItem(settingsKey);
  let settings: Record<string, unknown> = {};
  if (item !== null) {
    try {
      settings = asSettings(JSON.parse(item));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  storage.setItem(
    settingsKey,
    JSON.stringify({
      ...settings,
      autosave: {
        ...asSettings(settings['autosave']),
        recoveryEnabled: false,
        idleSaveEnabled: false,
      },
    }),
  );
}

function deleteDatabases(factory: IDBFactory, waitWhenBlocked = false): Promise<void>[] {
  return databases.map(
    (name) =>
      new Promise<void>((resolve, reject) => {
        const request = factory.deleteDatabase(name);
        request.addEventListener('success', () => resolve(), { once: true });
        request.addEventListener(
          'error',
          () => reject(new Error('편집기 저장소를 지우지 못했습니다.')),
          { once: true },
        );
        if (!waitWhenBlocked)
          request.addEventListener(
            'blocked',
            () => reject(new Error('편집기 저장소가 사용 중입니다.')),
            { once: true },
          );
      }),
  );
}

// eslint-disable-next-line no-restricted-syntax -- FR-ED-06 편집기가 남긴 저장소를 지웁니다.
export async function clearStudioStorage(factory = window.indexedDB): Promise<void> {
  await Promise.all(deleteDatabases(factory));
}

const cleanupWaitMs = 5_000;

function waitForSweep(completion: Promise<boolean>, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(false), cleanupWaitMs);
    const abort = () => finish(false);
    function finish(ready: boolean) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve(ready);
    }
    signal?.addEventListener('abort', abort, { once: true });
    void completion.then(finish);
  });
}

/** FR-ED-06: 삭제 요청이 실제로 끝나야 새 편집기가 저장소를 열 수 있습니다. */
export function createStudioStorage(getFactory: () => IDBFactory | undefined) {
  let editors = 0;
  let requested = false;
  let sweep: Promise<boolean> | undefined;
  function clean() {
    if (editors > 0) {
      requested = true;
      return;
    }
    const factory = getFactory();
    if (sweep || !factory) return;
    requested = false;
    sweep = Promise.allSettled(deleteDatabases(factory, true))
      .then((results) => results.every(({ status }) => status === 'fulfilled'))
      .finally(() => {
        sweep = undefined;
      });
  }
  async function reserve(signal?: AbortSignal) {
    signal?.throwIfAborted();
    while (sweep) {
      const ready = await waitForSweep(sweep, signal);
      signal?.throwIfAborted();
      if (!ready) throw new Error('편집기 저장소를 정리하지 못했습니다.');
    }
    editors++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      editors--;
      if (requested) clean();
    };
  }
  return { clean, reserve };
}

// eslint-disable-next-line no-restricted-syntax -- FR-ED-06 편집기 자동 복구 저장소만 사용합니다.
export const studioStorage = createStudioStorage(() => window.indexedDB);
