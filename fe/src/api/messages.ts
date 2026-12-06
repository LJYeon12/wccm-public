// FR-SV-11: 서버 message는 표시하지 않습니다. F04와 API 공통 규칙의 코드로 문구를 고릅니다.
const messages: Readonly<Record<string, string>> = {
  ACCOUNT_CHANGED:
    '다른 관리자가 이 계정을 먼저 바꿨습니다. 처리하지 않았습니다. 목록에서 현재 상태를 확인하세요.',
  TARGET_NOT_STAFF: '직원 계정만 비밀번호를 재설정할 수 있습니다. 목록에서 현재 상태를 확인하세요.',
  LAST_ADMIN:
    '다른 관리자가 먼저 관리자 계정을 바꿔, 처리하면 사용 가능한 관리자가 남지 않습니다. 처리하지 않았습니다. 목록을 다시 확인하세요.',
  SELF_ACTION_FORBIDDEN:
    '내 계정은 내가 중지하거나 권한을 해제할 수 없습니다. 다른 관리자에게 요청하세요.',
  SERVER_BUSY: '잠시 뒤 다시 저장하세요.',
  SERVER_ERROR: '처리하지 못했습니다. 입력은 그대로 있습니다. 잠시 뒤 다시 시도하세요.',
  REQUEST_CLOSED: '저장되지 않았습니다. 다시 저장하세요.',
  REQUEST_ID_REUSED: '저장하지 못했습니다. 다시 저장하세요.',
  NOT_DONE: '저장되지 않았습니다. 입력을 확인한 뒤 다시 저장하세요.',
  VERSION_CONFLICT: '다른 사람이 먼저 저장했습니다. 최신 내용과 내 입력을 확인하세요.',
  VALIDATION_FAILED: '입력한 내용을 확인하세요.',
  DUPLICATE_VALUE: '이미 사용 중인 값입니다. 입력한 내용을 확인하세요.',
  CODE_INCORRECT: '인증번호가 맞지 않습니다. 다시 확인하세요.',
  PASSWORD_INCORRECT: '비밀번호가 맞지 않습니다. 다시 확인하세요.',
  TARGET_DELETED: '삭제된 자료입니다.',
  JOB_ENDED: '문서 작업이 끝났습니다.',
  NOT_CASE_OWNER: '현재 담당자가 아니므로 수정할 수 없습니다.',
  CASE_COMPLETED: '완료된 사건이므로 수정할 수 없습니다.',
  MAIL_SEND_FAILED: '메일을 보내지 못했습니다. 다시 요청하세요.',
  UNKNOWN_RESULT: '아직 확인하지 못했습니다. 다시 저장하지 말고 잠시 뒤 다시 확인하세요',
  SESSION_ENDED: '로그인이 끝났습니다. 저장하지 않은 내용은 남지 않습니다. 다시 로그인하세요.',
  ADMIN_REQUIRED: '관리자 권한이 해제되었습니다.',
  SETUP_REQUIRED: '업무를 계속하려면 계정 설정을 마쳐 주세요.',
  APP_UPDATE_REQUIRED: '새 버전의 앱이 필요합니다.',
  RECOVERY_IN_PROGRESS: '복구 점검 중입니다.',
  LOGIN_FAILED:
    '이름 또는 비밀번호가 맞지 않습니다. 동명이인은 이름 뒤 번호까지 입력했는지 확인하세요.',
  ACCOUNT_SUSPENDED: '사용이 중지된 계정입니다. 관리자에게 문의하세요.',
  RATE_LIMITED: '요청이 많아 잠시 처리할 수 없습니다. 잠시 뒤 다시 시도하세요.',
  ALREADY_INSTALLED:
    '이미 최초 관리자가 설정되었습니다. 이 화면은 다시 쓸 수 없습니다. 로그인하세요.',
};
/** S-50 시안의 생성과 처리 안내. */
export const staffMessages = {
  createRetry: ' 이름은 그대로 두었습니다. 초기 비밀번호를 다시 입력하고 만드세요.',
  saving: '처리하는 중입니다… 버튼을 다시 누르지 않아도 됩니다.',
  checking: '응답이 끊겨 처리 결과를 확인 중입니다… 다시 누르지 말고 잠시 기다리세요.',
  unknown: '처리됐는지 아직 확인하지 못했습니다. 다시 하지 말고 잠시 뒤 다시 확인하세요.',
  notDone: '확인해 보니 처리되지 않았습니다. 이전 상태를 그대로 두었습니다. 필요하면 다시 하세요.',
  failed: '처리하지 못했습니다. 이전 상태를 그대로 두었습니다. 다시 시도하세요.',
  createChecking: '응답이 끊겨 계정 만들기 결과를 확인 중입니다… 다시 만들지 말고 잠시 기다리세요.',
  createUnknown:
    '계정을 만들었는지 아직 확인하지 못했습니다. 다시 만들지 말고 잠시 뒤 다시 확인하세요.',
  createNotDone:
    '확인해 보니 계정이 만들어지지 않았습니다. 입력은 그대로 두었습니다. "계정 만들기"를 다시 누르세요.',
  createFailed:
    '계정을 만들지 못했습니다. 이름은 그대로 두었습니다. 초기 비밀번호를 다시 입력하고 만드세요.',
};
export function errorMessage(code: string, status = 400): string {
  return (
    messages[code] ??
    (status >= 500 ? messages['SERVER_ERROR']! : '처리하지 못했습니다. 입력은 그대로 있습니다.')
  );
}

export const authMessages = {
  installed: '최초 설정이 끝났습니다. 정한 이름과 비밀번호로 로그인하세요.',
  setupChecking:
    '응답이 끊겨 관리자 계정 만들기 결과를 확인 중입니다… 다시 만들지 말고 잠시 기다리세요.',
  setupUnknown:
    '관리자 계정을 만들었는지 아직 확인하지 못했습니다. 다시 만들지 말고 잠시 뒤 다시 확인하세요.',
  setupNotDone:
    '확인해 보니 관리자 계정이 만들어지지 않았습니다. 입력한 이름과 비밀번호는 그대로 두었습니다. 다시 입력하지 말고 ‘관리자 계정 만들기’를 다시 누르세요.',
  setupFailed:
    '관리자 계정을 만들지 못했습니다. 입력한 이름과 비밀번호는 그대로 두었습니다. 잠시 뒤 다시 시도하세요.',
  loginFailed: '로그인하지 못했습니다. 잠시 뒤 다시 시도하세요.',
};
/** 숫자 비밀번호 칸의 입력 오류. 서버의 VALIDATION_FAILED reason과 같은 이름을 씁니다(API 02 2절). */
export const passwordMessages = {
  required: '새 비밀번호를 입력하세요.',
  format: '비밀번호는 숫자 4~10자리로 입력하세요.',
  confirm_mismatch: '비밀번호 확인이 맞지 않습니다. 같은 번호를 입력하세요.',
  same_as_initial: '관리자에게 받은 비밀번호와 같습니다. 다른 번호를 입력하세요.',
  same_as_current: '현재 비밀번호와 다른 번호를 입력하세요.',
} as const;
export function passwordFieldMessage(reason: unknown): string {
  return typeof reason === 'string' && reason in passwordMessages
    ? passwordMessages[reason as keyof typeof passwordMessages]
    : errorMessage('VALIDATION_FAILED');
}
/** S-02 첫 비밀번호 변경(UI 시안 S02). */
export const firstPasswordMessages = {
  lead: '관리자에게 받은 비밀번호 대신 쓸 새 비밀번호를 정하세요. 새 비밀번호를 정해야 업무를 시작할 수 있습니다.',
  hint: '업무 메뉴는 새 비밀번호를 정한 뒤 열립니다.',
  saving: '비밀번호를 바꾸는 중입니다… 버튼을 다시 누르지 않아도 됩니다.',
  checking: '응답이 끊겨 비밀번호 변경 결과를 확인 중입니다… 다시 저장하지 말고 잠시 기다리세요.',
  unknown:
    '비밀번호가 바뀌었는지 아직 확인하지 못했습니다. 완료로 처리하지 않았습니다. 다시 저장하지 말고 잠시 뒤 다시 확인하세요.',
  notDone:
    '확인해 보니 비밀번호가 바뀌지 않았습니다. 입력한 번호는 그대로 두었습니다. ‘새 비밀번호 저장’을 다시 누르세요.',
  failed: '비밀번호를 바꾸지 못했습니다. 아직 업무를 시작할 수 없습니다. 다시 시도하세요.',
  following: '다른 곳에서 계정 상태가 바뀌었습니다. 지금 상태를 확인하는 중입니다…',
  followFailed:
    '다른 곳에서 계정 상태가 바뀌었는데, 지금 상태를 확인하지 못했습니다. 다시 확인하세요.',
  doneToMail:
    '다음으로 복구 이메일을 등록하고 인증하세요. 인증을 마쳐야 업무를 시작할 수 있습니다.',
  doneToWork: '이제 업무를 시작할 수 있습니다.',
};
/** S-10 본인 계정 변경(UI 시안 S10, A7, A9, A10). */
export const myAccountMessages = {
  passwordFormat: '숫자 4~10자리로 입력하세요.',
  passwordMismatch: '새 비밀번호와 확인이 다릅니다. 같은 번호를 입력하세요.',
  saving: '비밀번호를 바꾸는 중입니다…',
  checking:
    '응답이 끊겨 비밀번호 변경 결과를 확인 중입니다… 확인이 끝나기 전에는 바뀌었다고 보지 마세요.',
  unknown:
    '비밀번호가 바뀌었는지 아직 확인하지 못했습니다. 다시 바꾸지 말고 잠시 뒤 다시 확인하세요.',
  notDone:
    '확인해 보니 비밀번호가 바뀌지 않았습니다. 입력 내용은 유지되어 있습니다. 다시 변경하세요.',
  failed: '비밀번호를 바꾸지 못했습니다. 입력 내용은 유지되어 있습니다. 다시 시도하세요.',
  passwordDone: '비밀번호를 바꿨습니다. 다른 기기의 로그인은 종료되었습니다.',
  emailDone: '복구 이메일을 바꿨습니다.',
  emailLead: '관리자 비밀번호를 잊었을 때 이 주소로 재설정 링크를 받습니다.',
  emailKeep: '새 주소의 인증을 마칠 때까지 기존 주소를 그대로 씁니다.',
};
/** S-03 복구 이메일 등록과 업무 중 인증 창(UI 시안 S03, API A8~A10, F04 3절). */
export const recoveryMessages = {
  hint: '업무 메뉴는 복구 이메일 인증을 마친 뒤 열립니다.',
  lead: '관리자는 비밀번호를 잊었을 때 이 이메일로 되찾습니다. 인증번호로 주소를 확인해야 업무를 시작할 수 있습니다.',
  granted:
    '관리자 권한을 받았습니다. 복구 이메일을 등록하고 인증해야 업무 화면을 계속 쓸 수 있습니다. 인증을 마치면 업무를 이어서 할 수 있습니다.',
  emailRequired: '이메일 주소를 입력하세요.',
  emailFormat: '이메일 주소 형식이 맞지 않습니다. 예: name@example.com',
  emailInUse: '다른 관리자가 이미 쓰는 주소입니다. 다른 주소를 입력하세요.',
  sendFailed: '인증번호를 보내지 못했습니다. 주소를 확인하고 다시 보내세요.',
  sendError: '인증번호를 보내지 못했습니다. 잠시 뒤 다시 보내세요.',
  sentAfterCheck: '인증번호를 보냈습니다. 메일이 오지 않으면 60초 뒤 다시 받으세요.',
  sendChecking: '응답이 끊겨 인증번호 발송 결과를 확인 중입니다… 잠시 기다리세요.',
  sendUnknown:
    '인증번호를 보냈는지 아직 확인하지 못했습니다. 메일함을 확인하고, 오지 않으면 잠시 뒤 다시 확인하세요.',
  reverifyLead: '로그인한 지 5분이 지났습니다. 본인 확인을 위해 현재 비밀번호를 다시 입력하세요.',
  passwordRequired: '현재 비밀번호를 입력하세요.',
  reverifyFailed: '비밀번호를 확인하지 못했습니다. 다시 시도하세요.',
  codeHelp: '유효 시간 10분. 번호당 5회까지 확인할 수 있습니다.',
  codeFormat: '인증번호 숫자 6자리를 입력하세요.',
  // 인증번호 단계의 미저장 이동 창(2026-11-28 사용자 답 "인증 전용 문구", ROOT8.7.2.4.13)
  leaveTitle: '인증을 마치지 않았습니다',
  leaveMessage: '그냥 나가면 입력한 인증번호는 남지 않고, 새 주소는 인증되지 않습니다.',
  leaveSave: '인증하고 나가기',
  codeExpired: '인증번호의 유효 시간 10분이 지났습니다. 인증번호를 다시 보내세요.',
  codeLocked: '인증번호를 5회 틀려 이 번호는 쓸 수 없습니다. 인증번호를 다시 보내세요.',
  noCode: '쓸 수 있는 인증번호가 없습니다. 인증번호를 다시 보내세요.',
  spam: '메일이 오지 않으면 스팸함을 확인하고, 위에 적힌 주소가 맞는지 보세요. 주소가 맞으면 60초 뒤 인증번호를 다시 보낼 수 있습니다.',
  verifyChecking:
    '응답이 끊겨 복구 이메일 등록 결과를 확인 중입니다… 다시 인증하지 말고 잠시 기다리세요.',
  verifyUnknown:
    '복구 이메일이 등록됐는지 아직 확인하지 못했습니다. 다시 인증하지 말고 잠시 뒤 다시 확인하세요.',
  verifyNotDone:
    '확인해 보니 복구 이메일이 등록되지 않았습니다. 입력한 인증번호는 그대로 두었습니다. 다시 인증을 누르세요.',
  verifyFailed:
    '복구 이메일을 등록하지 못했습니다. 입력한 인증번호는 그대로 두었습니다. 다시 인증을 누르세요.',
  done: '이제 업무를 시작할 수 있습니다.',
  doneInDialog: '하던 화면으로 돌아가 다시 저장하세요.',
  closeBlocked:
    '인증번호 발송이나 인증 결과를 아직 확인하는 중입니다. 결과가 나온 뒤에 창을 닫을 수 있습니다.',
};
export function codeIncorrectMessage(remaining: unknown): string {
  return typeof remaining === 'number' && remaining > 0
    ? `인증번호가 맞지 않습니다. 남은 시도 ${remaining}회.`
    : recoveryMessages.codeLocked;
}
export function passwordIncorrectMessage(remaining: unknown): string {
  return (
    '현재 비밀번호가 맞지 않습니다. 다시 입력하세요.' +
    (typeof remaining === 'number' ? ` 남은 시도 ${remaining}회.` : '')
  );
}
/** 기다릴 시간. 60초까지는 초(시안의 "60초"), 그보다 길면 올림한 분으로 보입니다(연속 발송 상한은 최대 1시간). */
export function formatWait(seconds: number): string {
  return seconds <= 60 ? `${seconds}초` : `${Math.ceil(seconds / 60)}분`;
}
/** 서버가 준 retryAfterSeconds로 "N초 뒤/N분 뒤"를 만듭니다. 값이 없으면 "잠시 뒤"입니다(F04 3절 RATE_LIMITED). */
export function retryAfterText(seconds: unknown): string {
  return typeof seconds === 'number' && seconds > 0
    ? `${formatWait(Math.ceil(seconds))} 뒤`
    : '잠시 뒤';
}
export function codeRateLimitedMessage(wait: string): string {
  return `인증번호를 너무 자주 요청했습니다. ${wait} 뒤 다시 보내세요.`;
}
export function resetLimitedMessage(seconds: unknown, again: boolean): string {
  return again
    ? `요청이 너무 많습니다. ${retryAfterText(seconds)} 다시 보내세요. 이미 받은 메일의 링크는 그대로 쓸 수 있습니다.`
    : `요청이 너무 많습니다. ${retryAfterText(seconds)} 다시 요청하세요.`;
}
export function waitHint(seconds: number, dead: boolean): string {
  const left = formatWait(seconds);
  return seconds > 0
    ? (dead
        ? `${left} 뒤 [인증번호 다시 보내기]가 켜지면 새 번호를 받으세요. `
        : `인증번호는 보낸 뒤 60초가 지나야 다시 보낼 수 있습니다. ${left} 남았습니다. `) +
        '다시 보내면 이전 번호는 쓸 수 없습니다.'
    : (dead ? '이제 [인증번호 다시 보내기]로 새 번호를 받을 수 있습니다. ' : '') +
        '다시 보내면 이전 번호는 쓸 수 없습니다.';
}
/** S-04 비밀번호 찾기 요청과 /reset 링크 단계(UI 시안 S04, API A11~A13). */
export const resetMessages = {
  requestLead:
    '관리자 계정만 찾을 수 있습니다. 인증한 복구 이메일로 비밀번호 재설정 링크를 보냅니다.',
  staffHelp: '직원은 관리자에게 비밀번호 재설정을 요청하세요.',
  emailHelp: '관리자 계정에 인증한 복구 이메일을 입력하세요.',
  requestFailed: '요청을 보내지 못했습니다. 잠시 뒤 다시 시도하세요.',
  sent: '입력한 주소가 관리자 계정에 인증한 복구 이메일이면, 그 주소로 비밀번호 재설정 링크를 보냈습니다. 링크는 15분 동안 한 번만 쓸 수 있습니다.',
  sentHelp:
    '메일이 오지 않으면 받은편지함과 스팸함을 먼저 확인하세요. 도착까지 몇 분 걸릴 수 있습니다.',
  interrupted: '메일이 오지 않으면 잠시 뒤 다시 요청하세요.',
  resent:
    '새 재설정 링크를 다시 보냈습니다. 이전에 받은 메일의 링크는 이제 쓸 수 없으니 가장 최근 메일의 링크를 여세요.',
  resendFailed: '다시 보내지 못했습니다. 이미 받은 메일의 링크는 그대로 쓸 수 있습니다.',
  resendWarn: '다시 보내면 이미 받은 메일의 링크는 쓸 수 없습니다.',
  noEmail:
    '먼저 메일 제공자의 계정 복구를 이용하세요. 그래도 안 되면 법인 책임자의 신원을 따로 확인하는 운영 절차를 따릅니다.',
  inspecting: '링크를 확인하는 중입니다…',
  inspectFailed: '링크를 확인하지 못했습니다. 다시 시도하세요.',
  expired: '링크의 유효 시간 15분이 지났습니다.',
  unusable:
    '이미 사용했거나 더 이상 쓸 수 없는 링크입니다. 새 링크를 요청했다면 가장 최근 메일의 링크를 쓰세요.',
  requestAgain: '설치한 앱의 로그인 화면에서 ‘관리자 비밀번호 찾기’를 다시 요청하세요.',
  linkLead:
    '새 비밀번호를 저장하면 이 계정의 모든 기기에서 로그인이 종료되고, 저장하지 않은 내용은 남지 않습니다. 저장한 뒤 새 비밀번호로 직접 로그인하세요.',
  linkHelp: '링크는 15분 동안 한 번만 쓸 수 있습니다.',
  saving: '새 비밀번호를 저장하는 중입니다… 버튼을 다시 누르지 않아도 됩니다.',
  checking: '응답이 끊겨 비밀번호 변경 결과를 확인 중입니다… 다시 저장하지 말고 잠시 기다리세요.',
  unknown:
    '비밀번호가 바뀌었는지 아직 확인하지 못했습니다. 완료로 처리하지 않았습니다. 다시 저장하지 말고 잠시 뒤 다시 확인하세요.',
  notDone:
    '확인해 보니 비밀번호가 바뀌지 않았습니다. 기존 비밀번호는 그대로이고 입력한 번호도 그대로 두었습니다. ‘새 비밀번호 저장’을 다시 누르세요.',
  maybeChanged:
    '비밀번호가 바뀌었을 수 있습니다. 새 비밀번호로 로그인해 보시고, 안 되면 비밀번호 찾기를 다시 요청하세요.',
  failed: '비밀번호를 바꾸지 못했습니다. 기존 비밀번호는 그대로입니다. 다시 저장하세요.',
  doneTitle: '새 비밀번호로 바꿨습니다.',
  done: '모든 기기의 로그인이 종료되었습니다. 이 창을 닫고, 설치한 앱에서 새 비밀번호로 로그인하세요.',
};
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** 문의 번호를 붙입니다. 번호가 없으면 붙이지 않습니다(FR-SV-11). */
export function withInquiry(message: string, inquiry: string | undefined): string {
  return inquiry ? `${message} 문의 번호: ${inquiry}` : message;
}
/**
 * 실패 안내의 "이유:"에 넣을 문구. 그 오류 코드의 전용 문구가 있을 때만 돌려줍니다. 일반 대체 문구
 * (SERVER_ERROR와 코드가 없을 때의 "처리하지 못했습니다…")는 이유가 되지 않으므로 빈 글을 돌려줍니다
 * (2026-11-19 lane h 지휘 결정 P5, 새 문구는 만들지 않음).
 */
export function failureReason(code: string): string {
  const own = messages[code];
  return own && code !== 'SERVER_ERROR' ? own : '';
}
/** 시안의 실패 안내 "… 이유: … 문의 번호: …"에서 이유를 붙입니다(S22·S23·S31 bn-fail). */
export function withReason(message: string, reason: string): string {
  return reason ? `${message} 이유: ${reason}` : message;
}
export function loginLockedMessage(seconds: unknown): string {
  const wait =
    typeof seconds === 'number' && seconds > 0 ? `${Math.ceil(seconds / 60)}분 뒤에` : '잠시 뒤에';
  return `여러 번 틀려 잠시 로그인할 수 없습니다. ${wait} 다시 하거나 관리자에게 문의하세요.`;
}
export function sessionMessage(reason: string): string {
  const reasons: Record<string, string> = {
    logout: '',
    idle_timeout:
      '30분 동안 사용하지 않아 로그아웃되었습니다. 저장하지 않은 내용은 남지 않습니다. 다시 로그인하세요.',
    max_age:
      '로그인한 지 12시간이 지나 로그아웃되었습니다. 저장하지 않은 내용은 남지 않습니다. 다시 로그인하세요.',
    password_changed:
      '다른 기기에서 이 계정의 비밀번호를 바꿔 로그아웃되었습니다. 저장하지 않은 내용은 남지 않습니다. 새 비밀번호로 로그인하세요.',
    password_reset:
      '관리자가 비밀번호를 재설정해 로그아웃되었습니다. 저장하지 않은 내용은 남지 않습니다. 관리자에게 받은 비밀번호로 로그인하세요.',
    account_suspended:
      '사용이 중지된 계정입니다. 관리자에게 문의하세요. 저장하지 않은 내용은 남지 않습니다.',
    email_recovery:
      '새 비밀번호로 바꿨습니다. 모든 기기의 로그인이 종료되었습니다. 새 비밀번호로 로그인하세요.',
    password_reverify_locked:
      '비밀번호 확인을 여러 번 틀려 이 기기의 로그인을 끝냈습니다. 저장하지 않은 내용은 남지 않습니다. 잠시 뒤 다시 로그인하거나 관리자에게 문의하세요.',
    recovery:
      '시스템을 복구해 모든 로그인이 끝났습니다. 저장하지 않은 내용은 남지 않습니다. 다시 로그인하세요.',
  };
  return reason ? (reasons[reason] ?? errorMessage('SESSION_ENDED')) : '';
}

/** S-20 환자 찾기, S-21 환자 상세, S-22 환자 등록(UI 시안 S20~S23, FS-01-01~03, FS-03-01, FS-10-01, ux-rules). */
export const patientMessages = {
  queryRequired: '검색할 이름을 입력하세요. 연락처 뒤 4자리나 생년월일 6자리도 됩니다.',
  queryDigitsLength: '숫자는 연락처 뒤 4자리나 생년월일 6자리로 찾습니다.',
  queryTooLong: '검색어는 100자 이하로 입력하세요.',
  queryInvalidChar: '사용할 수 없는 문자가 들어 있습니다.',
  searchHelp:
    '숫자 4자리는 연락처 끝 4자리, 6자리는 생년월일(주민번호 앞 6자리)로 찾습니다. 같은 이름의 환자는 따로 보입니다.',
  searchBefore: '환자 이름, 연락처 뒤 4자리, 생년월일 6자리로 찾으세요.',
  searchLoading: '검색 중입니다…',
  searchLoadingStale:
    '검색 중입니다… 아래는 이전 검색 결과이며, 검색이 끝날 때까지 열 수 없습니다.',
  searchError: '내용을 불러오지 못했습니다. 입력한 검색어는 그대로 있습니다.',
  searchEmptyHelp: '검색어를 다시 확인하거나 새 환자로 등록하세요.',
  detailLoading: '환자 정보를 불러오는 중입니다…',
  detailError: '환자 정보를 불러오지 못했습니다.',
  detailNotFound: '없는 환자입니다.',
  createSubtitle: '다섯 항목 모두 필수입니다. 사건 없이 환자만 먼저 등록할 수 있습니다.',
  createFootInfo: '등록하면 바로 사건을 추가할 수 있습니다.',
  createUnsavedKicker: '환자 등록',
  createUnsavedTitle: '등록하지 않고 나갈까요?',
  createBusyStatus: '등록 중입니다. 잠시 기다리세요.',
  createCheckingStatus: '등록 결과를 확인하고 있습니다.',
  createChecking:
    '응답이 끊겨 등록 결과를 확인 중입니다… 같은 환자가 두 번 등록되지 않도록 확인이 끝날 때까지 기다리세요. 확인이 끝나면 입력을 다시 고칠 수 있습니다.',
  createUnknown:
    '아직 등록 결과를 확인하지 못했습니다. 다시 등록하지 말고 잠시 뒤 다시 확인하세요. 같은 환자가 두 번 등록되지 않도록 확인이 끝날 때까지 기다리세요. 확인이 끝나면 입력을 다시 고칠 수 있습니다.',
  createNotDone:
    '확인 결과 등록되지 않았습니다. 입력 내용은 그대로 있습니다. 필요하면 고친 뒤 다시 등록하세요.',
  /** S22 시안 bn-fail. 뒤에 `withReason`으로 이유를, `withInquiry`로 문의 번호를 붙입니다(검토 R4). */
  createFailed: '등록하지 못했습니다. 입력 내용은 그대로 있습니다.',
  rrnPreCheckFailed: '지금은 중복 여부를 확인하지 못했습니다. 등록할 때 다시 확인합니다.',
  rrnDuplicateField: '이미 등록된 주민번호입니다.',
  nameRequired: '이름을 입력하세요.',
  rrnRequired: '주민번호를 입력하세요.',
  rrnLength: '주민번호 13자리를 입력하세요.',
  rrnBirthFallback: '앞 6자리 생년월일이 올바르지 않습니다. 다시 확인하세요.',
  rrnFuture: '앞 6자리 생년월일이 올바르지 않습니다. 아직 오지 않은 날짜입니다.',
  phoneCountryRequired: '국가번호를 입력하세요. 예: +82',
  phoneCountryFormat: '국가번호는 맨 앞 + 뒤에 숫자 1~3자리로 입력하세요. 예: +82, +84, +86',
  phoneCountryUnknown: '없는 국가번호입니다. 다시 확인하세요. 예: 한국 +82, 베트남 +84, 중국 +86',
  phoneNumberRequired: '연락처를 입력하세요.',
  phoneNumberChars: '전화번호에는 숫자, 공백, 하이픈, 괄호만 쓸 수 있습니다.',
  phoneNumberFormat: '전화번호 형식이 맞지 않습니다. 국가번호와 번호를 확인하세요.',
  occupationRequired: '직업을 입력하세요.',
  addressRequired: '주소를 입력하세요.',
  invalidChar: '사용할 수 없는 문자가 들어 있습니다.',
  // S-23 환자 정보 수정. 시안 S23.dc.html의 문구를 그대로 옮깁니다(행 번호는 시안).
  editSubtitle:
    '다섯 항목 모두 필수입니다. 여기서 고친 값은 환자 원본이며, 이미 저장한 문서의 내용은 자동으로 바뀌지 않습니다.',
  editFootInfo: '취소하면 저장하지 않고 환자 상세로 돌아갑니다.',
  editDirty: '저장하지 않은 수정이 있습니다.',
  editUnsavedTitle: '저장하지 않고 나갈까요?',
  editUnsavedMessage: '저장하지 않은 수정이 있습니다. 그냥 나가면 이번 수정은 남지 않습니다.',
  editUnsavedHelp: '닫기(X)나 Esc를 누르면 이동하지 않고 편집을 계속합니다.',
  editUnsavedMine:
    '불러온 최신 내용은 아직 저장하지 않았습니다. 그냥 나가면 폼 옆의 내 입력(읽기 전용)도 남지 않습니다.',
  editUnsavedConflict:
    '다른 직원이 먼저 저장해 지금은 저장하고 나갈 수 없습니다. 머무르려면 닫기를 누르세요.',
  editBusyStatus: '저장 중입니다. 잠시 기다리세요.',
  /** 시안 433행. 결과 확인 중과 아직 확인하지 못함에서는 칸을 잠급니다(2026-11-19 지휘 결정, lane l 질문 1). */
  editChecking:
    '응답이 끊겨 저장 결과를 확인 중입니다… 확인이 끝날 때까지 다시 저장하지 마세요. 확인이 끝나면 다시 고칠 수 있습니다.',
  editUnknown:
    '아직 저장 결과를 확인하지 못했습니다. 다시 저장하지 말고 잠시 뒤 다시 확인하세요. 확인이 끝날 때까지 다시 저장하지 마세요. 확인이 끝나면 다시 고칠 수 있습니다.',
  editNotDone:
    '확인 결과 저장되지 않았습니다. 입력 내용은 그대로 있습니다. 필요하면 고친 뒤 다시 저장하세요.',
  /** 시안 bn-fail. 뒤에 `withReason`으로 이유를, `withInquiry`로 문의 번호를 붙입니다. */
  editFailed: '저장하지 못했습니다. 입력 내용은 그대로 있습니다.',
  /** 시안에 없는 상태. Frontend 설계 04 3절 `RRN_ACCESS_DENIED` 줄의 뜻을 ux-rules 문구 규칙으로 썼습니다. */
  editRrnDenied:
    '번호를 바꿀 권한이 없어 이번 수정 전체를 저장하지 않았습니다. 입력한 주민번호는 지웠고, 나머지 네 항목은 그대로 있습니다. 다시 저장하세요.',
  /** 시안에 없는 상태. Frontend 설계 04 4절 258행(B7이 끊기면 "불러오지 못했습니다"와 "다시 시도"). */
  editRrnLoadError: '전체 주민번호를 불러오지 못했습니다.',
  editDuplicateTail: '이번 수정 전체를 저장하지 않았습니다. 입력 내용은 그대로 있습니다.',
  editLoadError: '내용을 불러오지 못했습니다.',
  editRrnMaskedHelp: '뒷자리를 가려 두었습니다. 고칠 때만 "번호 수정"을 눌러 전체 번호를 봅니다.',
  editRrnRevealedHelp:
    '전체 번호를 보고 있습니다. 13자리, 하이픈은 없어도 됩니다. 저장하거나 취소하면 다시 가려집니다.',
  editRrnDeniedHelp:
    '전체 번호는 이 환자 사건의 담당자와 관리자만 보고 고칠 수 있습니다. 번호가 틀렸다면 담당자나 관리자에게 알려 주세요.',
  editConflictTitle: '다른 직원이 먼저 저장해 지금 입력으로는 저장할 수 없습니다',
  editConflictBody:
    '다른 직원이 먼저 저장했습니다. 최신 내용과 비교해 필요한 부분을 옮기세요. 내 입력은 이 화면에만 있습니다.',
  editConflictHelp:
    '불러오면 입력 칸이 최신 저장값으로 바뀌고, 내 입력은 폼 옆에 읽기 전용으로 남습니다. 불러와도 저장되지 않습니다. 취소하면 화면은 그대로입니다.',
  editConflictClosed:
    '다른 직원이 먼저 저장해 지금 입력으로는 저장할 수 없습니다. 비교를 확인하고 최신 내용을 불러온 뒤, 필요한 값은 직접 고쳐 저장하세요.',
  editLoadedTitle: '최신 내용을 불러왔습니다. 아직 저장하지 않았습니다',
  editLoadedBody:
    '다른 직원이 먼저 저장했습니다. 최신 내용과 비교해 필요한 부분을 옮기세요. 내 입력은 폼 옆에 읽기 전용으로 남겨 두었습니다.',
  editMineHelp:
    '충돌 전에 입력했던 값입니다. 필요한 부분은 직접 옮겨 적으세요. 이 화면을 떠나면 사라집니다.',
  editDoneTitle: '환자 정보를 저장했습니다',
  editDoneHelp: '환자 상세로 돌아갑니다.',
} as const;

export function patientTooLongMessage(max: number, over: number): string {
  return `${max}자를 넘었습니다. ${Math.max(1, over)}자를 줄이세요. 자동으로 자르지 않습니다.`;
}

/** S23 시안 386행. 서버가 알려 준 기존 환자 이름을 주민번호 칸 오류에 붙입니다. */
export function patientRrnDuplicateNamed(name: string): string {
  return `이미 등록된 주민번호입니다(${name}).`;
}

export function patientRrnBirthMonthMessage(month: number): string {
  return `앞 6자리 생년월일이 올바르지 않습니다. ${month}월은 없습니다.`;
}

export function patientRrnBirthDayMessage(month: number, day: number): string {
  return `앞 6자리 생년월일이 올바르지 않습니다. ${month}월에는 ${day}일이 없습니다.`;
}
export const caseActionMessages = {
  authority: (name: string) => `현재 담당자와 관리자만 할 수 있습니다. 현재 담당자: ${name}`,
  adminLost: '관리자 권한이 해제되어 처리하지 않았습니다. 사건 상태와 담당자는 그대로입니다.',
  ownerLost:
    '그사이 담당자가 바뀌어 이 행동을 할 수 없습니다. 처리하지 않았습니다. 필요하면 현재 담당자나 관리자에게 요청하세요.',
  ownerChanged: (name: string) =>
    `다른 직원이 먼저 담당자를 바꿨습니다. 현재 담당자: ${name}. 담당 변경을 멈췄습니다.`,
  stateChanged: '다른 직원이 먼저 사건 상태를 바꿨습니다. 화면을 최신 상태로 바꿨습니다.',
  stateConflict: '다른 직원이 먼저 사건 상태나 담당자를 바꿨습니다. 화면을 최신 상태로 바꿨습니다.',
  stopped:
    '고른 직원의 계정이 그사이 사용 중지되어 담당자를 바꾸지 않았습니다. 다른 직원을 고르세요.',
  same: '현재 담당자와 다른 직원을 고르세요.',
  handoverFailed: '담당자를 바꾸지 못했습니다. 기존 담당자가 그대로입니다. 다시 시도하세요.',
  statusFailed: '사건 상태를 바꾸지 못했습니다. 상태는 그대로입니다. 다시 시도하세요.',
  staffFailed: '직원 목록을 불러오지 못했습니다.',
  roleRevoked: '관리자 권한이 해제되었습니다.',
  roleRevokedReason: '관리자 권한이 해제되어 할 수 없습니다.',
  beforePending: '이 영역의 저장 결과를 확인한 뒤 다시 진행하세요.',
  beforeSaving: '현재 영역을 저장한 뒤 진행할 수 있습니다.',
  beforeUnavailable: '지금은 이 영역을 저장할 수 없습니다.',
  beforeChanged: '그사이 사건 상태나 담당 권한이 바뀌었습니다. 현재 상태를 확인하세요.',
  beforeReadFailed: '현재 사건 상태를 다시 확인하지 못했습니다. 잠시 뒤 다시 시도하세요.',
  actionPending: '이 사건의 처리 결과를 확인한 뒤 다시 진행하세요.',
  actionSaving: '사건을 처리 중입니다. 잠시 기다리세요.',
  confirmedAbsent: '확인 결과, 처리되지 않았습니다. 필요하면 다시 시도하세요.',
  checking: '응답이 끊겨 처리 결과를 확인 중입니다… 확인이 끝날 때까지 다시 처리하지 마세요.',
  unknown: '아직 처리 결과를 확인하지 못했습니다. 잠시 뒤 다시 확인하세요.',
} as const;

export const caseMessages = {
  deletePatientRequired: '환자 정보를 불러온 뒤 사건을 삭제할 수 있습니다.',
  deleteWait: '진행 중인 삭제 결과를 확인한 뒤 다음 삭제를 할 수 있습니다.',
  deleteConfirmBlocked: '사건 삭제는 현재 담당자와 관리자만 할 수 있습니다.',
  listError:
    '사건 목록을 불러오지 못했습니다. 사건이 없다는 뜻이 아니니, 다시 불러와 확인한 뒤 사건을 등록하세요.',
  wrongPatient:
    '잘못된 환자에게 등록한 사건은 삭제한 뒤 올바른 환자에게 새로 등록하세요. 사건을 다른 환자로 옮기는 기능은 없습니다.',
  deleteBlocked:
    '자물쇠가 붙은 "사건 삭제"는 권한이 없는 사건입니다. 사건 삭제는 현재 담당자와 관리자만 할 수 있습니다.',
  deletePermissionChanged:
    '그사이 권한이나 담당이 바뀌어 사건을 삭제하지 않았습니다. 사건과 딸린 자료는 그대로 있습니다. 필요하면 현재 담당자나 관리자에게 요청하세요.',
  deleteDone: '사건을 삭제했습니다.',
  deleteConfirmed: '삭제된 것을 확인했습니다.',
  deleteFailed: '사건을 삭제하지 못했습니다. 사건과 딸린 자료는 그대로 있습니다. 다시 시도하세요.',
  deleteChecking: (name: string) =>
    `응답이 끊겨 "${name}" 사건의 삭제 결과를 확인 중입니다… 확인이 끝나면 목록을 고칩니다.`,
  deleteUnknown: (name: string) =>
    `"${name}" 사건이 삭제됐는지 아직 확인하지 못했습니다. 다시 삭제하지 말고 잠시 뒤 다시 확인하세요.`,
  deleteNotDone: (name: string) =>
    `확인해 보니 "${name}" 사건이 삭제되지 않았습니다. 사건과 딸린 자료는 그대로 있습니다. 필요하면 다시 삭제하세요.`,
  categoriesError: '병명 분류를 불러오지 못했습니다.',
  createFailed: '등록하지 못했습니다. 입력 내용은 그대로 있습니다.',
  createChecking:
    '응답이 끊겨 등록 결과를 확인 중입니다… 같은 사건이 두 번 등록되지 않도록 잠시 기다리세요. 등록되지 않았다고 확인되면 입력을 다시 고칠 수 있습니다.',
  createUnknown:
    '등록됐는지 아직 확인하지 못했습니다. 같은 사건이 두 번 등록되지 않도록 다시 등록하지 말고 잠시 뒤 다시 확인하세요. 등록되지 않았다고 확인되면 입력을 다시 고칠 수 있습니다.',
  createNotDone: '확인해 보니 사건이 등록되지 않았습니다. 입력 내용은 그대로 있습니다.',
  createPatientReadFailed: '환자 정보를 불러오지 못했습니다. 다시 불러와 확인하세요.',
  createPatientDeleted:
    '환자 정보를 불러올 수 없어 사건을 등록하지 못했습니다. 환자 찾기에서 다시 확인하세요.',
  roleRevoked: '관리자 권한이 해제되었습니다. 현재 담당인 사건만 삭제할 수 있습니다.',
};

export const caseListMessages = {
  searchFailed: '내용을 불러오지 못했습니다. 입력한 조건은 그대로 있습니다.',
  readFailed: '내용을 불러오지 못했습니다.',
  patientNameTooLong: '환자 이름을 100자 이내로 입력하세요.',
  diagnosisTextTooLong: '병명·부위를 50자 이내로 입력하세요.',
  invalidChar: '줄바꿈이나 제어 문자는 입력할 수 없습니다.',
  categoryInvalid: '분류를 다시 선택하세요.',
  assigneeInvalid: '담당자를 다시 선택하세요.',
} as const;

export const commonItemMessages = {
  required: '항목 이름을 입력하세요.',
  duplicate: '같은 이름의 항목이 이미 있습니다. 다른 이름을 입력하세요.',
  tooLong: (excess: number) => `항목 이름은 10자까지 입력할 수 있습니다. ${excess}자를 줄이세요.`,
  invalidCharacters: '줄바꿈이나 제어 문자는 입력할 수 없습니다.',
  invalidName: '항목 이름을 확인하세요.',
  validation: (count: number) =>
    `항목 이름 ${count}개를 고쳐야 저장할 수 있습니다. 빨간 안내가 있는 칸을 고치세요.`,
  saveFailed: '저장하지 못했습니다. 바꾼 내용은 화면에 그대로 있습니다. 다시 저장하세요.',
  saveChecking: '응답이 끊겨 저장 결과를 확인 중입니다… 다시 저장하지 말고 잠시 기다리세요.',
  saveUnknown:
    '저장됐는지 아직 확인하지 못했습니다. 바꾼 내용은 화면에 그대로 있습니다. 다시 저장하지 말고 잠시 뒤 다시 확인하세요.',
  notSaved:
    '확인해 보니 저장되지 않았습니다. 바꾼 내용은 화면에 그대로 있습니다. "변경 저장"을 다시 누르세요.',
  deleteChecking: '응답이 끊겨 삭제 결과를 확인 중입니다… 다시 삭제하지 말고 잠시 기다리세요.',
  deleteUnknown: '삭제됐는지 아직 확인하지 못했습니다. 다시 삭제하지 말고 잠시 뒤 다시 확인하세요.',
  notDeleted: '확인해 보니 삭제되지 않았습니다. 항목은 그대로 있습니다. 필요하면 다시 삭제하세요.',
  deleteFailed: '삭제하지 못했습니다. 항목은 그대로 있습니다. 다시 시도하세요.',
  alreadyDeleted: '이미 삭제된 공통 항목입니다. 다른 변경 내용은 화면에 그대로 있습니다.',
  linkedMeanwhile:
    '다른 관리자가 그사이 이 항목을 양식에 연결했습니다. 삭제하지 않았습니다. 창을 닫고 연결된 양식을 확인하세요.',
};

/** S-52 시안의 등록과 상태 변경 안내(C4~C8). */
export const formMessages = {
  requiredFile: '등록할 파일을 먼저 고르세요.',
  requiredName: '표시 이름을 입력하세요.',
  requiredEdition: '판본·개정일을 입력하세요.',
  nameLength: '표시 이름을 20자 이하로 입력하세요.',
  editionLength: '판본·개정일을 30자 이하로 입력하세요.',
  invalidCharacters: '줄바꿈이나 제어 문자는 입력할 수 없습니다.',
  tooLarge: '파일이 20MB를 넘어 등록하지 않았습니다. 20MB 이하로 나눈 파일을 고르세요.',
  unreadable:
    '파일을 읽을 수 없어 등록하지 않았습니다. 한글 프로그램에서 열리는지 확인한 뒤 다시 고르세요.',
  encrypted: '암호가 걸린 문서라 등록하지 않았습니다. 암호를 푼 파일을 고르세요.',
  pdf: 'PDF는 편집 양식으로 등록할 수 없습니다. 같은 양식의 HWP나 HWPX 파일을 고르세요. PDF는 원본 대조용입니다.',
  format: '지원하지 않는 파일이라 등록하지 않았습니다. HWP나 HWPX 파일을 고르세요.',
  duplicateFile: '이미 등록한 파일과 같습니다. 등록하지 않았습니다.',
  duplicateName:
    '같은 이름의 양식이 있습니다. 판본이 다르면 구분할 수 있는 이름을 입력하세요. 예: 요양·급여 신청 묶음 (2025 개정)',
  registerChecking: '응답이 끊겨 등록 결과를 확인 중입니다… 다시 등록하지 말고 잠시 기다리세요.',
  registerUnknown:
    '등록됐는지 아직 확인하지 못했습니다. 다시 등록하지 말고 잠시 뒤 다시 확인하세요.',
  registerNotDone:
    '확인해 보니 등록되지 않았습니다. 고른 파일과 입력은 그대로 있습니다. "등록"을 다시 누르세요.',
  registerFailed: '등록하지 못했습니다. 고른 파일과 입력은 그대로 있습니다. 다시 등록하세요.',
  actionChecking: '응답이 끊겨 처리 결과를 확인 중입니다… 다시 누르지 말고 잠시 기다리세요.',
  actionUnknown: '처리됐는지 아직 확인하지 못했습니다. 다시 하지 말고 잠시 뒤 다시 확인하세요.',
  deleteFailed: '삭제하지 못했습니다. 목록과 상태는 그대로입니다. 다시 시도하세요.',
  changeFailed: '상태를 바꾸지 못했습니다. 목록과 상태는 그대로입니다. 다시 시도하세요.',
  deleteNotDone:
    '확인해 보니 삭제되지 않았습니다. 목록과 상태는 그대로입니다. 필요하면 다시 하세요.',
  changeNotDone:
    '확인해 보니 상태가 바뀌지 않았습니다. 목록과 상태는 그대로입니다. 필요하면 다시 하세요.',
  stateChanged: '다른 관리자가 이 양식의 상태를 먼저 바꿨습니다.',
  stateChangedReadFailed: '양식 상태가 바뀌었습니다. 목록을 다시 불러와 현재 상태를 확인하세요.',
  targetDeleted: '다른 관리자가 이미 이 양식을 삭제했습니다.',
} as const;

/** S-53의 설정, 대조와 적용 안내(C9~C14). */
export const formSetupMessages = {
  loadFailed: '내용을 불러오지 못했습니다.',
  deleted: '삭제된 양식입니다.',
  denied: '관리자만 공용 폼 설정을 열 수 있습니다.',
  openFailed: '양식을 열 수 없습니다.',
  pageFailed: '쪽을 그릴 수 없습니다.',
  fieldNameRequired: '칸 이름을 입력하세요.',
  fieldNameTooLong: (excess: number) => `50자를 넘었습니다. ${excess}자를 줄이세요.`,
  fieldNameInvalid: '칸 이름에 사용할 수 없는 문자가 있습니다.',
  fixedTextTooLong: '고정 내용은 500자까지 입력하세요.',
  fixedTextInvalid: '고정 내용에 사용할 수 없는 문자가 있습니다.',
  itemDeleted: '삭제된 공통 항목입니다. 값의 출처를 다시 고르세요.',
  notReady: '정하지 않은 칸과 대조 기록을 확인하세요.',
  previewCheckHint: '가상값 미리보기를 열어 대조하세요.',
  conflictTitle: '다른 관리자가 먼저 저장해 지금 설정으로는 저장할 수 없습니다.',
  conflictHiddenTitle: '다른 관리자가 먼저 저장해 저장이 막혀 있습니다.',
  conflictHidden: '최신 설정을 불러와야 저장할 수 있습니다. 화면의 내 입력은 그대로 있습니다.',
  conflictWithInput:
    '최신 내용과 비교해 필요한 부분을 옮기세요. 최신 설정을 불러온 뒤 내 입력은 칸 설정의 각 칸 아래에 읽기 전용으로 남습니다. 덮어쓰거나 자동으로 합치지 않습니다.',
  conflictWithoutInput: '최신 설정을 불러온 뒤 계속하세요.',
  latestReadFailed: '최신 설정을 확인한 뒤 다시 저장하세요.',
  latestLoaded: '최신 설정을 불러왔습니다.',
  latestLoadedWithInput:
    '최신 설정을 불러왔습니다. 칸 설정의 각 칸 아래 "내 입력"을 보고 필요한 칸을 직접 다시 설정한 뒤 "설정 저장"을 누르세요.',
  checking: (action: string) =>
    `응답이 끊겨 ${action} 결과를 확인 중입니다… 다시 누르지 말고 잠시 기다리세요.`,
  unknown: (action: string) =>
    `${action} 결과를 아직 확인하지 못했습니다. 다시 누르지 말고 잠시 뒤 다시 확인하세요.`,
  notDone: {
    save: '확인해 보니 저장되지 않았습니다. 다시 시도하세요.',
    checks: '대조 기록이 저장되지 않았습니다. 다시 시도하세요.',
    apply: '확인해 보니 적용되지 않았습니다. 다시 시도하세요.',
  },
  pdfBusy: '잠시 뒤 가상값 PDF를 다시 받으세요.',
  pdfConvertFailed: '가상값 PDF를 만들지 못했습니다. 양식과 칸 설정을 확인한 뒤 다시 시도하세요.',
  pdfFailed: '가상값 PDF를 받지 못했습니다. 다시 시도하세요.',
  sampleFailed: '가상값 문서를 준비하지 못했습니다. 칸 설정을 확인한 뒤 다시 시도하세요.',
} as const;

/** S-40 작성 문서 목록과 C26 삭제 결과. */
export const documentListMessages = {
  loading: '작성 문서 목록을 불러오는 중입니다…',
  readFailed: '작성 문서 목록을 불러오지 못했습니다.',
  saving: '문서를 삭제하는 중입니다…',
  checking: '응답이 끊겨 문서 삭제 결과를 확인 중입니다… 확인이 끝나면 목록을 고칩니다.',
  unknown:
    '문서가 삭제됐는지 아직 확인하지 못했습니다. 다시 삭제하지 말고 잠시 뒤 다시 확인하세요.',
  notDone:
    '확인해 보니 문서가 삭제되지 않았습니다. 문서는 그대로 있습니다. 필요하면 다시 삭제하세요.',
  failed: '문서를 삭제하지 못했습니다. 문서는 그대로 있습니다. 다시 시도하세요.',
  alreadyDeleted: '삭제된 문서입니다.',
  deleted: '문서를 삭제했습니다.',
  confirmed: '삭제된 것을 확인했습니다.',
};
/** S-41 양식 목록 상태와 S-42에서 돌아왔을 때의 안내. */
export const documentSelectionMessages = {
  loading: '양식 목록을 불러오는 중입니다…',
  readFailed: '양식 목록을 불러오지 못했습니다.',
  empty: '지금 사용할 수 있는 양식이 없습니다. 관리자에게 양식 등록이나 사용 재개를 요청하세요.',
  unavailable: (count: number) => `지금 쓸 수 없는 양식 ${count}개를 목록과 선택에서 제외했습니다.`,
  caseLoading: '불러오는 중입니다…',
  caseReadFailed: '사건을 불러오지 못했습니다.',
  caseDeleted:
    '이 사건은 다른 직원이 삭제했습니다. 더 이상 보거나 저장할 수 없으며, 저장하지 않은 내용은 남지 않습니다.',
};

/** S-42 작성 시작, 파일 읽기와 채우기 안내(C16~C19, C22, C23). */
export const documentValuesMessages = {
  loading: '불러오는 중입니다…',
  loadFailed: '내용을 불러오지 못했습니다.',
  caseDeleted:
    '이 사건은 다른 직원이 삭제했습니다. 문서를 만들지 않았고 문서 작업을 끝냈습니다. 입력한 내용은 남지 않습니다.',
  jobEnded: '문서 작업이 끝났습니다. 저장한 문서는 작성 문서 목록에 있습니다.',
  startChecking: '응답이 끊겨 문서 작업 시작 결과를 확인 중입니다…',
  startUnknown: '문서 작업을 시작했는지 아직 확인하지 못했습니다. 잠시 뒤 다시 확인하세요.',
  noPrevious: '이 사건에 저장된 지난 공통 입력값이 없습니다',
  previousFailed:
    '지난 입력값을 불러오지 못했습니다. 현재 입력은 그대로 있습니다. 다시 불러오세요.',
  applyFailed: '바뀐 값을 반영하지 못했습니다. 현재 입력은 그대로 있습니다. 다시 시도하세요.',
  fillFailures: {
    'file-request-failed': '양식 파일을 받지 못했습니다. 다시 시도하세요.',
    'template-read-failed': '양식을 열 수 없습니다. 관리자에게 양식 파일 확인을 요청하세요.',
    'field-link-failed':
      '양식의 칸 연결에 문제가 있습니다. 다시 해도 안 되면 관리자에게 양식 설정 확인을 요청하세요.',
    'unsupported-element': '지원하지 않는 요소가 있습니다. 관리자에게 양식 설정 확인을 요청하세요.',
    'export-failed': '채운 문서를 내보내지 못했습니다. 다시 시도하세요.',
  },
} as const;
