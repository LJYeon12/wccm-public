// B1, B2, B9, B11, B12, B14, B16: 고르기 목록, 환자별 사건, 사건 머리, 영역별 읽기를 실제 DB로 확인합니다.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import * as accessLog from '../src/lib/access-log.js';
import { CaseSeeds, STAGE_ORDER } from './helpers/cases.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv, type ErrorBody } from './helpers/fixtures.js';
import { captureLogs } from './helpers/log-capture.js';

/** 병명 글, 진행정보 기타 내용, 재해일지 글은 민감값입니다(API 공통 규칙 9절). 서버 로그에 나오지 않아야 합니다. */
const SECRETS = {
  diagnosis: '오른무릎전방십자인대파열',
  otherDiagnosis: '기타병명요추염좌',
  note: '추가서류메모특진예정',
  disasterLog: '작업중사다리추락재해경위',
} as const;
const logs = captureLogs();

interface StaffRef {
  id: string;
  name: string;
  suspended: boolean;
}
interface CaseItem {
  id: string;
  name: string;
  createdDate: string;
  lastChangedDate: string;
  status: string;
  assignee: StaffRef;
  progress: { doneCount: number; nextStage: string | null };
  canManage: boolean;
  documentCount: number;
  hasDisasterLog: boolean;
}

let app: AppInstance;
let db: PrismaClient;
let fx: Fixtures;
let seeds: CaseSeeds;
let me: { id: string; loginName: string };
let other: { id: string; loginName: string };
let cookie: string;
let adminCookie: string;
let patientId: string;
let emptyPatientId: string;
/** 등록 순서: older(1월 1일 KST 23:59:59), newer(1월 2일 KST 0시), done(모두 완료, 다른 직원 담당) */
const caseIds = { older: randomUUID(), newer: randomUUID(), done: randomUUID() };

const get = (url: string, sessionCookie = cookie, headers: Record<string, string> = {}) =>
  app.inject(appRequest('GET', url, { cookie: sessionCookie, headers }));
async function register(
  id: string,
  name: string,
  diagnoses: object[] = [],
  forPatient = patientId,
) {
  const res = await app.inject(
    appRequest('POST', '/api/v1/cases', {
      cookie,
      key: randomUUID(),
      payload: { id, patientId: forPatient, name, diagnoses },
    }),
  );
  expect(res.statusCode).toBe(201);
}
async function logsFor(caseId: string | null, code: string) {
  const res = await fx.q(
    `SELECT action, request_code, result, patient_ids, case_id FROM access_logs
      WHERE account_id=$1 AND request_code=$2 AND case_id IS NOT DISTINCT FROM $3::uuid ORDER BY id`,
    [me.id, code, caseId],
  );
  return res.rows as Record<string, unknown>[];
}

beforeAll(async () => {
  db = createPrisma(testDatabaseUrl());
  fx = new Fixtures();
  await fx.connect();
  await fx.ensureInstalled();
  me = await fx.account();
  other = await fx.account({ status: 'suspended' });
  cookie = (await fx.session(me.id)).cookie;
  adminCookie = (await fx.session((await fx.account({ role: 'admin' })).id)).cookie;
  app = await buildApp({ env: testEnv('info'), prisma: db, logStream: logs.stream });
  await app.ready();
  seeds = new CaseSeeds(db, () => app);
  patientId = await seeds.patient(me.id);
  emptyPatientId = await seeds.patient(me.id);

  await register(caseIds.older, '오래된 사건', [
    { major: 'injury', sub: 'leg_knee', text: SECRETS.diagnosis },
    { major: null, sub: null, text: '' },
    { major: 'other', sub: null, text: SECRETS.otherDiagnosis },
  ]);
  await register(caseIds.newer, '');
  await register(caseIds.done, '완료 사건');
  // 등록 시각은 경계 값으로 바꿔 한국 시간 날짜 계산을 확인합니다.
  await db.case.update({
    where: { id: caseIds.older },
    data: {
      createdAt: new Date('2026-01-01T14:59:59Z'),
      lastChangedAt: new Date('2026-03-01T15:00:00Z'),
    },
  });
  await db.case.update({
    where: { id: caseIds.newer },
    data: {
      createdAt: new Date('2026-01-01T15:00:00Z'),
      lastChangedAt: new Date('2026-01-01T15:00:00Z'),
    },
  });
  await db.case.update({
    where: { id: caseIds.done },
    data: {
      createdAt: new Date('2025-12-01T00:00:00Z'),
      status: 'completed',
      assigneeId: other.id,
    },
  });
  await fx.q(
    `UPDATE case_stages SET is_done=true, done_date='2026-02-03', stage_assignee_id=$2
      WHERE case_id=$1 AND stage_code IN ('planned_documents','planned_opinion')`,
    [caseIds.older, other.id],
  );
  await fx.q(`UPDATE case_stages SET note=$2 WHERE case_id=$1 AND stage_code='approved_other'`, [
    caseIds.older,
    SECRETS.note,
  ]);
  await fx.q(`UPDATE case_stages SET is_done=true WHERE case_id=$1`, [caseIds.done]);
  await fx.q(`UPDATE disaster_logs SET body=$2, version=3 WHERE case_id=$1`, [
    caseIds.older,
    SECRETS.disasterLog,
  ]);
  await seeds.document(caseIds.older, me.id);
  await seeds.document(caseIds.older, me.id);
});
afterAll(async () => {
  await app?.close();
  await seeds?.cleanup();
  await fx.cleanup();
  await db.$disconnect();
});

describe('B1 staff directory', () => {
  it('lists every account as StaffRef only, with suspended accounts marked, in Korean order', async () => {
    const names = ['가람시험', '나래시험', '다솜시험'].map(
      (n) => `${n}${randomUUID().slice(0, 6)}`,
    );
    const accounts: { id: string }[] = [];
    for (const [index, baseName] of [names[2]!, names[0]!, names[1]!].entries())
      accounts.push(await fx.account({ baseName, status: index === 0 ? 'suspended' : 'active' }));
    const before = await fx.accessLogs(me.id);
    const res = await get('/api/v1/staff-directory');
    expect(res.statusCode).toBe(200);
    const items = res.json<{ items: StaffRef[] }>().items;
    for (const item of items) expect(Object.keys(item).sort()).toEqual(['id', 'name', 'suspended']);
    const mine = items.filter((i) => accounts.some((a) => a.id === i.id));
    expect(mine.map((i) => i.name)).toEqual(names.map((n) => `${n}(1)`));
    expect(mine.find((i) => i.name === `${names[2]}(1)`)?.suspended).toBe(true);
    expect(items.find((i) => i.id === other.id)).toEqual({
      id: other.id,
      name: other.loginName,
      suspended: true,
    });
    expect(res.body).not.toContain('@example.com');
    expect(await fx.accessLogs(me.id)).toEqual(before);
  });
});

describe('B2 diagnosis categories', () => {
  it('returns the fixed category tree in table order', async () => {
    const res = await get('/api/v1/diagnosis-categories');
    expect(res.statusCode).toBe(200);
    const { majors } = res.json<{
      majors: { code: string; label: string; subs: { code: string; label: string }[] }[];
    }>();
    expect(majors.map((m) => [m.code, m.label])).toEqual([
      ['injury', '사고로 인한 부상'],
      ['disease', '질환'],
      ['other', '기타'],
    ]);
    expect(majors[0]!.subs).toHaveLength(11);
    expect(majors[0]!.subs[0]).toEqual({ code: 'head_face', label: '머리·얼굴' });
    expect(majors[0]!.subs.at(-1)).toEqual({ code: 'other', label: '기타' });
    expect(majors[1]!.subs.map((s) => s.code)).toEqual([
      'musculoskeletal',
      'cerebro_cardiovascular',
      'mental',
      'respiratory',
      'ear',
      'occupational_cancer',
      'skin',
      'poisoning_infection',
      'other',
    ]);
    expect(majors[2]!.subs).toEqual([]);
  });
});

describe('B9 cases of a patient', () => {
  it('lists cases newest first with KST dates, progress, assignee and delete hints', async () => {
    const res = await get(`/api/v1/patients/${patientId}/cases`);
    expect(res.statusCode).toBe(200);
    const items = res.json<{ items: CaseItem[] }>().items;
    expect(items.map((i) => i.id)).toEqual([caseIds.newer, caseIds.older, caseIds.done]);
    for (const item of items)
      expect(Object.keys(item).sort()).toEqual(
        [
          'assignee',
          'canManage',
          'createdDate',
          'documentCount',
          'hasDisasterLog',
          'id',
          'lastChangedDate',
          'name',
          'progress',
          'status',
        ].sort(),
      );
    const [newer, older, done] = items as [CaseItem, CaseItem, CaseItem];
    expect(newer).toMatchObject({
      name: '',
      createdDate: '2026-01-02',
      lastChangedDate: '2026-01-02',
      status: 'in_progress',
      assignee: { id: me.id, name: me.loginName, suspended: false },
      progress: { doneCount: 0, nextStage: 'planned_documents' },
      canManage: true,
      documentCount: 0,
      hasDisasterLog: false,
    });
    expect(older).toMatchObject({
      name: '오래된 사건',
      createdDate: '2026-01-01',
      lastChangedDate: '2026-03-02',
      progress: { doneCount: 2, nextStage: 'planned_other' },
      documentCount: 2,
      hasDisasterLog: true,
    });
    expect(done).toMatchObject({
      status: 'completed',
      assignee: { id: other.id, name: other.loginName, suspended: true },
      progress: { doneCount: 10, nextStage: null },
      canManage: false,
    });
    expect(await logsFor(null, 'B9')).toEqual([
      { action: 'view', request_code: 'B9', result: 'ok', patient_ids: [patientId], case_id: null },
    ]);
  });

  it('orders cases registered at the same moment by id, largest first', async () => {
    const samePatient = await seeds.patient(me.id);
    const ids = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of ids) await register(id, '같은 시각', [], samePatient);
    const moment = new Date('2026-05-05T03:00:00Z');
    await db.case.updateMany({ where: { id: { in: ids } }, data: { createdAt: moment } });
    const res = await get(`/api/v1/patients/${samePatient}/cases`);
    expect(res.statusCode).toBe(200);
    expect(res.json<{ items: CaseItem[] }>().items.map((i) => i.id)).toEqual(
      [...ids].sort().reverse(),
    );
  });

  it('lets an admin manage every case', async () => {
    const res = await get(`/api/v1/patients/${patientId}/cases`, adminCookie);
    expect(res.json<{ items: CaseItem[] }>().items.every((i) => i.canManage)).toBe(true);
  });

  it('returns an empty list for a patient without cases and TARGET_DELETED for a missing patient', async () => {
    const empty = await get(`/api/v1/patients/${emptyPatientId}/cases`);
    expect(empty.statusCode).toBe(200);
    expect(empty.json()).toEqual({ items: [] });
    const missing = await get(`/api/v1/patients/${randomUUID()}/cases`);
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ErrorBody>().error).toMatchObject({
      code: 'TARGET_DELETED',
      details: { target: 'patient' },
    });
  });
});

describe('B11 case header', () => {
  it('returns the header and records a view with the patient and case', async () => {
    const res = await get(`/api/v1/cases/${caseIds.older}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      id: caseIds.older,
      name: '오래된 사건',
      patient: { id: patientId, name: '사건 시험 환자' },
      status: 'in_progress',
      assignee: { id: me.id, name: me.loginName, suspended: false },
      createdDate: '2026-01-01',
      lastChangedDate: '2026-03-02',
      progress: { doneCount: 2, nextStage: 'planned_other' },
      canManage: true,
    });
    expect(await logsFor(caseIds.older, 'B11')).toEqual([
      {
        action: 'view',
        request_code: 'B11',
        result: 'ok',
        patient_ids: [patientId],
        case_id: caseIds.older,
      },
    ]);
  });

  it('records automatic checks as auto_view and shows managers and completed cases', async () => {
    const res = await get(`/api/v1/cases/${caseIds.done}`, cookie, { 'x-wccm-auto-check': '1' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'completed',
      canManage: false,
      progress: { doneCount: 10, nextStage: null },
    });
    expect((await logsFor(caseIds.done, 'B11')).map((l) => l['action'])).toEqual(['auto_view']);
    const asAdmin = await get(`/api/v1/cases/${caseIds.done}`, adminCookie);
    expect(asAdmin.json()).toMatchObject({ canManage: true });
  });

  it('does not extend the session idle time, with or without the auto-check header', async () => {
    // API 03 B11 "이 확인은 세션의 미사용 시간을 늘리지 않습니다"(2026-11-19 사용자 결정: keepIdle).
    // 1분 넘게 쓰지 않은 세션이라 다른 요청이면 last_seen_at을 고칩니다(아래 대조).
    const session = await fx.session(me.id, { lastSeenAgoSec: 300 });
    const before = (await fx.sessionRow(session.id)).last_seen_at.getTime();
    for (const headers of [{}, { 'x-wccm-auto-check': '1' }]) {
      const res = await get(`/api/v1/cases/${caseIds.newer}`, session.cookie, headers);
      expect(res.statusCode).toBe(200);
      expect((await fx.sessionRow(session.id)).last_seen_at.getTime()).toBe(before);
    }
    expect((await get(`/api/v1/cases/${caseIds.newer}/basic`, session.cookie)).statusCode).toBe(
      200,
    );
    expect((await fx.sessionRow(session.id)).last_seen_at.getTime()).toBeGreaterThan(before);
  });
});

describe('B12, B14, B16 area reads', () => {
  it('B12 returns the name, diagnosis rows in order and the basic save info', async () => {
    const res = await get(`/api/v1/cases/${caseIds.older}/basic`);
    expect(res.statusCode).toBe(200);
    const result = res.json<Record<string, unknown>>();
    expect(Object.keys(result).sort()).toEqual([
      'diagnoses',
      'name',
      'savedAt',
      'savedByName',
      'version',
    ]);
    expect(result).toMatchObject({
      name: '오래된 사건',
      diagnoses: [
        { major: 'injury', sub: 'leg_knee', text: SECRETS.diagnosis },
        { major: null, sub: null, text: '' },
        { major: 'other', sub: null, text: SECRETS.otherDiagnosis },
      ],
      version: 1,
      savedByName: me.loginName,
    });
    expect(result['savedAt']).toMatch(/\+09:00$/);
    expect((await logsFor(caseIds.older, 'B12'))[0]).toMatchObject({
      action: 'view',
      patient_ids: [patientId],
    });
  });

  it('B14 returns the 10 stages in order with dates, assignees and notes', async () => {
    const res = await get(`/api/v1/cases/${caseIds.older}/progress`);
    expect(res.statusCode).toBe(200);
    const result = res.json<{
      stages: {
        code: string;
        isDone: boolean;
        doneDate: string | null;
        assignee: StaffRef | null;
        note: string | null;
      }[];
      version: number;
      savedAt: string;
      savedByName: string;
      caseStatus: string;
    }>();
    expect(Object.keys(result).sort()).toEqual([
      'caseStatus',
      'savedAt',
      'savedByName',
      'stages',
      'version',
    ]);
    expect(result.stages.map((s) => s.code)).toEqual([...STAGE_ORDER]);
    expect(result.stages[0]).toEqual({
      code: 'planned_documents',
      isDone: true,
      doneDate: '2026-02-03',
      assignee: { id: other.id, name: other.loginName, suspended: true },
      note: null,
    });
    expect(result.stages[2]).toEqual({
      code: 'planned_other',
      isDone: false,
      doneDate: null,
      assignee: null,
      note: null,
    });
    expect(result.stages[9]).toMatchObject({ code: 'approved_other', note: SECRETS.note });
    expect(result).toMatchObject({
      version: 1,
      savedByName: me.loginName,
      caseStatus: 'in_progress',
    });
    expect((await logsFor(caseIds.older, 'B14'))[0]).toMatchObject({ action: 'view' });
  });

  it('B16 returns only the body and version', async () => {
    const res = await get(`/api/v1/cases/${caseIds.older}/disaster-log`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ body: SECRETS.disasterLog, version: 3 });
    expect((await logsFor(caseIds.older, 'B16'))[0]).toMatchObject({
      action: 'view',
      patient_ids: [patientId],
    });
  });

  it.each(['', '/basic', '/progress', '/disaster-log'])(
    'answers TARGET_DELETED(case) for a missing case at %s',
    async (suffix) => {
      const res = await get(`/api/v1/cases/${randomUUID()}${suffix}`);
      expect(res.statusCode).toBe(404);
      expect(res.json<ErrorBody>().error).toMatchObject({
        code: 'TARGET_DELETED',
        details: { target: 'case' },
      });
    },
  );
});

describe('common read rules', () => {
  const urls = () => [
    `/api/v1/patients/${patientId}/cases`,
    `/api/v1/cases/${caseIds.older}`,
    `/api/v1/cases/${caseIds.older}/basic`,
    `/api/v1/cases/${caseIds.older}/progress`,
    `/api/v1/cases/${caseIds.older}/disaster-log`,
  ];

  it('does not show case data when the access log cannot be stored', async () => {
    logs.clear();
    for (const url of urls()) {
      const failure = vi
        .spyOn(accessLog, 'writeAccessLog')
        .mockRejectedValueOnce(new Error('log unavailable'));
      try {
        const res = await get(url);
        expect(res.statusCode).toBe(503);
        expect(res.json<ErrorBody>().error.code).toBe('SERVER_BUSY');
        expect(res.body).not.toContain('오래된 사건');
        for (const secret of Object.values(SECRETS)) expect(res.body).not.toContain(secret);
      } finally {
        failure.mockRestore();
      }
    }
    for (const secret of Object.values(SECRETS)) expect(logs.text()).not.toContain(secret);
  });

  it('keeps case contents out of the server log on successful reads (BR-SE-05)', async () => {
    logs.clear();
    for (const url of urls()) {
      const res = await get(url);
      expect(res.statusCode).toBe(200);
    }
    // 응답에는 들어 있었음을 확인해, 로그에 없는 것이 시험 자료가 빠져서가 아님을 보입니다.
    const shown = (await Promise.all(urls().map(async (url) => (await get(url)).body))).join('\n');
    for (const secret of Object.values(SECRETS)) expect(shown).toContain(secret);
    expect(logs.text().length).toBeGreaterThan(0);
    for (const secret of Object.values(SECRETS)) expect(logs.text()).not.toContain(secret);
  });

  it('rejects missing sessions and accounts before the setup gate on every read', async () => {
    const gated = (await fx.session((await fx.account({ mustChangePassword: true })).id)).cookie;
    for (const url of [...urls(), '/api/v1/staff-directory', '/api/v1/diagnosis-categories']) {
      expect((await app.inject(appRequest('GET', url))).statusCode).toBe(401);
      expect((await get(url, gated)).statusCode).toBe(403);
    }
  });

  it('rejects malformed ids by schema', async () => {
    expect((await get('/api/v1/cases/not-a-uuid')).statusCode).toBe(400);
    expect((await get('/api/v1/patients/not-a-uuid/cases')).statusCode).toBe(400);
  });
});
