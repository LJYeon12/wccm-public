// 주소 조건과 경로 값의 형 변환(7.4.2 검토 R3, 2026-11-11 사용자 결정).
// querystring과 params만 숫자로 바꾸고, JSON 본문은 바꾸지 않습니다.
import { Type } from 'typebox';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';

let app: AppInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function build(): Promise<AppInstance> {
  const a = await buildApp({ env: { LOG_LEVEL: 'fatal', TRUST_PROXY: '' } });
  // 시험용 경로입니다. 제품 경로가 아닙니다.
  a.get(
    '/__test/list/:n',
    {
      schema: {
        params: Type.Object({ n: Type.Integer({ minimum: 1 }) }),
        querystring: Type.Object(
          { page: Type.Optional(Type.Integer({ minimum: 1 })) },
          { additionalProperties: false },
        ),
      },
    },
    (req) => ({ n: req.params.n, page: req.query.page ?? null }),
  );
  a.post(
    '/__test/body',
    {
      schema: {
        body: Type.Object({ version: Type.Integer() }, { additionalProperties: false }),
      },
    },
    (req) => ({ version: req.body.version }),
  );
  await a.ready();
  return a;
}

describe('querystring과 params', () => {
  it('숫자 조건을 숫자로 바꿔 받는다', async () => {
    app = await build();
    const res = await app.inject({ method: 'GET', url: '/__test/list/3?page=2' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ n: 3, page: 2 });
  });

  it('숫자가 아니면 VALIDATION_FAILED로 거절한다', async () => {
    app = await build();
    const res = await app.inject({ method: 'GET', url: '/__test/list/3?page=abc' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field: 'page', reason: 'type' }] },
      },
    });
  });

  it('모르는 조건은 거절한다', async () => {
    app = await build();
    const res = await app.inject({ method: 'GET', url: '/__test/list/3?sort=name' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { details: { fields: [{ field: 'sort', reason: 'unknown_field' }] } },
    });
  });
});

describe('JSON 본문', () => {
  it('글자로 온 숫자를 바꾸지 않고 거절한다', async () => {
    app = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/__test/body',
      payload: { version: '2' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field: 'version', reason: 'type' }] },
      },
    });
  });

  it('숫자는 그대로 받는다', async () => {
    app = await build();
    const res = await app.inject({ method: 'POST', url: '/__test/body', payload: { version: 2 } });
    expect(res.json()).toEqual({ version: 2 });
  });
});
