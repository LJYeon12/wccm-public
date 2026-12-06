import { describe, expect, it, vi } from 'vitest';

import {
  applySessionPolicy,
  applyNavigationPolicy,
  headersForRequest,
  isServerUrl,
  resolveAppUrl,
  validateExternalUrl,
} from '../src/policy.js';

const origin = 'https://app.example.test:9443';

describe('접속 주소', () => {
  it('개발 기본 주소와 시험용 반복 주소를 사용합니다', () => {
    expect(resolveAppUrl(undefined, false).href).toBe('http://localhost:5173/');
    expect(resolveAppUrl('http://127.0.0.1:42871', false).href).toBe('http://127.0.0.1:42871/');
  });

  it('설치본은 빌드에 지정한 HTTPS 주소를 사용합니다', () => {
    expect(resolveAppUrl('http://localhost:5173', true, origin).origin).toBe(origin);
    expect(() => resolveAppUrl(origin, true)).toThrow();
    expect(() => resolveAppUrl(undefined, true, 'http://localhost:5173')).toThrow();
  });

  it.each([
    '',
    'file:///tmp/app',
    'http://app.example.test',
    'https://user:secret@app.example.test',
  ])('잘못된 개발 주소를 거절합니다 (%s)', (url) =>
    expect(() => resolveAppUrl(url, false)).toThrow(),
  );
});

describe('요청 출처와 앱 머리글', () => {
  it.each(['/', '/api/v1/cases', '/editor/', '/assets/app.js'])(
    '서버의 %s 요청에 붙입니다',
    (path) => {
      expect(
        headersForRequest(
          origin + path,
          { Accept: '*/*', 'x-wccm-client': 'other' },
          origin,
          '1.2.3',
        ),
      ).toEqual({ Accept: '*/*', 'X-Wccm-Client': 'app', 'X-Wccm-App-Version': '1.2.3' });
    },
  );

  it.each([
    'https://app.example.test',
    'https://app.example.test:9444',
    'https://app.example.test.other.test:9443',
    'http://app.example.test:9443',
    'blob:https://app.example.test:9443/id',
    'not-a-url',
  ])('서버 밖 요청에 앱 머리글을 보내지 않습니다 (%s)', (url) => {
    expect(isServerUrl(url, origin)).toBe(false);
    expect(
      headersForRequest(
        url,
        { Accept: '*/*', 'X-Wccm-CLIENT': 'app', 'x-wccm-app-version': '1.2.3' },
        origin,
        '1.2.3',
      ),
    ).toEqual({ Accept: '*/*' });
  });
});

describe('기본 브라우저에서 열 주소', () => {
  it('정상 HTTPS 주소를 사용합니다', () => {
    expect(validateExternalUrl('https://example.test/updates?version=1')).toBe(
      'https://example.test/updates?version=1',
    );
  });

  it.each([
    undefined,
    1,
    'file:///secret',
    'http://example.test',
    'javascript:alert(1)',
    'https:example.test',
    'https:///example.test',
    'https://',
    'https://user@example.test',
    'https://exam\tple.test',
    'https://example.test/control\u0000value',
    'https://example.test/control\u001fvalue',
    'https://example.test/control\u007fvalue',
    ' https://example.test',
    'https://example.test\\path',
  ])('허용 범위 밖의 입력을 거절합니다 (%s)', (url) => {
    expect(validateExternalUrl(url)).toBeNull();
  });
});

it('메인 창과 프레임 이동 및 리디렉션에서 출처를 검사하고, 새 창을 항상 막습니다', () => {
  const on = vi.fn();
  const setWindowOpenHandler = vi.fn();
  applyNavigationPolicy({ on, setWindowOpenHandler }, origin);
  const events = ['will-navigate', 'will-frame-navigate', 'will-redirect'];
  const calls: unknown[][] = on.mock.calls;
  expect(calls.map(([event]) => event)).toEqual(events);
  for (const eventName of events) {
    const listener = calls.find(([event]) => event === eventName)?.[1] as (event: {
      url: string;
      preventDefault: () => void;
    }) => void;
    const preventDefault = vi.fn();
    listener({ url: origin + '/editor/', preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    listener({ url: 'https://other.example.test', preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();
  }
  const popup = setWindowOpenHandler.mock.calls[0]?.[0] as (details: { url: string }) => unknown;
  expect(popup({ url: origin })).toEqual({ action: 'deny' });
  expect(popup({ url: 'https://other.example.test' })).toEqual({ action: 'deny' });
});

it('모든 권한을 거절하고 맞춤법 사전을 서버 출처로 제한합니다', () => {
  const session = {
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setSpellCheckerEnabled: vi.fn(),
    setSpellCheckerLanguages: vi.fn(),
    setSpellCheckerDictionaryDownloadURL: vi.fn(),
    webRequest: { onBeforeSendHeaders: vi.fn() },
  };
  applySessionPolicy(session, origin, '1.2.3');
  expect(session.setSpellCheckerDictionaryDownloadURL).toHaveBeenCalledWith(origin + '/');
  expect(session.setSpellCheckerLanguages).toHaveBeenCalledWith([]);
  expect(session.setSpellCheckerEnabled).toHaveBeenCalledWith(false);
  const check = session.setPermissionCheckHandler.mock.calls[0]?.[0] as (
    contents: null,
    permission: string,
    requestingOrigin: string,
  ) => boolean;
  const request = session.setPermissionRequestHandler.mock.calls[0]?.[0] as (
    contents: null,
    permission: string,
    callback: (granted: boolean) => void,
  ) => void;
  for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read']) {
    const callback = vi.fn();
    expect(check(null, permission, origin)).toBe(false);
    request(null, permission, callback);
    expect(callback).toHaveBeenCalledExactlyOnceWith(false);
  }
});
