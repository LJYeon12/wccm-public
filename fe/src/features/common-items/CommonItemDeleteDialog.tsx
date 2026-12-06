import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { formSetupPath } from '../../app/formSetupPath';
import { ApiError, parseApiError } from '../../api/client';
import {
  commonItemsApi,
  parseCommonItemDeleted,
  readLinkedForms,
  type DeleteResult,
  type LinkedForm,
} from '../../api/commonItems';
import { commonItemMessages as text, withInquiry } from '../../api/messages';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { UnsavedDialog } from '../../components/UnsavedDialog';
import type { ItemRow } from './itemNames';

type Props = {
  item: ItemRow;
  opener: HTMLButtonElement;
  onClose: () => void;
  onLinked: (forms: LinkedForm[]) => void;
  onDeleted: (result?: DeleteResult) => void;
};

function LinkedForms({ forms }: { forms: LinkedForm[] }) {
  return (
    <>
      <p>이 항목을 쓰는 양식:</p>
      <ul>
        {forms.map(({ id, name }) => (
          <li key={id}>
            <Link className="link" to={formSetupPath(id)}>
              {name}
            </Link>
          </li>
        ))}
      </ul>
      <p>각 양식의 공용 폼 설정에서 이 항목의 연결을 모두 해제한 뒤 다시 삭제하세요.</p>
    </>
  );
}

export function CommonItemDeleteDialog(props: Props) {
  const confirm = useRef<HTMLButtonElement>(null);
  if (props.item.linkedForms.length)
    return (
      <Dialog
        title="연결된 양식이 있어 삭제할 수 없습니다"
        kicker={`공통 항목 · ${props.item.name}`}
        opener={props.opener}
        initialFocusRef={confirm}
        onCancel={props.onClose}
        actions={
          <Button ref={confirm} variant="primary" onClick={props.onClose}>
            확인
          </Button>
        }
      >
        <LinkedForms forms={props.item.linkedForms} />
      </Dialog>
    );
  return <DeleteDialog {...props} />;
}

function DeleteDialog({ item, opener, onClose, onLinked, onDeleted }: Props) {
  const runtime = useAppRuntime();
  const toast = useToast();
  const noticeRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [exitPending, setExitPending] = useState(false);
  const [linked, setLinked] = useState<LinkedForm[] | null>(null);
  const [deleted, setDeleted] = useState<DeleteResult>();
  function failure(error: unknown, isCurrent: () => boolean) {
    if (!(error instanceof ApiError) || !isCurrent()) return;
    if (error.code === 'TARGET_DELETED' && error.details['target'] === 'common_item') {
      onDeleted();
    } else if (error.code === 'COMMON_ITEM_LINKED') {
      try {
        const forms = readLinkedForms(error.details['forms']);
        setLinked(forms);
        onLinked(forms);
      } catch {
        setLinked([]);
      }
    }
  }

  const flow = useSaveUnit(
    { id: `common-item-delete-${item.id}`, action: '삭제', scope: 'admin', guardDraft: false },
    {
      initial: { value: item.id, version: 0 },
      normalize: (id) => id,
      send: async ({ input, requestId, isCurrent }) => {
        try {
          return await commonItemsApi(runtime.api).remove(input, { requestId, isCurrent });
        } catch (error) {
          failure(error, isCurrent);
          throw error;
        }
      },
      accept: (raw, sent) => {
        const result = parseCommonItemDeleted(raw);
        setDeleted(result);
        return { value: sent, version: result.listVersion };
      },
      onSaved: ({ confirmed }) =>
        toast.show(confirmed ? '삭제된 것을 확인했습니다.' : '공통 항목을 삭제했습니다.'),
      check: async (id, isCurrent) => {
        const result = await runtime.api.checkRequest(id, isCurrent);
        if (result.status === 'done' && result.resultStatus >= 400)
          failure(parseApiError(result.result, result.resultStatus), isCurrent);
        return result;
      },
      readLatest: () => Promise.reject(new Error('C3는 버전을 비교하지 않습니다.')),
      invalidate: () => {},
    },
  );

  const { state, focusKey } = flow;
  const busy = state.kind === 'saving';
  const checking = state.kind === 'checking';
  const unknown = state.kind === 'unknown';
  const pending = busy || checking || unknown;
  const showExit = exitPending && pending;
  if (exitPending && !pending) setExitPending(false);
  useLayoutEffect(() => {
    if (!deleted) return;
    onDeleted(deleted);
  }, [deleted, onDeleted]);
  useLayoutEffect(() => {
    if (!focusKey) return;
    queueMicrotask(() => noticeRef.current?.focus());
  }, [focusKey]);

  function close() {
    if (pending) setExitPending(true);
    else onClose();
  }

  const error = 'error' in state ? state.error : undefined;
  const deleteFailed =
    error?.code === 'NOT_DONE'
      ? text.notDeleted
      : error?.code === 'SERVER_ERROR'
        ? text.deleteFailed
        : error?.message;

  return (
    <>
      <Dialog
        title="공통 항목을 삭제할까요?"
        kicker={`공통 항목 · ${item.name}`}
        opener={opener}
        initialFocusRef={cancelRef}
        onCancel={close}
        actions={
          <>
            <Button ref={cancelRef} onClick={close}>
              취소
            </Button>
            <Button
              variant="danger"
              busy={busy}
              busyLabel="삭제하는 중…"
              disabled={!busy && (!flow.canSave || linked !== null)}
              onClick={() => void flow.save()}
            >
              삭제
            </Button>
          </>
        }
      >
        <ul>
          <li>새로 시작하는 문서 작성과 "지난 입력값 불러오기"에서 이 항목이 빠집니다.</li>
          <li>
            이미 값 입력을 시작한 작업과 저장한 문서는 이 항목과 값, 원래 칸 연결을 그대로 씁니다.
          </li>
          <li>삭제한 항목은 되돌릴 수 없습니다.</li>
        </ul>
        {busy && <Notice tone="neutral">삭제하는 중입니다…</Notice>}
        {checking && <Notice tone="neutral">{text.deleteChecking}</Notice>}
        {unknown && (
          <Notice
            ref={noticeRef}
            tone="warning"
            actions={
              <Button size="sm" onClick={() => void flow.checkNow()}>
                다시 확인
              </Button>
            }
          >
            {withInquiry(text.deleteUnknown, flow.inquiryId)}
          </Notice>
        )}
        {linked !== null ? (
          <>
            <Notice tone="error" ref={noticeRef}>
              {text.linkedMeanwhile}
            </Notice>
            {linked.length > 0 && <LinkedForms forms={linked} />}
          </>
        ) : (
          deleteFailed && (
            <Notice tone="error" ref={noticeRef}>
              {withInquiry(deleteFailed, flow.inquiryId)}
            </Notice>
          )
        )}
      </Dialog>
      {showExit && (
        <UnsavedDialog
          kind="pending"
          action="삭제"
          leaveFocusTarget={opener}
          phase={busy ? 'saving' : 'unknown'}
          onCancel={() => setExitPending(false)}
          onCheck={() => {
            setExitPending(false);
            void flow.checkNow();
          }}
          onLeave={() => {
            flow.leave();
            onClose();
          }}
        />
      )}
    </>
  );
}
