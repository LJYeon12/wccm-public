// S-03 복구 이메일 등록·인증 화면(/recovery-email). 업무 진입 전 화면이라 업무 메뉴가 없습니다(IA S-03).
import { recoveryMessages } from '../../api/messages';
import { useAppRuntime, useAppSnapshot } from '../../app/AppContext';
import { AuthFrame } from '../../components/AuthFrame';
import { RecoveryEmailForm } from '../../features/accounts/RecoveryEmailForm';

export function RecoveryEmailPage() {
  const runtime = useAppRuntime();
  const { account } = useAppSnapshot();
  return (
    <AuthFrame
      bar={{
        hint: recoveryMessages.hint,
        user: account ? `${account.name} (${account.role === 'admin' ? '관리자' : '직원'})` : '',
        onLogout: () => runtime.requestLogout(),
      }}
    >
      <RecoveryEmailForm />
    </AuthFrame>
  );
}
