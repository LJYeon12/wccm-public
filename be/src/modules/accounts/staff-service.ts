// 직원 계정 관리(계정·인증·관리자 API A14~A22, S-50).
// 근거: 02 2절(expected 비교와 ACCOUNT_CHANGED), 6절, 인증·권한 설계 2절(동명이인 번호), 3절(비밀번호 다시 확인),
// 4절(잠금 풀기), 5절(자기 계정 대상 행동), 6절(검사 단계 ⑤), 9절(락 순서, 계정 행의 락 종류, 마지막 관리자 지키기,
// 동명이인 번호 동시 생성), 11절(세션 종료 범위), API 공통 규칙 3절, 8절(검사 순서), 15절(접속기록),
// 사람과 사건 데이터 1절, 5-1절, 5-5절(권한 변경 기록), BR-DI-01, 02, 07, 09, 10, 22.
//
// 락 순서(BR-DI-07): 요청 번호 기록 → 최초 설정 행 → 이름 권고 락 → 계정 행(계정 번호 순서).
// 모든 처리는 내 계정 행을 함께 잠그고 내가 지금도 사용 중인 관리자인지 다시 확인합니다(⑤, U-h).
import { writeAccessLog, type ClientInfo } from '../../lib/access-log.js';
import { prismaConstraint } from '../../lib/db-errors.js';
import { AppError } from '../../lib/errors.js';
import { formatKst } from '../../lib/save-info.js';
import { runSave, type SaveOutcome, type SaveRequestInfo, type Tx } from '../../lib/tx.js';
import { loginNameKey, normalizeBaseName, pickLoginName } from './names.js';
import {
  ACCOUNT_LOCKS,
  clearLoginThrottle,
  findAccountRole,
  insertPermissionChange,
  insertStaff,
  listStaffAccounts,
  lockAccount,
  lockBaseName,
  lockInstallationForUpdate,
  namesLike,
  replaceLiveResetLinks,
  resetPasswordByAdmin,
  revokeAccountSessions,
  touchPasswordVerified,
  updateAccountRole,
  updateAccountStatus,
  updateStaffName,
  usableAdminsExcept,
  type AccountLock,
  type StaffRow,
} from './repo.js';
import {
  AccountSummary,
  type AdminActionBodyType,
  type CreateStaffBodyType,
  type ExpectedAccountType,
  type ExpectedOnlyBodyType,
  type RenameStaffBodyType,
  type StaffListResponseBody,
  type StaffPasswordResetBodyType,
} from './schemas.js';
import {
  checkCurrentPassword,
  logEndedSessions,
  logUpdate,
  withReverify,
  type Me,
} from './self-service.js';
import { invalid, summaryOf, type AccountDeps } from './service.js';

/** 로그인 이름 중복 금지 제약(DB 02 1절). 걸리면 트랜잭션을 처음부터 한 번 더 합니다(9절, BR-DI-22). */
const LOGIN_NAME_KEY = 'staff_accounts_login_name_key';
/** 기본 이름 길이(DB 02 1절: 앞뒤 공백 정리 후 1~50자). 검사 제약과 같게 글자(코드 포인트)로 셉니다. */
const MAX_NAME_CHARS = 50;

/** 직원이 처리를 부를 때 함께 넘기는 값 */
export interface StaffCall {
  deps: AccountDeps;
  me: Me;
  client: ClientInfo;
}

/** 직원 계정을 중지하던 중 대상이 관리자가 되어 최초 설정 행부터 다시 해야 함(9절 마지막 관리자 지키기) */
class RestartWithInstallLock extends Error {
  override readonly name = 'RestartWithInstallLock';
}

function nameOf(raw: string): { baseName: string; key: string } {
  const baseName = normalizeBaseName(raw);
  const chars = [...baseName].length;
  if (chars === 0 || chars > MAX_NAME_CHARS) throw invalid('name', 'name_length');
  return { baseName, key: loginNameKey(baseName) };
}

function isLoginNameConflict(err: unknown): boolean {
  return prismaConstraint(err)?.constraint === LOGIN_NAME_KEY;
}

/**
 * 로그인 이름 중복 제약에 걸리면 트랜잭션을 처음부터 한 번 더 합니다(02 A15, A16, 9절). 기본 이름이 다른데 결과가
 * 같아지는 경우는 권고 락으로 막지 못하기 때문입니다. 두 번째도 걸리면 SERVER_BUSY로 답합니다(2026-11-14 사용자 결정 R7).
 */
async function withNameRetry(
  deps: AccountDeps,
  run: () => Promise<SaveOutcome>,
): Promise<SaveOutcome> {
  try {
    return await run();
  } catch (err) {
    if (!isLoginNameConflict(err)) throw err;
  }
  try {
    return await run();
  } catch (err) {
    if (!isLoginNameConflict(err)) throw err;
    deps.log.warn({ errorCode: 'LOGIN_NAME_CONFLICT' }, '로그인 이름이 두 번 겹침');
    throw new AppError('SERVER_BUSY');
  }
}

/** 락 뒤에 내 계정이 지금도 사용 중인지 다시 확인합니다(⑤, BR-DI-02). */
function activeAccount(row: StaffRow | undefined): StaffRow {
  if (!row || row.status !== 'active') {
    throw new AppError('SESSION_ENDED', { reason: 'account_suspended' });
  }
  return row;
}

function activeAdmin(row: StaffRow | undefined): StaffRow {
  row = activeAccount(row);
  if (row.role !== 'admin') throw new AppError('ADMIN_REQUIRED');
  return row;
}

export async function lockActiveAccountForKeyShare(tx: Tx, accountId: string): Promise<StaffRow> {
  return activeAccount(await lockAccount(tx, accountId, 'FOR KEY SHARE'));
}

export async function lockActiveAdminForKeyShare(tx: Tx, accountId: string): Promise<StaffRow> {
  return activeAdmin(await lockAccount(tx, accountId, 'FOR KEY SHARE'));
}

function stronger(a: AccountLock, b: AccountLock): AccountLock {
  return ACCOUNT_LOCKS.indexOf(a) >= ACCOUNT_LOCKS.indexOf(b) ? a : b;
}

/**
 * 내 계정 행과 대상 계정 행을 계정 번호 순서로 잠급니다(9절, BR-DI-07). 내 계정은 FOR KEY SHARE입니다(BR-DI-09).
 * 대상이 나이면 두 락 중 강한 것으로 한 번만 잡습니다. 내가 사용 중인 관리자인지 확인한 뒤 대상을 돌려줍니다.
 */
async function lockMeAndTarget(
  tx: Tx,
  meId: string,
  targetId: string,
  targetMode: AccountLock,
): Promise<{ me: StaffRow; target: StaffRow | undefined }> {
  if (meId === targetId) {
    const row = activeAdmin(await lockAccount(tx, meId, stronger(targetMode, 'FOR KEY SHARE')));
    return { me: row, target: row };
  }
  let me: StaffRow | undefined;
  let target: StaffRow | undefined;
  if (meId < targetId) {
    me = await lockAccount(tx, meId, 'FOR KEY SHARE');
    target = await lockAccount(tx, targetId, targetMode);
  } else {
    target = await lockAccount(tx, targetId, targetMode);
    me = await lockAccount(tx, meId, 'FOR KEY SHARE');
  }
  return { me: activeAdmin(me), target };
}

function existing(target: StaffRow | undefined): StaffRow {
  if (!target) throw new AppError('TARGET_DELETED', { target: 'account' });
  return target;
}

/** 화면이 본 상태와 지금 상태를 비교합니다. 다르면 ACCOUNT_CHANGED와 지금 상태입니다(02 2절). */
function sameAsExpected(target: StaffRow, expected: ExpectedAccountType): void {
  if (
    target.baseName !== expected.baseName ||
    target.role !== expected.role ||
    target.status !== expected.status
  ) {
    throw new AppError('ACCOUNT_CHANGED', { current: summaryOf(target) });
  }
}

/** 화면 코드의 잘못(이미 그 상태인 대상에 보냄)은 VALIDATION_FAILED(target_state)입니다(02 A19, T10). */
function targetState(field: 'expected.role' | 'expected.status'): AppError {
  return invalid(field, 'target_state');
}

/** 수행 관리자의 현재 비밀번호를 확인합니다. 맞으면 뒤에서 거절돼도 확인 시각을 남깁니다(3절, 8.2.2 검토 R6). */
async function verifyActor(call: StaffCall, me: StaffRow, password: string): Promise<void> {
  await checkCurrentPassword(call.deps, me, password);
  await touchPasswordVerified(call.deps.prisma, call.me.sessionId);
}

async function recordPermission(
  tx: Tx,
  call: StaffCall,
  actor: StaffRow,
  target: { id: string; loginName: string },
  change: string,
  requestCode: string,
): Promise<void> {
  await insertPermissionChange(tx, {
    actorId: actor.id,
    actorName: actor.loginName,
    targetId: target.id,
    targetName: target.loginName,
    change,
    requestCode,
    clientIp: call.client.ip,
  });
}

// ───────────────────────── A14 계정 목록 ─────────────────────────

/** A14. 다른 관리자의 복구 주소와 비밀번호 관련 값은 보내지 않습니다(02 A14). 읽기 요청이라 락을 잡지 않습니다. */
export async function listStaff(deps: AccountDeps, meId: string): Promise<StaffListResponseBody> {
  const rows = await listStaffAccounts(deps.prisma);
  return {
    items: rows.map((r) => ({
      ...summaryOf(r),
      loginLockedUntil: r.lockedUntil ? formatKst(r.lockedUntil) : null,
      emailVerified: r.emailVerified,
      isSelf: r.id === meId,
    })),
  };
}

// ───────────────────────── A15 계정 만들기 ─────────────────────────

/**
 * A15. 락 순서: 이름 권고 락 → 내 계정 행 FOR KEY SHARE. 쓰인 로그인 이름을 읽고 번호를 고릅니다(2절).
 * 필수 변경을 켠 직원으로 만들고 권한 변경 기록(account_created)과 접속기록(create)을 남깁니다(5-5절, API 15절).
 */
export async function createStaff(
  call: StaffCall,
  info: SaveRequestInfo,
  body: CreateStaffBodyType,
): Promise<SaveOutcome> {
  const { baseName, key } = nameOf(body.name);
  if (body.initialPasswordConfirm !== body.initialPassword) {
    throw invalid('initialPasswordConfirm', 'confirm_mismatch');
  }
  // 해시는 느리므로 트랜잭션 밖에서 만듭니다(트랜잭션 한도 5초).
  const passwordHash = await call.deps.passwords.hash(body.initialPassword);
  const id = body.id.toLowerCase();
  return withNameRetry(call.deps, () =>
    runSave(call.deps.prisma, info, async (tx) => {
      await lockBaseName(tx, key);
      const me = await lockActiveAdminForKeyShare(tx, call.me.id);
      const loginName = pickLoginName(key, await namesLike(tx, key));
      await insertStaff(tx, { id, baseName, loginName, passwordHash }, me);
      await recordPermission(tx, call, me, { id, loginName }, 'account_created', 'A15');
      await writeAccessLog(tx, call.client, {
        accountId: me.id,
        accountName: me.loginName,
        action: 'create',
        requestCode: 'A15',
        result: 'ok',
      });
      return {
        status: 201,
        body: summaryOf({
          id,
          loginName,
          baseName,
          role: 'staff',
          status: 'active',
          mustChangePassword: true,
          emailVerified: false,
        }),
        schema: AccountSummary,
        targetId: id,
      };
    }),
  );
}

// ───────────────────────── A16 이름 변경 ─────────────────────────

/**
 * A16. 락 순서: 새 기본 이름의 권고 락 → 내 계정 행 FOR KEY SHARE와 대상 계정 행 FOR NO KEY UPDATE(계정 번호 순서).
 * 새 로그인 이름을 정하고 바꿉니다. 과거 저장자 이름과 문서는 그대로입니다(FS-09-04). 같은 기본 이름이면 로그인
 * 이름을 그대로 둡니다(2026-11-14 사용자 결정 R7: 번호가 바뀌지 않게).
 */
export async function renameStaff(
  call: StaffCall,
  info: SaveRequestInfo,
  targetId: string,
  body: RenameStaffBodyType,
): Promise<SaveOutcome> {
  const { baseName, key } = nameOf(body.name);
  return withNameRetry(call.deps, () =>
    runSave(call.deps.prisma, info, async (tx) => {
      await lockBaseName(tx, key);
      const locked = await lockMeAndTarget(tx, call.me.id, targetId, 'FOR NO KEY UPDATE');
      const target = existing(locked.target);
      sameAsExpected(target, body.expected);
      let loginName = target.loginName;
      if (baseName !== target.baseName) {
        loginName = pickLoginName(key, await namesLike(tx, key, target.id));
        await updateStaffName(tx, target.id, { baseName, loginName }, locked.me);
      }
      await logUpdate(tx, call.client, locked.me, 'A16');
      return {
        status: 200,
        body: summaryOf({ ...target, baseName, loginName }),
        schema: AccountSummary,
      };
    }),
  );
}

// ───────────────────────── A17 사용 중지, A18 다시 사용 ─────────────────────────

/**
 * A17. 9절 "마지막 관리자 지키기" 순서. 대상이 관리자이면 최초 설정 행 FOR UPDATE를 먼저 잡고, 대상을 뺀 업무에
 * 들어갈 수 있는 관리자 수를 셉니다. 대상 계정 행은 FOR UPDATE입니다. 한 트랜잭션에서 상태를 바꾸고, 그 계정 세션을
 * 모두 끝내고(account_suspended), 쓰지 않은 링크를 무효로 합니다. 직원 계정을 중지하던 중 대상이 관리자로 바뀌어
 * 있으면 트랜잭션을 처음부터 다시 합니다. 담당 사건은 바꾸지 않습니다(FS-09-03).
 */
export async function suspendStaff(
  call: StaffCall,
  info: SaveRequestInfo,
  targetId: string,
  body: ExpectedOnlyBodyType,
): Promise<SaveOutcome> {
  if (targetId === call.me.id) throw new AppError('SELF_ACTION_FORBIDDEN');
  if (body.expected.status === 'suspended') throw targetState('expected.status');
  // 최초 설정 행을 잡을지는 잠그지 않고 읽은 역할로 정하고, 락 뒤에 다시 봅니다.
  let withInstall = (await findAccountRole(call.deps.prisma, targetId)) === 'admin';
  for (;;) {
    try {
      return await runSave(call.deps.prisma, info, (tx) =>
        suspendWork(tx, call, targetId, body.expected, withInstall),
      );
    } catch (err) {
      if (!(err instanceof RestartWithInstallLock) || withInstall) throw err;
      withInstall = true;
    }
  }
}

async function suspendWork(
  tx: Tx,
  call: StaffCall,
  targetId: string,
  expected: ExpectedAccountType,
  withInstall: boolean,
) {
  if (withInstall) await lockInstallationForUpdate(tx);
  const locked = await lockMeAndTarget(tx, call.me.id, targetId, 'FOR UPDATE');
  const target = existing(locked.target);
  if (target.role === 'admin' && !withInstall) throw new RestartWithInstallLock();
  sameAsExpected(target, expected);
  if (target.role === 'admin' && (await usableAdminsExcept(tx, target.id)) === 0) {
    throw new AppError('LAST_ADMIN');
  }
  await updateAccountStatus(tx, target.id, 'suspended', locked.me);
  const ended = await revokeAccountSessions(tx, target.id, 'account_suspended');
  await logEndedSessions(tx, call.client, target, ended, 'A17');
  await replaceLiveResetLinks(tx, target.id);
  await recordPermission(tx, call, locked.me, target, 'suspended', 'A17');
  await logUpdate(tx, call.client, locked.me, 'A17');
  return {
    status: 200,
    body: summaryOf({ ...target, status: 'suspended' }),
    schema: AccountSummary,
  };
}

/** A18. 대상 계정 행 FOR UPDATE. 상태만 바꿉니다. 끝난 세션은 되살리지 않습니다(FS-09-03). */
export async function resumeStaff(
  call: StaffCall,
  info: SaveRequestInfo,
  targetId: string,
  body: ExpectedOnlyBodyType,
): Promise<SaveOutcome> {
  if (body.expected.status === 'active') throw targetState('expected.status');
  return runSave(call.deps.prisma, info, async (tx) => {
    const locked = await lockMeAndTarget(tx, call.me.id, targetId, 'FOR UPDATE');
    const target = existing(locked.target);
    sameAsExpected(target, body.expected);
    await updateAccountStatus(tx, target.id, 'active', locked.me);
    await recordPermission(tx, call, locked.me, target, 'resumed', 'A18');
    await logUpdate(tx, call.client, locked.me, 'A18');
    return {
      status: 200,
      body: summaryOf({ ...target, status: 'active' }),
      schema: AccountSummary,
    };
  });
}

// ───────────────────────── A19 권한 주기, A20 권한 해제 ─────────────────────────

/**
 * A19. 대상 계정 행 FOR UPDATE. 수행 관리자의 비밀번호를 다시 받습니다(5절). 대상이 사용 중인 직원인지 확인하고
 * 역할을 바꿉니다. 인증한 주소가 이미 있으면 다시 등록하지 않습니다(FS-09-05). 관리자 수가 늘어나는 일이라
 * 최초 설정 행은 잡지 않습니다(9절).
 */
export async function grantAdmin(
  call: StaffCall,
  info: SaveRequestInfo,
  targetId: string,
  body: AdminActionBodyType,
): Promise<SaveOutcome> {
  if (body.expected.role === 'admin') throw targetState('expected.role');
  if (body.expected.status === 'suspended') throw targetState('expected.status');
  return withReverify(call.deps, call.me, call.client, () =>
    runSave(call.deps.prisma, info, async (tx) => {
      const locked = await lockMeAndTarget(tx, call.me.id, targetId, 'FOR UPDATE');
      await verifyActor(call, locked.me, body.currentPassword);
      const target = existing(locked.target);
      sameAsExpected(target, body.expected);
      await updateAccountRole(tx, target.id, 'admin', locked.me);
      await recordPermission(tx, call, locked.me, target, 'role_granted_admin', 'A19');
      await logUpdate(tx, call.client, locked.me, 'A19');
      return {
        status: 200,
        body: summaryOf({ ...target, role: 'admin' }),
        schema: AccountSummary,
      };
    }),
  );
}

/**
 * A20. 최초 설정 행 FOR UPDATE → 계정 행(대상은 FOR UPDATE). 대상을 뺀 관리자 수를 셉니다. 역할만 직원으로 바꾸고
 * 쓰지 않은 링크를 무효로 합니다. 세션, 담당 사건, 사용 상태는 바꾸지 않습니다(FS-09-05).
 */
export async function revokeAdmin(
  call: StaffCall,
  info: SaveRequestInfo,
  targetId: string,
  body: AdminActionBodyType,
): Promise<SaveOutcome> {
  if (targetId === call.me.id) throw new AppError('SELF_ACTION_FORBIDDEN');
  if (body.expected.role === 'staff') throw targetState('expected.role');
  return withReverify(call.deps, call.me, call.client, () =>
    runSave(call.deps.prisma, info, async (tx) => {
      await lockInstallationForUpdate(tx);
      const locked = await lockMeAndTarget(tx, call.me.id, targetId, 'FOR UPDATE');
      await verifyActor(call, locked.me, body.currentPassword);
      const target = existing(locked.target);
      sameAsExpected(target, body.expected);
      if ((await usableAdminsExcept(tx, target.id)) === 0) throw new AppError('LAST_ADMIN');
      await updateAccountRole(tx, target.id, 'staff', locked.me);
      await replaceLiveResetLinks(tx, target.id);
      await recordPermission(tx, call, locked.me, target, 'role_revoked_admin', 'A20');
      await logUpdate(tx, call.client, locked.me, 'A20');
      return {
        status: 200,
        body: summaryOf({ ...target, role: 'staff' }),
        schema: AccountSummary,
      };
    }),
  );
}

// ───────────────────────── A21 직원 비밀번호 재설정 ─────────────────────────

/**
 * A21. 대상 계정 행 FOR NO KEY UPDATE. 대상이 직원인지 확인합니다(관리자와 자기 계정은 대상이 아님, FS-09-07).
 * 한 트랜잭션에서 비밀번호를 바꾸고, 필수 변경을 켜고, 그 계정 세션을 모두 끝내고(password_reset), 로그인 잠금을
 * 풉니다(4절). 중지 계정도 재설정할 수 있지만 그것만으로는 로그인할 수 없습니다.
 */
export async function resetStaffPassword(
  call: StaffCall,
  info: SaveRequestInfo,
  targetId: string,
  body: StaffPasswordResetBodyType,
): Promise<SaveOutcome> {
  if (body.newPasswordConfirm !== body.newPassword) {
    throw invalid('newPasswordConfirm', 'confirm_mismatch');
  }
  const passwordHash = await call.deps.passwords.hash(body.newPassword);
  return withReverify(call.deps, call.me, call.client, () =>
    runSave(call.deps.prisma, info, async (tx) => {
      const locked = await lockMeAndTarget(tx, call.me.id, targetId, 'FOR NO KEY UPDATE');
      await verifyActor(call, locked.me, body.currentPassword);
      const target = existing(locked.target);
      sameAsExpected(target, body.expected);
      if (target.role !== 'staff') throw new AppError('TARGET_NOT_STAFF');
      await resetPasswordByAdmin(tx, target.id, passwordHash, locked.me);
      const ended = await revokeAccountSessions(tx, target.id, 'password_reset');
      await logEndedSessions(tx, call.client, target, ended, 'A21');
      await clearLoginThrottle(tx, loginNameKey(target.loginName));
      await recordPermission(tx, call, locked.me, target, 'password_reset_by_admin', 'A21');
      await logUpdate(tx, call.client, locked.me, 'A21');
      return { status: 204 };
    }),
  );
}

// ───────────────────────── A22 로그인 잠금 풀기 ─────────────────────────

/**
 * A22. 대상의 지금 로그인 이름으로 로그인 시도 기록 행의 실패 수와 대기 단계를 0으로 돌립니다. 행이 없으면 아무것도
 * 하지 않고 성공입니다. 비밀번호 다시 확인을 받지 않습니다(4절). 대상 계정 행을 FOR SHARE로 잡아 그사이 이름이
 * 바뀌지 않게 합니다(2026-11-14 사용자 결정 R7, 02 A22).
 */
export async function unlockLogin(
  call: StaffCall,
  info: SaveRequestInfo,
  targetId: string,
): Promise<SaveOutcome> {
  return runSave(call.deps.prisma, info, async (tx) => {
    const locked = await lockMeAndTarget(tx, call.me.id, targetId, 'FOR SHARE');
    const target = existing(locked.target);
    await clearLoginThrottle(tx, loginNameKey(target.loginName));
    await logUpdate(tx, call.client, locked.me, 'A22');
    return { status: 204 };
  });
}
