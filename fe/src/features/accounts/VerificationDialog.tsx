// 업무 중 저장이 SETUP_REQUIRED(verify_email)로 막혔을 때 하던 화면 위에 여는 S-03 인증 창(API T8, F04 7절).
// 인증을 마치면 막혔던 저장 단위를 다시 쓸 수 있게 하고, 사용자가 창을 닫은 뒤 다시 저장합니다.
// 마치지 않고 닫으면 입력은 남지만 저장할 수 없고, 다른 화면으로 가면 S-03으로 갑니다.
// 창 안의 A9, A10이 처리 중이거나 결과를 확인하는 중이면 닫지 않습니다. 닫으면 결과 확인이 멈추기 때문입니다
// (FR-SV-17의 뜻, 검토 R2).
import { useLayoutEffect, useRef, useState } from 'react';
import { recoveryMessages } from '../../api/messages';
import { useAppRuntime, useAppSnapshot } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { RecoveryEmailForm } from './RecoveryEmailForm';

const UNITS = new Set(['recovery-code', 'recovery-verify']);

export function VerificationDialog() {
  const runtime = useAppRuntime();
  useAppSnapshot();
  const [verified, setVerified] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const backRef = useRef<HTMLButtonElement>(null);
  const blockedRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (verified) backRef.current?.focus();
  }, [verified]);
  useLayoutEffect(() => {
    if (blocked) blockedRef.current?.focus();
  }, [blocked]);
  const pending = runtime.getUnits().some((unit) => UNITS.has(unit.id) && unit.phase !== 'idle');
  const close = () => {
    if (pending) setBlocked(true);
    else runtime.closeVerificationDialog();
  };
  return (
    <Dialog
      title="복구 이메일 등록"
      onCancel={close}
      actions={
        verified ? (
          <Button ref={backRef} variant="primary" onClick={close}>
            하던 화면으로 돌아가기
          </Button>
        ) : (
          <Button
            blocked={pending}
            // 이유 안내가 실제로 보일 때만 설명으로 연결합니다(FR-UI-13, 재검토).
            aria-describedby={blocked && pending ? 'verification-close-blocked' : undefined}
            onClick={close}
          >
            닫기
          </Button>
        )
      }
    >
      {blocked && pending && (
        <Notice ref={blockedRef} tone="neutral">
          <span id="verification-close-blocked">{recoveryMessages.closeBlocked}</span>
        </Notice>
      )}
      <RecoveryEmailForm
        dialog
        onVerified={(account) => {
          runtime.completeVerification(account);
          setVerified(true);
        }}
      />
    </Dialog>
  );
}
