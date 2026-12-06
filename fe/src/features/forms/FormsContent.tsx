import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLayoutEffect, useRef, useState } from 'react';
import { ApiError, parseApiError } from '../../api/client';
import {
  formsApi,
  formsKey,
  parseFormRemoved,
  parseFormState,
  type FormCreated,
  type FormMeta,
  type FormRow,
} from '../../api/forms';
import { formMessages as text, withInquiry } from '../../api/messages';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { FormRegistration } from './FormRegistration';
import { FormsList, stateLabel, type FormAction } from './FormsList';

const successText = {
  suspend: '양식 사용을 중지했습니다. 새 작성에서 고를 수 없습니다.',
  resume: '양식을 다시 사용합니다.',
  delete: '양식을 삭제했습니다.',
};
const korean = new Intl.Collator('ko');
const initial = { value: null, version: 0 };
type DeleteChoice = {
  action: Extract<FormAction, { kind: 'delete' }>;
  name: string;
  opener: HTMLButtonElement;
};
type StateConflict = { id: string; reload: boolean; inquiry: string };

export function FormsContent() {
  const runtime = useAppRuntime();
  const cache = useQueryClient();
  const toast = useToast();
  const api = formsApi(runtime.api);
  const noticeRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const lastAction = useRef<FormAction | null>(null);
  const [deleteChoice, setDeleteChoice] = useState<DeleteChoice>();
  const [deleted, setDeleted] = useState<{ index: number; inquiry?: string }>();
  const [conflict, setConflict] = useState<StateConflict>();
  const list = useQuery({
    queryKey: formsKey,
    queryFn: ({ signal }) => api.list(() => !signal.aborted, signal),
    staleTime: Infinity,
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
  });

  function updateItems(transform: (items: FormRow[]) => FormRow[], refresh = false) {
    cache.setQueryData<{ items: FormRow[] }>(formsKey, (previous) =>
      previous ? { items: transform(previous.items) } : undefined,
    );
    // 저장 전에 시작한 C4가 확인한 행을 되돌리지 않도록 새로 읽습니다.
    const reading = cache.isFetching({ queryKey: formsKey, exact: true }) > 0;
    if (reading || refresh) {
      if (reading && cache.getQueryData(formsKey) === undefined) {
        void cache.cancelQueries({ queryKey: formsKey, exact: true }).then(() => list.refetch());
      } else {
        void list.refetch();
      }
    }
  }

  function removeRow(id: string, inquiry?: string) {
    const index =
      cache.getQueryData<{ items: FormRow[] }>(formsKey)?.items.findIndex((row) => row.id === id) ??
      -1;
    updateItems((items) => items.filter((row) => row.id !== id));
    setDeleted(inquiry === undefined ? { index } : { index, inquiry });
  }

  async function refreshConflict(id: string, inquiry: string, isCurrent: () => boolean) {
    const result = await list.refetch();
    if (!isCurrent()) return;
    setConflict({
      id,
      reload: result.isError,
      inquiry,
    });
  }

  async function handleFailure(
    error: unknown,
    action: FormAction,
    requestId: string,
    isCurrent: () => boolean,
  ) {
    if (!(error instanceof ApiError) || !isCurrent()) return;
    const inquiry = error.traceId || requestId.slice(0, 8);
    if (error.code === 'TARGET_DELETED' && error.details['target'] === 'form') {
      removeRow(action.id, inquiry);
    } else if (error.code === 'FORM_STATE_CHANGED') {
      await refreshConflict(action.id, inquiry, isCurrent);
    }
  }

  const flow = useSaveUnit<FormAction | null>(
    {
      id: 'form-actions',
      action: '처리',
      scope: 'admin',
      guardDraft: false,
      focusResult: () => noticeRef.current?.focus(),
    },
    {
      initial,
      normalize: (action) => action,
      send: async ({ input, requestId, isCurrent }) => {
        if (!input) throw new TypeError('처리할 양식이 없습니다.');
        lastAction.current = input;
        const current = { requestId, isCurrent };
        try {
          if (input.kind === 'delete') return await api.remove(input.id, current);
          return input.kind === 'suspend'
            ? await api.suspend(input.id, { expected: { status: input.status } }, current)
            : await api.resume(input.id, { expected: { status: 'suspended' } }, current);
        } catch (error) {
          await handleFailure(error, input, requestId, isCurrent);
          throw error;
        }
      },
      check: async (requestId, isCurrent) => {
        const result = await runtime.api.checkRequest(requestId, isCurrent);
        if (lastAction.current && result.status === 'done' && result.resultStatus >= 400) {
          await handleFailure(
            parseApiError(result.result, result.resultStatus),
            lastAction.current,
            requestId,
            isCurrent,
          );
        }
        return result;
      },
      accept: (raw, action) => {
        if (!action) throw new TypeError('처리할 양식이 없습니다.');
        if (action.kind === 'delete') {
          parseFormRemoved(raw);
          removeRow(action.id);
        } else {
          const { status } = parseFormState(raw);
          // 다시 사용한 행은 C4에서 적용 전 설정이 남았는지 확인합니다.
          updateItems(
            (items) => items.map((row) => (row.id === action.id ? { ...row, status } : row)),
            status === 'active',
          );
        }
        return initial;
      },
      onSaved: () => {
        if (lastAction.current) toast.show(successText[lastAction.current.kind]);
      },
      readLatest: () => Promise.reject(new Error('C6~C8은 버전을 비교하지 않습니다.')),
      invalidate: () => {},
    },
  );
  const kind = flow.state.kind;
  const busy = kind === 'saving';
  const checking = kind === 'checking';
  const unknown = kind === 'unknown';

  useLayoutEffect(() => {
    if (deleted && deleted.inquiry === undefined) {
      const names = listRef.current?.querySelectorAll<HTMLElement>('.forms-row-name');
      const next =
        names && deleted.index >= 0
          ? (names[deleted.index] ?? names[deleted.index - 1])
          : undefined;
      (next ?? document.querySelector<HTMLElement>('[data-page-title]'))?.focus();
    } else if (deleted || conflict || (flow.focusKey && flow.focus)) {
      noticeRef.current?.focus();
    }
  }, [conflict, deleted, flow.focus, flow.focusKey]);

  function submit(action: FormAction) {
    if (busy || checking || unknown || conflict?.reload) return;
    setDeleted(undefined);
    setConflict(undefined);
    if (kind === 'closed') flow.replaceBaseline(initial, { notify: false, reopenClosed: true });
    if (
      action.id !== flow.input?.id ||
      action.kind !== flow.input.kind ||
      ('status' in action && (!('status' in flow.input) || action.status !== flow.input.status))
    ) {
      flow.change(action);
    }
    void flow.save();
  }

  function registered(result: FormCreated, meta: FormMeta) {
    const row: FormRow = {
      ...result,
      name: meta.name,
      editionLabel: meta.editionLabel,
      group: null,
      hasPendingDraft: false,
    };
    updateItems(
      (items) =>
        [...items.filter(({ id }) => id !== row.id), row].sort(
          (a, b) =>
            (a.group?.code ?? Number.MAX_SAFE_INTEGER) -
              (b.group?.code ?? Number.MAX_SAFE_INTEGER) ||
            korean.compare(a.name, b.name) ||
            a.id.localeCompare(b.id),
        ),
      cache.getQueryData(formsKey) === undefined,
    );
  }

  const error = 'error' in flow.state ? flow.state.error : undefined;
  const deleting = flow.input?.kind === 'delete';
  const errorText =
    error?.code === 'NOT_DONE'
      ? deleting
        ? text.deleteNotDone
        : text.changeNotDone
      : error?.code === 'SERVER_ERROR'
        ? deleting
          ? text.deleteFailed
          : text.changeFailed
        : error?.message;
  const conflictStatus = list.data?.items.find((row) => row.id === conflict?.id)?.status;
  const conflictText =
    conflict &&
    (conflict.reload
      ? text.stateChangedReadFailed
      : conflictStatus
        ? text.stateChanged + ' 현재 상태: ' + stateLabel[conflictStatus]
        : text.targetDeleted);

  return (
    <div className="page page-split">
      <div className="split-main forms-main" ref={listRef}>
        {checking && <Notice tone="neutral">{text.actionChecking}</Notice>}
        {unknown && (
          <Notice
            tone="warning"
            ref={noticeRef}
            actions={
              <Button size="sm" onClick={() => void flow.checkNow()}>
                다시 확인
              </Button>
            }
          >
            {withInquiry(text.actionUnknown, flow.inquiryId)}
          </Notice>
        )}
        {conflict && conflictText && (
          <Notice
            tone="error"
            ref={noticeRef}
            actions={
              conflict.reload ? (
                <Button
                  size="sm"
                  onClick={() => void refreshConflict(conflict.id, conflict.inquiry, () => true)}
                >
                  현재 상태 다시 불러오기
                </Button>
              ) : undefined
            }
          >
            {withInquiry(conflictText, conflict.inquiry)}
          </Notice>
        )}
        {deleted?.inquiry && (
          <Notice tone="error" ref={noticeRef}>
            {withInquiry(text.targetDeleted, deleted.inquiry)}
          </Notice>
        )}
        {!conflict && errorText && kind === 'failed' && (
          <Notice tone="error" ref={noticeRef}>
            {withInquiry(errorText, flow.inquiryId)}
          </Notice>
        )}
        <FormsList
          items={list.data?.items}
          loadError={
            list.isError && !conflict?.reload
              ? withInquiry(
                  '내용을 불러오지 못했습니다.',
                  list.error instanceof ApiError ? list.error.traceId : '',
                )
              : undefined
          }
          onReload={() => void list.refetch()}
          onAction={(action, opener, name) => {
            if (action.kind === 'delete') setDeleteChoice({ action, opener, name });
            else submit(action);
          }}
          submitting={busy ? (flow.submitted ?? null) : null}
          checking={checking}
          unknown={unknown || Boolean(conflict?.reload)}
        />
      </div>
      <FormRegistration onRegistered={registered} />
      {deleteChoice && (
        <DeleteFormDialog
          choice={deleteChoice}
          onClose={() => setDeleteChoice(undefined)}
          onConfirm={() => {
            setDeleteChoice(undefined);
            submit(deleteChoice.action);
          }}
        />
      )}
    </div>
  );
}

function DeleteFormDialog({
  choice,
  onClose,
  onConfirm,
}: {
  choice: DeleteChoice;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      title="양식을 삭제할까요?"
      kicker={choice.name}
      opener={choice.opener}
      initialFocusRef={cancel}
      onCancel={onClose}
      actions={
        <>
          <Button ref={cancel} onClick={onClose}>
            취소
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            삭제
          </Button>
        </>
      }
    >
      <p>새 작성에서 선택할 수 없으며 기존 문서와 작성 중 작업은 유지됩니다.</p>
      <p className="field-help">
        삭제한 양식은 되돌릴 수 없습니다. 잠시 숨기려면 삭제 대신 "사용 중지"를 쓰세요.
      </p>
    </Dialog>
  );
}
