import { useQuery } from '@tanstack/react-query';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import {
  caseStaffKey,
  casesApi,
  parseCaseActionResult,
  type CaseAction,
  type CaseActionResult,
  type CaseHeader,
  type CaseStaff,
} from '../../api/cases';
import { ApiError, ConnectionError } from '../../api/client';
import { caseActionMessages as messages, errorMessage, withInquiry } from '../../api/messages';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Notice, type NoticeTone } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { areaNames } from './CaseAreaForm';

const labels = {
  handover: { title: '담당 변경', submit: '담당 변경', busy: '바꾸는 중…' },
  complete: { title: '사건 완료', submit: '완료', busy: '완료하는 중…' },
  reopen: { title: '사건 재개', submit: '재개', busy: '재개하는 중…' },
} as const;

export interface CaseActionAttempt {
  action: CaseAction;
  header: CaseHeader;
  opener: HTMLElement;
  wasAdmin: boolean;
}

function staffLabel(staff: CaseStaff): string {
  return staff.name + (staff.suspended ? ' (사용 중지)' : '');
}

export function CaseActionButtons({
  header,
  canManage,
  roleRevoked,
  areaPending,
  preparing,
  actionPending,
  onOpen,
}: {
  header: CaseHeader;
  canManage: boolean;
  roleRevoked: boolean;
  areaPending: boolean;
  preparing: boolean;
  actionPending: boolean;
  onOpen: (action: CaseAction, opener: HTMLElement) => void;
}) {
  const reasonId = useId();
  const areaReasonId = useId();
  const stateAction = header.status === 'completed' ? 'reopen' : 'complete';
  const reason = !canManage
    ? [
        roleRevoked ? messages.roleRevokedReason : '',
        messages.authority(staffLabel(header.assignee)),
      ]
        .filter(Boolean)
        .join(' ')
    : preparing
      ? messages.beforeSaving
      : actionPending
        ? messages.actionPending
        : '';
  const areaReason = !reason && areaPending ? messages.beforePending : '';

  return (
    <section className="page-header-actions" aria-label="사건 상태·담당 변경">
      <div className="btn-row btn-row-end">
        <Button
          key={stateAction}
          blocked={!!reason || !!areaReason}
          aria-describedby={reason ? reasonId : areaReason ? areaReasonId : undefined}
          onClick={(event) => onOpen(stateAction, event.currentTarget)}
        >
          {labels[stateAction].title}
        </Button>
        <Button
          blocked={!!reason}
          aria-describedby={reason ? reasonId : undefined}
          onClick={(event) => onOpen('handover', event.currentTarget)}
        >
          담당 변경
        </Button>
      </div>
      {reason && (
        <span className="reason" id={reasonId}>
          {reason}
        </span>
      )}
      {areaReason && (
        <span className="reason" id={areaReasonId}>
          {areaReason}
        </span>
      )}
    </section>
  );
}

export function BeforeCaseAction({
  attempt,
  tab,
  canSave,
  onCancel,
  onSave,
  onDiscard,
}: {
  attempt: CaseActionAttempt;
  tab: keyof typeof areaNames;
  canSave: boolean;
  onCancel: () => void;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  const saveReason = useId();
  return (
    <Dialog
      title={`${labels[attempt.action].title} 전에 확인하세요`}
      opener={attempt.opener}
      initialFocusRef={cancel}
      onCancel={onCancel}
      actions={
        <>
          <Button ref={cancel} onClick={onCancel}>
            취소
          </Button>
          <Button onClick={onDiscard}>버리고 진행</Button>
          <Button
            variant="primary"
            blocked={!canSave}
            aria-describedby={canSave ? undefined : saveReason}
            onClick={onSave}
          >
            저장하고 진행
          </Button>
        </>
      }
    >
      <p>
        {areaNames[tab]} 영역에 저장하지 않은 수정이 있습니다. 저장한 뒤 진행할까요, 수정을 버리고
        진행할까요?
      </p>
      {!canSave && (
        <p className="reason" id={saveReason}>
          {messages.beforeUnavailable}
        </p>
      )}
    </Dialog>
  );
}

function actionFailure(error: ApiError, attempt: CaseActionAttempt, adminNow: boolean): string {
  if (error.code === 'CASE_STATE_CHANGED') {
    let current: CaseActionResult | undefined;
    try {
      current = parseCaseActionResult(error.details['current']);
    } catch {
      return messages.stateConflict;
    }
    if (attempt.action === 'handover') return messages.ownerChanged(staffLabel(current.assignee));
    return current.status === attempt.header.status
      ? messages.stateConflict
      : messages.stateChanged;
  }
  if (error.code === 'NOT_CASE_OWNER')
    return attempt.wasAdmin && !adminNow ? messages.adminLost : messages.ownerLost;
  if (error.code === 'ASSIGNEE_UNAVAILABLE') return messages.stopped;
  if (error.code === 'VALIDATION_FAILED' && attempt.action === 'handover') return messages.same;
  if (error.code === 'NOT_DONE') return messages.confirmedAbsent;
  if (error.code === 'SERVER_ERROR')
    return attempt.action === 'handover' ? messages.handoverFailed : messages.statusFailed;
  return errorMessage(error.code, error.status);
}

interface CaseActionNoticeData {
  tone: NoticeTone;
  text: string;
  canCheck?: boolean;
}

// 요청 단위는 확인 창이 닫혀도 S-32가 보유합니다. 결과 확인과 이동 보호는 같은 단위를 사용합니다.
export function useCaseActions(
  caseId: string,
  onChanged: (action: CaseAction, result: CaseActionResult, confirmedByCheck: boolean) => void,
  onRejected: (error: ApiError) => void,
) {
  const runtime = useAppRuntime();
  const toast = useToast();
  const api = casesApi(runtime.api);
  const [attempt, setAttempt] = useState<CaseActionAttempt | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const confirmedByCheck = useRef(false);
  function close() {
    setAttempt(null);
    setShowDialog(false);
  }

  const flow = useSaveUnit(
    {
      id: `case-action:${caseId}`,
      action: attempt ? labels[attempt.action].title : '사건 처리',
      scope: 'business',
      guardDraft: false,
      focusResult: () => noticeRef.current?.focus(),
    },
    {
      initial: { value: { id: '', name: '' }, version: 0 },
      normalize: (value) => value,
      send: async ({ input, requestId, isCurrent }) => {
        if (!attempt) throw new Error('처리할 사건 행동이 없습니다.');
        confirmedByCheck.current = false;
        const { action, header } = attempt;
        try {
          return await api.act(
            header.id,
            action,
            { assigneeId: header.assignee.id, status: header.status },
            input.id,
            { requestId, isCurrent },
          );
        } catch (error) {
          if (error instanceof ApiError && isCurrent()) {
            onRejected(error);
            if (error.code === 'ASSIGNEE_UNAVAILABLE') {
              void runtime.queryClient.invalidateQueries({ queryKey: caseStaffKey });
              throw new ApiError(error.status, error.code, error.traceId, { rejectedId: input.id });
            }
          }
          throw error;
        }
      },
      check: async (requestId, isCurrent) => {
        const check = await runtime.api.checkRequest(requestId, isCurrent);
        if (check.status === 'done') {
          if (check.resultStatus !== 200) throw new ConnectionError();
          if (isCurrent()) confirmedByCheck.current = true;
        }
        return check;
      },
      accept: (raw, value) => {
        const result = parseCaseActionResult(raw);
        const action = attempt?.action;
        if (
          !action ||
          (action === 'complete' && result.status !== 'completed') ||
          (action === 'reopen' && result.status !== 'in_progress') ||
          (action === 'handover' && result.assignee.id !== value.id)
        )
          throw new ConnectionError();
        onChanged(action, result, confirmedByCheck.current);
        toast.show(
          action === 'handover'
            ? `담당자를 ${result.assignee.name}(으)로 바꿨습니다.`
            : action === 'complete'
              ? '사건을 완료했습니다.'
              : '사건을 재개했습니다.',
        );
        close();
        return { value, version: 0 };
      },
      readLatest: () =>
        Promise.reject(new Error('사건의 특별 행동은 영역 버전을 사용하지 않습니다.')),
      invalidate: () => undefined,
    },
  );

  const { state } = flow;
  const error = 'error' in state ? state.error : undefined;
  const checking = state.kind === 'checking';
  const unknown = state.kind === 'unknown';
  const saving = state.kind === 'saving';
  const awaitingResult = checking || unknown;
  if (showDialog && awaitingResult) setShowDialog(false);
  const dialog = showDialog && !awaitingResult ? attempt : null;
  const actionPending = saving || awaitingResult;
  const outcomeNotice: CaseActionNoticeData | null = checking
    ? { tone: 'neutral', text: messages.checking }
    : unknown
      ? { tone: 'warning', text: withInquiry(messages.unknown, flow.inquiryId), canCheck: true }
      : attempt && !showDialog && error
        ? {
            tone: 'error',
            text: withInquiry(
              actionFailure(error, attempt, runtime.getSnapshot().account?.role === 'admin'),
              flow.inquiryId,
            ),
          }
        : null;

  function open(next: CaseActionAttempt) {
    if (dialog || actionPending) return;
    const previous = attempt?.header;
    const preserveSelection =
      error?.code === 'NOT_DONE' &&
      attempt?.action === next.action &&
      previous?.assignee.id === next.header.assignee.id &&
      previous.status === next.header.status;
    flow.replaceBaseline(
      { value: (preserveSelection && flow.input) || { id: '', name: '' }, version: 0 },
      { notify: false, reopenClosed: true },
    );
    setAttempt((opened) => (opened === attempt ? next : opened));
    setShowDialog(true);
  }

  return { dialog, outcomeNotice, noticeRef, actionPending, open, close, flow, saving, error };
}

type CaseActionController = ReturnType<typeof useCaseActions>;

export function CaseActionNotice({ controller }: { controller: CaseActionController }) {
  const { outcomeNotice, noticeRef, flow } = controller;
  const text = outcomeNotice?.text;
  const focusKey = flow.focusKey;
  useLayoutEffect(() => {
    if (text && !noticeRef.current?.closest('[inert], [aria-hidden="true"]')) {
      noticeRef.current?.focus();
    }
  }, [text, focusKey, noticeRef]);

  if (!outcomeNotice) return null;
  return (
    <Notice
      tone={outcomeNotice.tone}
      ref={noticeRef}
      actions={
        outcomeNotice.canCheck && (
          <Button size="sm" onClick={() => void flow.checkNow()}>
            다시 확인
          </Button>
        )
      }
    >
      {outcomeNotice.text}
    </Notice>
  );
}

export function CaseActionDialog({
  attempt,
  current,
  canManage,
  controller,
}: {
  attempt: CaseActionAttempt;
  current: CaseHeader;
  canManage: boolean;
  controller: CaseActionController;
}) {
  const runtime = useAppRuntime();
  const api = casesApi(runtime.api);
  const { action, header, opener } = attempt;
  const { flow, saving, error } = controller;
  const label = labels[action];
  const handover = action === 'handover';
  const selectId = useId();
  const errorId = useId();
  const savingId = useId();
  const select = useRef<HTMLSelectElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const staffFocusInitialized = useRef(false);
  const staff = useQuery({
    queryKey: caseStaffKey,
    queryFn: ({ signal }) => api.staff(signal),
    gcTime: 0,
    enabled: handover,
  });
  const staffError = staff.error instanceof ApiError ? staff.error : undefined;
  const final = error?.code === 'CASE_STATE_CHANGED' || error?.code === 'NOT_CASE_OWNER';
  const picked = flow.input?.id ?? '';
  const people = staff.data?.filter((person) => !person.suspended) ?? [];
  const person = people.find((candidate) => candidate.id === picked);
  const same = picked !== '' && picked === header.assignee.id;
  const unavailable =
    error?.code === 'ASSIGNEE_UNAVAILABLE' && picked === error.details['rejectedId'];
  const pickedSuspended =
    unavailable || staff.data?.some((candidate) => candidate.id === picked && candidate.suspended);
  const permissionNotice = !canManage && !final && !saving;
  const adminNow = runtime.getSnapshot().account?.role === 'admin';
  const noticeText =
    error && (error.code !== 'ASSIGNEE_UNAVAILABLE' || unavailable)
      ? actionFailure(error, attempt, adminNow)
      : '';

  useLayoutEffect(() => {
    if (final || permissionNotice) cancel.current?.focus();
    else if (flow.focus === 'first-error' && handover) select.current?.focus();
    else if (flow.focus) notice.current?.focus();
  }, [final, flow.focus, flow.focusKey, handover, permissionNotice]);

  const staffReady = staff.data !== undefined;
  useLayoutEffect(() => {
    if (!handover || !staffReady || staffFocusInitialized.current) return;
    staffFocusInitialized.current = true;
    if (document.activeElement === cancel.current && !permissionNotice && !saving)
      select.current?.focus();
  }, [handover, staffReady, permissionNotice, saving]);

  const name = current.name || `이름 없는 사건 · ${current.createdDate}`;
  const currentOwner = staffLabel(current.assignee);
  const savingReason = saving ? savingId : undefined;

  return (
    <Dialog
      title={label.title}
      kicker={`${current.patient.name} · ${name}`}
      opener={opener}
      initialFocusRef={handover && staffReady ? select : cancel}
      returnFocusRef={controller.noticeRef}
      cancelDisabledBy={savingReason}
      onCancel={controller.close}
      actions={
        <>
          <Button
            ref={cancel}
            blocked={saving}
            aria-describedby={savingReason}
            onClick={controller.close}
          >
            {final || permissionNotice ? '닫기' : '취소'}
          </Button>
          {!final && !permissionNotice && (
            <Button
              variant="primary"
              busy={saving}
              busyLabel={label.busy}
              disabled={!saving && handover && (!person || same || unavailable)}
              blocked={!flow.canSave && !saving}
              aria-describedby={savingReason}
              onClick={() => void flow.save()}
            >
              {label.submit}
            </Button>
          )}
        </>
      }
    >
      {action === 'complete' && (
        <>
          <p>
            미완료 구간이 {10 - current.progress.doneCount}개 있습니다. 미완료 구간이 있어도 완료할
            수 있습니다.
          </p>
          <p>
            완료하면 관리자를 포함한 모든 직원이 진행정보를 수정할 수 없습니다. 기본정보, 재해일지,
            작성 문서는 계속 수정할 수 있습니다.
          </p>
        </>
      )}
      {action === 'reopen' && (
        <p>
          사건을 진행 중으로 바꿉니다. 기존 진행정보는 그대로 두고, 모든 직원이 다시 수정할 수
          있습니다.
        </p>
      )}
      {handover && (
        <>
          <label className="field-label" htmlFor={selectId}>
            새 담당자 (사용 중인 직원)
          </label>
          <select
            id={selectId}
            className="select"
            ref={select}
            value={picked}
            disabled={controller.actionPending || final || permissionNotice || !staffReady}
            aria-invalid={same || unavailable || undefined}
            aria-describedby={savingReason ?? (same || unavailable ? errorId : undefined)}
            onChange={(event) => {
              const id = event.currentTarget.value;
              flow.change({
                id,
                name: people.find((candidate) => candidate.id === id)?.name ?? '',
              });
            }}
          >
            <option value="">선택하세요</option>
            {picked && !person && (
              <option value={picked} disabled>
                {flow.input?.name}
                {pickedSuspended && ' (사용 중지)'}
              </option>
            )}
            {people.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          {same && (
            <span className="field-error" id={errorId}>
              {messages.same}
            </span>
          )}
          {staff.isPending && <Notice tone="neutral">불러오는 중입니다…</Notice>}
          {staff.isError && (
            <Notice
              tone="error"
              actions={
                <Button
                  blocked={saving}
                  aria-describedby={savingReason}
                  onClick={() => void staff.refetch()}
                >
                  다시 불러오기
                </Button>
              }
            >
              {withInquiry(messages.staffFailed, staffError?.traceId)}
            </Notice>
          )}
          <dl className="change-line">
            <div>
              <dt>현재 담당자</dt>
              <dd>{currentOwner}</dd>
            </div>
            <div>
              <dt>새 담당자</dt>
              <dd>
                <span aria-hidden="true">→ </span>
                {person?.name || flow.input?.name || '(선택 전)'}
              </dd>
            </div>
          </dl>
          <p className="field-help">
            {currentOwner}의 내 담당 사건 목록에서 빠지고, 새 담당자의 목록에 들어갑니다. 문서,
            재해일지, 진행정보와 구간 담당자는 그대로입니다. 새 담당자의 승인은 필요 없습니다.
          </p>
        </>
      )}
      {saving && (
        <span className="sr-only" id={savingId}>
          {messages.actionSaving}
        </span>
      )}
      {!permissionNotice && noticeText && (
        <Notice ref={notice} tone="error">
          <span id={unavailable && !same ? errorId : undefined}>
            {withInquiry(noticeText, flow.inquiryId)}
          </span>
        </Notice>
      )}
      {permissionNotice && (
        <Notice tone="error">
          {attempt.wasAdmin && !adminNow ? messages.adminLost : messages.ownerLost}
        </Notice>
      )}
    </Dialog>
  );
}
