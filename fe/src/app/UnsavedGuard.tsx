import { useBlocker } from 'react-router';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { record } from '../api/client';
import { UnsavedDialog } from '../components/UnsavedDialog';
import { readGuideTopic } from '../pages/user-guide/guideContent';
import { useAppRuntime, useAppSnapshot } from './AppContext';

export function UnsavedGuard() {
  const runtime = useAppRuntime();
  useAppSnapshot();
  const workLeave = useSyncExternalStore(
    runtime.subscribeWorkLeaveDialog,
    runtime.getWorkLeaveDialog,
  );
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      !runtime.isForced(nextLocation.state) &&
      (currentLocation.pathname !== nextLocation.pathname ||
        (currentLocation.pathname === '/me' &&
          Boolean(readGuideTopic(currentLocation.state)) !==
            Boolean(readGuideTopic(nextLocation.state)))) &&
      (runtime.hasPendingWork() ||
        (runtime.getSnapshot().verificationRequested &&
          nextLocation.pathname !== '/recovery-email' &&
          nextLocation.pathname !== '/login')),
  );
  // 창을 닫은 뒤에 할 일(저장, 결과 확인). 창이 열린 동안에는 화면이 inert라 저장 흐름이 첫 오류 칸이나 안내로
  // 초점을 옮길 수 없고, 창이 닫힐 때 초점을 창을 연 요소로 되돌립니다. 그래서 창이 닫히고 초점이 돌아온 뒤
  // (다음 작업 차례)에 부릅니다(I-4, FR-SY-06, 8.1 통합 검토 F-R2).
  const afterClose = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (blocker.state === 'blocked' || !afterClose.current) return;
    const run = afterClose.current;
    afterClose.current = null;
    const timer = setTimeout(run, 0);
    return () => clearTimeout(timer);
  }, [blocker.state]);
  useEffect(() => {
    if (
      blocker.state === 'blocked' &&
      blocker.location.pathname !== '/login' &&
      runtime.getSnapshot().verificationRequested &&
      !runtime.hasPendingWork()
    ) {
      blocker.reset();
      void runtime.forceNavigate('/recovery-email');
    }
  }, [blocker, runtime]);
  // 결과 확인 창이 열린 동안 저장이 끝나 떠날 이유가 없어지면 창을 닫습니다. 창이 닫혀 초점이 연 요소로
  // 돌아간 뒤에 결과(성공 제목, 안내)로 옮깁니다(S-23 시안 402행 "닫고 결과로 초점", I-4).
  const hasPendingWork = runtime.hasPendingWork();
  useEffect(() => {
    if (
      blocker.state === 'blocked' &&
      !hasPendingWork &&
      !runtime.getSnapshot().verificationRequested
    ) {
      const units = runtime.getUnits();
      afterClose.current = () => {
        for (const unit of units) unit.focusResult?.();
      };
      blocker.reset();
    }
  }, [blocker, hasPendingWork, runtime]);
  if (blocker.state !== 'blocked') return null;
  const units = runtime.getUnits();
  const pending = units.find((unit) => unit.phase !== 'idle');
  const dirty = units.filter((unit) => unit.dirty);
  if (!pending && dirty.length === 0) return null;
  function leave() {
    for (const unit of units) unit.leave();
    if (runtime.getSnapshot().verificationRequested && blocker.location?.pathname !== '/login') {
      blocker.reset?.();
      void runtime.forceNavigate('/recovery-email');
    } else blocker.proceed?.();
  }
  function closeThen(run: () => void) {
    afterClose.current = run;
    blocker.reset?.();
  }
  if (workLeave) {
    const target = blocker.location;
    // 실행 함수들은 대화 상자가 그리는 버튼에 전달하고, 누를 때만 ref를 씁니다.
    // eslint-disable-next-line react-hooks/refs -- 확인 창의 그리기와 버튼 행동을 연결합니다.
    return workLeave({
      cancel: () => blocker.reset?.(),
      discard: leave,
      closeThen,
      afterSave: () => {
        void runtime.forceNavigate(
          runtime.getSnapshot().verificationRequested && target.pathname !== '/login'
            ? '/recovery-email'
            : target.pathname + target.search + target.hash,
          { replace: false, state: record(target.state) },
        );
      },
    });
  }
  // 창이 열린 동안 종류가 바뀌면 UnsavedDialog가 새 창으로 다시 엽니다(8.1 통합 검토 F-R3).
  if (pending)
    return (
      <UnsavedDialog
        kind="pending"
        kicker={pending.kicker}
        action={pending.action}
        phase={pending.phase === 'saving' ? 'saving' : 'unknown'}
        alsoDirty={dirty.some((unit) => unit.id !== pending.id)}
        onCancel={() => blocker.reset?.()}
        onLeave={leave}
        onCheck={() => closeThen(() => void pending.check())}
      />
    );
  const singleDirty = dirty.length === 1 ? dirty[0] : undefined;
  return (
    <UnsavedDialog
      kind="unsaved"
      kicker={singleDirty?.kicker}
      title={singleDirty?.unsavedTitle}
      message={singleDirty?.unsavedMessage}
      help={singleDirty?.unsavedHelp}
      canSave={singleDirty?.canSave === true}
      continueLabel={singleDirty?.continueLabel}
      saveLabel={singleDirty?.saveLabel}
      focusLeave={record(blocker.location.state)['focusLeave'] === true}
      onCancel={() => blocker.reset?.()}
      onLeave={leave}
      onSaveAndLeave={() => {
        const unit = dirty[0];
        const target = blocker.location;
        if (!unit?.canSave) {
          blocker.reset?.();
          return;
        }
        closeThen(() => {
          void unit.save().then((result) => {
            if (
              (result === 'saved' || result === 'unchanged') &&
              target &&
              !runtime.hasPendingWork(unit.id)
            ) {
              if (runtime.getSnapshot().verificationRequested && target.pathname !== '/login') {
                void runtime.forceNavigate('/recovery-email', { replace: false });
              } else {
                void runtime.forceNavigate(target.pathname + target.search + target.hash, {
                  replace: false,
                  state: record(target.state),
                });
              }
            }
          });
        });
      }}
    >
      {singleDirty?.unsavedDetail && <p className="field-help">{singleDirty.unsavedDetail}</p>}
    </UnsavedDialog>
  );
}
