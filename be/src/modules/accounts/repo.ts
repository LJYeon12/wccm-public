// 계정과 로그인의 DB 접근(BR-ST-03). 시각 비교는 DB 시계 하나로 합니다.
// 근거: 인증·권한 설계 3절의 시간 제한(미사용 31분 판정, 1분 넘게 지났을 때만 갱신, 최대 12시간),
// 4절의 이름별 잠금(시도를 먼저 셈, 15분부터 두 배씩 최대 24시간, 풀린 시각부터 24시간이면 단계 초기화),
// 사람과 사건 데이터 1~3절, 5-1절, 5-3절.
//
// 8.2.2에서 본인 계정, 복구 이메일, 비밀번호 찾기의 DB 접근을 더했습니다(맨 아래). 근거: 계정·인증·관리자 API
// 4~5절, 인증·권한 설계 9절(계정 행의 락 종류), 10절(인증번호와 링크를 한 명령으로, 발송 상한), 11절(세션 종료
// 범위), 사람과 사건 데이터 3~5절, 5-2절.
import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { MailKind } from '../../lib/mail.js';

type Db = PrismaClient | Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

export interface SessionLookup {
  sessionId: string;
  accountId: string;
  loginName: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  emailVerified: boolean;
  revokeReason: string | null;
  expired: boolean;
  idle: boolean;
  stale: boolean;
}

export async function findSessionByTokenHash(
  db: Db,
  tokenHash: Buffer,
): Promise<SessionLookup | undefined> {
  const rows = await db.$queryRaw<SessionLookup[]>`
    SELECT s.id::text AS "sessionId", s.account_id::text AS "accountId", a.login_name AS "loginName",
           a.role, a.status, a.must_change_password AS "mustChangePassword",
           (a.recovery_email_verified_at IS NOT NULL) AS "emailVerified",
           s.revoke_reason AS "revokeReason",
           (s.expires_at <= now()) AS expired,
           (s.last_seen_at <= now() - interval '31 minutes') AS idle,
           (s.last_seen_at < now() - interval '1 minute') AS stale
      FROM sessions s
      JOIN staff_accounts a ON a.id = s.account_id
     WHERE s.token_hash = ${tokenHash}`;
  return rows[0];
}

/** 세션을 끝냅니다. 이미 끝났으면 바꾸지 않고 false입니다. 서버가 처음 알아챈 때만 true입니다. */
export async function revokeSession(db: Db, sessionId: string, reason: string): Promise<boolean> {
  const n = await db.$executeRaw`
    UPDATE sessions SET revoked_at = now(), revoke_reason = ${reason}
     WHERE id = ${sessionId}::uuid AND revoked_at IS NULL`;
  return n > 0;
}

/** 앞 기록에서 1분 넘게 지났을 때만 마지막 사용 시각을 고칩니다. */
export async function touchSession(db: Db, sessionId: string): Promise<void> {
  await db.$executeRaw`
    UPDATE sessions SET last_seen_at = now()
     WHERE id = ${sessionId}::uuid AND revoked_at IS NULL AND last_seen_at < now() - interval '1 minute'`;
}

/** 최근 12시간 안에 DB 시점 복구가 있었는지(통합 검토 R6, 운영 절차 5절). */
export async function hasRecentRecovery(db: Db): Promise<boolean> {
  const rows = await db.$queryRaw<{ found: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM recovery_events WHERE recovered_at > now() - interval '12 hours') AS found`;
  return rows[0]?.found ?? false;
}

/** 새 세션. 로그인 후 12시간, 비밀번호 확인 시각은 지금입니다(02 3절). */
export async function insertSession(db: Db, accountId: string, tokenHash: Buffer): Promise<void> {
  await db.$executeRaw`
    INSERT INTO sessions (id, token_hash, account_id, created_at, last_seen_at, expires_at,
                          password_verified_at)
    VALUES (gen_random_uuid(), ${tokenHash}, ${accountId}::uuid, now(), now(),
            now() + interval '12 hours', now())`;
}

// ───────────────────────── 최초 설정 ─────────────────────────

export async function isInstalled(db: Db): Promise<boolean> {
  const rows = await db.$queryRaw<{ found: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM installation) AS found`;
  return rows[0]?.found ?? false;
}

export interface FirstAdmin {
  id: string;
  baseName: string;
  loginName: string;
  passwordHash: string;
}

/**
 * 최초 관리자, 최초 설정 기록, 공통 항목 목록 행(id 1), 기본 날짜 공통 항목을 넣습니다(A2).
 * 저장 기록 열은 최초 관리자로 채웁니다(2026-11-11 사용자 결정 R5). 시각은 한 값을 씁니다.
 */
export async function insertFirstAdmin(
  tx: Prisma.TransactionClient,
  admin: FirstAdmin,
  dateItemName: string,
): Promise<void> {
  const at = new Date();
  const saved = {
    createdBy: admin.id,
    createdAt: at,
    lastSavedBy: admin.id,
    lastSavedByName: admin.loginName,
    lastSavedAt: at,
  };
  await tx.staffAccount.create({
    data: {
      id: admin.id,
      baseName: admin.baseName,
      loginName: admin.loginName,
      passwordHash: admin.passwordHash,
      mustChangePassword: false,
      role: 'admin',
      status: 'active',
      passwordChangedAt: at,
      ...saved,
    },
  });
  await tx.installation.create({
    data: { id: true, initializedAt: at, firstAdminId: admin.id },
  });
  await tx.commonItemList.create({ data: { id: 1, version: 1, ...saved } });
  await tx.commonItem.create({
    data: { kind: 'date', name: dateItemName, sortOrder: 0, ...saved },
  });
}

export async function insertPermissionChange(
  tx: Prisma.TransactionClient,
  row: {
    actorId: string;
    actorName: string;
    targetId: string;
    targetName: string;
    change: string;
    requestCode: string;
    clientIp: string;
  },
): Promise<void> {
  await tx.permissionChange.create({ data: { occurredAt: new Date(), ...row } });
}

// ───────────────────────── 로그인 ─────────────────────────

export interface LoginAccount {
  id: string;
  loginName: string;
  baseName: string;
  passwordHash: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  emailVerified: boolean;
}

/**
 * 로그인이 세션을 넣기 전에 계정 행을 FOR SHARE로 잠그고 지금 상태와 해시를 읽습니다(2026-11-14 사용자 결정,
 * 검토 R1). 비밀번호 변경(FOR NO KEY UPDATE)과 중지(FOR UPDATE)가 모두 이 락을 기다리므로, 확인과 세션
 * 넣기 사이에 바뀐 계정으로 세션을 만들지 않습니다.
 */
export async function lockAccountForShare(
  tx: Prisma.TransactionClient,
  accountId: string,
): Promise<LoginAccount | undefined> {
  // 응답과 접속기록도 락 뒤의 값으로 만듭니다. 기다리는 사이 이름이나 역할이 바뀔 수 있습니다(재검토 N1).
  const rows = await tx.$queryRaw<LoginAccount[]>`
    SELECT id::text AS id, login_name AS "loginName", base_name AS "baseName",
           password_hash AS "passwordHash", role, status,
           must_change_password AS "mustChangePassword",
           (recovery_email_verified_at IS NOT NULL) AS "emailVerified"
      FROM staff_accounts WHERE id = ${accountId}::uuid FOR SHARE`;
  return rows[0];
}

export async function findLoginAccount(
  db: Db,
  loginName: string,
): Promise<LoginAccount | undefined> {
  const rows = await db.$queryRaw<LoginAccount[]>`
    SELECT id::text AS id, login_name AS "loginName", base_name AS "baseName",
           password_hash AS "passwordHash", role, status,
           must_change_password AS "mustChangePassword",
           (recovery_email_verified_at IS NOT NULL) AS "emailVerified"
      FROM staff_accounts WHERE login_name = ${loginName}`;
  return rows[0];
}

/**
 * 비밀번호를 확인하기 전에 시도를 셉니다(별도 검토 B6). 잠기지 않았을 때만 1 올리고 그 값을 돌려줍니다.
 * 잠겨 있으면 undefined입니다. 실패 수가 5 이상인데 다음 중 하나이면 1부터 다시 셉니다.
 * - 잠금이 풀린 뒤의 첫 시도(updated_at이 아직 locked_until 이전). 지난 잠금 시각은 대기 단계 계산을 위해 둡니다.
 * - 잠금 없이 1분 넘게 시도가 없음. 5번째 시도가 끝나지 못해 잠금도 초기화도 못 한 경우입니다(검토 R2).
 * 그 밖에는 5를 넘어도 계속 셉니다. 넘은 시도는 서비스가 확인 없이 답만 합니다(2026-11-14 사용자 결정).
 */
export async function countLoginAttempt(db: Db, nameKey: string): Promise<number | undefined> {
  const rows = await db.$queryRaw<{ failedCount: number }[]>`
    INSERT INTO login_throttles AS t (name_key, failed_count, locked_until, lock_level, updated_at)
    VALUES (${nameKey}, 1, NULL, 0, now())
    ON CONFLICT (name_key) DO UPDATE
       SET failed_count = CASE WHEN t.failed_count >= 5
                                    AND (t.updated_at <= t.locked_until
                                         OR t.updated_at < now() - interval '1 minute')
                               THEN 1 ELSE t.failed_count + 1 END,
           updated_at = now()
     WHERE t.locked_until IS NULL OR t.locked_until <= now()
    RETURNING t.failed_count AS "failedCount"`;
  return rows[0]?.failedCount;
}

/**
 * 이름을 잠그고 남은 초를 돌려줍니다. 앞 잠금이 풀린 시각에서 24시간 안이면 단계를 하나 올리고(대기 두 배),
 * 아니면 처음(15분)입니다. 최대 24시간입니다. 이미 잠겨 있으면(동시 시도) 그 잠금을 그대로 둡니다.
 */
export async function lockLoginName(db: Db, nameKey: string): Promise<number> {
  await db.$executeRaw`
    UPDATE login_throttles AS t
       SET lock_level = n.level,
           locked_until = now() + LEAST(make_interval(mins => (15 * power(2, n.level))::int),
                                        interval '24 hours'),
           updated_at = now()
      FROM (SELECT CASE WHEN locked_until IS NOT NULL AND locked_until > now() - interval '24 hours'
                        THEN LEAST(lock_level + 1, 7) ELSE 0 END AS level
              FROM login_throttles WHERE name_key = ${nameKey}) AS n
     WHERE t.name_key = ${nameKey} AND (t.locked_until IS NULL OR t.locked_until <= now())`;
  return lockedSeconds(db, nameKey);
}

/** 잠금이 풀릴 때까지 남은 초. 잠기지 않았으면 0입니다. */
export async function lockedSeconds(db: Db, nameKey: string): Promise<number> {
  const rows = await db.$queryRaw<{ seconds: number }[]>`
    SELECT GREATEST(ceil(extract(epoch FROM (locked_until - now()))), 0)::int AS seconds
      FROM login_throttles WHERE name_key = ${nameKey}`;
  return rows[0]?.seconds ?? 0;
}

/** 로그인에 성공하면 실패 수를 0으로 돌립니다. 대기 단계와 잠금 시각은 24시간 규칙을 위해 둡니다. */
export async function resetLoginFailures(db: Db, nameKey: string): Promise<void> {
  await db.$executeRaw`
    UPDATE login_throttles SET failed_count = 0, updated_at = now() WHERE name_key = ${nameKey}`;
}

// ───────────────────────── 내 계정(A5, A23) ─────────────────────────

export interface MeRow {
  id: string;
  loginName: string;
  baseName: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  emailVerified: boolean;
  recoveryEmail: string | null;
  recoveredAt: Date | null;
  restoredTo: Date | null;
}

/**
 * 내 계정과 보여 줄 복구 안내(5-3절). 안내할 사람은 가장 최근 복구보다 안내 확인이 이르거나 없고,
 * 계정을 만든 시각이 그 복구보다 이른 사람입니다.
 */
export async function findMe(db: Db, accountId: string): Promise<MeRow | undefined> {
  const rows = await db.$queryRaw<MeRow[]>`
    SELECT a.id::text AS id, a.login_name AS "loginName", a.base_name AS "baseName", a.role, a.status,
           a.must_change_password AS "mustChangePassword",
           (a.recovery_email_verified_at IS NOT NULL) AS "emailVerified",
           a.recovery_email AS "recoveryEmail",
           r.recovered_at AS "recoveredAt", r.restored_to AS "restoredTo"
      FROM staff_accounts a
      LEFT JOIN LATERAL (
            SELECT recovered_at, restored_to FROM recovery_events
             ORDER BY recovered_at DESC LIMIT 1) r
        ON a.created_at < r.recovered_at
       AND (a.recovery_notice_seen_at IS NULL OR a.recovery_notice_seen_at < r.recovered_at)
     WHERE a.id = ${accountId}::uuid`;
  return rows[0];
}

/** 복구 안내를 확인한 시각을 지금으로 고칩니다(A23). 계정 행 하나만 고치므로 FOR NO KEY UPDATE 락과 같습니다. */
export async function markRecoveryNoticeSeen(db: Db, accountId: string): Promise<void> {
  await db.$executeRaw`
    UPDATE staff_accounts SET recovery_notice_seen_at = now() WHERE id = ${accountId}::uuid`;
}

// ───────────────────────── 본인 계정(A6~A8, 8.2.2) ─────────────────────────

export interface OwnAccount {
  id: string;
  loginName: string;
  baseName: string;
  passwordHash: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  emailVerified: boolean;
  recoveryEmail: string | null;
}

/**
 * 계정 행을 FOR NO KEY UPDATE로 잠그고 지금 값을 읽습니다(9절 "그 밖에 계정 행을 고치는 일": 비밀번호, 이메일).
 * 같은 계정의 요청 두 건이 겹쳐도 교착이 없고, 로그인의 FOR SHARE와 중지의 FOR UPDATE가 이 락을 기다립니다.
 */
export async function lockAccountForNoKeyUpdate(
  tx: Tx,
  accountId: string,
): Promise<OwnAccount | undefined> {
  const rows = await tx.$queryRaw<OwnAccount[]>`
    SELECT id::text AS id, login_name AS "loginName", base_name AS "baseName",
           password_hash AS "passwordHash", role, status,
           must_change_password AS "mustChangePassword",
           (recovery_email_verified_at IS NOT NULL) AS "emailVerified",
           recovery_email AS "recoveryEmail"
      FROM staff_accounts WHERE id = ${accountId}::uuid FOR NO KEY UPDATE`;
  return rows[0];
}

/** 잠그지 않고 읽습니다(A8 비밀번호 다시 확인). */
export async function findOwnAccount(db: Db, accountId: string): Promise<OwnAccount | undefined> {
  const rows = await db.$queryRaw<OwnAccount[]>`
    SELECT id::text AS id, login_name AS "loginName", base_name AS "baseName",
           password_hash AS "passwordHash", role, status,
           must_change_password AS "mustChangePassword",
           (recovery_email_verified_at IS NOT NULL) AS "emailVerified",
           recovery_email AS "recoveryEmail"
      FROM staff_accounts WHERE id = ${accountId}::uuid`;
  return rows[0];
}

/** 비밀번호를 바꿉니다. 저장 기록 열은 바꾼 사람(본인)으로 채웁니다(BR-DI-17). */
export async function updatePassword(
  tx: Tx,
  account: { id: string; loginName: string },
  passwordHash: string,
  mustChangePassword: boolean,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE staff_accounts
       SET password_hash = ${passwordHash}, must_change_password = ${mustChangePassword},
           password_changed_at = now(), last_saved_by = ${account.id}::uuid,
           last_saved_by_name = ${account.loginName}, last_saved_at = now()
     WHERE id = ${account.id}::uuid`;
}

/**
 * 그 계정의 살아 있는 세션을 끝내고 끝낸 세션 번호를 돌려줍니다(11절). except가 있으면 그 세션은 둡니다.
 * 계정 행 락 뒤에 부릅니다(8.2.1 검토 메모).
 */
export async function revokeAccountSessions(
  tx: Tx,
  accountId: string,
  reason: string,
  except?: string,
): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    UPDATE sessions SET revoked_at = now(), revoke_reason = ${reason}
     WHERE account_id = ${accountId}::uuid AND revoked_at IS NULL
       AND (${except ?? null}::uuid IS NULL OR id <> ${except ?? null}::uuid)
    RETURNING id::text AS id`;
  return rows.map((r) => r.id);
}

/** 그 계정의 쓰지 않은 비밀번호 찾기 링크를 무효로 합니다(10절 "링크 발급 뒤 계정이 바뀌는 경우"). */
export async function replaceLiveResetLinks(tx: Tx, accountId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE password_reset_tokens SET replaced_at = now()
     WHERE account_id = ${accountId}::uuid AND used_at IS NULL AND replaced_at IS NULL`;
}

/** 세션의 비밀번호 확인 시각을 지금으로 고칩니다(3절 비밀번호 다시 확인). */
export async function touchPasswordVerified(db: Db, sessionId: string): Promise<void> {
  await db.$executeRaw`
    UPDATE sessions SET password_verified_at = now() WHERE id = ${sessionId}::uuid`;
}

/** 이 세션에서 최근 5분 안에 비밀번호를 확인했는지(FS-09-08) */
export async function passwordVerifiedRecently(db: Db, sessionId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ recent: boolean }[]>`
    SELECT (password_verified_at > now() - interval '5 minutes') AS recent
      FROM sessions WHERE id = ${sessionId}::uuid`;
  return rows[0]?.recent ?? false;
}

/** 로그인 잠금을 풉니다. 실패 수와 대기 단계를 처음 상태로 돌립니다(4절, 5-1절). */
export async function clearLoginThrottle(db: Db, nameKey: string): Promise<void> {
  await db.$executeRaw`
    UPDATE login_throttles SET failed_count = 0, lock_level = 0, locked_until = NULL, updated_at = now()
     WHERE name_key = ${nameKey}`;
}

// ───────────────────────── 복구 이메일(A9, A10, 8.2.2) ─────────────────────────

/** 다른 계정이 이미 쓰는 복구 주소인지(1절의 중복 금지, 권한이 해제된 계정 포함) */
export async function emailUsedByOther(db: Db, email: string, accountId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ found: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM staff_accounts
                    WHERE lower(recovery_email) = ${email} AND id <> ${accountId}::uuid) AS found`;
  return rows[0]?.found ?? false;
}

/** 지금 인증 행의 마지막 발송에서 60초가 지나기까지 남은 초. 행이 없거나 지났으면 0입니다. */
export async function codeResendWait(tx: Tx, accountId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ wait: number }[]>`
    SELECT GREATEST(ceil(extract(epoch FROM (sent_at + interval '60 seconds' - now()))), 0)::int AS wait
      FROM email_verifications WHERE account_id = ${accountId}::uuid`;
  return rows[0]?.wait ?? 0;
}

/** 새 번호를 넣습니다. 이전 번호는 같은 행이 바뀌므로 무효입니다(4절). 만료는 10분입니다. */
export async function upsertVerification(
  tx: Tx,
  row: { accountId: string; email: string; codeHash: Buffer },
): Promise<{ sentAt: Date; expiresAt: Date }> {
  const rows = await tx.$queryRaw<{ sentAt: Date; expiresAt: Date }[]>`
    INSERT INTO email_verifications (account_id, email, code_hash, sent_at, expires_at, attempt_count)
    VALUES (${row.accountId}::uuid, ${row.email}, ${row.codeHash}, now(), now() + interval '10 minutes', 0)
    ON CONFLICT (account_id) DO UPDATE
       SET email = EXCLUDED.email, code_hash = EXCLUDED.code_hash, sent_at = EXCLUDED.sent_at,
           expires_at = EXCLUDED.expires_at, attempt_count = 0
    RETURNING sent_at AS "sentAt", expires_at AS "expiresAt"`;
  const out = rows[0];
  if (!out) throw new Error('인증 행을 넣지 못했습니다.');
  return out;
}

/** 발송 실패 뒤 방금 넣은 인증 행만 지웁니다. 그사이 새 번호가 들어갔으면 그대로 둡니다(02 A9). */
export async function deleteVerificationIfCode(
  tx: Tx,
  accountId: string,
  codeHash: Buffer,
): Promise<void> {
  await tx.$executeRaw`
    DELETE FROM email_verifications WHERE account_id = ${accountId}::uuid AND code_hash = ${codeHash}`;
}

export async function deleteVerification(tx: Tx, accountId: string): Promise<void> {
  await tx.$executeRaw`DELETE FROM email_verifications WHERE account_id = ${accountId}::uuid`;
}

/**
 * 인증번호 확인 한 명령(10절, DB 통합 검토 A7). 남은 횟수와 만료를 확인하고 횟수를 올립니다.
 * 행이 잠기므로 동시에 확인해도 5회를 넘지 않습니다. 조건에 맞지 않으면 undefined입니다.
 */
export async function countVerifyAttempt(
  tx: Tx,
  accountId: string,
): Promise<{ codeHash: Buffer; email: string; attemptCount: number } | undefined> {
  const rows = await tx.$queryRaw<{ codeHash: Buffer; email: string; attemptCount: number }[]>`
    UPDATE email_verifications SET attempt_count = attempt_count + 1
     WHERE account_id = ${accountId}::uuid AND expires_at > now() AND attempt_count < 5
    RETURNING code_hash AS "codeHash", email, attempt_count AS "attemptCount"`;
  return rows[0];
}

/** 위 명령이 행을 돌려주지 않은 이유(FS-09-08: 진행 중인 인증 없음, 만료, 시도 초과) */
export async function verificationState(
  tx: Tx,
  accountId: string,
): Promise<'none' | 'expired' | 'exceeded'> {
  const rows = await tx.$queryRaw<{ expired: boolean; exceeded: boolean }[]>`
    SELECT (expires_at <= now()) AS expired, (attempt_count >= 5) AS exceeded
      FROM email_verifications WHERE account_id = ${accountId}::uuid`;
  const row = rows[0];
  if (!row) return 'none';
  return row.exceeded ? 'exceeded' : 'expired';
}

/**
 * 인증한 주소를 넣습니다. 첫 인증 시각은 처음 한 번만 채웁니다(1절). 주소 중복 금지 제약에 걸릴 수 있으므로
 * 부르는 쪽이 저장점 안에서 부릅니다(10절, 별도 검토 B10).
 */
export async function setRecoveryEmail(
  tx: Tx,
  account: { id: string; loginName: string },
  email: string,
): Promise<void> {
  await tx.$executeRaw`
    UPDATE staff_accounts
       SET recovery_email = ${email},
           recovery_email_verified_at = coalesce(recovery_email_verified_at, now()),
           last_saved_by = ${account.id}::uuid, last_saved_by_name = ${account.loginName},
           last_saved_at = now()
     WHERE id = ${account.id}::uuid`;
}

/** 저장점. 제약 위반만 따로 받아 앞의 횟수 기록은 남기기 위해서입니다(10절, 별도 검토 B10). */
export async function savepoint(tx: Tx, name: 'email_change'): Promise<void> {
  await tx.$executeRawUnsafe(`SAVEPOINT ${name}`);
}

export async function rollbackToSavepoint(tx: Tx, name: 'email_change'): Promise<void> {
  await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`);
}

// ───────────────────────── 메일 발송 기록(5-2절, 8.2.2) ─────────────────────────

export async function insertMailSend(tx: Tx, accountId: string, kind: MailKind): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO auth_mail_sends (id, account_id, kind, sent_at)
    VALUES (gen_random_uuid(), ${accountId}::uuid, ${kind}, now())`;
}

/** 최근 발송 5건이 지금에서 몇 초 전인지(가까운 것부터). 연달아 5번 상한과 링크 60초 간격을 셉니다(10절). */
export async function recentMailSends(
  tx: Tx,
  accountId: string,
  kind: MailKind,
): Promise<number[]> {
  const rows = await tx.$queryRaw<{ ago: number }[]>`
    SELECT extract(epoch FROM (now() - sent_at))::float8 AS ago
      FROM auth_mail_sends
     WHERE account_id = ${accountId}::uuid AND kind = ${kind}
     ORDER BY sent_at DESC LIMIT 5`;
  return rows.map((r) => Number(r.ago));
}

// ───────────────────────── 비밀번호 찾기 링크(A11~A13, 8.2.2) ─────────────────────────

export interface ResetTarget {
  id: string;
  loginName: string;
  role: string;
  status: string;
}

/** 인증한 복구 주소로 계정을 찾습니다(10절 "비밀번호 찾기 입력"). */
export async function findAccountByRecoveryEmail(
  db: Db,
  email: string,
): Promise<ResetTarget | undefined> {
  const rows = await db.$queryRaw<ResetTarget[]>`
    SELECT id::text AS id, login_name AS "loginName", role, status
      FROM staff_accounts
     WHERE lower(recovery_email) = ${email} AND recovery_email_verified_at IS NOT NULL`;
  return rows[0];
}

/** 링크 발급 전 계정 행 잠금(5-2절 "발송 전에 계정 행을 잠근 뒤 세고 기록"). 지금 역할과 상태를 돌려줍니다. */
export async function lockResetTargetForNoKeyUpdate(
  tx: Tx,
  accountId: string,
): Promise<ResetTarget | undefined> {
  const rows = await tx.$queryRaw<ResetTarget[]>`
    SELECT id::text AS id, login_name AS "loginName", role, status
      FROM staff_accounts WHERE id = ${accountId}::uuid FOR NO KEY UPDATE`;
  return rows[0];
}

/** 새 링크(발급 후 15분, 5절). 이전 링크는 먼저 replaceLiveResetLinks로 무효로 합니다. */
export async function insertResetToken(
  tx: Tx,
  accountId: string,
  tokenHash: Buffer,
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO password_reset_tokens (id, account_id, token_hash, created_at, expires_at)
    VALUES (gen_random_uuid(), ${accountId}::uuid, ${tokenHash}, now(), now() + interval '15 minutes')`;
}

export interface TokenState {
  accountId: string;
  expiresAt: Date;
  used: boolean;
  replaced: boolean;
  expired: boolean;
  /** 계정이 지금도 사용 중인 관리자인지 */
  accountUsable: boolean;
}

/** 링크 상태를 읽기만 합니다(A12, 10절 "링크를 열기만 할 때"). */
export async function findTokenState(db: Db, tokenHash: Buffer): Promise<TokenState | undefined> {
  const rows = await db.$queryRaw<TokenState[]>`
    SELECT t.account_id::text AS "accountId", t.expires_at AS "expiresAt",
           (t.used_at IS NOT NULL) AS used, (t.replaced_at IS NOT NULL) AS replaced,
           (t.expires_at <= now()) AS expired,
           (a.role = 'admin' AND a.status = 'active') AS "accountUsable"
      FROM password_reset_tokens t JOIN staff_accounts a ON a.id = t.account_id
     WHERE t.token_hash = ${tokenHash}`;
  return rows[0];
}

/** 링크를 쓴 것으로 하는 한 명령(10절, DB 통합 검토 A7). 두 번 제출해도 한 번만 성공합니다. */
export async function useResetToken(tx: Tx, tokenHash: Buffer): Promise<string | undefined> {
  const rows = await tx.$queryRaw<{ accountId: string }[]>`
    UPDATE password_reset_tokens SET used_at = now()
     WHERE token_hash = ${tokenHash} AND used_at IS NULL AND replaced_at IS NULL AND expires_at > now()
    RETURNING account_id::text AS "accountId"`;
  return rows[0]?.accountId;
}

/** 링크가 아직 쓸 수 있는지(링크 메일을 다시 보내기 전, 기술 설계 "다시 시도하는 방법") */
export async function resetTokenUsable(db: Db, tokenHash: Buffer): Promise<boolean> {
  const rows = await db.$queryRaw<{ usable: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM password_reset_tokens
                    WHERE token_hash = ${tokenHash} AND used_at IS NULL AND replaced_at IS NULL
                      AND expires_at > now()) AS usable`;
  return rows[0]?.usable ?? false;
}

// ───────────────────────── 직원 계정 관리(A14~A22, 8.2.3) ─────────────────────────
// 근거: 계정·인증·관리자 API 6절, 인증·권한 설계 2절(동명이인 번호), 9절(락 순서, 계정 행의 락 종류,
// 마지막 관리자 지키기, 동명이인 번호 동시 생성), 사람과 사건 데이터 1절, 2절, 5-1절.

export interface StaffRow {
  id: string;
  loginName: string;
  baseName: string;
  passwordHash: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  emailVerified: boolean;
}

/** 계정 행의 락 종류(9절 표). 약한 것부터 적었습니다. */
export const ACCOUNT_LOCKS = [
  'FOR KEY SHARE',
  'FOR SHARE',
  'FOR NO KEY UPDATE',
  'FOR UPDATE',
] as const;
export type AccountLock = (typeof ACCOUNT_LOCKS)[number];

/** 계정 행 하나를 정한 락으로 잠그고 지금 값을 읽습니다. 락 이름은 위 목록의 값만 받습니다. */
export async function lockAccount(
  tx: Tx,
  accountId: string,
  mode: AccountLock,
): Promise<StaffRow | undefined> {
  if (!ACCOUNT_LOCKS.includes(mode)) throw new Error('모르는 락 종류입니다.');
  const rows = await tx.$queryRaw<StaffRow[]>(Prisma.sql`
    SELECT id::text AS id, login_name AS "loginName", base_name AS "baseName",
           password_hash AS "passwordHash", role, status,
           must_change_password AS "mustChangePassword",
           (recovery_email_verified_at IS NOT NULL) AS "emailVerified"
      FROM staff_accounts WHERE id = ${accountId}::uuid ${Prisma.raw(mode)}`);
  return rows[0];
}

/** 잠그지 않고 역할만 읽습니다. A17이 최초 설정 행을 먼저 잡을지 정할 때 씁니다(9절). */
export async function findAccountRole(db: Db, accountId: string): Promise<string | undefined> {
  const rows = await db.$queryRaw<{ role: string }[]>`
    SELECT role FROM staff_accounts WHERE id = ${accountId}::uuid`;
  return rows[0]?.role;
}

/** 최초 설정 행 FOR UPDATE. 관리자 수가 줄 수 있는 일은 이 한 줄에서 차례로 줄을 섭니다(9절, BR-DI-10). */
export async function lockInstallationForUpdate(tx: Tx): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS ok FROM installation FOR UPDATE`;
}

/**
 * 정리한 기본 이름의 트랜잭션 범위 권고 락(9절 "동명이인 번호 동시 생성"). 같은 기본 이름의 처리만 줄을 섭니다.
 * 락 순서에서 최초 설정 행 다음, 계정 행 앞입니다(BR-DI-07).
 */
export async function lockBaseName(tx: Tx, nameKey: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtextextended(${nameKey}, 0))`;
}

/**
 * 번호를 고를 때 볼 계정: 로그인 이름이 nameKey이거나 `nameKey(`로 시작하는 계정. 같은 기본 이름의 계정은 모두
 * 이 안에 있습니다(로그인 이름이 기본 이름에 번호를 붙인 값이므로). except는 이름을 바꾸는 계정 자신입니다.
 */
export async function namesLike(
  tx: Tx,
  nameKey: string,
  except?: string,
): Promise<{ loginName: string; baseName: string }[]> {
  return tx.$queryRaw<{ loginName: string; baseName: string }[]>`
    SELECT login_name AS "loginName", base_name AS "baseName"
      FROM staff_accounts
     WHERE (login_name = ${nameKey} OR left(login_name, char_length(${nameKey}) + 1) = ${nameKey} || '(')
       AND (${except ?? null}::uuid IS NULL OR id <> ${except ?? null}::uuid)`;
}

/** 직원 계정을 만듭니다(A15). 필수 변경을 켜고 직원으로 둡니다. 저장 기록 열은 만든 관리자입니다(BR-DI-17). */
export async function insertStaff(
  tx: Tx,
  row: { id: string; baseName: string; loginName: string; passwordHash: string },
  actor: { id: string; loginName: string },
): Promise<void> {
  const at = new Date();
  await tx.staffAccount.create({
    data: {
      id: row.id,
      baseName: row.baseName,
      loginName: row.loginName,
      passwordHash: row.passwordHash,
      mustChangePassword: true,
      role: 'staff',
      status: 'active',
      passwordChangedAt: at,
      createdBy: actor.id,
      createdAt: at,
      lastSavedBy: actor.id,
      lastSavedByName: actor.loginName,
      lastSavedAt: at,
    },
  });
}

/** 기본 이름과 로그인 이름을 바꿉니다(A16). 로그인 이름 중복 금지에 걸릴 수 있습니다. */
export async function updateStaffName(
  tx: Tx,
  accountId: string,
  name: { baseName: string; loginName: string },
  actor: { id: string; loginName: string },
): Promise<void> {
  await tx.$executeRaw`
    UPDATE staff_accounts
       SET base_name = ${name.baseName}, login_name = ${name.loginName},
           last_saved_by = ${actor.id}::uuid, last_saved_by_name = ${actor.loginName}, last_saved_at = now()
     WHERE id = ${accountId}::uuid`;
}

/** 상태를 바꿉니다(A17, A18). 대상 계정 행 FOR UPDATE 뒤에 부릅니다(9절 규칙). */
export async function updateAccountStatus(
  tx: Tx,
  accountId: string,
  status: 'active' | 'suspended',
  actor: { id: string; loginName: string },
): Promise<void> {
  await tx.$executeRaw`
    UPDATE staff_accounts
       SET status = ${status}, last_saved_by = ${actor.id}::uuid, last_saved_by_name = ${actor.loginName},
           last_saved_at = now()
     WHERE id = ${accountId}::uuid`;
}

/** 역할을 바꿉니다(A19, A20). 대상 계정 행 FOR UPDATE 뒤에 부릅니다(9절 규칙). */
export async function updateAccountRole(
  tx: Tx,
  accountId: string,
  role: 'admin' | 'staff',
  actor: { id: string; loginName: string },
): Promise<void> {
  await tx.$executeRaw`
    UPDATE staff_accounts
       SET role = ${role}, last_saved_by = ${actor.id}::uuid, last_saved_by_name = ${actor.loginName},
           last_saved_at = now()
     WHERE id = ${accountId}::uuid`;
}

/** 관리자가 직원 비밀번호를 재설정합니다(A21). 필수 변경을 켜고, 저장 기록 열은 수행 관리자입니다. */
export async function resetPasswordByAdmin(
  tx: Tx,
  accountId: string,
  passwordHash: string,
  actor: { id: string; loginName: string },
): Promise<void> {
  await tx.$executeRaw`
    UPDATE staff_accounts
       SET password_hash = ${passwordHash}, must_change_password = true, password_changed_at = now(),
           last_saved_by = ${actor.id}::uuid, last_saved_by_name = ${actor.loginName}, last_saved_at = now()
     WHERE id = ${accountId}::uuid`;
}

/** 대상을 뺀 "업무에 들어갈 수 있는 관리자" 수(DB 02 1절의 정의). 최초 설정 행 락 뒤에 셉니다. */
export async function usableAdminsExcept(tx: Tx, accountId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM staff_accounts
     WHERE role = 'admin' AND status = 'active' AND recovery_email_verified_at IS NOT NULL
       AND NOT must_change_password AND id <> ${accountId}::uuid`;
  return rows[0]?.n ?? 0;
}

export interface StaffListRow {
  id: string;
  loginName: string;
  baseName: string;
  role: string;
  status: string;
  mustChangePassword: boolean;
  emailVerified: boolean;
  lockedUntil: Date | null;
}

/** 계정 목록(A14). 지금 걸린 로그인 잠금만 시각을 붙입니다. 직원 수가 많지 않아 나누지 않습니다. */
export async function listStaffAccounts(db: Db): Promise<StaffListRow[]> {
  return db.$queryRaw<StaffListRow[]>`
    SELECT a.id::text AS id, a.login_name AS "loginName", a.base_name AS "baseName", a.role, a.status,
           a.must_change_password AS "mustChangePassword",
           (a.recovery_email_verified_at IS NOT NULL) AS "emailVerified",
           CASE WHEN t.locked_until > now() THEN t.locked_until END AS "lockedUntil"
      FROM staff_accounts a
      LEFT JOIN login_throttles t ON t.name_key = a.login_name
     ORDER BY a.login_name`;
}
