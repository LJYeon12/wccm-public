// 오류 코드 표(API 공통 규칙 6절과 2~4번 문서에서 더한 코드, BR-ER-01).
// 서비스는 AppError(code, details)를 던지고, plugins/error-handler가 응답으로 바꿉니다(BR-SY-03, BR-ER-02).
// 새 코드는 API 명세에 먼저 더한 뒤 여기에 적습니다.

interface CodeInfo {
  status: number;
  /** 사람이 읽는 짧은 설명. 화면 문구는 Frontend가 정하며 이 값을 그대로 쓰지 않아도 됩니다(API 5절). */
  message: string;
}

export const ERROR_CODES = {
  // API 공통 규칙 6절
  VALIDATION_FAILED: { status: 400, message: '입력 형식이나 필수값이 맞지 않습니다.' },
  DUPLICATE_VALUE: { status: 409, message: '이미 같은 값이 있습니다.' },
  SESSION_ENDED: { status: 401, message: '로그인이 끝났습니다.' },
  ACCOUNT_SUSPENDED: { status: 403, message: '사용이 중지된 계정입니다.' },
  SETUP_REQUIRED: { status: 403, message: '업무를 시작하기 전에 마칠 단계가 있습니다.' },
  ADMIN_REQUIRED: { status: 403, message: '관리자 권한이 필요합니다.' },
  NOT_CASE_OWNER: { status: 403, message: '사건 담당자나 관리자만 할 수 있습니다.' },
  CASE_COMPLETED: { status: 409, message: '완료된 사건입니다.' },
  TARGET_DELETED: { status: 404, message: '대상이 없거나 삭제되었습니다.' },
  LOGIN_LOCKED: { status: 429, message: '로그인이 잠겼습니다.' },
  RATE_LIMITED: { status: 429, message: '요청이 너무 많습니다.' },
  VERSION_CONFLICT: { status: 409, message: '다른 사람이 먼저 저장했습니다.' },
  REQUEST_ID_REUSED: { status: 409, message: '같은 요청 번호에 다른 요청이 왔습니다.' },
  REQUEST_CLOSED: { status: 409, message: '저장되지 않았습니다. 다시 저장하세요.' },
  APP_UPDATE_REQUIRED: { status: 426, message: '앱을 업데이트해야 합니다.' },
  SERVER_BUSY: { status: 503, message: '잠시 뒤 다시 시도하세요.' },
  SERVER_ERROR: { status: 500, message: '서버 오류로 처리하지 못했습니다.' },
  // 없는 경로. 앱은 정해진 경로만 부르므로 화면 코드나 버전의 잘못일 때만 납니다(2026-11-11 사용자 결정, 8.1.1 검토 R9).
  NOT_FOUND: { status: 404, message: '없는 요청입니다.' },
  // 계정·인증 API(2번 문서)
  LOGIN_FAILED: { status: 401, message: '이름 또는 비밀번호가 맞지 않습니다.' },
  INSTALL_REQUIRED: { status: 409, message: '최초 설정이 필요합니다.' },
  ALREADY_INSTALLED: { status: 409, message: '이미 최초 설정이 끝났습니다.' },
  PASSWORD_INCORRECT: { status: 400, message: '비밀번호가 맞지 않습니다.' },
  PASSWORD_REVERIFY_REQUIRED: { status: 403, message: '비밀번호를 다시 확인해야 합니다.' },
  ACCOUNT_CHANGED: { status: 409, message: '그사이 계정이 바뀌었습니다.' },
  LAST_ADMIN: { status: 409, message: '관리자가 한 명은 남아야 합니다.' },
  SELF_ACTION_FORBIDDEN: { status: 403, message: '자기 계정에는 할 수 없습니다.' },
  TARGET_NOT_STAFF: { status: 409, message: '직원 계정만 할 수 있습니다.' },
  EMAIL_IN_USE: { status: 409, message: '다른 관리자가 쓰는 주소입니다.' },
  CODE_INCORRECT: { status: 400, message: '인증번호가 맞지 않습니다.' },
  CODE_EXPIRED: { status: 410, message: '인증번호의 유효 시간이 지났습니다.' },
  CODE_ATTEMPTS_EXCEEDED: { status: 429, message: '인증번호 확인 횟수를 넘었습니다.' },
  NO_PENDING_CODE: { status: 409, message: '받은 인증번호가 없습니다.' },
  MAIL_SEND_FAILED: { status: 502, message: '메일을 보내지 못했습니다.' },
  RESET_LINK_INVALID: { status: 410, message: '쓸 수 없는 링크입니다.' },
  // 환자·사건·검색 API(3번 문서)
  CASE_STATE_CHANGED: { status: 409, message: '그사이 담당자나 상태가 바뀌었습니다.' },
  ASSIGNEE_UNAVAILABLE: { status: 409, message: '사용이 중지된 담당자입니다.' },
  RRN_ACCESS_DENIED: { status: 403, message: '주민번호 전체를 볼 수 없습니다.' },
  // 양식·문서 API(4번 문서). FILE_TOO_LARGE는 1MB를 넘는 JSON에도 씁니다(2026-11-11 사용자 결정).
  FILE_TOO_LARGE: { status: 413, message: '크기가 한도를 넘었습니다.' },
  FILE_UNSUPPORTED: { status: 415, message: '쓸 수 없는 파일입니다.' },
  COMMON_ITEM_LINKED: { status: 409, message: '이 항목을 쓰는 양식이 있습니다.' },
  FORM_STATE_CHANGED: { status: 409, message: '그사이 양식 상태가 바뀌었습니다.' },
  FORM_NOT_READY: { status: 409, message: '양식 설정이 끝나지 않았습니다.' },
  FORM_UNAVAILABLE: { status: 409, message: '지금 쓸 수 없는 양식입니다.' },
  JOB_ENDED: { status: 409, message: '작성 작업이 끝났습니다.' },
  CONVERT_FAILED: { status: 500, message: 'PDF로 바꾸지 못했습니다.' },
} as const satisfies Record<string, CodeInfo>;

export type ErrorCode = keyof typeof ERROR_CODES;

/** 업무 규칙이 정한 실패. details에는 API 문서의 해당 코드 항목만 넣고, 민감값은 넣지 않습니다(API 9절). */
export class AppError extends Error {
  readonly statusCode: number;

  constructor(
    readonly errorCode: ErrorCode,
    readonly details: Record<string, unknown> = {},
  ) {
    super(ERROR_CODES[errorCode].message);
    this.name = 'AppError';
    this.statusCode = ERROR_CODES[errorCode].status;
  }
}
