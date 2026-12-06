// FS-03-06 검색 응답 시간(환자·사건 API 9절 "검색 응답 시간"). 시험 DB에 가상 환자 1만 명, 사건 2만 건,
// 저장 문서 10만 건을 넣고 동시 50명으로 B3, B22, B23을 조건마다 100번씩 부릅니다. 100번 중 95번 이상 2초 안이어야 합니다.
//
// 자료를 넣고 지우는 데 시간이 걸리므로 평소 시험에서는 건너뜁니다. WCCM_PERF=1일 때만 돌립니다.
// 서버 안에서 부르는(app.inject) 시간이라 네트워크와 화면 표시 시간은 들어 있지 않습니다. 실제 PC와 망의 측정은
// 묶음 7(운영 환경 성능 측정)입니다.
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp, type AppInstance } from '../src/app.js';
import { createPrisma, type PrismaClient } from '../src/plugins/db.js';
import { testDatabaseUrl } from './helpers/db.js';
import { appRequest, Fixtures, testEnv } from './helpers/fixtures.js';

const ENABLED = process.env['WCCM_PERF'] === '1';
/** 결과 요약을 적을 파일. 없으면 표준 출력에만 남깁니다. 저장소 안에 두지 않습니다. */
const OUT = process.env['WCCM_PERF_OUT'];
const report: string[] = [];
function note(line: string): void {
  report.push(line);
  process.stdout.write(`${line}\n`);
}
const PATIENTS = 10_000;
const CASES = 20_000;
const DOCUMENTS = 100_000;
const STAFF = 10;
const USERS = 50;
const RUNS = 100;
const ROUNDS = 3;
const LIMIT_MS = 2_000;

/** 이 실행만의 표시. 자료 번호와 파일 이름을 만들어 끝에 정확히 지우는 데 씁니다. */
const run = randomUUID().slice(0, 8);

let app: AppInstance;
let db: PrismaClient;
let fx: Fixtures;
let staff: { id: string }[] = [];
let cookies: string[] = [];
let formId = '';
let revisionId = '';

/** 동명이인, 사건 없음, 여러 사건, 여러 병명, 긴 입력 사례가 들어가도록 만듭니다(FS-03-06 시험 자료 기준안). */
async function seed(): Promise<void> {
  const me = staff[0]!.id;
  const ids = staff.map((s) => s.id);
  // 이름 400가지(성 20 × 이름 20)를 돌려 써서 같은 이름이 25명씩 생깁니다. 1,000명마다 한 명은 긴 이름입니다.
  await fx.q(
    `INSERT INTO patients (id, name, phone, phone_country, address, occupation, rrn_ciphertext, rrn_hmac,
       rrn_head7, created_by, last_saved_by, last_saved_by_name, last_saved_at)
     SELECT md5($1 || 'p' || i)::uuid,
            CASE WHEN i % 1000 = 0 THEN repeat('긴이름', 30)
                 ELSE (ARRAY['김','이','박','최','정','강','조','윤','장','임','한','오','서','신','권','황','안','송','류','홍'])[i % 20 + 1]
                   || (ARRAY['민준','서연','도윤','하은','시우','지우','주원','서윤','하준','지민','예준','수아','지호','채원','건우','지아','우진','다은','선우','예린'])[(i / 20) % 20 + 1]
            END,
            '+8210' || lpad(i::text, 8, '0'), '+82', '성능 시험 주소', '시험 직업',
            decode(md5($1 || 'c' || i), 'hex'), decode(md5($1 || 'h' || i), 'hex'),
            '9' || lpad((i % 1000000)::text, 6, '0'), $2, $2, '성능 시험', now()
       FROM generate_series(1, $3) AS i`,
    [run, me, PATIENTS],
  );
  // 사건은 앞쪽 환자에게 몰아 줍니다. 마지막 2,000명은 사건이 없습니다.
  await fx.q(
    `INSERT INTO cases (id, patient_id, name, status, assignee_id, last_changed_at, created_by, created_at,
       last_saved_by, last_saved_by_name, last_saved_at)
     SELECT md5($1 || 's' || i)::uuid, md5($1 || 'p' || (i % ($4 - 2000) + 1))::uuid,
            CASE WHEN i % 4 = 0 THEN '' ELSE '사건 ' || i END,
            CASE WHEN i % 3 = 0 THEN 'completed' ELSE 'in_progress' END,
            ($2::uuid[])[i % $5 + 1],
            now() - make_interval(mins => (i * 7) % 50000),
            $3, now() - make_interval(mins => i), $3, '성능 시험', now()
       FROM generate_series(1, $6) AS i`,
    [run, ids, me, PATIENTS, STAFF, CASES],
  );
  // 병명 행: 사건마다 2~4개. 부상 분류와 질환 분류, 분류 없는 글이 섞입니다.
  await fx.q(
    `INSERT INTO case_diagnoses (id, case_id, position, major_code, sub_code, free_text)
     SELECT gen_random_uuid(), md5($1 || 's' || i)::uuid, k,
            CASE k WHEN 0 THEN 'injury' WHEN 1 THEN 'disease' ELSE NULL END,
            CASE k WHEN 0 THEN (ARRAY['head_face','leg_knee','shoulder','other'])[i % 4 + 1]
                   WHEN 1 THEN (ARRAY['musculoskeletal','mental','respiratory'])[i % 3 + 1] ELSE NULL END,
            (ARRAY['오른 무릎 전방십자인대 파열','허리 디스크 탈출증','왼 어깨 회전근개 파열','손목 골절',
                   '목 디스크','요추 염좌','발목 인대 손상','청력 저하'])[(i + k) % 8 + 1]
       FROM generate_series(1, $2) AS i, generate_series(0, 3) AS k
      WHERE k < 2 + i % 3`,
    [run, CASES],
  );
  await fx.q(
    `INSERT INTO case_progress (case_id, created_by, last_saved_by, last_saved_by_name, last_saved_at)
     SELECT md5($1 || 's' || i)::uuid, $3, $3, '성능 시험', now() FROM generate_series(1, $2) AS i`,
    [run, CASES, me],
  );
  await fx.q(
    `INSERT INTO case_stages (case_id, stage_code, is_done)
     SELECT md5($1 || 's' || i)::uuid, code, (i + n) % 3 = 0
       FROM generate_series(1, $2) AS i,
            unnest(ARRAY['planned_documents','planned_opinion','planned_other','claimed_special_exam',
                         'claimed_committee','claimed_other','approved_medical_fee','approved_leave',
                         'approved_disability','approved_other']) WITH ORDINALITY AS s(code, n)`,
    [run, CASES],
  );
  formId = randomUUID();
  revisionId = randomUUID();
  const audit = {
    createdBy: me,
    lastSavedBy: me,
    lastSavedByName: '성능 시험',
    lastSavedAt: new Date(),
  };
  await db.form.create({
    data: {
      id: formId,
      name: `성능${run}`,
      groupCode: 3,
      editionLabel: '성능 시험 판',
      fileKey: `perf-${run}/form`,
      fileFormat: 'hwp',
      fileSize: 10,
      fileSha256: Buffer.from(run),
      pageCount: 1,
      ...audit,
    },
  });
  await db.formRevision.create({ data: { id: revisionId, formId, revisionNo: 1, ...audit } });
  await fx.q(
    `INSERT INTO documents (id, case_id, form_id, form_revision_id, name, write_date, file_key, file_format,
       file_size, file_sha256, created_by, last_saved_by, last_saved_by_name, last_saved_at)
     SELECT md5($1 || 'd' || j)::uuid, md5($1 || 's' || ((j - 1) / 5 + 1))::uuid, $3, $4, '문서 ' || j,
            DATE '2026-11-01', 'perf-' || $1 || '/' || j, 'hwp', 10, '\\x00'::bytea, $5, $5, '성능 시험', now()
       FROM generate_series(1, $2) AS j`,
    [run, DOCUMENTS, formId, revisionId, me],
  );
  await fx.q('ANALYZE patients, cases, case_diagnoses, case_stages, documents');
}

async function cleanup(): Promise<void> {
  // 사건을 지우면 딸린 행이 함께 지워지고, 문서 삭제 트리거가 파일 기록과 지운 번호 기록을 남깁니다.
  await fx.q(
    `DELETE FROM cases WHERE id IN (SELECT md5($1 || 's' || i)::uuid FROM generate_series(1, $2) AS i)`,
    [run, CASES],
  );
  await fx.q(`DELETE FROM released_files WHERE file_key LIKE $1`, [`perf-${run}/%`]);
  await fx.q(
    `DELETE FROM deleted_ids WHERE id IN (SELECT md5($1 || 'd' || j)::uuid FROM generate_series(1, $2) AS j)`,
    [run, DOCUMENTS],
  );
  if (revisionId) await db.formRevision.deleteMany({ where: { id: revisionId } });
  if (formId) await db.form.deleteMany({ where: { id: formId } });
  await fx.q(
    `DELETE FROM patients WHERE id IN (SELECT md5($1 || 'p' || i)::uuid FROM generate_series(1, $2) AS i)`,
    [run, PATIENTS],
  );
}

type Call = (cookie: string) => Promise<Awaited<ReturnType<AppInstance['inject']>>>;

const blank = {
  patientName: '',
  diagnosisText: '',
  category: null,
  assignee: 'all',
  status: 'all',
  sort: 'created_desc',
  page: 1,
};
const caseSearch =
  (payload: object): Call =>
  (cookie) =>
    app.inject(
      appRequest('POST', '/api/v1/cases/search', { cookie, payload: { ...blank, ...payload } }),
    );

const scenarios: { name: string; call: Call; expectResults: boolean }[] = [
  {
    name: 'B3 이름 검색',
    call: (cookie) =>
      app.inject(
        appRequest('POST', '/api/v1/patients/search', {
          cookie,
          payload: { query: '민준', page: 1 },
        }),
      ),
    expectResults: true,
  },
  { name: 'B22 이름 검색', call: caseSearch({ patientName: '민준' }), expectResults: true },
  {
    name: 'B22 복합 조건',
    call: caseSearch({
      patientName: '김',
      diagnosisText: '무릎',
      category: { major: 'injury', sub: null },
      status: 'in_progress',
      sort: 'patient_name',
    }),
    expectResults: true,
  },
  {
    name: 'B22 결과 없음',
    call: caseSearch({ patientName: `없는이름${run}` }),
    expectResults: false,
  },
  { name: 'B22 전체 목록', call: caseSearch({}), expectResults: true },
  {
    name: 'B22 전체 목록 50쪽, 환자 이름순',
    call: caseSearch({ sort: 'patient_name', page: 50 }),
    expectResults: true,
  },
  {
    name: 'B23 내 담당 사건',
    call: (cookie) => app.inject(appRequest('GET', '/api/v1/me/cases', { cookie })),
    expectResults: true,
  },
  {
    name: 'B23 전체, 마지막 변경순',
    call: (cookie) =>
      app.inject(
        appRequest('GET', '/api/v1/me/cases?status=all&sort=last_changed_desc', { cookie }),
      ),
    expectResults: true,
  },
];

/** 동시 50명이 두 번씩 불러 모두 100번입니다. 사람마다 자기 세션을 씁니다. */
async function measure(
  call: Call,
): Promise<{ times: number[]; statuses: number[]; totals: number[] }> {
  const times: number[] = [];
  const statuses: number[] = [];
  const totals: number[] = [];
  for (let wave = 0; wave < RUNS / USERS; wave += 1) {
    await Promise.all(
      cookies.map(async (cookie) => {
        const started = performance.now();
        const res = await call(cookie);
        times.push(performance.now() - started);
        statuses.push(res.statusCode);
        totals.push(res.statusCode === 200 ? res.json<{ total: number }>().total : -1);
      }),
    );
  }
  return { times, statuses, totals };
}

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

describe.runIf(ENABLED)('FS-03-06 search response time', () => {
  beforeAll(async () => {
    db = createPrisma(testDatabaseUrl());
    fx = new Fixtures();
    await fx.connect();
    await fx.ensureInstalled();
    staff = [];
    for (let i = 0; i < STAFF; i += 1) staff.push(await fx.account());
    cookies = [];
    for (let i = 0; i < USERS; i += 1)
      cookies.push((await fx.session(staff[i % STAFF]!.id)).cookie);
    app = await buildApp({ env: testEnv(), prisma: db });
    await app.ready();
    const started = performance.now();
    await seed();
    note(`[FS-03-06] 자료 준비 ${Math.round(performance.now() - started)}ms`);
  }, 600_000);
  afterAll(async () => {
    if (OUT) writeFileSync(OUT, `${report.join('\n')}\n`, 'utf8');
    await app?.close();
    await cleanup();
    await fx.cleanup();
    await db.$disconnect();
  }, 600_000);

  it.each(scenarios)(
    '$name: 100번 중 95번 이상 2초 안 (3회 반복)',
    async ({ name, call, expectResults }) => {
      for (let round = 1; round <= ROUNDS; round += 1) {
        const { times, statuses, totals } = await measure(call);
        const sorted = [...times].sort((a, b) => a - b);
        const within = times.filter((t) => t <= LIMIT_MS).length;
        note(
          `[FS-03-06] ${name} ${round}회: 2초 안 ${within}/${times.length}, ` +
            `중앙 ${Math.round(percentile(sorted, 50))}ms, 95% ${Math.round(percentile(sorted, 95))}ms, ` +
            `최대 ${Math.round(sorted.at(-1)!)}ms, 결과 ${totals[0]}건`,
        );
        expect(statuses.every((s) => s === 200)).toBe(true);
        expect(within).toBeGreaterThanOrEqual(95);
        if (expectResults) expect(totals[0]).toBeGreaterThan(0);
        else expect(totals.every((t) => t === 0)).toBe(true);
      }
    },
    600_000,
  );
});
