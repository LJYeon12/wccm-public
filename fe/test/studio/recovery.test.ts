import { describe, expect, it, vi } from 'vitest';
import {
  clearStudioStorage,
  createStudioStorage,
  disableStudioRecovery,
} from '../../src/editor/studio/recovery';

describe('편집기 복구 사본', () => {
  it('복구와 유휴 저장만 끄고 기존 설정을 보존한다', () => {
    localStorage.setItem(
      'rhwp-settings',
      JSON.stringify({ theme: 'system', autosave: { recoveryEnabled: true, interval: 10 } }),
    );
    disableStudioRecovery(localStorage);
    expect(JSON.parse(localStorage.getItem('rhwp-settings')!)).toEqual({
      theme: 'system',
      autosave: { recoveryEnabled: false, idleSaveEnabled: false, interval: 10 },
    });
  });

  it.each(['{', 'null', '[]', '{"autosave":false}'])('잘못된 기존 설정 %s을 복구한다', (value) => {
    localStorage.setItem('rhwp-settings', value);
    disableStudioRecovery(localStorage);
    expect(JSON.parse(localStorage.getItem('rhwp-settings')!)).toEqual({
      autosave: { recoveryEnabled: false, idleSaveEnabled: false },
    });
  });

  it('편집기 저장소 세 개의 삭제 성공을 기다린다', async () => {
    const requests: EventTarget[] = [];
    const deleteDatabase = vi.fn((_name: string) => {
      const request = new EventTarget();
      requests.push(request);
      return request;
    });
    const completed = vi.fn();
    const result = clearStudioStorage({ deleteDatabase } as unknown as IDBFactory).then(completed);
    expect(deleteDatabase.mock.calls.map((call) => call[0])).toEqual([
      'rhwpStudioAutosave',
      'rhwpStudioDocHistory',
      'rhwpStudioRecent',
    ]);
    const [first, second, third] = requests;
    first!.dispatchEvent(new Event('success'));
    second!.dispatchEvent(new Event('success'));
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    third!.dispatchEvent(new Event('success'));
    await result;
    expect(completed).toHaveBeenCalledOnce();
  });

  it.each(['error', 'blocked'])('삭제가 %s이면 성공을 보고하지 않는다', async (event) => {
    const request = new EventTarget();
    const deleteDatabase = vi.fn(() => request);
    const result = clearStudioStorage({ deleteDatabase } as unknown as IDBFactory);
    request.dispatchEvent(new Event(event));
    await expect(result).rejects.toThrow();
  });

  function setupSweep() {
    const requests: EventTarget[] = [];
    const remove = vi.fn(() => {
      const request = new EventTarget();
      requests.push(request);
      return request;
    });
    const storage = createStudioStorage(
      () => ({ deleteDatabase: remove }) as unknown as IDBFactory,
    );
    const complete = () =>
      requests.forEach((request) => request.dispatchEvent(new Event('success')));
    return { storage, remove, requests, complete };
  }

  it('R5 편집기가 열린 동안 정리를 미루고 blocked가 풀리면 다시 연다', async () => {
    const { storage, remove, requests, complete } = setupSweep();
    const release = await storage.reserve();
    storage.clean();
    expect(remove).not.toHaveBeenCalled();
    release();
    expect(remove).toHaveBeenCalledTimes(3);

    const opening = storage.reserve().then(
      (close) => ({ close }),
      (error: unknown) => ({ error }),
    );
    requests[0]!.dispatchEvent(new Event('blocked'));
    const early = await Promise.race([
      opening,
      new Promise((resolve) => setTimeout(() => resolve('waiting'), 10)),
    ]);
    complete();
    expect(early).toBe('waiting');
    const outcome = await opening;
    expect(outcome).toHaveProperty('close');
    if ('close' in outcome) outcome.close();
    expect(remove).toHaveBeenCalledTimes(3);
  });

  it('R5 제한 시간이 지나도 이미 걸린 삭제를 끝내기까지 새 편집기를 열지 않는다', async () => {
    vi.useFakeTimers();
    try {
      const { storage, remove, requests, complete } = setupSweep();
      storage.clean();
      const first = expect(storage.reserve()).rejects.toThrow();
      requests[0]!.dispatchEvent(new Event('blocked'));
      await vi.advanceTimersByTimeAsync(30_000);
      await first;

      const reopened = vi.fn();
      const retrying = storage.reserve().then(
        (close) => {
          reopened();
          return { close };
        },
        (error: unknown) => ({ error }),
      );
      await vi.advanceTimersByTimeAsync(10);
      expect(reopened).not.toHaveBeenCalled();
      expect(remove).toHaveBeenCalledTimes(3);
      complete();
      const outcome = await retrying;
      expect(outcome).toHaveProperty('close');
      if ('close' in outcome) outcome.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
