import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { AppRuntime, SaveUnit } from './runtime';
import {
  useSaveFlow,
  type SaveFlowOptions,
  type SaveOutcome,
  type SaveState,
} from '../api/useSaveFlow';

const Context = createContext<AppRuntime | null>(null);
export function AppRuntimeProvider({
  runtime,
  children,
}: {
  runtime: AppRuntime;
  children: ReactNode;
}) {
  return <Context value={runtime}>{children}</Context>;
}
export function useAppRuntime(): AppRuntime {
  const runtime = useContext(Context);
  if (!runtime) throw new Error('앱 공통 공급자가 필요합니다.');
  return runtime;
}
export function useAppSnapshot() {
  const runtime = useAppRuntime();
  return useSyncExternalStore(runtime.subscribe, runtime.getSnapshot);
}
function savePhase(kind: SaveState['kind']): SaveUnit['phase'] {
  return kind === 'saving'
    ? 'saving'
    : kind === 'checking' || kind === 'unknown'
      ? 'unknown'
      : 'idle';
}

/**
 * 업무 화면은 이 훅으로 저장 단위를 등록해 이동·전역 정리와 연결합니다.
 * `alsoUnsaved`는 입력값이 기준값과 같아도 떠나면 잃는 것이 있는 화면에서 씁니다.
 * 예: S-23 시안은 최신 내용을 불러온 뒤 폼 옆 "내 입력"이 남아 있으면 저장 전까지 미저장으로 봅니다.
 */
export function useSaveUnit<T>(
  identity: Pick<
    SaveUnit,
    | 'id'
    | 'action'
    | 'scope'
    | 'kicker'
    | 'unsavedTitle'
    | 'unsavedHelp'
    | 'saveLabel'
    | 'focusResult'
  > & {
    /** 저장이 막힌 상태에는 저장을 묻지 않고 공용 문구를 쓸 수 있습니다(S-51). */
    unsavedMessage?: string | ((canSave: boolean) => string | undefined);
    alsoUnsaved?: boolean;
    /** 확인 창의 선택값은 미저장 이동의 저장 대상으로 삼지 않습니다. 요청 결과는 계속 확인합니다. */
    guardDraft?: boolean;
    saveBlocked?: boolean;
    /** 이동 창의 저장에도 화면에서 쓰는 확인 절차가 필요한 경우입니다(S-31). */
    saveForLeave?: (save: () => Promise<SaveOutcome>) => Promise<SaveOutcome>;
    /** 저장 상태에 따라 미저장 이동 창에 덧붙일 문단. 예: S-23 충돌 때 "지금은 저장하고 나갈 수 없습니다". */
    unsavedDetail?: (kind: SaveState['kind']) => string | undefined;
  },
  options: SaveFlowOptions<T>,
) {
  const runtime = useAppRuntime();
  const saveFlow = useSaveFlow({
    ...options,
    unitId: identity.id,
    saveBlocked: identity.saveBlocked,
    onGlobalError: (error) => runtime.handleGlobalError(error),
  });
  const flow = {
    ...saveFlow,
    inputDirty: saveFlow.dirty,
    dirty: saveFlow.dirty || Boolean(identity.alsoUnsaved),
  };
  const { id, action, scope, kicker, unsavedTitle, unsavedHelp, saveLabel } = identity;
  // 화면이 매 렌더 새로 만드는 함수라 등록 정보에는 넣지 않고 최신 함수를 부르는 고정 함수를 넘깁니다.
  const focusResultRef = useRef(identity.focusResult);
  const saveForLeaveRef = useRef(identity.saveForLeave);
  useLayoutEffect(() => {
    focusResultRef.current = identity.focusResult;
    saveForLeaveRef.current = identity.saveForLeave;
  });
  const { dirty, canSave, save, checkNow, leave, resume } = flow;
  const unsavedMessage =
    typeof identity.unsavedMessage === 'function'
      ? identity.unsavedMessage(canSave)
      : identity.unsavedMessage;
  const kind = flow.state.kind;
  const unsavedDetail = identity.unsavedDetail?.(kind);
  const phase = savePhase(kind);
  // 등록 정보가 바뀔 때만 다시 등록합니다. 함수는 매 렌더 새로 만들어지지만 저장 흐름의 ref를 읽어
  // 이전 함수도 같은 결과를 냅니다. 전역 정리로 닫힌 단위는 다시 등록하지 않습니다.
  useLayoutEffect(() => {
    if (kind === 'closed') {
      runtime.removeUnit(id);
      return;
    }
    runtime.putUnit({
      id,
      action,
      scope,
      kicker,
      unsavedTitle,
      unsavedMessage,
      unsavedDetail,
      unsavedHelp,
      saveLabel,
      focusResult: () => focusResultRef.current?.(),
      dirty: identity.guardDraft !== false && dirty,
      canSave,
      phase,
      readInputState: () => {
        const state = flow.readInputState();
        return { dirty: state.dirty, phase: savePhase(state.kind) };
      },
      save: () => saveForLeaveRef.current?.(save) ?? save(),
      check: checkNow,
      leave,
      resume,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 함수는 위 설명대로 일부러 뺍니다.
  }, [
    runtime,
    id,
    action,
    scope,
    kicker,
    unsavedTitle,
    unsavedMessage,
    unsavedDetail,
    unsavedHelp,
    saveLabel,
    dirty,
    identity.guardDraft,
    canSave,
    phase,
    kind,
  ]);
  useEffect(() => () => runtime.removeUnit(id), [runtime, id]);
  return flow;
}
