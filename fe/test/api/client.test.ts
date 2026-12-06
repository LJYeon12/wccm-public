import { describe, expect, it, afterEach } from 'vitest';
import { http, HttpResponse } from 'msw';
import { server } from '../msw/server';
import { createApiClient, ApiError, ConnectionError } from '../../src/api/client';

afterEach(() => {
  delete window.wccmShell;
});
const parse = (value: unknown) => value;

describe('공통 요청 함수', () => {
  it('세션을 비운 뒤 도착한 이전 응답은 새 화면의 전역 상태를 바꾸지 않는다', async () => {
    let generation = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const codes: string[] = [];
    server.use(
      http.get('http://wccm.test/api/v1/late', async () => {
        await pending;
        return HttpResponse.json(
          { error: { code: 'SETUP_REQUIRED', details: { step: 'verify_email' } } },
          { status: 403 },
        );
      }),
    );
    const api = createApiClient({
      getGeneration: () => generation,
      onGlobalError: (error) => codes.push(error.code),
    });
    const response = api.request('/api/v1/late', { parse }).catch((error) => error as unknown);
    generation++;
    release();
    expect(await response).toBeInstanceOf(ApiError);
    expect(codes).toEqual([]);
  });
  it('조건에 맞는 헤더만 붙이고 역할 변경을 읽는다', async () => {
    window.wccmShell = { version: '1.0.0', features: [] };
    const seen: Headers[] = [];
    const roles: string[] = [];
    server.use(
      http.all('http://wccm.test/api/v1/example', ({ request }) => {
        seen.push(request.headers);
        return HttpResponse.json({}, { headers: { 'X-Wccm-Role': 'staff' } });
      }),
    );
    const api = createApiClient({ onRole: (role) => roles.push(role) });
    await api.request('/api/v1/example', { parse });
    await api.request('/api/v1/example', {
      method: 'PUT',
      requestId: 'request-1',
      body: {},
      parse,
    });
    expect(seen[0]?.get('X-Wccm-App-Version')).toBe('1.0.0');
    expect(seen[0]?.has('X-Wccm-Client')).toBe(false);
    expect(seen[1]?.get('X-Wccm-Client')).toBe('app');
    expect(seen[1]?.get('Idempotency-Key')).toBe('request-1');
    expect(seen[1]?.has('X-Wccm-Auto-Check')).toBe(false);
    expect(roles).toEqual(['staff', 'staff']);
  });
  it('reset 요청에는 앱 버전을 넣지 않고 다른 출처를 거절한다', async () => {
    window.wccmShell = { version: '1.0.0', features: [] };
    server.use(
      http.get('http://wccm.test/api/v1/example', ({ request }) => {
        expect(request.headers.has('X-Wccm-App-Version')).toBe(false);
        return HttpResponse.json({});
      }),
    );
    const api = createApiClient({ entry: 'reset' });
    await api.request('/api/v1/example', { parse });
    await expect(api.request('https://example.com/', { parse })).rejects.toThrow();
  });
  it('서버 문구 대신 코드와 문의 번호를 제공한다', async () => {
    server.use(
      http.get('http://wccm.test/api/v1/example', () =>
        HttpResponse.json(
          {
            error: {
              code: 'SERVER_BUSY',
              message: '내부 비밀 문구',
              traceId: 'trace-1',
              details: {},
            },
          },
          { status: 503 },
        ),
      ),
    );
    await expect(createApiClient().request('/api/v1/example', { parse })).rejects.toMatchObject({
      code: 'SERVER_BUSY',
      traceId: 'trace-1',
    });
    try {
      await createApiClient().request('/api/v1/example', { parse });
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect(String(error)).not.toContain('내부 비밀');
    }
  });
  it('비 JSON 502는 응답 끊김으로 보고 저장을 다시 보내지 않는다', async () => {
    let count = 0;
    server.use(
      http.put('http://wccm.test/api/v1/example', () => {
        count++;
        return new HttpResponse('Bad gateway', { status: 502 });
      }),
    );
    await expect(
      createApiClient().request('/api/v1/example', { method: 'PUT', parse }),
    ).rejects.toBeInstanceOf(ConnectionError);
    expect(count).toBe(1);
  });
  it.each([
    ['본문이 빈 502', () => new HttpResponse(null, { status: 502 })],
    ['오류 모양이 아닌 JSON 500', () => HttpResponse.json({}, { status: 500 })],
  ])('%s는 응답 끊김으로 보고 결과 확인으로 보낸다', async (_name, reply) => {
    server.use(http.put('http://wccm.test/api/v1/example', reply));
    await expect(
      createApiClient().request('/api/v1/example', { method: 'PUT', parse }),
    ).rejects.toBeInstanceOf(ConnectionError);
  });
  it('실패 모양이 아닌 4xx는 5xx 문구가 아니라 4xx 문구로 알린다(F04 3절, 8.1 통합 검토 F-R4)', async () => {
    server.use(
      http.put(
        'http://wccm.test/api/v1/example',
        () =>
          new HttpResponse('<html>413 Request Entity Too Large</html>', {
            status: 413,
            headers: { 'Content-Type': 'text/html' },
          }),
      ),
    );
    const error = await createApiClient()
      .request('/api/v1/example', { method: 'PUT', body: {}, parse })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 413 });
    expect((error as ApiError).code).not.toBe('SERVER_ERROR');
    expect((error as ApiError).message).toBe('처리하지 못했습니다. 입력은 그대로 있습니다.');
  });
  it('떠난 저장의 응답에 실린 역할 변경도 같은 로그인 세대면 반영한다(F04 3절, 8.1 통합 검토 F-R6)', async () => {
    const roles: string[] = [];
    server.use(
      http.put('http://wccm.test/api/v1/example', () =>
        HttpResponse.json({}, { headers: { 'X-Wccm-Role': 'staff' } }),
      ),
    );
    const api = createApiClient({ getGeneration: () => 0, onRole: (role) => roles.push(role) });
    await api.request('/api/v1/example', {
      method: 'PUT',
      body: {},
      isCurrent: () => false,
      parse,
    });
    expect(roles).toEqual(['staff']);
  });
  it('전역 응답은 한 번 처리하고 늦은 응답은 화면에 알리지 않는다', async () => {
    const codes: string[] = [];
    server.use(
      http.get('http://wccm.test/api/v1/example', () =>
        HttpResponse.json(
          {
            error: { code: 'SESSION_ENDED', details: { reason: 'recovery' }, traceId: 'trace' },
          },
          { status: 401 },
        ),
      ),
    );
    const api = createApiClient({ onGlobalError: (error) => codes.push(error.code) });
    await expect(api.request('/api/v1/example', { parse })).rejects.toMatchObject({
      handled: true,
    });
    await expect(
      api.request('/api/v1/example', { parse, isCurrent: () => false }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(codes).toEqual(['SESSION_ENDED']);
  });
});
