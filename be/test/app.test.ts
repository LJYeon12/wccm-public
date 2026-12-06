import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { BODY_LIMITS } from '../src/config/limits.js';
import { FAKE_SENSITIVE, findSecretsInText, findSensitive } from './helpers/sensitive.js';
import { captureLogs } from './helpers/log-capture.js';

const env = { LOG_LEVEL: 'info' as const, TRUST_PROXY: '' };
const PASSWORD_MARKER = 'pw-marker-must-not-be-logged';
let app: AppInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function appWithEcho(
  logStream?: NodeJS.WritableStream,
  trustProxy = '',
): Promise<AppInstance> {
  const level = logStream ? ('info' as const) : ('error' as const);
  const options = { env: { ...env, LOG_LEVEL: level, TRUST_PROXY: trustProxy } };
  const a = await buildApp(logStream ? { ...options, logStream } : options);
  // 시험용 경로입니다. 제품 경로가 아닙니다.
  a.post('/__test/echo', () => ({ ok: true }));
  a.get('/__test/ip', (req) => ({ ip: req.ip }));
  await a.ready();
  return a;
}

describe('공통 응답 머리글', () => {
  it('모든 응답에 Cache-Control: no-store를 붙인다(BR-SE-05)', async () => {
    app = await appWithEcho();
    const ok = await app.inject({ method: 'GET', url: '/__test/ip' });
    const missing = await app.inject({ method: 'GET', url: '/nothing-here' });
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(missing.headers['cache-control']).toBe('no-store');
  });

  it('보안 머리글을 붙인다(BR-SE-14)', async () => {
    app = await appWithEcho();
    const res = await app.inject({ method: 'GET', url: '/__test/ip' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['strict-transport-security']).toContain('max-age=31536000');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('요청 본문 크기 한도(BR-SE-13)', () => {
  it('1MB를 넘는 JSON은 413으로 거절한다', async () => {
    app = await appWithEcho();
    const big = { text: 'a'.repeat(BODY_LIMITS.jsonBytes + 1) };
    const res = await app.inject({ method: 'POST', url: '/__test/echo', payload: big });
    expect(res.statusCode).toBe(413);
  });

  it('한도 안의 JSON은 받는다', async () => {
    app = await appWithEcho();
    const res = await app.inject({ method: 'POST', url: '/__test/echo', payload: { text: 'a' } });
    expect(res.statusCode).toBe(200);
  });
});

describe('신뢰 프록시', () => {
  const forwarded = {
    method: 'GET' as const,
    url: '/__test/ip',
    headers: { 'x-forwarded-for': '203.0.113.9' },
    remoteAddress: '10.0.0.5',
  };

  it('설정이 없으면 X-Forwarded-For를 믿지 않는다', async () => {
    app = await appWithEcho();
    const res = await app.inject(forwarded);
    expect(res.json<{ ip: string }>().ip).toBe('10.0.0.5');
  });

  it('설정한 프록시에서 온 요청은 X-Forwarded-For의 접속 IP를 쓴다', async () => {
    app = await appWithEcho(undefined, '10.0.0.5');
    const res = await app.inject(forwarded);
    expect(res.json<{ ip: string }>().ip).toBe('203.0.113.9');
  });
});

describe('로그에 민감값을 남기지 않는다(BR-SE-06, BR-TE-07)', () => {
  it('쿠키, 요청 본문, 주소의 검색 조건을 기록하지 않는다', async () => {
    const logs = captureLogs();
    app = await appWithEcho(logs.stream);
    await app.inject({
      method: 'POST',
      url: `/__test/echo?q=${encodeURIComponent(FAKE_SENSITIVE.phone)}`,
      headers: {
        cookie: `sid=${FAKE_SENSITIVE.token}`,
        authorization: `Bearer ${FAKE_SENSITIVE.token}`,
      },
      // 짧은 숫자 비밀번호는 로그의 시각 숫자와 우연히 겹칠 수 있어, 찾기 쉬운 표시 글자를 씁니다.
      payload: { rrn: FAKE_SENSITIVE.rrn, password: PASSWORD_MARKER },
    });
    const text = logs.text();
    expect(text).toContain('/__test/echo');
    const secrets = [
      FAKE_SENSITIVE.rrn,
      FAKE_SENSITIVE.phone,
      FAKE_SENSITIVE.token,
      PASSWORD_MARKER,
    ];
    expect(findSecretsInText(text, secrets)).toEqual([]);
  });

  it('로그 객체 안의 민감 필드는 어느 깊이든 가린다', async () => {
    const logs = captureLogs();
    app = await appWithEcho(logs.stream);
    app.log.info({ rrn: FAKE_SENSITIVE.rrn, a: { b: { phone: FAKE_SENSITIVE.phone } } }, 'test');
    expect(findSecretsInText(logs.text(), [FAKE_SENSITIVE.rrn, FAKE_SENSITIVE.phone])).toEqual([]);
    expect(logs.text()).toContain('[가림]');
  });
});

describe('민감값 공통 시험 도구', () => {
  it('금지 필드 이름과 민감값 글자를 찾는다', () => {
    const body = { patient: { name: '가', sessionId: 'x', note: `전화 ${FAKE_SENSITIVE.phone}` } };
    expect(findSensitive(body, [FAKE_SENSITIVE.phone])).toEqual([
      '$.patient.sessionId (이름)',
      '$.patient.note (값)',
    ]);
    expect(findSensitive([{ ok: true }], [FAKE_SENSITIVE.phone])).toEqual([]);
  });
});

describe('OpenAPI 명세', () => {
  it('DB 없이도 명세를 뽑을 수 있다', async () => {
    app = await buildApp({ env });
    await app.ready();
    const spec = app.swagger() as { openapi: string };
    expect(spec.openapi).toBe('3.1.0');
  });
});

describe('문의 번호(X-Wccm-Trace-Id, API 2절)', () => {
  it('모든 응답에 UUID 문의 번호를 붙이고 요청마다 다르다', async () => {
    app = await appWithEcho();
    const a = await app.inject({ method: 'GET', url: '/__test/ip' });
    const b = await app.inject({ method: 'GET', url: '/nothing-here' });
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    expect(a.headers['x-wccm-trace-id']).toMatch(uuid);
    expect(b.headers['x-wccm-trace-id']).toMatch(uuid);
    expect(a.headers['x-wccm-trace-id']).not.toBe(b.headers['x-wccm-trace-id']);
  });

  it('클라이언트가 보낸 요청 번호 머리글을 믿지 않고, 로그와 같은 값을 쓴다', async () => {
    const logs = captureLogs();
    app = await appWithEcho(logs.stream);
    const res = await app.inject({
      method: 'GET',
      url: '/__test/ip',
      headers: { 'request-id': 'client-made' },
    });
    const traceId = String(res.headers['x-wccm-trace-id']);
    expect(traceId).not.toBe('client-made');
    expect(logs.text()).toContain(traceId);
  });
});

describe('오류 기록', () => {
  it('오류 코드는 errorCode로 남기고, 인증번호 code 필드는 가린다(BR-OP-08, BR-SE-06)', async () => {
    const logs = captureLogs();
    app = await appWithEcho(logs.stream);
    const err = Object.assign(new Error('잠시 뒤 다시'), { code: 'SERVER_BUSY', statusCode: 503 });
    app.log.error({ err, input: { code: '482913' } }, 'test');
    const text = logs.text();
    expect(text).toContain('"errorCode":"SERVER_BUSY"');
    expect(text).not.toContain('482913');
  });

  it('깨진 JSON의 오류 문구에 섞인 입력값을 로그에 남기지 않는다(BR-SE-05)', async () => {
    const logs = captureLogs();
    app = await appWithEcho(logs.stream);
    const res = await app.inject({
      method: 'POST',
      url: '/__test/echo',
      headers: { 'content-type': 'application/json' },
      payload: `{"rrn":"${FAKE_SENSITIVE.rrn}"`,
    });
    expect(res.statusCode).toBe(400);
    expect(findSecretsInText(logs.text(), [FAKE_SENSITIVE.rrn])).toEqual([]);
  });
});
