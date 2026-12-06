import { useLayoutEffect, useRef, useState } from 'react';
import type { ApiError } from '../../api/client';
import {
  commonItemsApi,
  commonItemsKey,
  parseCommonItemsSaved,
  type CommonItemsList,
  type DeleteResult,
  type LinkedForm,
} from '../../api/commonItems';
import { commonItemMessages as text, withInquiry } from '../../api/messages';
import type { SaveState, Snapshot } from '../../api/useSaveFlow';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { CompareView } from '../../components/CompareView';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import { CommonItemsAside } from './CommonItemsAside';
import { CommonItemsTable } from './CommonItemsTable';
import { CommonItemDeleteDialog } from './CommonItemDeleteDialog';
import {
  isItemNameField,
  itemNameErrors,
  itemNameField,
  toSnapshot,
  validateNames,
  type ItemRow,
} from './itemNames';

function NameList({ rows }: { rows: ItemRow[] }) {
  return (
    <ol className="common-items-name-list">
      {rows.map((row) => (
        <li key={row.id}>{row.name}</li>
      ))}
    </ol>
  );
}

function withoutItem(rows: ItemRow[], id: string): ItemRow[] {
  return rows.some((row) => row.id === id) ? rows.filter((row) => row.id !== id) : rows;
}

function saveBar(
  state: SaveState,
  failed: ApiError | undefined,
  count: number,
  loaded: boolean,
  wasDeleted: boolean,
): {
  message: string;
  tone: 'error' | 'warning' | 'neutral';
} {
  if (count) return { message: `항목 이름 ${count}개를 고치세요.`, tone: 'error' };
  switch (state.kind) {
    case 'conflict':
      return { message: '다른 관리자가 먼저 저장해 저장이 막혔습니다.', tone: 'error' };
    case 'checking':
      return { message: '저장 결과를 확인하는 중입니다…', tone: 'neutral' };
    case 'unknown':
      return { message: '저장됐는지 아직 확인하지 못했습니다.', tone: 'warning' };
    default:
      if (failed)
        return {
          message:
            failed.code === 'NOT_DONE'
              ? '저장되지 않았습니다. 다시 저장하세요.'
              : '저장하지 못했습니다. 입력은 그대로 있습니다.',
          tone: 'error',
        };
      if (wasDeleted) return { message: text.alreadyDeleted, tone: 'error' };
      return {
        message: loaded ? '최신 내용을 불러왔습니다. 내 입력을 옮긴 뒤 저장하세요.' : '',
        tone: 'warning',
      };
  }
}

export function CommonItemsEditor({ initial }: { initial: CommonItemsList }) {
  const runtime = useAppRuntime();
  const api = commonItemsApi(runtime.api);
  const toast = useToast();
  const [mine, setMine] = useState<ItemRow[] | null>(null);
  const [hiddenConflict, setHiddenConflict] = useState<ApiError>();
  const [deleting, setDeleting] = useState<{
    item: ItemRow;
    next: HTMLElement | null;
    opener: HTMLButtonElement;
  } | null>(null);
  const [deleteFocus, setDeleteFocus] = useState<
    { kind: 'notice' } | { kind: 'confirmed'; target: HTMLElement | null }
  >();
  const [joinedForms, setJoinedForms] = useState<Record<string, LinkedForm[]>>({});
  const [wasDeleted, setWasDeleted] = useState(false);
  const completedDeletes = useRef(new Map<string, DeleteResult | undefined>());
  const noticeRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLElement>(null);
  const deletedRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);

  // C3 응답이 C2의 결과 확인보다 먼저 올 수 있습니다. 확인된 삭제만 적용하고 이어지는 목록 버전만 올립니다.
  function reconcile(snapshot: Snapshot<ItemRow[]>): Snapshot<ItemRow[]> {
    let { version, value } = snapshot;
    for (const [id, deletion] of completedDeletes.current) {
      value = withoutItem(value, id);
      if (deletion?.previousListVersion === version) version = deletion.listVersion;
    }
    return { version, value };
  }
  function focusResult() {
    if (noticeRef.current) noticeRef.current.focus();
    else saveRef.current?.focus();
  }

  const flow = useSaveUnit<ItemRow[]>(
    {
      id: 'common-items',
      action: '저장',
      scope: 'admin',
      alsoUnsaved: mine !== null,
      unsavedTitle: '저장하지 않은 변경이 있습니다',
      unsavedMessage: (canSave) => (canSave ? '공통 항목의 변경을 저장하고 나갈까요?' : undefined),
      unsavedHelp: null,
      unsavedDetail: (kind) =>
        (kind !== 'conflict' &&
          mine &&
          '최신 내용을 불러온 뒤 아직 저장하지 않았습니다. 그냥 나가면 목록 옆에 읽기 전용으로 남아 있는 내 입력은 남지 않습니다.') ||
        undefined,
      focusResult,
    },
    {
      initial: toSnapshot(initial),
      normalize: (rows) => rows.map((row) => ({ ...row, name: row.name.trim() })),
      validate: (rows) => validateNames(rows, initial.dateItem.name),
      send: ({ input, version, requestId, isCurrent }) => {
        setWasDeleted(false);
        return api.save(
          { version, items: input.map(({ id, name }) => ({ id, name })) },
          { requestId, isCurrent },
        );
      },
      accept: (raw, sent) =>
        reconcile({ version: parseCommonItemsSaved(raw).version, value: sent }),
      mapFieldErrors: itemNameErrors,
      onSaved: ({ confirmed, dirty }) => {
        setMine(null);
        toast.show(
          dirty
            ? '요청한 내용은 저장했습니다. 이후 수정은 아직 저장하지 않았습니다.'
            : confirmed
              ? '저장된 것을 확인했습니다.'
              : '저장했습니다.',
        );
      },
      check: runtime.api.checkRequest,
      readLatest: async (isCurrent) => {
        const result = reconcile(toSnapshot(await api.list(isCurrent)));
        if (isCurrent()) setJoinedForms({});
        return result;
      },
      invalidate: () => {
        void runtime.queryClient.invalidateQueries({
          queryKey: commonItemsKey,
          refetchType: 'none',
        });
      },
    },
  );
  const { focus, focusKey, state, input, latest } = flow;
  const items = input ?? [];
  const baseline = flow.baseline?.value ?? [];
  const savedIds = new Set(baseline.map(({ id }) => id));
  const busy = state.kind === 'saving';
  const checking = state.kind === 'checking';
  const unknown = state.kind === 'unknown';
  const conflicted = state.kind === 'conflict';
  const compareHidden = conflicted && hiddenConflict === state.error;
  const fields = Object.fromEntries(
    items.flatMap(({ id }) => {
      const field = flow.fields[itemNameField(id)];
      return field ? [[id, field]] : [];
    }),
  );
  const errorCount = Object.keys(fields).length;
  const hasUnmappedErrors = Object.keys(flow.fields).some((field) => !isItemNameField(field));
  const failed =
    state.kind === 'failed' || (state.kind === 'invalid' && hasUnmappedErrors)
      ? state.error
      : undefined;
  const generalError =
    failed?.code === 'SERVER_ERROR'
      ? text.saveFailed
      : failed?.code === 'NOT_DONE'
        ? text.notSaved
        : (failed?.message ?? '');
  const loaded = mine !== null && !conflicted;
  const { message: barMessage, tone: barTone } = saveBar(
    state,
    failed,
    errorCount,
    loaded,
    wasDeleted,
  );

  useLayoutEffect(() => {
    if (focus === 'first-error') {
      const first = tableRef.current?.querySelector<HTMLElement>('input[aria-invalid="true"]');
      (first ?? noticeRef.current)?.focus();
    } else if (focus) noticeRef.current?.focus();
  }, [focus, focusKey]);

  useLayoutEffect(() => {
    if (!deleteFocus) return;
    // 삭제 결과로 창을 모두 닫은 뒤, 창 자체의 초점 복귀를 마치고 결과의 대상에 초점을 둡니다(I-4).
    queueMicrotask(() => {
      const target = deleteFocus.kind === 'notice' ? deletedRef.current : deleteFocus.target;
      if (target?.isConnected) target.focus();
    });
  }, [deleteFocus]);

  function remove(id: string, result?: DeleteResult) {
    completedDeletes.current.set(id, result);
    flow.amend(reconcile, (input) => withoutItem(input, id));
    setDeleting(null);
    setWasDeleted(result === undefined);
    setDeleteFocus(
      result === undefined
        ? { kind: 'notice' }
        : { kind: 'confirmed', target: deleting?.next ?? null },
    );
    void runtime.queryClient.invalidateQueries({ queryKey: commonItemsKey, refetchType: 'none' });
  }

  function loadLatest() {
    if (!latest || !flow.input) return;
    setMine(flow.input);
    flow.loadLatest();
    toast.show('최신 내용을 불러왔습니다.');
  }

  return (
    <div className="page page-split">
      <div className="split-main common-items-main">
        {conflicted ? (
          <Notice
            ref={noticeRef}
            tone="error"
            title={
              compareHidden
                ? undefined
                : '다른 관리자가 먼저 저장해 지금 변경으로는 저장할 수 없습니다.'
            }
            details={
              !compareHidden && (
                <>
                  {latest ? (
                    <CompareView
                      mineLabel="내 입력 (저장 안 됨)"
                      mine={<NameList rows={items} />}
                      latest={<NameList rows={latest.value} />}
                    />
                  ) : state.error.code === 'VERSION_CONFLICT' ? (
                    <p className="common-items-notice-copy" role="status">
                      최신 내용을 불러오는 중입니다…
                    </p>
                  ) : (
                    <p className="common-items-notice-copy">
                      {withInquiry('내용을 불러오지 못했습니다.', state.error.traceId)}
                    </p>
                  )}
                  <div className="btn-row">
                    {latest ? (
                      <Button size="sm" onClick={loadLatest}>
                        최신 내용 불러오기
                      </Button>
                    ) : (
                      state.error.code !== 'VERSION_CONFLICT' && (
                        <Button size="sm" onClick={() => void flow.retryLatest()}>
                          다시 불러오기
                        </Button>
                      )
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setHiddenConflict(state.error)}
                    >
                      불러오기 취소
                    </Button>
                  </div>
                </>
              )
            }
            actions={
              compareHidden ? (
                <Button size="sm" autoFocus onClick={() => setHiddenConflict(undefined)}>
                  비교 다시 보기
                </Button>
              ) : undefined
            }
          >
            {compareHidden
              ? '다른 관리자가 먼저 저장해 저장이 막혀 있습니다. 최신 내용을 불러와야 저장할 수 있습니다. 화면의 내 입력은 그대로 있습니다.'
              : '최신 내용과 비교해 필요한 부분을 옮기세요. 최신 내용을 불러온 뒤 내 입력은 목록 옆에 읽기 전용으로 남습니다. 덮어쓰거나 자동으로 합치지 않습니다.'}
          </Notice>
        ) : errorCount > 0 || failed ? (
          <Notice tone="error" ref={noticeRef}>
            {errorCount > 0
              ? text.validation(errorCount)
              : withInquiry(generalError, flow.inquiryId)}
          </Notice>
        ) : checking ? (
          <Notice tone="neutral" ref={noticeRef}>
            {text.saveChecking}
          </Notice>
        ) : unknown ? (
          <Notice
            tone="warning"
            ref={noticeRef}
            actions={
              <Button size="sm" onClick={() => void flow.checkNow()}>
                다시 확인
              </Button>
            }
          >
            {withInquiry(text.saveUnknown, flow.inquiryId)}
          </Notice>
        ) : loaded ? (
          <Notice tone="warning" ref={noticeRef}>
            최신 내용을 불러왔습니다. 오른쪽 내 입력을 보고 필요한 부분을 목록에 직접 옮긴 뒤 "변경
            저장"을 누르세요.
          </Notice>
        ) : null}
        {wasDeleted && (
          <Notice tone="error" ref={deletedRef}>
            {text.alreadyDeleted}
          </Notice>
        )}
        <CommonItemsTable
          sectionRef={tableRef}
          saveRef={saveRef}
          dateName={initial.dateItem.name}
          items={items}
          savedIds={savedIds}
          submitted={busy || checking || unknown ? flow.submitted : undefined}
          fields={fields}
          linkedForms={joinedForms}
          dirty={flow.dirty}
          busy={busy}
          canSave={flow.canSave}
          barMessage={barMessage}
          barTone={barTone}
          onNotice={() => (noticeRef.current ?? deletedRef.current)?.focus()}
          onChange={flow.change}
          onRemove={(item, next, opener) => {
            if (savedIds.has(item.id)) setDeleting({ item, next, opener });
            else {
              flow.change((rows) => withoutItem(rows, item.id), itemNameField(item.id));
              queueMicrotask(() => next?.focus());
            }
          }}
          onSave={() => void flow.save()}
        />
      </div>
      <CommonItemsAside name={initial.dateItem.name}>
        {mine && !conflicted && (
          <section className="section section-pad" aria-labelledby="common-items-mine">
            <h2 id="common-items-mine">내 입력 (옮길 내용, 읽기 전용)</h2>
            <NameList rows={mine} />
            <p className="field-help">저장하지 않으면 이 내용은 남지 않습니다.</p>
          </section>
        )}
      </CommonItemsAside>
      {deleting && (
        <CommonItemDeleteDialog
          item={deleting.item}
          opener={deleting.opener}
          onClose={() => setDeleting(null)}
          onLinked={(forms) =>
            setJoinedForms((previous) => ({ ...previous, [deleting.item.id]: forms }))
          }
          onDeleted={(result) => remove(deleting.item.id, result)}
        />
      )}
    </div>
  );
}
