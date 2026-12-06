// 첫 이전 파일(prisma/migrations/*_init)의 직접 쓴 SQL이 설계대로 걸리는지 실제 PostgreSQL에서 봅니다.
// 근거: DB 설계 01~04, API 공통 규칙 13절. 스키마는 설정 코드라 시험을 뒤에 붙였습니다(BR-TE-19).
// 시험마다 트랜잭션을 열고 끝에 되돌려 시험 DB에 자료를 남기지 않습니다.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './helpers/db.js';

type Query = (sql: string, params?: unknown[]) => Promise<pg.QueryResult>;

interface Db {
  q: Query;
  /** 실패해야 하는 SQL. 걸린 제약 이름을 돌려줍니다. */
  fails: (sql: string, params?: unknown[]) => Promise<string>;
}

async function inRollback(fn: (db: Db) => Promise<void>): Promise<void> {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  await client.query('BEGIN');
  const q: Query = (sql, params) => client.query(sql, params);
  const fails = async (sql: string, params?: unknown[]): Promise<string> => {
    await client.query('SAVEPOINT expect_fail');
    try {
      await client.query(sql, params);
    } catch (err) {
      await client.query('ROLLBACK TO SAVEPOINT expect_fail');
      const e = err as { constraint?: string; code?: string };
      return e.constraint ?? e.code ?? 'unknown';
    }
    await client.query('RELEASE SAVEPOINT expect_fail');
    throw new Error(`실패해야 하는 SQL이 성공했습니다: ${sql}`);
  };
  try {
    await fn({ q, fails });
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
}

const AUDIT = 'created_by, last_saved_by, last_saved_by_name, last_saved_at';

async function account(q: Query, loginName = `직원${randomUUID().slice(0, 8)}`): Promise<string> {
  const id = randomUUID();
  await q(
    `INSERT INTO staff_accounts (id, base_name, login_name, password_hash, must_change_password,
       role, status, password_changed_at, ${AUDIT})
     VALUES ($1, '시험', $2, 'hash', false, 'staff', 'active', now(), $1, $1, '시험', now())`,
    [id, loginName],
  );
  return id;
}

async function patient(q: Query, by: string, name = '홍 길동'): Promise<string> {
  const id = randomUUID();
  await q(
    `INSERT INTO patients (id, name, phone, phone_country, address, occupation,
       rrn_ciphertext, rrn_hmac, rrn_head7, ${AUDIT})
     VALUES ($1, $2, '+821012345678', '+82', '주소', '직업', '\\x00', $3, '8001011', $4, $4, '시험', now())`,
    [id, name, Buffer.from(randomUUID()), by],
  );
  return id;
}

async function caseRow(q: Query, by: string): Promise<string> {
  const p = await patient(q, by);
  const id = randomUUID();
  await q(
    `INSERT INTO cases (id, patient_id, name, status, assignee_id, last_changed_at, ${AUDIT})
     VALUES ($1, $2, '', 'in_progress', $3, now(), $3, $3, '시험', now())`,
    [id, p, by],
  );
  return id;
}

async function form(q: Query, by: string, name: string, sha = randomUUID()): Promise<string> {
  const id = randomUUID();
  await q(
    `INSERT INTO forms (id, name, group_code, edition_label, file_key, file_format, file_size,
       file_sha256, page_count, ${AUDIT})
     VALUES ($1, $2, 3, '2026.7.7. 개정', $3, 'hwp', 10, $4, 1, $5, $5, '시험', now())`,
    [id, name, `forms/${id}`, Buffer.from(sha), by],
  );
  return id;
}

async function revision(q: Query, by: string, formId: string): Promise<string> {
  const id = randomUUID();
  await q(
    `INSERT INTO form_revisions (id, form_id, revision_no, ${AUDIT})
     VALUES ($1, $2, 1, $3, $3, '시험', now())`,
    [id, formId, by],
  );
  return id;
}

async function documentRow(
  q: Query,
  by: string,
  caseId: string,
  name: string,
  fileKey = `docs/${randomUUID()}`,
): Promise<string> {
  const f = await form(q, by, `양식${randomUUID().slice(0, 6)}`);
  const r = await revision(q, by, f);
  const id = randomUUID();
  await q(
    `INSERT INTO documents (id, case_id, form_id, form_revision_id, name, write_date, file_key,
       file_format, file_size, file_sha256, ${AUDIT})
     VALUES ($1, $2, $3, $4, $5, '2026-11-11', $6, 'hwp', 10, '\\x00', $7, $7, '시험', now())`,
    [id, caseId, f, r, name, fileKey, by],
  );
  return id;
}

describe('기준 자료', () => {
  it('양식 그룹 8개와 병명 하위 분류 20개가 들어 있다(03 1절, 02 8절)', async () => {
    await inRollback(async ({ q }) => {
      const groups = await q('SELECT count(*)::int AS n FROM form_groups');
      const cats = await q(
        'SELECT major_code, count(*)::int AS n FROM diagnosis_categories GROUP BY major_code ORDER BY major_code',
      );
      expect(groups.rows[0]).toEqual({ n: 8 });
      expect(cats.rows).toEqual([
        { major_code: 'disease', n: 9 },
        { major_code: 'injury', n: 11 },
      ]);
    });
  });
});

describe('계산 열과 정렬', () => {
  it('환자의 끝 4자리, 생년월일 6자리, 공백 뺀 이름을 DB가 계산한다(02 6절)', async () => {
    await inRollback(async ({ q }) => {
      const by = await account(q);
      const id = await patient(q, by, '홍 길 동');
      const { rows } = await q(
        'SELECT phone_last4, birth6, name_compact FROM patients WHERE id = $1',
        [id],
      );
      expect(rows[0]).toEqual({ phone_last4: '5678', birth6: '800101', name_compact: '홍길동' });
    });
  });

  it('계산 열에 직접 쓰면 거절한다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const id = await patient(q, by);
      expect(await fails(`UPDATE patients SET birth6 = '000000' WHERE id = $1`, [id])).toBe(
        '428C9',
      );
    });
  });

  it('환자 이름에 한국어 정렬(ICU ko-KR)을 쓴다(DB 통합 검토 4절)', async () => {
    await inRollback(async ({ q }) => {
      const { rows } = await q(
        `SELECT collation_name FROM information_schema.columns
         WHERE table_name = 'patients' AND column_name = 'name'`,
      );
      expect(rows[0]).toEqual({ collation_name: 'ko-KR-x-icu' });
    });
  });

  it('병명 자유 입력의 공백 뺀 값을 계산한다', async () => {
    await inRollback(async ({ q }) => {
      const by = await account(q);
      const c = await caseRow(q, by);
      await q(
        `INSERT INTO case_diagnoses (id, case_id, position, free_text) VALUES ($1, $2, 1, '허리 디스크')`,
        [randomUUID(), c],
      );
      const { rows } = await q('SELECT free_text_compact FROM case_diagnoses WHERE case_id = $1', [
        c,
      ]);
      expect(rows[0]).toEqual({ free_text_compact: '허리디스크' });
    });
  });
});

describe('계정과 로그인', () => {
  it('최초 설정 기록은 한 행만 들어간다(02 2절, E5)', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      expect(
        await fails(
          `INSERT INTO installation (id, initialized_at, first_admin_id) VALUES (false, now(), $1)`,
          [by],
        ),
      ).toBe('installation_single_row_check');
    });
  });

  it('로그인 이름은 중복될 수 없다(02 1절)', async () => {
    await inRollback(async ({ q, fails }) => {
      await account(q, '홍길동');
      const err = await fails(
        `INSERT INTO staff_accounts (id, base_name, login_name, password_hash, must_change_password,
           role, status, password_changed_at, ${AUDIT})
         VALUES ($1, '홍길동', '홍길동', 'h', false, 'staff', 'active', now(), $1, $1, '시험', now())`,
        [randomUUID()],
      );
      expect(err).toBe('staff_accounts_login_name_key');
    });
  });

  it('복구 이메일은 관리자마다 다르다(2026-11-05 사용자 결정)', async () => {
    await inRollback(async ({ q, fails }) => {
      const a = await account(q);
      const b = await account(q);
      await q(`UPDATE staff_accounts SET recovery_email = 'a@example.com' WHERE id = $1`, [a]);
      expect(
        await fails(`UPDATE staff_accounts SET recovery_email = 'a@example.com' WHERE id = $1`, [
          b,
        ]),
      ).toBe('staff_accounts_recovery_email_key');
    });
  });

  it('세션을 끝낼 때는 시각과 이유를 함께 적는다', async () => {
    await inRollback(async ({ q, fails }) => {
      const a = await account(q);
      const s = randomUUID();
      await q(
        `INSERT INTO sessions (id, token_hash, account_id, last_seen_at, expires_at, password_verified_at)
         VALUES ($1, $2, $3, now(), now(), now())`,
        [s, Buffer.from(s), a],
      );
      expect(await fails(`UPDATE sessions SET revoked_at = now() WHERE id = $1`, [s])).toBe(
        'sessions_revoked_pair_check',
      );
      expect(
        await fails(
          `UPDATE sessions SET revoked_at = now(), revoke_reason = 'timeout' WHERE id = $1`,
          [s],
        ),
      ).toBe('sessions_revoke_reason_check');
    });
  });
});

describe('병명과 부위 행(02 8절)', () => {
  const insert = `INSERT INTO case_diagnoses (id, case_id, position, major_code, sub_code, free_text)
                  VALUES ($1, $2, $3, $4, $5, '')`;

  it('덜 입력한 행과 맞는 분류는 받는다', async () => {
    await inRollback(async ({ q }) => {
      const by = await account(q);
      const c = await caseRow(q, by);
      await q(insert, [randomUUID(), c, 1, null, null]);
      await q(insert, [randomUUID(), c, 2, 'injury', null]);
      await q(insert, [randomUUID(), c, 3, 'disease', 'mental']);
      await q(insert, [randomUUID(), c, 4, 'other', null]);
    });
  });

  it('하위 분류만 있거나, 기타에 하위 분류가 있거나, 다른 큰 분류의 하위 분류면 거절한다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const c = await caseRow(q, by);
      expect(await fails(insert, [randomUUID(), c, 1, null, 'neck'])).toBe(
        'case_diagnoses_sub_needs_major_check',
      );
      expect(await fails(insert, [randomUUID(), c, 1, 'other', 'neck'])).toBe(
        'case_diagnoses_other_has_no_sub_check',
      );
      expect(await fails(insert, [randomUUID(), c, 1, 'disease', 'neck'])).toBe(
        'case_diagnoses_major_code_sub_code_fkey',
      );
    });
  });
});

describe('10개 구간(02 9절)', () => {
  async function stage(q: Query, by: string): Promise<string> {
    const c = await caseRow(q, by);
    await q(`INSERT INTO case_progress (case_id, ${AUDIT}) VALUES ($1, $2, $2, '시험', now())`, [
      c,
      by,
    ]);
    return c;
  }
  const insert = `INSERT INTO case_stages (case_id, stage_code, is_done, done_date, note)
                  VALUES ($1, $2, $3, $4, $5)`;

  it('미완료인데 날짜가 있으면 거절하고, 완료인데 날짜가 없는 것은 받는다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const c = await stage(q, by);
      await q(insert, [c, 'planned_documents', true, null, null]);
      expect(await fails(insert, [c, 'planned_opinion', false, '2026-11-11', null])).toBe(
        'case_stages_done_date_check',
      );
    });
  });

  it('기타 내용은 세 기타 구간에만, 50, 50, 200자까지 받는다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const c = await stage(q, by);
      await q(insert, [c, 'planned_other', false, null, 'a'.repeat(50)]);
      await q(insert, [c, 'approved_other', false, null, 'a'.repeat(200)]);
      expect(await fails(insert, [c, 'claimed_other', false, null, 'a'.repeat(51)])).toBe(
        'case_stages_note_check',
      );
      expect(await fails(insert, [c, 'approved_leave', false, null, 'x'])).toBe(
        'case_stages_note_check',
      );
    });
  });
});

describe('양식과 공통 항목(03 2~5절)', () => {
  it('삭제되지 않은 양식끼리만 이름 중복을 막는다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const first = await form(q, by, '요양급여신청서');
      expect(
        await fails(
          `INSERT INTO forms (id, name, group_code, edition_label, file_key, file_format, file_size,
             file_sha256, page_count, ${AUDIT})
           VALUES ($1, '요양급여신청서', 3, '판', 'k', 'hwp', 1, '\\x01', 1, $2, $2, '시험', now())`,
          [randomUUID(), by],
        ),
      ).toBe('forms_live_name_key');
      await q(`UPDATE forms SET deleted_at = now() WHERE id = $1`, [first]);
      await form(q, by, '요양급여신청서');
    });
  });

  it('공통 항목 이름은 대소문자와 앞뒤 공백을 무시하고 중복을 막는다(R4)', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const insert = `INSERT INTO common_items (id, kind, name, sort_order, ${AUDIT})
                      VALUES ($1, $2, $3, 1, $4, $4, '시험', now())`;
      await q(insert, [randomUUID(), 'text', 'Fax', by]);
      expect(await fails(insert, [randomUUID(), 'text', ' fax ', by])).toBe(
        'common_items_live_name_key',
      );
    });
  });

  it('기본 날짜 항목은 하나만 있고 지울 수 없다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const insert = `INSERT INTO common_items (id, kind, name, sort_order, ${AUDIT})
                      VALUES ($1, 'date', $2, 1, $3, $3, '시험', now())`;
      const d = randomUUID();
      await q(insert, [d, '작성 날짜', by]);
      expect(await fails(insert, [randomUUID(), '다른 날짜', by])).toBe(
        'common_items_single_date_key',
      );
      expect(await fails(`UPDATE common_items SET deleted_at = now() WHERE id = $1`, [d])).toBe(
        'common_items_date_not_deleted_check',
      );
    });
  });

  it('칸 설정의 처리 방식과 다른 열이 맞아야 한다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const r = await revision(q, by, await form(q, by, '양식'));
      const insert = `INSERT INTO form_fields (revision_id, field_ref, field_label, page_no, sort_order,
                        mode, source_key, common_item_id, fixed_text, default_checked)
                      VALUES ($1, $2, '칸', 1, 1, $3, $4, NULL, $5, $6)`;
      await q(insert, [r, 'a', null, null, null, null]);
      await q(insert, [r, 'b', 'value', null, null, null]);
      await q(insert, [r, 'c', 'check', null, null, true]);
      expect(await fails(insert, [r, 'd', 'value', 'common', null, null])).toBe(
        'form_fields_mode_columns_check',
      );
      expect(await fails(insert, [r, 'e', 'fixed', 'p.name', '고정', null])).toBe(
        'form_fields_mode_columns_check',
      );
    });
  });
});

describe('작성 문서와 트리거(03 7절, 10절)', () => {
  it('같은 사건 안의 문서 이름은 대소문자와 앞뒤 공백을 무시하고 중복을 막는다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const c = await caseRow(q, by);
      const first = await documentRow(q, by, c, 'Report 20261111');
      const second = await documentRow(q, by, c, '다른 이름');
      expect(
        await fails(`UPDATE documents SET name = ' report 20261111 ' WHERE id = $1`, [second]),
      ).toBe('documents_case_name_key');
      expect(first).not.toBe(second);
    });
  });

  it('파일을 바꾸면 옛 파일 이름을 놓은 파일 기록에 남긴다', async () => {
    await inRollback(async ({ q }) => {
      const by = await account(q);
      const c = await caseRow(q, by);
      const d = await documentRow(q, by, c, '문서', 'docs/old');
      await q(`UPDATE documents SET file_key = 'docs/new' WHERE id = $1`, [d]);
      await q(`UPDATE documents SET name = '문서2' WHERE id = $1`, [d]);
      const { rows } = await q(`SELECT file_key FROM released_files WHERE file_key LIKE 'docs/%'`);
      expect(rows).toEqual([{ file_key: 'docs/old' }]);
    });
  });

  it('사건을 지우면 문서도 지워지고, 파일과 문서 번호를 기록한다(FS-08-04, A2, A5)', async () => {
    await inRollback(async ({ q }) => {
      const by = await account(q);
      const c = await caseRow(q, by);
      const d = await documentRow(q, by, c, '문서', 'docs/kept');
      await q(`DELETE FROM cases WHERE id = $1`, [c]);
      const docs = await q(`SELECT 1 FROM documents WHERE id = $1`, [d]);
      const files = await q(`SELECT 1 FROM released_files WHERE file_key = 'docs/kept'`);
      const ids = await q(`SELECT 1 FROM deleted_ids WHERE id = $1`, [d]);
      expect([docs.rowCount, files.rowCount, ids.rowCount]).toEqual([0, 1, 1]);
    });
  });
});

describe('지우지 않는 대상의 연결과 작은 제약(8.1.1 검토 R6, R7)', () => {
  it('공통 항목을 실수로 지워도 칸 설정의 연결이 조용히 비지 않고 거절된다', async () => {
    await inRollback(async ({ q, fails }) => {
      const by = await account(q);
      const r = await revision(q, by, await form(q, by, '양식'));
      const item = randomUUID();
      await q(
        `INSERT INTO common_items (id, kind, name, sort_order, ${AUDIT})
         VALUES ($1, 'text', '팩스', 1, $2, $2, '시험', now())`,
        [item, by],
      );
      await q(
        `INSERT INTO form_fields (revision_id, field_ref, field_label, page_no, sort_order,
           mode, source_key, common_item_id)
         VALUES ($1, 'a', '칸', 1, 1, 'value', 'common', $2)`,
        [r, item],
      );
      expect(await fails(`DELETE FROM common_items WHERE id = $1`, [item])).toBe(
        'form_fields_common_item_id_fkey',
      );
    });
  });

  it('접속기록의 정보주체 목록은 NULL일 수 없다', async () => {
    await inRollback(async ({ fails }) => {
      expect(
        await fails(
          `INSERT INTO access_logs (occurred_at, client_ip, action, request_code, result, patient_ids)
           VALUES (now(), '127.0.0.1', 'view', 'B6', 'ok', NULL)`,
        ),
      ).toBe('access_logs_patient_ids_not_null_check');
    });
  });

  it('인증할 이메일은 정리한 값으로만 저장한다', async () => {
    await inRollback(async ({ q, fails }) => {
      const a = await account(q);
      expect(
        await fails(
          `INSERT INTO email_verifications (account_id, email, code_hash, sent_at, expires_at, attempt_count)
           VALUES ($1, ' A@Example.com', '\\x00', now(), now(), 0)`,
          [a],
        ),
      ).toBe('email_verifications_email_check');
    });
  });
});

describe('저장 요청 기록(API 공통 규칙 13절 T1)', () => {
  const insert = `INSERT INTO save_requests (request_id, account_id, kind, body_sha256, closed_at)
                  VALUES ($1, $2, $3, $4, $5)`;

  it('닫음 행만 kind와 body_sha256을 비울 수 있다', async () => {
    await inRollback(async ({ q, fails }) => {
      const a = await account(q);
      await q(insert, [randomUUID(), a, null, null, new Date()]);
      await q(insert, [randomUUID(), a, 'patient_save', 'abc', null]);
      expect(await fails(insert, [randomUUID(), a, null, null, null])).toBe(
        'save_requests_closed_or_complete_check',
      );
    });
  });
});
