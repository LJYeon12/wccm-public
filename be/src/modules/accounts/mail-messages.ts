// 인증 메일 세 가지의 내용(인증·권한 설계 10절: 인증번호, 비밀번호 찾기 링크, 주소 변경 알림).
// 문구는 작성자 제안입니다. 화면 문구와 함께 Frontend 설계나 고객 확인에서 고칠 수 있습니다.
import type { MailMessage } from '../../lib/mail.js';

const PRODUCT = '산재 노무 관리';

/** 주소 정리: 앞뒤 공백을 지우고 소문자로 바꿉니다(인증·권한 설계 12절 4번). */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** 받는 주소 형식. 공백 없이 @ 앞뒤가 있고 도메인에 점이 있어야 합니다(제안). */
export function isEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** 앞 두 글자와 도메인만 보입니다. 예: ab***@example.com(10절 "등록·변경 완료 알림", 제안) */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  const local = at > 0 ? email.slice(0, at) : email;
  const domain = at > 0 ? email.slice(at + 1) : '';
  return `${local.slice(0, 2)}***@${domain}`;
}

export function verificationCodeMail(to: string, code: string): MailMessage {
  return {
    to,
    kind: 'verification_code',
    subject: `[${PRODUCT}] 복구 이메일 인증번호`,
    text: [
      `복구 이메일 인증번호는 ${code} 입니다.`,
      '10분 안에 입력하세요. 다시 받으면 이 번호는 쓸 수 없습니다.',
      '요청하지 않았다면 이 메일을 무시하세요.',
    ].join('\n'),
  };
}

export function resetLinkMail(to: string, link: string): MailMessage {
  return {
    to,
    kind: 'reset_link',
    subject: `[${PRODUCT}] 비밀번호 재설정 링크`,
    text: [
      '아래 링크를 열어 새 비밀번호를 정하세요. 링크는 15분 동안 한 번만 쓸 수 있습니다.',
      link,
      '다시 요청하면 이 링크는 쓸 수 없습니다. 요청하지 않았다면 이 메일을 무시하세요.',
    ].join('\n'),
  };
}

export function emailChangedMail(to: string, newEmail: string): MailMessage {
  return {
    to,
    kind: 'email_changed_notice',
    subject: `[${PRODUCT}] 복구 이메일이 바뀌었습니다`,
    text: [
      `관리자 계정의 복구 이메일이 ${maskEmail(newEmail)}(으)로 바뀌었습니다.`,
      '직접 바꾸지 않았다면 바로 운영 담당자에게 알리세요.',
    ].join('\n'),
  };
}
