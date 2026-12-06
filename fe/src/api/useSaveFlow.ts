import { useEffect, useLayoutEffect, useReducer, useRef } from 'react';
import {
  ApiError,
  ConnectionError,
  globalErrorCodes,
  parseApiError,
  record,
  type CheckResult,
} from './client';
import { apiTiming } from './config';
import { errorMessage } from './messages';
export interface Snapshot<T> {
  value: T;
  version: number;
}
export interface SaveAttempt<T> {
  input: T;
  version: number;
  requestId: string;
  isCurrent: () => boolean;
}
export interface SaveFlowOptions<T> {
  /** 대상이 바뀌면 부품의 key도 바꿉니다. 같은 인스턴스에서 대상이 바뀌면 저장을 중지합니다. */
  unitId?: string;
  saveBlocked?: boolean | undefined;
  initial: Snapshot<T>;
  normalize: (value: T) => T;
  /** 불변 File을 담은 입력처럼 저장 사본을 직접 만드는 경우에 씁니다. */
  snapshotInput?: (value: T) => T;
  /** 파일 등록은 응답이 끊긴 뒤에만 결과를 확인합니다(API 04 T15). */
  checkWhileSaving?: boolean;
  send: (attempt: SaveAttempt<T>) => Promise<unknown>;
  accept: (raw: unknown, sent: T) => Snapshot<T> & { unchanged?: boolean };
  mapFieldErrors?: (
    fields: Record<string, string>,
    error: ApiError,
    sent: T,
    input: T | undefined,
  ) => Record<string, string>;
  onSaved?: (result: { confirmed: boolean; dirty: boolean; unchanged: boolean }) => void;
  /** 저장되지 않은 오류 뒤 입력에서 버릴 부분을 고릅니다. 예: S-23의 `RRN_ACCESS_DENIED`는 번호 입력만 버립니다. */
  discardRejectedInput?: (input: T, error: ApiError) => T;
  check: (requestId: string, isCurrent: () => boolean) => Promise<CheckResult>;
  readLatest: (isCurrent: () => boolean) => Promise<Snapshot<T>>;
  invalidate: () => void;
  validate?: (value: T) => Record<string, string>;
  onGlobalError?: (error: ApiError) => void;
}
export type SaveState =
  | { kind: 'clean' | 'dirty' | 'saving' | 'checking' | 'unknown' | 'loaded' | 'closed' }
  | { kind: 'readonly'; error: ApiError }
  | { kind: 'failed' | 'invalid' | 'conflict'; error: ApiError };
export type SaveOutcome = 'saved' | 'unchanged' | 'failed' | 'pending' | 'ignored';
interface Store<T> {
  unitId: string | undefined;
  baseline: Snapshot<T> | undefined;
  input: T | undefined;
  state: SaveState;
  latest: Snapshot<T> | undefined;
  submitted: T | undefined;
  fields: Record<string, string>;
  focus: 'first-error' | 'error' | 'warning' | 'conflict' | null;
  /** 초점 요청마다 올라가는 번호. 같은 종류의 요청이 다시 와도 화면이 초점을 옮기게 합니다(I-4, 8.1 재검토 R1). */
  focusKey: number;
  inquiryId: string;
}
const forgetRequest = new Set([
  'REQUEST_CLOSED',
  'REQUEST_ID_REUSED',
  'MAIL_SEND_FAILED',
  'CODE_INCORRECT',
  'SETUP_REQUIRED',
]);
const invalidCodes = new Set([
  'VALIDATION_FAILED',
  'DUPLICATE_VALUE',
  'PASSWORD_INCORRECT',
  'CODE_INCORRECT',
  'ASSIGNEE_UNAVAILABLE',
  'FILE_TOO_LARGE',
  'FILE_UNSUPPORTED',
]);
function isDirty<T>(store: Store<T>, options: SaveFlowOptions<T>): boolean {
  return (
    store.input !== undefined &&
    store.baseline !== undefined &&
    JSON.stringify(options.normalize(store.input)) !==
      JSON.stringify(options.normalize(store.baseline.value))
  );
}
function allowed(state: SaveState): boolean {
  return ['clean', 'dirty', 'failed', 'invalid', 'loaded'].includes(state.kind);
}

/** FR-SV-05: 입력과 기준값은 저장 단위의 reducer가 소유합니다. */
export function useSaveFlow<T>(options: SaveFlowOptions<T>) {
  const [store, dispatch] = useReducer((_previous: Store<T>, next: Store<T>) => next, {
    unitId: options.unitId,
    baseline: options.initial,
    input: options.initial.value,
    state: { kind: 'clean' },
    latest: undefined,
    submitted: undefined,
    fields: {},
    focus: null,
    focusKey: 0,
    inquiryId: '',
  });
  // 연속 처리기도 같은 최신 reducer 값을 보게 합니다. 렌더 중에는 참조를 읽거나 쓰지 않습니다.
  const current = useRef(store);
  const config = useRef(options);
  const lifecycle = useRef({
    active: true,
    epoch: 0,
    revision: 0,
    request: undefined as { id: string; revision: number } | undefined,
    attempt: undefined as SaveAttempt<T> | undefined,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    checking: undefined as number | undefined,
  });
  const attemptRevision = useRef(0);
  useLayoutEffect(() => {
    if (current.current.unitId !== options.unitId) {
      if (current.current.state.kind !== 'closed') leave();
      // 이전 응답도 원래 대상의 캐시만 무효화해야 하므로 원래 설정을 보존합니다(D4).
      return;
    }
    config.current = options;
  });
  useEffect(() => {
    lifecycle.current.active = true;
    const life = lifecycle.current;
    return () => {
      life.active = false;
      life.epoch++;
      clearTimeout(life.timer);
      life.request = undefined;
      life.attempt = undefined;
    };
  }, []);
  function update(patch: Partial<Store<T>>) {
    const next = { ...current.current, ...patch };
    if (patch.focus) next.focusKey = current.current.focusKey + 1;
    current.current = next;
    dispatch(next);
  }
  function cancelTimer() {
    clearTimeout(lifecycle.current.timer);
    lifecycle.current.timer = undefined;
  }
  function leave() {
    const life = lifecycle.current;
    life.epoch++;
    cancelTimer();
    life.request = undefined;
    life.attempt = undefined;
    life.checking = undefined;
    update({
      baseline: undefined,
      input: undefined,
      latest: undefined,
      submitted: undefined,
      fields: {},
      focus: null,
      inquiryId: '',
      state: { kind: 'closed' },
    });
  }
  function change(input: T | ((previous: T) => T), field?: string) {
    const { state, input: previous } = current.current;
    if (['saving', 'readonly', 'closed'].includes(state.kind)) return;
    // 같은 값으로 불러도 수정 번호를 올립니다. S-03은 이것으로 다음 요청에 새 번호를 씁니다(RecoveryEmailForm).
    if (typeof input === 'function' && previous === undefined) return;
    const next = typeof input === 'function' ? (input as (value: T) => T)(previous as T) : input;
    lifecycle.current.revision++;
    const fields = { ...current.current.fields };
    if (field) delete fields[field];
    update({ input: next, fields, focus: null });
    if (state.kind === 'clean' || state.kind === 'dirty')
      update({ state: { kind: isDirty(current.current, config.current) ? 'dirty' : 'clean' } });
  }
  function global(error: ApiError): boolean {
    if (!globalErrorCodes.has(error.code)) return false;
    lifecycle.current.request = undefined;
    cancelTimer();
    if (!error.handled) config.current.onGlobalError?.(error);
    if (error.code === 'SETUP_REQUIRED' && error.details['step'] !== 'change_password') {
      update({ state: { kind: 'readonly', error }, focus: null });
    } else if (error.code === 'ADMIN_REQUIRED') {
      update({ state: { kind: 'readonly', error }, focus: null });
    } else {
      leave();
    }
    return true;
  }
  async function failure(error: unknown, attempt: SaveAttempt<T>): Promise<void> {
    if (!attempt.isCurrent()) {
      config.current.invalidate();
      return;
    }
    const apiError =
      error instanceof ApiError
        ? error
        : new ApiError(500, 'SERVER_ERROR', attempt.requestId.slice(0, 8));
    update({ inquiryId: apiError.traceId || attempt.requestId.slice(0, 8) });
    if (global(apiError)) return;
    if (forgetRequest.has(apiError.code)) lifecycle.current.request = undefined;
    if (apiError.code === 'TARGET_DELETED' || apiError.code === 'JOB_ENDED') {
      leave();
      return;
    }
    if (apiError.code === 'NOT_CASE_OWNER' || apiError.code === 'CASE_COMPLETED') {
      update({ state: { kind: 'readonly', error: apiError }, focus: null });
      return;
    }
    if (apiError.code === 'VERSION_CONFLICT') {
      update({
        state: { kind: 'conflict', error: apiError },
        focus: 'conflict',
        latest: undefined,
      });
      try {
        const latest = await config.current.readLatest(attempt.isCurrent);
        if (attempt.isCurrent()) update({ latest });
      } catch (readError) {
        if (attempt.isCurrent()) {
          const next =
            readError instanceof ApiError ? readError : new ApiError(500, 'SERVER_ERROR');
          if (
            ![
              'TARGET_DELETED',
              'JOB_ENDED',
              'NOT_CASE_OWNER',
              'CASE_COMPLETED',
              ...globalErrorCodes,
            ].includes(next.code)
          ) {
            update({ state: { kind: 'conflict', error: next }, focus: 'conflict' });
          } else {
            await failure(next, attempt);
          }
        }
      }
      return;
    }
    const kind = invalidCodes.has(apiError.code) ? 'invalid' : 'failed';
    const previousInput = current.current.input;
    const cleanedInput =
      previousInput === undefined
        ? undefined
        : (config.current.discardRejectedInput?.(previousInput, apiError) ?? previousInput);
    if (cleanedInput !== previousInput) lifecycle.current.revision++;
    const fields: Record<string, string> = {};
    const rawFields = apiError.details['fields'];
    if (Array.isArray(rawFields)) {
      for (const item of rawFields) {
        const field = record(item)['field'];
        if (typeof field === 'string') fields[field] = errorMessage(apiError.code, apiError.status);
      }
    }
    if (typeof apiError.details['field'] === 'string')
      fields[apiError.details['field']] = apiError.message;
    update({
      state: { kind, error: apiError },
      input: cleanedInput,
      fields:
        config.current.mapFieldErrors?.(fields, apiError, attempt.input, cleanedInput) ?? fields,
      focus: kind === 'invalid' ? 'first-error' : 'error',
    });
  }
  function success(raw: unknown, attempt: SaveAttempt<T>, confirmed = false) {
    if (!attempt.isCurrent()) {
      config.current.invalidate();
      return;
    }
    let receipt: Snapshot<T> & { unchanged?: boolean };
    try {
      receipt = config.current.accept(raw, attempt.input);
    } catch {
      throw new ConnectionError();
    }
    const { value, version, unchanged = false } = receipt;
    const baseline = { value, version };
    lifecycle.current.request = undefined;
    lifecycle.current.attempt = undefined;
    cancelTimer();
    const input =
      lifecycle.current.revision === attemptRevision.current
        ? baseline.value
        : current.current.input;
    update({ baseline, input, latest: undefined, submitted: undefined, fields: {}, focus: null });
    const dirty = isDirty(current.current, config.current);
    update({ state: { kind: dirty ? 'dirty' : 'clean' } });
    config.current.onSaved?.({ confirmed, dirty, unchanged });
    config.current.invalidate();
    lifecycle.current.epoch++;
    return dirty ? 'pending' : unchanged ? 'unchanged' : 'saved';
  }
  async function confirm(attempt: SaveAttempt<T>): Promise<'finished' | 'retry'> {
    const life = lifecycle.current;
    if (!attempt.isCurrent() || life.checking === life.epoch) return 'finished';
    const checkEpoch = life.epoch;
    life.checking = checkEpoch;
    try {
      const result = await config.current.check(attempt.requestId, attempt.isCurrent);
      if (!attempt.isCurrent()) {
        config.current.invalidate();
        return 'finished';
      }
      // API 공통 규칙 4절: 서버는 처리 중인 원래 요청이 끝날 때까지 기다려 답하고, not_done 뒤 도착한 원래
      // 요청은 REQUEST_CLOSED로 거절합니다. 그래서 저장 중에 확인했어도 not_done은 확정된 답입니다.
      if (result.status === 'not_done') {
        life.request = undefined;
        life.attempt = undefined;
        await failure(new ApiError(400, 'NOT_DONE', attempt.requestId.slice(0, 8)), attempt);
        life.epoch++;
      } else if (result.resultStatus >= 400) {
        await failure(parseApiError(result.result, result.resultStatus), attempt);
        life.epoch++;
      } else {
        success(result.result, attempt, true);
      }
      return 'finished';
    } catch (error) {
      if (!attempt.isCurrent()) {
        config.current.invalidate();
        return 'finished';
      }
      if (error instanceof ApiError && global(error)) return 'finished';
      if (error instanceof ConnectionError) return 'retry';
      if (error instanceof ApiError && error.code === 'REQUEST_ID_REUSED') {
        await failure(error, attempt);
        return 'finished';
      }
      update({
        state: { kind: 'unknown' },
        focus: 'warning',
        inquiryId:
          error instanceof ApiError
            ? error.traceId || attempt.requestId.slice(0, 8)
            : attempt.requestId.slice(0, 8),
      });
      return 'finished';
    } finally {
      // 이전 확인 응답이 새 저장의 확인 잠금을 지우지 않게 요청 세대를 비교합니다.
      if (life.checking === checkEpoch) life.checking = undefined;
    }
  }
  function schedule(attempt: SaveAttempt<T>, index: number) {
    const delay = apiTiming.checkDelaysMs[index];
    if (delay === undefined) {
      update({ state: { kind: 'unknown' }, focus: 'warning' });
      return;
    }
    lifecycle.current.timer = setTimeout(() => {
      lifecycle.current.timer = undefined;
      void confirm(attempt).then((result) => {
        if (result === 'retry' && attempt.isCurrent()) schedule(attempt, index + 1);
      });
    }, delay);
  }
  async function save(): Promise<SaveOutcome> {
    const value = current.current;
    if (value.unitId !== config.current.unitId || config.current.saveBlocked) return 'ignored';
    if (!allowed(value.state) || value.input === undefined || !value.baseline) return 'ignored';
    const fields = config.current.validate?.(value.input) ?? {};
    if (Object.keys(fields).length) {
      update({
        fields,
        state: { kind: 'invalid', error: new ApiError(400, 'VALIDATION_FAILED') },
        focus: 'first-error',
      });
      return 'failed';
    }
    const life = lifecycle.current;
    if (!life.request || life.request.revision !== life.revision)
      life.request = { id: crypto.randomUUID(), revision: life.revision };
    const epoch = ++life.epoch;
    attemptRevision.current = life.revision;
    const normalized = config.current.normalize(value.input);
    const attempt: SaveAttempt<T> = {
      input: config.current.snapshotInput?.(normalized) ?? structuredClone(normalized),
      version: value.baseline.version,
      requestId: life.request.id,
      isCurrent: () => life.active && life.epoch === epoch,
    };
    life.attempt = attempt;
    update({
      state: { kind: 'saving' },
      submitted: attempt.input,
      fields: {},
      focus: null,
      inquiryId: attempt.requestId.slice(0, 8),
    });
    try {
      const result = await config.current.send(attempt);
      return success(result, attempt) ?? 'ignored';
    } catch (error) {
      if (!attempt.isCurrent()) {
        config.current.invalidate();
        return 'ignored';
      }
      if (error instanceof ConnectionError) {
        update({ state: { kind: 'checking' } });
        if (life.checking !== life.epoch) schedule(attempt, 0);
        return 'pending';
      }
      await failure(error, attempt);
      return 'failed';
    }
  }
  async function checkNow() {
    const attempt = lifecycle.current.attempt;
    if (!attempt || !['saving', 'checking', 'unknown'].includes(current.current.state.kind)) return;
    if (current.current.state.kind === 'saving' && config.current.checkWhileSaving === false)
      return;
    cancelTimer();
    update({ state: { kind: 'checking' }, focus: null });
    if ((await confirm(attempt)) === 'retry' && attempt.isCurrent())
      update({ state: { kind: 'unknown' }, focus: 'warning' });
  }
  /** 같은 화면의 다른 요청이 확정한 변경을 입력과 서버 기준에 함께 반영합니다(C3, FR-SV-22). */
  function amend(transform: (snapshot: Snapshot<T>) => Snapshot<T>, amendInput: (input: T) => T) {
    const { input, baseline, latest, state } = current.current;
    if (input === undefined || !baseline || state.kind === 'closed') return;
    const nextInput = amendInput(input);
    const nextBaseline = transform(baseline);
    if (nextInput !== input || nextBaseline.version !== baseline.version)
      lifecycle.current.revision++;
    update({
      input: nextInput,
      baseline: nextBaseline,
      latest: latest && transform(latest),
    });
    if (state.kind === 'clean' || state.kind === 'dirty')
      update({ state: { kind: isDirty(current.current, config.current) ? 'dirty' : 'clean' } });
  }
  function loadLatest() {
    const latest = current.current.latest;
    if (!latest || current.current.state.kind !== 'conflict') return;
    replaceBaseline(latest);
  }
  function replaceBaseline(latest: Snapshot<T>, { notify = true, reopenClosed = false } = {}) {
    const { kind } = current.current.state;
    if (['saving', 'checking', 'unknown'].includes(kind) || (kind === 'closed' && !reopenClosed))
      return;
    lifecycle.current.revision++;
    lifecycle.current.request = undefined;
    update({
      baseline: latest,
      input: latest.value,
      state: { kind: notify ? 'loaded' : 'clean' },
      fields: {},
      focus: notify ? 'warning' : null,
    });
  }
  async function retryLatest() {
    if (current.current.state.kind !== 'conflict') return;
    const epoch = lifecycle.current.epoch;
    const isCurrent = () => lifecycle.current.active && lifecycle.current.epoch === epoch;
    try {
      const latest = await config.current.readLatest(isCurrent);
      if (isCurrent()) update({ latest });
    } catch (error) {
      if (isCurrent() && error instanceof ApiError) {
        if (error.code === 'TARGET_DELETED' || error.code === 'JOB_ENDED') leave();
        else if (error.code === 'NOT_CASE_OWNER' || error.code === 'CASE_COMPLETED')
          update({ state: { kind: 'readonly', error } });
        else if (!global(error))
          update({
            state: { kind: 'conflict', error },
            inquiryId: error.traceId,
            focus: 'conflict',
          });
      }
    }
  }
  /** 자료를 변경하지 않는 요청(C13)도 같은 기준값 충돌 비교를 사용합니다. */
  function compareLatest(error: ApiError) {
    if (error.code !== 'VERSION_CONFLICT' || !allowed(current.current.state)) return;
    lifecycle.current.epoch++;
    lifecycle.current.request = undefined;
    update({
      state: { kind: 'conflict', error },
      latest: undefined,
      submitted: undefined,
      inquiryId: error.traceId,
      focus: 'conflict',
    });
    return retryLatest();
  }
  function resume() {
    if (
      current.current.state.kind === 'readonly' &&
      current.current.state.error.code === 'SETUP_REQUIRED'
    )
      update({
        state: { kind: isDirty(current.current, config.current) ? 'dirty' : 'clean' },
        focus: null,
      });
  }
  return {
    input: store.input,
    baseline: store.baseline,
    state: store.state,
    latest: store.latest,
    submitted: store.submitted,
    fields: store.fields,
    focus: store.focus,
    focusKey: store.focusKey,
    inquiryId: store.inquiryId,
    dirty: isDirty(store, options),
    canSave: !options.saveBlocked && allowed(store.state),
    notice: saveNotice(store.state),
    change,
    save,
    checkNow,
    loadLatest,
    replaceBaseline,
    amend,
    leave,
    resume,
    retryLatest,
    compareLatest,
    readInputState: () => ({
      dirty: isDirty(current.current, config.current),
      kind: current.current.state.kind,
    }),
  };
}

// F04 2절과 I-2. 화면마다 안내의 색과 역할을 다시 정하지 않도록 저장 상태에서 한 번만 고릅니다.
export function saveNotice(
  state: SaveState,
): { tone: 'neutral' | 'warning' | 'error'; message: string } | null {
  switch (state.kind) {
    case 'checking':
      return { tone: 'neutral', message: '응답이 끊겨 저장 결과를 확인 중입니다…' };
    case 'unknown':
      return { tone: 'warning', message: errorMessage('UNKNOWN_RESULT') };
    case 'loaded':
      return {
        tone: 'warning',
        message: '최신 내용을 불러왔습니다. 필요한 내용을 확인한 뒤 저장하세요.',
      };
    case 'failed':
    case 'invalid':
    case 'conflict':
      return { tone: 'error', message: state.error.message };
    case 'readonly':
      return { tone: 'neutral', message: state.error.message };
    default:
      return null;
  }
}
