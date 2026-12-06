// 계정·인증 요청과 응답 스키마(계정·인증·관리자 API 2~4절, BR-ST-05, BR-SY-02).
import { Type, type Static } from 'typebox';

/** 숫자 4~10자(인증·권한 설계 2절). 서버가 검사합니다. */
export const PASSWORD_PATTERN = '^[0-9]{4,10}$';

const Password = Type.String({ pattern: PASSWORD_PATTERN });
/** 확인 칸은 형식이 아니라 같은지만 봅니다. 다르면 confirm_mismatch입니다(02 2절). */
const PasswordConfirm = Type.String({ maxLength: 10 });

export const SetupStepSchema = Type.Union([
  Type.Literal('change_password'),
  Type.Literal('verify_email'),
  Type.Null(),
]);

export const AccountSummary = Type.Object(
  {
    id: Type.String({ format: 'uuid' }),
    loginName: Type.String(),
    baseName: Type.String(),
    role: Type.Union([Type.Literal('admin'), Type.Literal('staff')]),
    status: Type.Union([Type.Literal('active'), Type.Literal('suspended')]),
    setupStep: SetupStepSchema,
  },
  { additionalProperties: false },
);
export type AccountSummaryBody = Static<typeof AccountSummary>;

export const SetupStatus = Type.Object(
  { installed: Type.Boolean() },
  { additionalProperties: false },
);

export const SetupBody = Type.Object(
  {
    id: Type.String({ format: 'uuid' }),
    // 1~50자는 앞뒤 공백 정리와 NFC 뒤에 서비스가 셉니다(DB 02 1절, 검토 R7). 여기서는 입력 크기만 막습니다.
    name: Type.String({ minLength: 1, maxLength: 200 }),
    password: Password,
    passwordConfirm: PasswordConfirm,
  },
  { additionalProperties: false },
);
export type SetupBodyType = Static<typeof SetupBody>;

export const LoginBody = Type.Object(
  {
    loginName: Type.String({ minLength: 1, maxLength: 100 }),
    password: Password,
  },
  { additionalProperties: false },
);
export type LoginBodyType = Static<typeof LoginBody>;

export const RecoveryNotice = Type.Object(
  {
    restoredTo: Type.String({ format: 'date-time' }),
    recoveredAt: Type.String({ format: 'date-time' }),
  },
  { additionalProperties: false },
);

// ───────────────────────── A6~A13 (8.2.2) ─────────────────────────
// 비밀값(비밀번호, 인증번호, 링크 값)은 모두 본문 맨 위 단계에 둡니다. 요청 해시가 맨 위 단계의 비밀값 필드만
// 빼기 때문입니다(8.1.2 검토 U-e, lib/tx의 requestHash).

/** 받는 주소. 앞뒤 공백을 지운 뒤 서비스가 형식을 봅니다(인증·권한 설계 12절의 주소 정리). */
const Email = Type.String({ minLength: 1, maxLength: 320 });

export const InitialPasswordBody = Type.Object(
  { newPassword: Password, newPasswordConfirm: PasswordConfirm },
  { additionalProperties: false },
);
export type InitialPasswordBodyType = Static<typeof InitialPasswordBody>;

export const ChangePasswordBody = Type.Object(
  { currentPassword: Password, newPassword: Password, newPasswordConfirm: PasswordConfirm },
  { additionalProperties: false },
);
export type ChangePasswordBodyType = Static<typeof ChangePasswordBody>;

export const VerifyPasswordBody = Type.Object(
  { password: Password },
  { additionalProperties: false },
);
export type VerifyPasswordBodyType = Static<typeof VerifyPasswordBody>;

export const CodeRequestBody = Type.Object(
  { email: Email, currentPassword: Type.Optional(Password) },
  { additionalProperties: false },
);
export type CodeRequestBodyType = Static<typeof CodeRequestBody>;

export const CodeSentResponse = Type.Object(
  {
    expiresAt: Type.String({ format: 'date-time' }),
    resendAvailableAt: Type.String({ format: 'date-time' }),
  },
  { additionalProperties: false },
);
export type CodeSentResponseBody = Static<typeof CodeSentResponse>;

export const VerifyCodeBody = Type.Object(
  { code: Type.String({ pattern: '^[0-9]{6}$' }) },
  { additionalProperties: false },
);
export type VerifyCodeBodyType = Static<typeof VerifyCodeBody>;

/** A10 응답: AccountSummary와 recoveryEmail(02 A10) */
export const RecoveryEmailResponse = Type.Object(
  { ...AccountSummary.properties, recoveryEmail: Type.String() },
  { additionalProperties: false },
);
export type RecoveryEmailResponseBody = Static<typeof RecoveryEmailResponse>;

export const ResetRequestBody = Type.Object({ email: Email }, { additionalProperties: false });
export type ResetRequestBodyType = Static<typeof ResetRequestBody>;

/** 링크 값(32바이트 base64url, 43자). 모양이 다르면 없는 링크와 같이 답합니다. */
const ResetToken = Type.String({ minLength: 1, maxLength: 128 });

export const InspectBody = Type.Object({ token: ResetToken }, { additionalProperties: false });
export type InspectBodyType = Static<typeof InspectBody>;

export const InspectResponse = Type.Object(
  { usable: Type.Literal(true), expiresAt: Type.String({ format: 'date-time' }) },
  { additionalProperties: false },
);

export const CompleteBody = Type.Object(
  { token: ResetToken, newPassword: Password, newPasswordConfirm: PasswordConfirm },
  { additionalProperties: false },
);
export type CompleteBodyType = Static<typeof CompleteBody>;

// ───────────────────────── A14~A22 직원 계정 관리 (8.2.3) ─────────────────────────
// 비밀값(currentPassword, initialPassword, newPassword)은 모두 본문 맨 위 단계에 둡니다(U-e).

const Role = Type.Union([Type.Literal('admin'), Type.Literal('staff')]);
const Status = Type.Union([Type.Literal('active'), Type.Literal('suspended')]);
/**
 * 이름 입력. 1~50자는 앞뒤 공백 정리와 NFC 뒤에 서비스가 셉니다. 길이 오류의 이유를 02 A15대로 name_length 하나로
 * 맞추려고 스키마에는 길이 제한을 두지 않습니다(검토 R5). 입력 크기는 본문 한도(1MB)가 막습니다.
 */
const StaffName = Type.String();

/** 화면이 목록에서 본 대상의 상태(02 2절 expected) */
export const ExpectedAccount = Type.Object(
  { baseName: Type.String({ maxLength: 200 }), role: Role, status: Status },
  { additionalProperties: false },
);
export type ExpectedAccountType = Static<typeof ExpectedAccount>;

export const StaffIdParams = Type.Object(
  { id: Type.String({ format: 'uuid' }) },
  { additionalProperties: false },
);
export type StaffIdParamsType = Static<typeof StaffIdParams>;

/** A14 항목: AccountSummary에 잠금 시각, 이메일 인증 여부, 본인 여부를 더합니다(02 A14). */
export const StaffListItem = Type.Object(
  {
    ...AccountSummary.properties,
    loginLockedUntil: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
    emailVerified: Type.Boolean(),
    isSelf: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type StaffListItemBody = Static<typeof StaffListItem>;

export const StaffListResponse = Type.Object(
  { items: Type.Array(StaffListItem) },
  { additionalProperties: false },
);
export type StaffListResponseBody = Static<typeof StaffListResponse>;

export const CreateStaffBody = Type.Object(
  {
    id: Type.String({ format: 'uuid' }),
    name: StaffName,
    initialPassword: Password,
    initialPasswordConfirm: PasswordConfirm,
  },
  { additionalProperties: false },
);
export type CreateStaffBodyType = Static<typeof CreateStaffBody>;

export const RenameStaffBody = Type.Object(
  { name: StaffName, expected: ExpectedAccount },
  { additionalProperties: false },
);
export type RenameStaffBodyType = Static<typeof RenameStaffBody>;

/** A17, A18 */
export const ExpectedOnlyBody = Type.Object(
  { expected: ExpectedAccount },
  { additionalProperties: false },
);
export type ExpectedOnlyBodyType = Static<typeof ExpectedOnlyBody>;

/** A19, A20: 수행 관리자의 비밀번호와 화면이 본 상태 */
export const AdminActionBody = Type.Object(
  { currentPassword: Password, expected: ExpectedAccount },
  { additionalProperties: false },
);
export type AdminActionBodyType = Static<typeof AdminActionBody>;

/** A21 */
export const StaffPasswordResetBody = Type.Object(
  {
    currentPassword: Password,
    newPassword: Password,
    newPasswordConfirm: PasswordConfirm,
    expected: ExpectedAccount,
  },
  { additionalProperties: false },
);
export type StaffPasswordResetBodyType = Static<typeof StaffPasswordResetBody>;

export const MeResponse = Type.Object(
  {
    ...AccountSummary.properties,
    /** 관리자 본인만 전체 주소. 직원은 null입니다(02 A5). */
    recoveryEmail: Type.Union([Type.String(), Type.Null()]),
    recoveryNotice: Type.Union([RecoveryNotice, Type.Null()]),
  },
  { additionalProperties: false },
);
export type MeResponseBody = Static<typeof MeResponse>;
