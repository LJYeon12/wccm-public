// 오류 응답 모양과 오류 변환(API 공통 규칙 5절, 6절의 "오류를 코드로 바꾸는 곳", BR-ER-01~05).
// 7.4.2 검토 R2의 처리입니다. 1MB를 넘는 JSON은 FILE_TOO_LARGE(413)로 답합니다(2026-11-11 사용자 결정).
import { randomUUID } from 'node:crypto';
import { Type } from 'typebox';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { BODY_LIMITS } from '../src/config/limits.js';
import { AppError } from '../src/lib/errors.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import {
  TEST_CODE_KEY,
  TEST_PEPPER,
  TEST_RRN_ENCRYPTION_KEY,
  TEST_RRN_COMPARISON_KEY,
} from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';

interface ErrorBody {
  error: { code: string; message: string; traceId: string; details: Record<string, unknown> };
}

let prisma: PrismaClient;
let app: AppInstance | undefined;

beforeAll(() => {
  prisma = createPrisma(testDatabaseUrl());
});

afterAll(async () => {
  await prisma.$disconnect();
});

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function build(logStream?: NodeJS.WritableStream): Promise<AppInstance> {
  const env = {
    LOG_LEVEL: logStream ? ('info' as const) : ('fatal' as const),
    TRUST_PROXY: '',
    PASSWORD_PEPPER: TEST_PEPPER,
    VERIFICATION_CODE_KEY: TEST_CODE_KEY,
    RRN_ENCRYPTION_KEY: TEST_RRN_ENCRYPTION_KEY,
    RRN_COMPARISON_KEY: TEST_RRN_COMPARISON_KEY,
  };
  const a = await buildApp(logStream ? { env, prisma, logStream } : { env, prisma });
  // 시험용 경로입니다. 제품 경로가 아닙니다.
  a.get('/__test/app-error', () => {
    throw new AppError('VERSION_CONFLICT', {
      latestVersion: 3,
      savedByName: '홍길동(1)',
      savedAt: '2026-11-11T10:00:00+09:00',
    });
  });
  a.get('/__test/boom', () => {
    throw new Error('내부 경로 C:/secret/file.ts 와 SQL SELECT * FROM patients');
  });
  a.post(
    '/__test/body',
    {
      schema: {
        body: Type.Object(
          {
            name: Type.String({ maxLength: 5 }),
            items: Type.Optional(
              Type.Array(Type.Object({ label: Type.String() }, { additionalProperties: false })),
            ),
          },
          { additionalProperties: false },
        ),
      },
    },
    () => ({ ok: true }),
  );
  a.post('/__test/duplicate-login', async () => {
    // 같은 로그인 이름을 두 번 넣어 P2002를 일으킵니다. 트랜잭션은 되돌려집니다.
    await prisma.$transaction(async (tx) => {
      for (const id of [randomUUID(), randomUUID()]) {
        await tx.staffAccount.create({
          data: {
            id,
            baseName: '시험',
            loginName: 'dup-login',
            passwordHash: 'h',
            mustChangePassword: false,
            role: 'staff',
            status: 'active',
            passwordChangedAt: new Date(),
            createdBy: id,
            lastSavedBy: id,
            lastSavedByName: '시험',
            lastSavedAt: new Date(),
          },
        });
      }
    });
  });
  a.post('/__test/duplicate-patient/:kind', async (req) => {
    // 같은 번호나 같은 주민번호 비교값으로 환자를 두 번 넣어 P2002를 일으킵니다. 트랜잭션은 되돌려집니다.
    const { kind } = req.params as { kind: string };
    await prisma.$transaction(async (tx) => {
      const by = randomUUID();
      const audit = { lastSavedByName: '시험', lastSavedAt: new Date() };
      await tx.staffAccount.create({
        data: {
          id: by,
          baseName: '시험',
          loginName: `rrn-${by}`,
          passwordHash: 'h',
          mustChangePassword: false,
          role: 'staff',
          status: 'active',
          passwordChangedAt: new Date(),
          createdBy: by,
          lastSavedBy: by,
          ...audit,
        },
      });
      const sameId = randomUUID();
      for (let i = 0; i < 2; i += 1) {
        await tx.patient.create({
          data: {
            id: kind === 'id' ? sameId : randomUUID(),
            name: '환자',
            phone: '+821012345678',
            phoneCountry: '+82',
            address: '주소',
            occupation: '직업',
            rrnCiphertext: Buffer.from('c'),
            rrnHmac: Buffer.from(kind === 'rrn' ? 'same-hmac' : randomUUID()),
            rrnHead7: '8001011',
            createdBy: by,
            lastSavedBy: by,
            ...audit,
          },
        });
      }
    });
  });
  a.post('/__test/missing-case', async () => {
    await prisma.caseDiagnosis.create({
      data: { caseId: randomUUID(), position: 1, freeText: '' },
    });
  });
  a.post('/__test/missing-form', async () => {
    // 사건이 아닌 연결 제약(양식). 화면에 알릴 대상이 정해져 있지 않습니다.
    const by = randomUUID();
    await prisma.formRevision.create({
      data: {
        formId: randomUUID(),
        revisionNo: 1,
        createdBy: by,
        lastSavedBy: by,
        lastSavedByName: '시험',
        lastSavedAt: new Date(),
      },
    });
  });
  a.post('/__test/conflict-4xx', () => {
    throw Object.assign(new Error('plugin error'), { statusCode: 409 });
  });
  a.post('/__test/prisma-validation', async () => {
    // 코드 실수로 필수 인자를 빠뜨린 호출. Prisma 검사 오류 문구에 인자 값이 들어갈 수 있습니다(검토 R1).
    await prisma.patient.create({
      data: { name: 'PATIENT-NAME-MARKER', address: 'ADDRESS-MARKER' } as never,
    });
  });
  a.post('/__test/check-violation', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO installation (id, initialized_at, first_admin_id)
       VALUES (false, now(), '00000000-0000-0000-0000-00000000beef')`,
    );
  });
  await a.ready();
  return a;
}

function errorOf(res: { json: <T>() => T }): ErrorBody['error'] {
  return res.json<ErrorBody>().error;
}

describe('실패 응답 모양(API 5절)', () => {
  it('AppError를 코드, 상태, details로 바꾸고 문의 번호를 머리글과 같게 넣는다', async () => {
    app = await build();
    const res = await app.inject({ method: 'GET', url: '/__test/app-error' });
    expect(res.statusCode).toBe(409);
    const err = errorOf(res);
    expect(err.code).toBe('VERSION_CONFLICT');
    expect(err.details).toEqual({
      latestVersion: 3,
      savedByName: '홍길동(1)',
      savedAt: '2026-11-11T10:00:00+09:00',
    });
    expect(err.message.length).toBeGreaterThan(0);
    expect(err.traceId).toBe(res.headers['x-wccm-trace-id']);
  });

  it('예상하지 못한 오류는 SERVER_ERROR(500)이고 내부 문구를 보내지 않는다(BR-ER-05)', async () => {
    app = await build();
    const res = await app.inject({ method: 'GET', url: '/__test/boom' });
    expect(res.statusCode).toBe(500);
    const err = errorOf(res);
    expect(err.code).toBe('SERVER_ERROR');
    expect(err.details).toEqual({});
    expect(res.body).not.toContain('secret');
    expect(res.body).not.toContain('SELECT');
  });
});

describe('입력 검사 오류(VALIDATION_FAILED)', () => {
  it('모르는 필드는 칸 이름과 이유 코드로 알린다(BR-ST-05)', async () => {
    app = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/__test/body',
      payload: { name: 'ab', extra: '주민번호-값' },
    });
    expect(res.statusCode).toBe(400);
    const err = errorOf(res);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.details).toEqual({ fields: [{ field: 'extra', reason: 'unknown_field' }] });
    expect(res.body).not.toContain('주민번호-값');
  });

  it('빠진 필수 칸과 길이 초과를 알리고, 들어온 값을 되돌려 보내지 않는다(API 9절)', async () => {
    app = await build();
    const missing = await app.inject({ method: 'POST', url: '/__test/body', payload: {} });
    expect(errorOf(missing).details).toEqual({ fields: [{ field: 'name', reason: 'required' }] });

    const long = await app.inject({
      method: 'POST',
      url: '/__test/body',
      payload: { name: '긴이름입니다요' },
    });
    // 이유 코드는 API 명세의 코드를 씁니다(환자·사건 API 입력 검사 표의 too_long, 검토 R3).
    expect(errorOf(long).details).toEqual({ fields: [{ field: 'name', reason: 'too_long' }] });
    expect(long.body).not.toContain('긴이름입니다요');
  });

  it('목록 안의 칸은 items[1].label 모양으로 알린다(환자·사건 API 2절)', async () => {
    app = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/__test/body',
      payload: { name: 'a', items: [{ label: 'x' }, {}] },
    });
    expect(errorOf(res).details).toEqual({
      fields: [{ field: 'items[1].label', reason: 'required' }],
    });
  });

  it('JSON이 아니면 VALIDATION_FAILED이고 받은 글을 되돌려 보내지 않는다', async () => {
    app = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/__test/body',
      headers: { 'content-type': 'application/json' },
      payload: '{"name": "비밀값',
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'body', reason: 'invalid_json' }] },
    });
    expect(res.body).not.toContain('비밀값');
  });
});

describe('없는 경로(검토 R9, 2026-11-11 사용자 결정)', () => {
  it('NOT_FOUND(404)를 5절 모양으로 답하고 들어온 주소를 되돌려 보내지 않는다', async () => {
    app = await build();
    const res = await app.inject({ method: 'GET', url: '/no-such-path?name=PATIENT-NAME' });
    expect(res.statusCode).toBe(404);
    const err = errorOf(res);
    expect(err).toMatchObject({ code: 'NOT_FOUND', details: {} });
    expect(err.traceId).toBe(res.headers['x-wccm-trace-id']);
    expect(res.body).not.toContain('no-such-path');
    expect(res.body).not.toContain('PATIENT-NAME');
  });
});

describe('그 밖의 4xx(검토 R10)', () => {
  it('JSON이 아닌 형식은 VALIDATION_FAILED(content-type)로 답한다', async () => {
    app = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/__test/body',
      headers: { 'content-type': 'application/xml' },
      payload: '<a/>',
    });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'content-type', reason: 'invalid_value' }] },
    });
  });

  it('코드가 없는 4xx는 VALIDATION_FAILED와 빈 칸 목록으로 답한다', async () => {
    app = await build();
    const res = await app.inject({ method: 'POST', url: '/__test/conflict-4xx' });
    expect(res.statusCode).toBe(400);
    expect(errorOf(res)).toMatchObject({ code: 'VALIDATION_FAILED', details: { fields: [] } });
    expect(res.body).not.toContain('plugin error');
  });
});

describe('요청 본문 크기 초과(2026-11-11 사용자 결정)', () => {
  it('1MB를 넘는 JSON은 FILE_TOO_LARGE(413)와 maxBytes로 답한다', async () => {
    app = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/__test/body',
      payload: { name: 'a'.repeat(BODY_LIMITS.jsonBytes + 1) },
    });
    expect(res.statusCode).toBe(413);
    expect(errorOf(res)).toMatchObject({
      code: 'FILE_TOO_LARGE',
      details: { maxBytes: BODY_LIMITS.jsonBytes },
    });
  });
});

describe('DB 오류 변환(API 6절 K8, BR-ER-04)', () => {
  it('아는 중복 제약(P2002)은 DUPLICATE_VALUE와 칸 이름으로 답한다', async () => {
    app = await build();
    const res = await app.inject({ method: 'POST', url: '/__test/duplicate-patient/id' });
    expect(res.statusCode).toBe(409);
    expect(errorOf(res)).toMatchObject({ code: 'DUPLICATE_VALUE', details: { field: 'id' } });
  });

  it('주민번호 중복은 서비스가 기존 환자를 넣어 답해야 하므로 공통 변환은 SERVER_ERROR로 둔다(검토 R2)', async () => {
    app = await build();
    const res = await app.inject({ method: 'POST', url: '/__test/duplicate-patient/rrn' });
    expect(res.statusCode).toBe(500);
    expect(errorOf(res).code).toBe('SERVER_ERROR');
  });

  it('사건이 아닌 연결 제약(P2003)은 SERVER_ERROR로 답한다', async () => {
    app = await build();
    const res = await app.inject({ method: 'POST', url: '/__test/missing-form' });
    expect(res.statusCode).toBe(500);
    expect(errorOf(res).code).toBe('SERVER_ERROR');
  });

  it('제약을 아는 중복이 아니면 SERVER_ERROR로 답한다', async () => {
    app = await build();
    const res = await app.inject({ method: 'POST', url: '/__test/duplicate-login' });
    // 로그인 이름 중복은 동명이인 번호로 서버가 막으므로 화면에 알릴 칸이 정해져 있지 않습니다.
    expect(res.statusCode).toBe(500);
    expect(errorOf(res).code).toBe('SERVER_ERROR');
  });

  it('사건 연결 제약(P2003)은 TARGET_DELETED(case)로 답한다', async () => {
    app = await build();
    const res = await app.inject({ method: 'POST', url: '/__test/missing-case' });
    expect(res.statusCode).toBe(404);
    expect(errorOf(res)).toMatchObject({
      code: 'TARGET_DELETED',
      details: { target: 'case' },
    });
  });

  it('DB 오류의 행 내용(Failing row contains)을 응답과 로그에 남기지 않는다(BR-SE-06)', async () => {
    const logs = captureLogs();
    app = await build(logs.stream);
    const res = await app.inject({ method: 'POST', url: '/__test/check-violation' });
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('beef');
    expect(logs.text()).not.toContain('beef');
    expect(logs.text()).not.toContain('Failing row');
    // 원인을 찾을 수 있게 제약 이름은 남깁니다.
    expect(logs.text()).toContain('installation_single_row_check');
  });

  it('Prisma 검사 오류의 인자 값을 로그에 남기지 않는다(검토 R1, BR-SE-06)', async () => {
    const logs = captureLogs();
    app = await build(logs.stream);
    const res = await app.inject({ method: 'POST', url: '/__test/prisma-validation' });
    expect(res.statusCode).toBe(500);
    expect(logs.text()).not.toContain('PATIENT-NAME-MARKER');
    expect(logs.text()).not.toContain('ADDRESS-MARKER');
    expect(logs.text()).toContain('PrismaClientValidationError');
  });
});
