// 새 비밀번호와 확인 칸의 입력 검사(API 02 2절 "비밀번호 필드"). S-02와 /reset이 함께 씁니다.
// 서버도 같은 규칙으로 다시 검사합니다. 화면 검사는 보내기 전에 알려 주기 위한 것입니다.
import { passwordMessages } from './messages';

export interface NewPasswordInput {
  newPassword: string;
  newPasswordConfirm: string;
}
export const emptyNewPassword: NewPasswordInput = { newPassword: '', newPasswordConfirm: '' };
const PASSWORD = /^[0-9]{4,10}$/;

export function validateNewPassword(
  value: NewPasswordInput,
): Partial<Record<keyof NewPasswordInput, string>> {
  if (!value.newPassword) return { newPassword: passwordMessages.required };
  if (!PASSWORD.test(value.newPassword)) return { newPassword: passwordMessages.format };
  if (value.newPasswordConfirm !== value.newPassword)
    return { newPasswordConfirm: passwordMessages.confirm_mismatch };
  return {};
}
