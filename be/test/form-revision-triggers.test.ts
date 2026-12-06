// 양식 설정 판의 두 트리거를 실제 PostgreSQL에서 봅니다(8.5.2).
// - 적용 조건: 대조 시각 네 개와 정하지 않은 칸 0개(DB 설계 03 3절, 2026-11-11 사용자 결정 R4)
// - 적용한 판 보호: 적용한 판과 그 칸 설정은 고치거나 지울 수 없음(03 3절 131행, 2026-11-19 지휘 결정 Q1)
// 시험마다 트랜잭션을 열고 끝에 되돌려 시험 DB에 자료를 남기지 않습니다.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './helpers/db.js';

type Query = (sql: string, params?: unknown[]) => Promise<pg.QueryResult>;

interface Db {
  q: Query;
  /** 실패해야 하는 SQL. 걸린 제약(트리거) 이름을 돌려줍니다. */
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
const APPLY_READY = 'form_revisions_apply_ready';
const APPLIED_LOCKED = 'form_revisions_applied_locked';
const APPLIED_FIELDS_LOCKED = 'form_fields_applied_locked';

/** 계정, 양식, 고치는 중인 판 하나를 만들고 판 번호를 돌려줍니다. */
async function draft(q: Query): Promise<{ by: string; revisionId: string; formId: string }> {
  const by = randomUUID();
  await q(
    `INSERT INTO staff_accounts (id, base_name, login_name, password_hash, must_change_password,
       role, status, password_changed_at, ${AUDIT})
     VALUES ($1, '시험', $2, 'hash', false, 'admin', 'active', now(), $1, $1, '시험', now())`,
    [by, `관리${by.slice(0, 8)}`],
  );
  const formId = randomUUID();
  await q(
    `INSERT INTO forms (id, name, group_code, edition_label, file_key, file_format, file_size,
       file_sha256, page_count, ${AUDIT})
     VALUES ($1, $2, 1, '시험 판', $3, 'hwp', 10, $4, 1, $5, $5, '시험', now())`,
    [formId, `양식${formId.slice(0, 8)}`, `forms/${formId}`, Buffer.from(formId), by],
  );
  const revisionId = randomUUID();
  await q(
    `INSERT INTO form_revisions (id, form_id, revision_no, ${AUDIT})
     VALUES ($1, $2, 1, $3, $3, '시험', now())`,
    [revisionId, formId, by],
  );
  return { by, revisionId, formId };
}

async function field(
  q: Query,
  revisionId: string,
  ref: string,
  columns: { mode?: string; sourceKey?: string; fixedText?: string; checked?: boolean } = {},
): Promise<void> {
  await q(
    `INSERT INTO form_fields (revision_id, field_ref, field_label, page_no, sort_order, mode,
       source_key, fixed_text, default_checked)
     VALUES ($1, $2, '시험 칸', 1, 1, $3, $4, $5, $6)`,
    [
      revisionId,
      ref,
      columns.mode ?? null,
      columns.sourceKey ?? null,
      columns.fixedText ?? null,
      columns.checked ?? null,
    ],
  );
}

const allChecks = `check_preview_at = now(), check_hwp_at = now(), check_pdf_at = now(),
  check_print_at = now()`;
const apply = (by: string) =>
  [`UPDATE form_revisions SET applied_at = now(), applied_by = $2 WHERE id = $1`, by] as const;

describe('양식 판 적용 조건 트리거', () => {
  // 2026-11-27 사용자 결정(ROOT8.7.2.4.6): 적용에는 미리보기 대조만 필요합니다. HWP, PDF, 인쇄 대조는 막지 않습니다.
  // 이전 시험: "rejects applying while any of the four check times is missing"(네 시각 중 하나만 비어도 거절).
  it('rejects applying while the preview check time is missing', async () => {
    await inRollback(async ({ q, fails }) => {
      const { by, revisionId } = await draft(q);
      await q(
        `UPDATE form_revisions SET check_hwp_at = now(), check_pdf_at = now(), check_print_at = now()
          WHERE id = $1`,
        [revisionId],
      );
      const [sql, actor] = apply(by);
      expect(await fails(sql, [revisionId, actor])).toBe(APPLY_READY);
    });
  });

  it('allows applying with only the preview check (HWP, PDF and print are optional)', async () => {
    await inRollback(async ({ q }) => {
      const { by, revisionId } = await draft(q);
      await field(q, revisionId, 'a', { mode: 'manual' });
      await q(`UPDATE form_revisions SET check_preview_at = now() WHERE id = $1`, [revisionId]);
      const [sql, actor] = apply(by);
      const result = await q(sql, [revisionId, actor]);
      expect(result.rowCount).toBe(1);
    });
  });

  it('rejects applying while an undecided field remains', async () => {
    await inRollback(async ({ q, fails }) => {
      const undecided = [
        {},
        { mode: 'value' },
        { mode: 'fixed' },
        { mode: 'fixed', fixedText: '' },
      ];
      for (const columns of undecided) {
        const { by, revisionId } = await draft(q);
        await field(q, revisionId, 'decided', { mode: 'manual' });
        await field(q, revisionId, 'undecided', columns);
        await q(`UPDATE form_revisions SET ${allChecks} WHERE id = $1`, [revisionId]);
        const [sql, actor] = apply(by);
        expect(await fails(sql, [revisionId, actor])).toBe(APPLY_READY);
      }
    });
  });

  it('allows applying once all checks are done and every field is decided', async () => {
    await inRollback(async ({ q }) => {
      const { by, revisionId } = await draft(q);
      await field(q, revisionId, 'a', { mode: 'value', sourceKey: 'p.name' });
      await field(q, revisionId, 'b', { mode: 'fixed', fixedText: '고정' });
      await field(q, revisionId, 'c', { mode: 'check', checked: true });
      await field(q, revisionId, 'd', { mode: 'check' });
      await field(q, revisionId, 'e', { mode: 'manual' });
      await q(`UPDATE form_revisions SET ${allChecks} WHERE id = $1`, [revisionId]);
      const [sql, actor] = apply(by);
      const result = await q(sql, [revisionId, actor]);
      expect(result.rowCount).toBe(1);
    });
  });

  it('rejects inserting a revision that is already applied without checks', async () => {
    await inRollback(async ({ q, fails }) => {
      const { by, formId } = await draft(q);
      expect(
        await fails(
          `INSERT INTO form_revisions (id, form_id, revision_no, applied_at, applied_by, ${AUDIT})
           VALUES ($1, $2, 2, now(), $3, $3, $3, '시험', now())`,
          [randomUUID(), formId, by],
        ),
      ).toBe(APPLY_READY);
    });
  });
});

describe('적용한 판 보호 트리거', () => {
  async function applied(q: Query) {
    const made = await draft(q);
    await field(q, made.revisionId, 'kept', { mode: 'manual' });
    await q(`UPDATE form_revisions SET ${allChecks} WHERE id = $1`, [made.revisionId]);
    const [sql, actor] = apply(made.by);
    await q(sql, [made.revisionId, actor]);
    return made;
  }

  it('rejects updating or deleting an applied revision', async () => {
    await inRollback(async ({ q, fails }) => {
      const { revisionId } = await applied(q);
      expect(
        await fails('UPDATE form_revisions SET version = version + 1 WHERE id = $1', [revisionId]),
      ).toBe(APPLIED_LOCKED);
      expect(
        await fails('UPDATE form_revisions SET check_pdf_at = NULL WHERE id = $1', [revisionId]),
      ).toBe(APPLIED_LOCKED);
      expect(
        await fails('UPDATE form_revisions SET applied_at = now() WHERE id = $1', [revisionId]),
      ).toBe(APPLIED_LOCKED);
      expect(await fails('DELETE FROM form_fields WHERE revision_id = $1', [revisionId])).toBe(
        APPLIED_FIELDS_LOCKED,
      );
    });
  });

  it('rejects deleting an applied revision row', async () => {
    await inRollback(async ({ q, fails }) => {
      const { revisionId } = await applied(q);
      expect(await fails('DELETE FROM form_revisions WHERE id = $1', [revisionId])).toBe(
        APPLIED_LOCKED,
      );
    });
  });

  it('rejects inserting, updating or deleting fields of an applied revision', async () => {
    await inRollback(async ({ q, fails }) => {
      const { revisionId } = await applied(q);
      expect(
        await fails(
          `INSERT INTO form_fields (revision_id, field_ref, field_label, page_no, sort_order)
           VALUES ($1, 'added', '더한 칸', 1, 2)`,
          [revisionId],
        ),
      ).toBe(APPLIED_FIELDS_LOCKED);
      expect(
        await fails(`UPDATE form_fields SET field_label = '바꾼 칸' WHERE revision_id = $1`, [
          revisionId,
        ]),
      ).toBe(APPLIED_FIELDS_LOCKED);
      expect(await fails('DELETE FROM form_fields WHERE revision_id = $1', [revisionId])).toBe(
        APPLIED_FIELDS_LOCKED,
      );
    });
  });

  it('rejects moving a draft field into an applied revision', async () => {
    await inRollback(async ({ q, fails }) => {
      const { revisionId: lockedId } = await applied(q);
      const { revisionId: draftId } = await draft(q);
      await field(q, draftId, 'moving', { mode: 'manual' });
      expect(
        await fails('UPDATE form_fields SET revision_id = $2 WHERE revision_id = $1', [
          draftId,
          lockedId,
        ]),
      ).toBe(APPLIED_FIELDS_LOCKED);
    });
  });

  it('keeps the draft revision and its fields editable', async () => {
    await inRollback(async ({ q }) => {
      const { revisionId } = await draft(q);
      await field(q, revisionId, 'editable', { mode: 'manual' });
      await q(`UPDATE form_fields SET field_label = '바꾼 칸' WHERE revision_id = $1`, [
        revisionId,
      ]);
      await q(
        'UPDATE form_revisions SET version = version + 1, check_pdf_at = now() WHERE id = $1',
        [revisionId],
      );
      await q('DELETE FROM form_fields WHERE revision_id = $1', [revisionId]);
      await q('DELETE FROM form_revisions WHERE id = $1', [revisionId]);
    });
  });
});
