// 관리자 비밀번호 찾기(계정·인증·관리자 API A11~A13). 로그인 전 요청이라 요청 번호를 붙이지 않습니다(02 5절).
// 근거: 02 5절, 인증·권한 설계 4절(이메일 복구는 잠금도 풂, 제안 R4), 9절, 10절(링크를 한 명령으로, 링크 발급 뒤
// 계정이 바뀌는 경우, 발송 상한, 응답 뒤 발송), 11절(그 계정 세션 전부 종료), 사람과 사건 데이터 5절, 5-2절.
import type { ClientInfo } from '../../lib/access-log.js';
import { hashToken } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import type { LaterMail } from '../../lib/mail.js';
import { formatKst } from '../../lib/save-info.js';
import { runTx } from '../../lib/tx.js';
import { isEmail, normalizeEmail, resetLinkMail } from './mail-messages.js';
import { loginNameKey } from './names.js';
import type { CompleteBodyType, InspectBodyType, ResetRequestBodyType } from './schemas.js';
import {
  clearLoginThrottle,
  findAccountByRecoveryEmail,
  findTokenState,
  insertMailSend,
  insertResetToken,
  lockAccountForNoKeyUpdate,
  lockResetTargetForNoKeyUpdate,
  recentMailSends,
  replaceLiveResetLinks,
  resetTokenUsable,
  revokeAccountSessions,
  updatePassword,
  useResetToken,
  type TokenState,
} from './repo.js';
import { chainedSendWait, logEndedSessions, logUpdate } from './self-service.js';
import { invalid, type AccountDeps } from './service.js';

/** 링크를 다시 보낼 수 있는 간격(2026-11-08 사용자 결정) */
const RESEND_INTERVAL_SEC = 60;

type LinkReason = 'expired' | 'used' | 'replaced' | 'not_usable';

/** 링크를 쓸 수 없는 이유. 쓸 수 있으면 undefined입니다(02 A12의 오류 이유). */
function linkProblem(state: TokenState | undefined): LinkReason | undefined {
  if (!state) return 'not_usable';
  if (state.used) return 'used';
  if (state.replaced) return 'replaced';
  if (state.expired) return 'expired';
  if (!state.accountUsable) return 'not_usable';
  return undefined;
}

function linkInvalid(reason: LinkReason): AppError {
  return new AppError('RESET_LINK_INVALID', { reason });
}

// ───────────────────────── A11 링크 받기 ─────────────────────────

/**
 * A11. 접속 주소별 상한만 바로 확인하고, 나머지는 응답 뒤에 합니다. 응답 시간으로 계정 유무를 알 수 없게 하기
 * 위해서입니다(10절, 별도 검토 B9). 주소가 없거나, 관리자가 아니거나, 중지됐거나, 상한을 넘어도 같은 답입니다.
 */
export function requestPasswordReset(
  deps: AccountDeps,
  body: ResetRequestBodyType,
  client: ClientInfo,
): void {
  const email = normalizeEmail(body.email);
  if (!isEmail(email)) throw invalid('email', 'format');
  const wait = deps.kit.linkIpLimit.take(client.ip);
  if (wait !== undefined) throw new AppError('RATE_LIMITED', { retryAfterSeconds: wait });
  deps.mail.later(() => issueResetLink(deps, email));
}

/**
 * 계정 행을 잠근 뒤 60초 간격과 연달아 5번 상한을 세고, 이전 링크를 무효로 하고 새 링크와 발송 기록을 넣습니다
 * (5-2절, 10절). 다시 보내기 전에는 링크가 아직 쓸 수 있는지 확인합니다(기술 설계 "다시 시도하는 방법").
 */
async function issueResetLink(deps: AccountDeps, email: string): Promise<LaterMail | undefined> {
  const target = await findAccountByRecoveryEmail(deps.prisma, email);
  if (!target) return undefined;
  const { token, hash } = deps.kit.newResetToken();
  const issued = await runTx(
    deps.prisma,
    async (tx) => {
      const now = await lockResetTargetForNoKeyUpdate(tx, target.id);
      if (!now || now.role !== 'admin' || now.status !== 'active') return false;
      const agos = await recentMailSends(tx, now.id, 'reset_link');
      if ((agos[0] ?? Infinity) < RESEND_INTERVAL_SEC || chainedSendWait(agos) > 0) return false;
      await replaceLiveResetLinks(tx, now.id);
      await insertResetToken(tx, now.id, hash);
      await insertMailSend(tx, now.id, 'reset_link');
      return true;
    },
    { log: deps.log },
  );
  if (!issued) return undefined;
  return {
    message: resetLinkMail(email, deps.kit.resetLink(token)),
    stillValid: () => resetTokenUsable(deps.prisma, hash),
  };
}

// ───────────────────────── A12 링크 확인 ─────────────────────────

/** A12. 쓸 수 있는 링크인지 읽기만 합니다. 사용 처리하지 않고 계정 이름도 보내지 않습니다. */
export async function inspectResetLink(
  deps: AccountDeps,
  body: InspectBodyType,
): Promise<{ usable: true; expiresAt: string }> {
  const state = await findTokenState(deps.prisma, hashToken(body.token));
  const problem = linkProblem(state);
  if (problem || !state) throw linkInvalid(problem ?? 'not_usable');
  return { usable: true, expiresAt: formatKst(state.expiresAt) };
}

// ───────────────────────── A13 새 비밀번호 정하기 ─────────────────────────

/**
 * A13. 한 명령으로 링크를 사용 처리하고(10절), 계정이 지금도 사용 중인 관리자인지 확인합니다. 아니면 되돌립니다.
 * 비밀번호를 바꾸고, 그 계정 세션을 모두 끝내고(email_recovery), 로그인 잠금을 풉니다. 자동 로그인하지 않습니다.
 *
 * 락 순서: 링크로 계정 번호를 먼저 읽고(잠그지 않음), 계정 행(FOR NO KEY UPDATE)을 잡은 뒤 링크 행을 고칩니다.
 * A11이 계정 행 → 링크 행 순서이므로 겹쳐도 교착이 없습니다(9절 락 순서, 작성자 판단).
 */
export async function completePasswordReset(
  deps: AccountDeps,
  body: CompleteBodyType,
  client: ClientInfo,
): Promise<void> {
  if (body.newPasswordConfirm !== body.newPassword) {
    throw invalid('newPasswordConfirm', 'confirm_mismatch');
  }
  const tokenHash = hashToken(body.token);
  const before = await findTokenState(deps.prisma, tokenHash);
  const problem = linkProblem(before);
  if (problem || !before) throw linkInvalid(problem ?? 'not_usable');
  const accountId = before.accountId;

  // 해시는 느리므로 트랜잭션 밖에서 만듭니다(트랜잭션 한도 5초).
  const newHash = await deps.passwords.hash(body.newPassword);
  await runTx(
    deps.prisma,
    async (tx) => {
      const account = await lockAccountForNoKeyUpdate(tx, accountId);
      if (!(await useResetToken(tx, tokenHash))) {
        throw linkInvalid(linkProblem(await findTokenState(tx, tokenHash)) ?? 'not_usable');
      }
      if (!account || account.role !== 'admin' || account.status !== 'active') {
        throw linkInvalid('not_usable');
      }
      await updatePassword(tx, account, newHash, account.mustChangePassword);
      const ended = await revokeAccountSessions(tx, account.id, 'email_recovery');
      await logEndedSessions(tx, client, account, ended, 'A13');
      await clearLoginThrottle(tx, loginNameKey(account.loginName));
      await logUpdate(tx, client, account, 'A13');
    },
    { log: deps.log },
  );
}
