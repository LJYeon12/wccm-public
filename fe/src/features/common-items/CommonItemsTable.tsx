import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { countChars } from '@wccm/shared';
import type { LinkedForm } from '../../api/commonItems';
import { Button } from '../../components/Button';
import { TextInput } from '../../components/TextInput';
import { addNameError, itemNameField, type ItemRow } from './itemNames';

type Props = {
  sectionRef: RefObject<HTMLElement | null>;
  saveRef: RefObject<HTMLButtonElement | null>;
  dateName: string;
  items: ItemRow[];
  savedIds: ReadonlySet<string>;
  submitted: ItemRow[] | undefined;
  fields: Record<string, string>;
  linkedForms: Record<string, LinkedForm[]>;
  dirty: boolean;
  busy: boolean;
  canSave: boolean;
  barMessage: string;
  barTone: 'error' | 'neutral' | 'warning';
  onNotice: () => void;
  onChange: (next: (items: ItemRow[]) => ItemRow[], field?: string) => void;
  onRemove: (item: ItemRow, next: HTMLElement | null, opener: HTMLButtonElement) => void;
  onSave: () => void;
};

export function CommonItemsTable({
  sectionRef,
  saveRef,
  dateName,
  items,
  savedIds,
  submitted,
  fields,
  linkedForms,
  dirty,
  busy,
  canSave,
  barMessage,
  barTone,
  onNotice,
  onChange,
  onRemove,
  onSave,
}: Props) {
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string>();
  const [focusedInput, setFocusedInput] = useState('');
  const [move, setMove] = useState<{
    name: string;
    id: string;
    position: number;
    direction: -1 | 1;
  }>();
  const added = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const upButtons = useRef(new Map<string, HTMLButtonElement>());
  const downButtons = useRef(new Map<string, HTMLButtonElement>());
  const submittedIds = new Set(submitted?.map((row) => row.id));

  useLayoutEffect(() => {
    if (!move) return;
    const up = upButtons.current.get(move.id);
    const down = downButtons.current.get(move.id);
    const preferred = move.direction === -1 ? up : down;
    (preferred?.disabled ? (move.direction === -1 ? down : up) : preferred)?.focus();
  }, [move]);

  function add() {
    if (busy) return;
    const error = addNameError(draft, items, dateName);
    setDraftError(error);
    if (error) {
      added.current?.focus();
      return;
    }
    const row = { id: crypto.randomUUID(), name: draft.trim(), linkedForms: [] };
    onChange((rows) => [...rows, row]);
    setDraft('');
  }

  function reorder(item: ItemRow, index: number, direction: -1 | 1) {
    const target = items[index + direction];
    if (busy || !target) return;
    onChange((rows) =>
      rows.map((row) => (row.id === item.id ? target : row.id === target.id ? item : row)),
    );
    setMove({
      name: item.name.trim() || '이름 없는 항목',
      id: item.id,
      position: index + direction + 1,
      direction,
    });
  }

  return (
    <section ref={sectionRef} className="data-table" aria-labelledby="common-items-title">
      <span className="sr-only" role="status">
        {move && `${move.name}, ${move.position}번째로 이동`}
      </span>
      <div className="data-table-bar">
        <h2 className="data-table-title" id="common-items-title">
          일반 항목 ({items.length}개)
        </h2>
        {dirty && <span className="hint-inline common-items-edge">저장 안 함</span>}
      </div>
      {items.length === 0 ? (
        <div className="table-state" role="status">
          일반 항목이 없습니다. 아래에서 항목을 추가하세요. 기본 날짜 항목은 항상 있습니다.
        </div>
      ) : (
        <div className="grid-body" role="table" aria-label="일반 항목">
          <div className="grid-row common-items-columns grid-head" role="row">
            <span role="columnheader">순서</span>
            <span role="columnheader">항목 이름 (10자 이내)</span>
            <span role="columnheader">연결된 양식</span>
            <span role="columnheader">
              <span className="sr-only">순서 바꾸기와 삭제</span>
            </span>
          </div>
          {items.map((item, index) => {
            const isNew = !savedIds.has(item.id);
            const pendingNew = isNew && submittedIds.has(item.id);
            const forms = linkedForms[item.id] ?? item.linkedForms;
            const reason = `common-item-pending-${item.id}`;
            return (
              <div key={item.id} className="grid-row common-items-columns" role="row">
                <span role="cell" className="t-num cell-muted common-items-number">
                  {index + 1}
                </span>
                <div role="cell">
                  <TextInput
                    label={`${index + 1}번째 항목 이름`}
                    hideLabel
                    ref={(node) => {
                      if (node) inputs.current.set(item.id, node);
                      else inputs.current.delete(item.id);
                    }}
                    value={item.name}
                    readOnly={busy}
                    count={focusedInput === item.id ? `${countChars(item.name)} / 10` : undefined}
                    onFocus={() => setFocusedInput(item.id)}
                    onBlur={() => setFocusedInput('')}
                    error={fields[item.id]}
                    aria-describedby={pendingNew ? reason : undefined}
                    onChange={(event) => {
                      const name = event.currentTarget.value;
                      onChange(
                        (rows) => rows.map((row) => (row.id === item.id ? { ...row, name } : row)),
                        itemNameField(item.id),
                      );
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Enter' &&
                        !event.nativeEvent.isComposing &&
                        canSave &&
                        !busy
                      ) {
                        event.preventDefault();
                        onSave();
                      }
                    }}
                  />
                  {pendingNew && (
                    <span id={reason} className="field-help">
                      저장 요청에 포함됐습니다. 결과를 확인한 뒤 삭제할 수 있습니다.
                    </span>
                  )}
                </div>
                <span role="cell" className="cell-muted">
                  {isNew ? '저장 전' : forms.length ? `${forms.length}개 양식` : '없음'}
                </span>
                <span role="cell" className="cell-actions">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !index}
                    ref={(node) => {
                      if (node) upButtons.current.set(item.id, node);
                      else upButtons.current.delete(item.id);
                    }}
                    aria-label={`위로: ${item.name}`}
                    onClick={() => reorder(item, index, -1)}
                  >
                    <span aria-hidden="true">↑</span> 위로
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || index === items.length - 1}
                    ref={(node) => {
                      if (node) downButtons.current.set(item.id, node);
                      else downButtons.current.delete(item.id);
                    }}
                    aria-label={`아래로: ${item.name}`}
                    onClick={() => reorder(item, index, 1)}
                  >
                    <span aria-hidden="true">↓</span> 아래로
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || pendingNew}
                    aria-describedby={pendingNew ? reason : undefined}
                    onClick={(event) => {
                      const next = items[index + 1] ?? items[index - 1];
                      onRemove(
                        { ...item, linkedForms: forms },
                        next ? (inputs.current.get(next.id) ?? null) : addButton.current,
                        event.currentTarget,
                      );
                    }}
                  >
                    {isNew ? '추가 취소' : '삭제'}
                  </Button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      <form
        className="common-items-add"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <TextInput
          label="새 항목 이름"
          ref={added}
          value={draft}
          error={draftError}
          readOnly={busy}
          count={focusedInput === 'new' ? `${countChars(draft)} / 10` : undefined}
          onFocus={() => setFocusedInput('new')}
          onBlur={() => setFocusedInput('')}
          onChange={(event) => {
            setDraft(event.currentTarget.value);
            setDraftError(undefined);
          }}
        />
        <Button ref={addButton} type="submit" disabled={busy}>
          항목 추가
        </Button>
      </form>
      <div className="common-items-save">
        {barMessage ? (
          <span className="common-items-save-result">
            <span className={`status status-${barTone}`}>{barMessage}</span>
            <Button variant="ghost" size="sm" onClick={onNotice}>
              자세히 보기
            </Button>
          </span>
        ) : (
          <span className="field-help">
            {dirty && (
              <>
                <strong>저장하지 않은 변경사항이 있습니다.</strong>{' '}
              </>
            )}
            이름, 순서, 추가한 항목은 "변경 저장"을 눌러야 저장됩니다. 삭제는 확인 창에서 바로
            처리합니다.
          </span>
        )}
        <div className="common-items-edge">
          <Button
            ref={saveRef}
            variant="primary"
            busy={busy}
            busyLabel="저장하는 중…"
            disabled={!busy && !canSave}
            onClick={onSave}
          >
            변경 저장
          </Button>
        </div>
      </div>
    </section>
  );
}
