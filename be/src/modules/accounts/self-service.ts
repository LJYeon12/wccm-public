// 본인 계정과 복구 이메일(계정·인증·관리자 API A6~A10).
// 근거: 02 4절, 인증·권한 설계 3절(업무 진입 전 단계, 비밀번호 다시 확인), 4절(실패 횟수 합산), 9절(계정 행 락),
// 10절(인증번호, 발송 상한, 완료 알림), 11절(세션 종료 범위), API 공통 규칙 3절(요청 번호와 기록에 남는 실패),
// 6절(A9 발송 실패), 15절(접속기록), 사람과 사건 데이터 5-5절(권한과 관계없는 변경은 접속기록에만).
import { writeAccessLog, type ClientInfo } from '../../lib/access-log.js';
import { AppError } from '../../lib/errors.js';
import { formatKst } from '../../lib/save-info.js';
import {
  markSaveFailed,
  runSave,
  type SaveOutcome,
  type SaveRequestInfo,
  type Tx,
} from '../../lib/tx.js';
import {
  emailChangedMail,
  isEmail,
  normalizeEmail,
  verificationCodeMail,
} from './mail-messages.js';
import { loginNameKey } from './names.js';
import {
  codeResendWait,
  countLoginAttempt,
  countVerifyAttempt,
  deleteVerification,
  deleteVerificationIfCode,
  emailUsedByOther,
  findOwnAccount,
  insertMailSend,
  lockAccountForNoKeyUpdate,
  lockLoginName,
  passwordVerifiedRecently,
  recentMailSends,
  replaceLiveResetLinks,
  resetLoginFailures,
  revokeAccountSessions,
  rollbackToSavepoint,
  savepoint,
  setRecoveryEmail,
  touchPasswordVerified,
  updatePassword,
  upsertVerification,
  verificationState,
  type OwnAccount,
} from './repo.js';
import {
  AccountSummary,
  CodeSentResponse,
  RecoveryEmailResponse,
  type ChangePasswordBodyType,
  type CodeRequestBodyType,
  type InitialPasswordBodyType,
  type VerifyCodeBodyType,
  type VerifyPasswordBodyType,
} from './schemas.js';
import {
  endSession,
  invalid,
  isUniqueViolation,
  MAX_FAILURES,
  summaryOf,
  type AccountDeps,
} from './service.js';

/** 요청을 보낸 본인(세션 검사 ①~③을 통과한 값) */
export interface Me {
  id: string;
  sessionId: string;
  loginName: string;
}

/** 번호당 확인 횟수(FS-09-08) */
const MAX_CODE_ATTEMPTS = 5;
const HOUR_SEC = 60 * 60;
/** 연달아 이 수만큼 보냈으면 멈춥니다(인증·권한 설계 10절 발송 상한). */
const MAX_CHAINED_SENDS = 5;

/** 다시 확인에서 잠금 단계에 이름. 트랜잭션을 되돌린 뒤 세션을 끝냅니다(3절, 2026-11-08 사용자 결정). */
class ReverifyLocked extends Error {
  override readonly name = 'ReverifyLocked';
}

/**
 * 현재 비밀번호 다시 확인(3절). 로그인 실패 횟수에 함께 셉니다(4절). 시도를 먼저 세고(B6) 그 명령은 따로
 * 커밋하므로, 이 요청의 트랜잭션이 취소돼도 횟수는 남습니다(2026-11-07 사용자 결정 T4).
 * 맞으면 실패 수를 0으로 돌립니다. 틀리면 PASSWORD_INCORRECT와 남은 횟수, 잠금 단계에 이르면 ReverifyLocked입니다.
 *
 * 저장 트랜잭션 안에서 부르면 그 연결을 쥔 채 다른 연결(deps.prisma)을 하나 더 씁니다. 시도 표 명령은 바로
 * 커밋되므로 교착은 없지만, 풀(10개)이 가득 찰 만큼 몰리면 연결 대기 2초를 넘겨 SERVER_BUSY가 날 수 있습니다
 * (검토 R7, 사무실 규모에서는 드묾). 동시성 시험 때 함께 봅니다.
 */
export async function checkCurrentPassword(
  deps: AccountDeps,
  account: { loginName: string; passwordHash: string },
  password: string,
): Promise<void> {
  const nameKey = loginNameKey(account.loginName);
  const count = await countLoginAttempt(deps.prisma, nameKey);
  if (count === undefined || count > MAX_FAILURES) throw new ReverifyLocked();
  if (await deps.passwords.verify(account.passwordHash, password)) {
    await resetLoginFailures(deps.prisma, nameKey);
    return;
  }
  if (count >= MAX_FAILURES) {
    await lockLoginName(deps.prisma, nameKey);
    throw new ReverifyLocked();
  }
  throw new AppError('PASSWORD_INCORRECT', { remainingAttempts: MAX_FAILURES - count });
}

/** 다시 확인이 잠금 단계에 이르면 이 세션을 끝내고 SESSION_ENDED(password_reverify_locked)로 답합니다(11절). */
export async function withReverify<T>(
  deps: AccountDeps,
  me: Me,
  client: ClientInfo,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (!(err instanceof ReverifyLocked)) throw err;
    await endSession(
      deps.prisma,
      deps.log,
      { sessionId: me.sessionId, accountId: me.id, loginName: me.loginName },
      'password_reverify_locked',
      client,
    );
    throw new AppError('SESSION_ENDED', { reason: 'password_reverify_locked' });
  }
}

/** 락 뒤에 계정 상태를 다시 봅니다(BR-DI-02). 그사이 중지됐으면 세션도 끝난 것입니다. */
function stillActive(row: OwnAccount | undefined): OwnAccount {
  if (!row || row.status !== 'active') {
    throw new AppError('SESSION_ENDED', { reason: 'account_suspended' });
  }
  return row;
}

function stillAdmin(row: OwnAccount | undefined): OwnAccount {
  const now = stillActive(row);
  if (now.role !== 'admin') throw new AppError('ADMIN_REQUIRED');
  return now;
}

/** 이 요청이 끝낸 다른 세션을 session_end로 남깁니다(API 15절 "강제 종료"). */
export async function logEndedSessions(
  tx: Tx,
  client: ClientInfo,
  account: { id: string; loginName: string },
  sessionIds: readonly string[],
  requestCode: string,
): Promise<void> {
  for (let i = 0; i < sessionIds.length; i += 1) {
    await writeAccessLog(tx, client, {
      accountId: account.id,
      accountName: account.loginName,
      action: 'session_end',
      requestCode,
      result: 'ok',
    });
  }
}

/** 권한과 관계없는 계정 변경은 접속기록의 update로 남깁니다(DB 02 5-5절, API 15절). */
export async function logUpdate(
  tx: Tx,
  client: ClientInfo,
  account: { id: string; loginName: string },
  requestCode: string,
): Promise<void> {
  await writeAccessLog(tx, client, {
    accountId: account.id,
    accountName: account.loginName,
    action: 'update',
    requestCode,
    result: 'ok',
  });
}

/**
 * 연달아 보낸 발송이 상한에 이르렀으면 멈춤이 풀릴 때까지 남은 초, 아니면 0입니다(10절).
 * "연달아"는 마지막 발송에서 1시간 안에 이어진 발송입니다. agos는 가까운 것부터 몇 초 전인지입니다.
 */
export function chainedSendWait(agos: readonly number[]): number {
  if (agos.length < MAX_CHAINED_SENDS) return 0;
  const latest = agos[0] ?? HOUR_SEC;
  if (latest >= HOUR_SEC) return 0;
  for (let i = 0; i < MAX_CHAINED_SENDS - 1; i += 1) {
    if ((agos[i + 1] ?? Infinity) - (agos[i] ?? 0) >= HOUR_SEC) return 0;
  }
  return Math.max(1, Math.ceil(HOUR_SEC - latest));
}

// ───────────────────────── A6 첫 비밀번호 변경 ─────────────────────────

/**
 * A6. 현재 비밀번호는 받지 않습니다(방금 로그인에서 확인함, 인증·권한 설계 R5). 새 값이 초기값과 같으면 거절하고,
 * 바꾸고 필수 변경을 끕니다. 세션은 그대로 둡니다. 이미 바꾼 뒤면 ACCOUNT_CHANGED와 지금 상태입니다.
 */
export async function changeInitialPassword(
  deps: AccountDeps,
  me: Me,
  info: SaveRequestInfo,
  body: InitialPasswordBodyType,
  client: ClientInfo,
): Promise<SaveOutcome> {
  if (body.newPasswordConfirm !== body.newPassword) {
    throw invalid('newPasswordConfirm', 'confirm_mismatch');
  }
  // 해시는 느리므로 트랜잭션 밖에서 만듭니다(트랜잭션 한도 5초).
  const newHash = await deps.passwords.hash(body.newPassword);
  return runSave(deps.prisma, info, async (tx) => {
    const now = stillActive(await lockAccountForNoKeyUpdate(tx, me.id));
    if (!now.mustChangePassword) {
      throw new AppError('ACCOUNT_CHANGED', { current: summaryOf(now) });
    }
    if (await deps.passwords.verify(now.passwordHash, body.newPassword)) {
      throw invalid('newPassword', 'same_as_initial');
    }
    await updatePassword(tx, now, newHash, false);
    await logUpdate(tx, client, now, 'A6');
    return {
      status: 200,
      body: summaryOf({ ...now, mustChangePassword: false }),
      schema: AccountSummary,
    };
  });
}

// ───────────────────────── A7 본인 비밀번호 변경 ─────────────────────────

/**
 * A7. 한 트랜잭션에서 비밀번호를 바꾸고, 이 세션을 뺀 나머지 세션을 끝내고(password_changed), 쓰지 않은 링크를
 * 무효로 하고, 이 세션의 비밀번호 확인 시각을 고칩니다(11절, FS-09-06).
 */
export async function changeOwnPassword(
  deps: AccountDeps,
  me: Me,
  info: SaveRequestInfo,
  body: ChangePasswordBodyType,
  client: ClientInfo,
): Promise<SaveOutcome> {
  if (body.newPasswordConfirm !== body.newPassword) {
    throw invalid('newPasswordConfirm', 'confirm_mismatch');
  }
  const newHash = await deps.passwords.hash(body.newPassword);
  return withReverify(deps, me, client, () =>
    runSave(deps.prisma, info, async (tx) => {
      const now = stillActive(await lockAccountForNoKeyUpdate(tx, me.id));
      await checkCurrentPassword(deps, now, body.currentPassword);
      if (body.newPassword === body.currentPassword) {
        throw invalid('newPassword', 'same_as_current');
      }
      await updatePassword(tx, now, newHash, now.mustChangePassword);
      const ended = await revokeAccountSessions(tx, now.id, 'password_changed', me.sessionId);
      await logEndedSessions(tx, client, now, ended, 'A7');
      await replaceLiveResetLinks(tx, now.id);
      await touchPasswordVerified(tx, me.sessionId);
      await logUpdate(tx, client, now, 'A7');
      return { status: 204 };
    }),
  );
}

// ───────────────────────── A8 비밀번호 다시 확인 ─────────────────────────

/** A8. 맞으면 세션의 비밀번호 확인 시각을 지금으로 고칩니다. 요청 번호를 붙이지 않습니다. */
export async function reverifyPassword(
  deps: AccountDeps,
  me: Me,
  body: VerifyPasswordBodyType,
  client: ClientInfo,
): Promise<void> {
  await withReverify(deps, me, client, async () => {
    const now = stillAdmin(await findOwnAccount(deps.prisma, me.id));
    await checkCurrentPassword(deps, now, body.password);
    await touchPasswordVerified(deps.prisma, me.sessionId);
  });
}

// ───────────────────────── A9 인증번호 받기 ─────────────────────────

/**
 * A9. 계정 행을 잠그고 본인 확인, 주소 중복, 60초 간격, 연달아 5번 상한을 본 뒤 새 번호를 넣고 발송 기록을
 * 남깁니다. 메일은 커밋 뒤에 보냅니다(K3). 발송이 실패하면 방금 넣은 인증 행을 지우고(60초 간격을 돌려줌)
 * 요청 기록의 결과를 MAIL_SEND_FAILED로 바꿉니다. 발송 기록은 남겨 상한에 셉니다(02 A9, T5).
 */
export async function sendVerificationCode(
  deps: AccountDeps,
  me: Me,
  info: SaveRequestInfo,
  body: CodeRequestBodyType,
  client: ClientInfo,
): Promise<SaveOutcome> {
  const email = normalizeEmail(body.email);
  if (!isEmail(email)) throw invalid('email', 'format');
  // 접속 주소별 상한은 실제 발송 횟수입니다(10절). 여기서는 보기만 하고 커밋 뒤 보낼 때 셉니다(검토 R5).
  const ipWait = deps.kit.codeIpLimit.wait(client.ip);
  if (ipWait !== undefined) throw new AppError('RATE_LIMITED', { retryAfterSeconds: ipWait });

  const code = deps.kit.newCode();
  const codeHash = deps.kit.codeHash(me.id, code);
  const outcome = await withReverify(deps, me, client, () =>
    runSave(deps.prisma, info, async (tx) => {
      const now = stillAdmin(await lockAccountForNoKeyUpdate(tx, me.id));
      // 주소 변경은 언제나, 첫 등록은 로그인 5분이 지났으면 현재 비밀번호가 필요합니다(FS-09-08).
      if (body.currentPassword !== undefined) {
        await checkCurrentPassword(deps, now, body.currentPassword);
        // 확인에 성공하면 뒤에서 거절돼도 확인 시각을 남깁니다(3절). 그래서 이 트랜잭션 밖에서 고칩니다(검토 R6).
        await touchPasswordVerified(deps.prisma, me.sessionId);
      } else if (now.emailVerified || !(await passwordVerifiedRecently(tx, me.sessionId))) {
        throw new AppError('PASSWORD_REVERIFY_REQUIRED');
      }
      if (await emailUsedByOther(tx, email, now.id)) throw new AppError('EMAIL_IN_USE');
      const resendWait = await codeResendWait(tx, now.id);
      if (resendWait > 0) throw new AppError('RATE_LIMITED', { retryAfterSeconds: resendWait });
      const chainWait = chainedSendWait(await recentMailSends(tx, now.id, 'verification_code'));
      if (chainWait > 0) throw new AppError('RATE_LIMITED', { retryAfterSeconds: chainWait });

      const sent = await upsertVerification(tx, { accountId: now.id, email, codeHash });
      await insertMailSend(tx, now.id, 'verification_code');
      return {
        status: 200,
        body: {
          expiresAt: formatKst(sent.expiresAt),
          resendAvailableAt: formatKst(new Date(sent.sentAt.getTime() + 60_000)),
        },
        schema: CodeSentResponse,
      };
    }),
  );
  // 같은 번호로 다시 보낸 요청은 처음 결과만 돌려주고 메일을 다시 보내지 않습니다.
  if (outcome.replayed) return outcome;
  deps.kit.codeIpLimit.record(client.ip);
  try {
    await deps.mail.sendNow(verificationCodeMail(email, code));
  } catch {
    const failure = new AppError('MAIL_SEND_FAILED');
    try {
      await markSaveFailed(deps.prisma, info, failure, (tx) =>
        deleteVerificationIfCode(tx, me.id, codeHash),
      );
    } catch (err) {
      // 기록을 고치지 못해도 발송 실패는 사실이므로 MAIL_SEND_FAILED로 답합니다(BR-ER-03, 검토 R1).
      // 남는 위험: 요청 기록은 성공으로 남아 결과 확인이 done이고, 60초 간격도 남습니다.
      const e = err as { name?: unknown; code?: unknown };
      deps.log.error(
        {
          type: typeof e.name === 'string' ? e.name : 'Error',
          ...(typeof e.code === 'string' ? { errorCode: e.code } : {}),
        },
        '메일 실패 기록 실패',
      );
    }
    throw failure;
  }
  return outcome;
}

// ───────────────────────── A10 인증 ─────────────────────────

/**
 * A10. 한 명령으로 횟수와 만료를 확인하고 횟수를 올립니다(10절). 틀리면 CODE_INCORRECT를 커밋한 뒤 답합니다
 * (API 3절의 예외). 맞으면 주소와 첫 인증 시각을 고치고 인증 행을 지웁니다. 주소 중복 위반은 저장점으로 따로 받아
 * EMAIL_IN_USE로 답하고 기존 주소를 유지합니다(B10). 주소를 바꾼 경우 쓰지 않은 링크를 무효로 하고, 커밋 뒤
 * 예전 주소로 알림을 보냅니다. 알림이 실패해도 변경은 되돌리지 않습니다.
 *
 * 락 순서: 계정 행(FOR NO KEY UPDATE)을 인증 행보다 먼저 잡습니다. A9가 계정 행 → 인증 행 순서이므로 같은 계정의
 * A9와 겹쳐도 교착이 없습니다(9절 락 순서, 작성자 판단: 02 A10 처리 칸은 계정 행 락을 번호 확인 뒤에 적음).
 */
export async function verifyRecoveryEmail(
  deps: AccountDeps,
  me: Me,
  info: SaveRequestInfo,
  body: VerifyCodeBodyType,
  client: ClientInfo,
): Promise<SaveOutcome> {
  let notice: { oldEmail: string; newEmail: string } | undefined;
  const outcome = await runSave(deps.prisma, info, async (tx) => {
    notice = undefined;
    const now = stillAdmin(await lockAccountForNoKeyUpdate(tx, me.id));
    const attempt = await countVerifyAttempt(tx, now.id);
    if (!attempt) {
      const state = await verificationState(tx, now.id);
      if (state === 'none') throw new AppError('NO_PENDING_CODE');
      throw new AppError(state === 'expired' ? 'CODE_EXPIRED' : 'CODE_ATTEMPTS_EXCEEDED');
    }
    if (!deps.kit.codeMatches(attempt.codeHash, now.id, body.code)) {
      return {
        failure: new AppError('CODE_INCORRECT', {
          remainingAttempts: Math.max(0, MAX_CODE_ATTEMPTS - attempt.attemptCount),
        }),
      };
    }
    await savepoint(tx, 'email_change');
    try {
      await setRecoveryEmail(tx, now, attempt.email);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      await rollbackToSavepoint(tx, 'email_change');
      return { failure: new AppError('EMAIL_IN_USE') };
    }
    await deleteVerification(tx, now.id);
    if (now.recoveryEmail !== null && now.recoveryEmail !== attempt.email) {
      await replaceLiveResetLinks(tx, now.id);
      await insertMailSend(tx, now.id, 'email_changed_notice');
      notice = { oldEmail: now.recoveryEmail, newEmail: attempt.email };
    }
    await logUpdate(tx, client, now, 'A10');
    return {
      status: 200,
      body: { ...summaryOf({ ...now, emailVerified: true }), recoveryEmail: attempt.email },
      schema: RecoveryEmailResponse,
    };
  });
  const sendNotice = notice;
  if (sendNotice && !outcome.replayed) {
    deps.mail.later(() =>
      Promise.resolve({ message: emailChangedMail(sendNotice.oldEmail, sendNotice.newEmail) }),
    );
  }
  return outcome;
}
