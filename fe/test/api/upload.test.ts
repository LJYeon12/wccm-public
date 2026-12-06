import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionError, createApiClient } from '../../src/api/client';

class FakeUpload extends EventTarget {
  readonly upload = new EventTarget();
  readonly open = vi.fn();
  readonly send = vi.fn();
  readonly setRequestHeader = vi.fn();
  readonly abort = vi.fn(() => this.dispatchEvent(new Event('abort')));
  status = 200;
  responseText = '{}';

  getResponseHeader() {
    return null;
  }

  finishBytes() {
    this.upload.dispatchEvent(new Event('load'));
  }

  respond(status = 200, body = '{}') {
    this.status = status;
    this.responseText = body;
    this.dispatchEvent(new Event('load'));
  }
}

describe('파일 전송 요청 (API 04 T15)', () => {
  let xhr: FakeUpload;

  beforeEach(() => {
    vi.useFakeTimers();
    xhr = new FakeUpload();
    vi.stubGlobal('XMLHttpRequest', function () {
      return xhr;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function request(signal?: AbortSignal, method: 'POST' | 'PUT' = 'POST') {
    return createApiClient().request('/api/v1/forms', {
      method,
      upload: new FormData(),
      parse: () => '확인',
      ...(signal ? { signal } : {}),
    });
  }

  it('전송할 요청의 HTTP 메서드를 사용한다', async () => {
    const result = request(undefined, 'PUT');
    xhr.respond();
    expect(await result).toBe('확인');
    expect(xhr.open).toHaveBeenCalledWith('PUT', 'http://wccm.test/api/v1/forms');
  });

  it('파일 전송 중에는 기다리고 전송 완료부터 60초 뒤에 응답 대기를 끝낸다', async () => {
    const response = request();
    const timedOut = expect(response).rejects.toBeInstanceOf(ConnectionError);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(xhr.abort).not.toHaveBeenCalled();
    xhr.finishBytes();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(xhr.abort).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await timedOut;
    expect(xhr.abort).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('파일 전송 완료보다 먼저 응답하면 나중의 업로드 이벤트를 무시한다', async () => {
    const response = request();
    xhr.respond(400, '{"error":{"code":"VALIDATION_FAILED"}}');
    await expect(response).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    xhr.finishBytes();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(xhr.abort).not.toHaveBeenCalled();
  });

  it('중단 신호가 오면 타이머와 리스너를 정리하고 한 번만 전송을 중단한다', async () => {
    const controller = new AbortController();
    const response = request(controller.signal);
    const aborted = expect(response).rejects.toBeInstanceOf(ConnectionError);
    xhr.finishBytes();
    controller.abort();
    await aborted;
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(xhr.abort).toHaveBeenCalledTimes(1);
  });
});
