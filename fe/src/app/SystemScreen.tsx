import { useState } from 'react';
import { BrandMark } from '../components/BrandMark';
import { Button } from '../components/Button';
import { Notice } from '../components/Notice';
import { PageHeader } from '../components/Page';
import { getShell, openExternal } from '../shell';
import { useAppRuntime, useAppSnapshot } from './AppContext';
import { errorMessage } from '../api/messages';

export function SystemScreen({ kind }: { kind: 'recovery' | 'update' }) {
  const runtime = useAppRuntime();
  const snapshot = useAppSnapshot();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function check() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await runtime.checkRecovery();
    } catch {
      setError('아직 확인하지 못했습니다. 잠시 뒤 다시 확인하세요.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="app-system">
      <div className="app-system-brand">
        <BrandMark />
        <span>한결</span>
      </div>
      <div className="app-system-body">
        <div className="app-system-panel">
          <PageHeader
            title={kind === 'recovery' ? '복구 점검 중입니다' : '새 버전의 앱이 필요합니다'}
          />
          {kind === 'recovery' ? (
            <>
              <p>
                점검이 끝날 때까지 프로그램을 쓸 수 없습니다. 저장하지 않은 입력은 점검 뒤에 남지
                않습니다. 끝나면 법인 담당자가 알려 드립니다.
              </p>
              <Button
                variant="primary"
                busy={busy}
                busyLabel="확인하는 중…"
                onClick={() => {
                  void check();
                }}
              >
                다시 확인
              </Button>
            </>
          ) : (
            <>
              <p>
                지금 버전은 {getShell()?.version ?? '확인할 수 없음'}이고,{' '}
                {snapshot.minVersion || '안내된 새 버전'} 이상이 필요합니다. 새 설치 파일을 받아
                설치한 뒤 다시 로그인하세요. 저장하지 않은 입력은 남지 않습니다.
              </p>
              <Button
                variant="primary"
                onClick={() => {
                  if (!openExternal(new URL('/downloads/', window.location.origin).href))
                    setError('내려받기 화면을 열지 못했습니다. 법인 담당자에게 문의하세요.');
                }}
              >
                내려받기 화면 열기
              </Button>
            </>
          )}
          {error && <Notice tone="warning">{error}</Notice>}
        </div>
      </div>
    </main>
  );
}

export function SessionNotice() {
  const { sessionReason } = useAppSnapshot();
  // S-01의 실제 입력과 설명 연결은 8.2에서 구현합니다. 이유 값만 이 연결 지점에 남깁니다.
  return sessionReason && sessionReason !== 'logout' ? (
    <Notice tone="warning">{errorMessage('SESSION_ENDED')}</Notice>
  ) : null;
}
