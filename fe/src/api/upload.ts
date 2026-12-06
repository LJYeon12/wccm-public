import { apiTiming } from './config';

export function sendUpload(
  method: string,
  url: URL,
  headers: Headers,
  form: FormData,
  signal?: AbortSignal,
  binary = false,
): Promise<{ status: number; body: string | Uint8Array; header: (name: string) => string | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;

    function cleanup(): boolean {
      if (settled) return false;
      settled = true;
      clearTimeout(timer);
      xhr.upload.removeEventListener('load', onUploadLoad);
      xhr.removeEventListener('load', receive);
      xhr.removeEventListener('error', fail);
      xhr.removeEventListener('abort', fail);
      signal?.removeEventListener('abort', abort);
      return true;
    }

    function receive() {
      if (!cleanup()) return;
      resolve({
        status: xhr.status,
        body: binary ? new Uint8Array(xhr.response as ArrayBuffer) : xhr.responseText,
        header: (name) => xhr.getResponseHeader(name),
      });
    }

    function fail() {
      if (cleanup()) reject(new Error('파일 올리기 응답을 받지 못했습니다.'));
    }

    function abort() {
      if (settled) return;
      fail();
      xhr.abort();
    }

    function onUploadLoad() {
      // C5는 파일을 모두 보낸 뒤부터 응답 시간을 셉니다(API 04 T15).
      if (!settled) timer = setTimeout(abort, apiTiming.uploadResponseMs);
    }

    try {
      xhr.open(method, url.href);
      if (binary) xhr.responseType = 'arraybuffer';
      headers.forEach((value, name) => xhr.setRequestHeader(name, value));
      xhr.upload.addEventListener('load', onUploadLoad, { once: true });
      xhr.addEventListener('load', receive, { once: true });
      xhr.addEventListener('error', fail, { once: true });
      xhr.addEventListener('abort', fail, { once: true });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else xhr.send(form);
    } catch {
      fail();
    }
  });
}
