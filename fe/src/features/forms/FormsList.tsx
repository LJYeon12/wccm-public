import { Link } from 'react-router';
import { formSetupPath } from '../../app/formSetupPath';
import type { FormRow, FormStatus } from '../../api/forms';
import { Button } from '../../components/Button';
import { DataTable, TableState } from '../../components/DataTable';
import { Notice } from '../../components/Notice';

export type FormAction = { id: string } & (
  | { kind: 'suspend'; status: 'active' }
  | { kind: 'resume'; status: 'suspended' }
  | { kind: 'delete' }
);

export const stateLabel: Record<FormStatus, string> = {
  setup: '설정 전 · 직원 목록에 안 보임',
  active: '사용 중',
  suspended: '사용 중지',
};

const statusClass: Record<FormStatus, string> = {
  setup: 'status-progress',
  active: 'status-done',
  suspended: 'status-neutral',
};

const actionLabel = { suspend: '사용 중지', resume: '다시 사용', delete: '삭제' };
const busyLabel = {
  suspend: '사용을 중지하는 중…',
  resume: '다시 사용하는 중…',
  delete: '삭제하는 중…',
};

export function FormsList({
  items,
  loadError,
  onReload,
  onAction,
  submitting,
  checking,
  unknown,
}: {
  items?: FormRow[] | undefined;
  loadError?: string | undefined;
  onReload: () => void;
  onAction: (action: FormAction, opener: HTMLButtonElement, name: string) => void;
  submitting: FormAction | null;
  checking: boolean;
  unknown: boolean;
}) {
  return (
    <DataTable title={'등록한 양식' + (items?.length ? ' (' + items.length + '개)' : '')}>
      {loadError && (
        <div className="table-state">
          <Notice
            tone="error"
            actions={
              <Button size="sm" onClick={onReload}>
                다시 불러오기
              </Button>
            }
          >
            {loadError}
          </Notice>
        </div>
      )}
      {!items && !loadError && <TableState>양식 목록을 불러오는 중입니다…</TableState>}
      {items?.length === 0 && (
        <TableState>등록한 양식이 없습니다. 오른쪽에서 양식 파일을 등록하세요.</TableState>
      )}
      {items && items.length > 0 && (
        <>
          <div className="grid-body" role="table" aria-label="등록한 양식">
            <div className="grid-row grid-head forms-columns" role="row">
              <span role="columnheader">양식 이름</span>
              <span role="columnheader">그룹</span>
              <span role="columnheader">판본·개정일</span>
              <span role="columnheader" className="forms-number">
                쪽
              </span>
              <span role="columnheader">상태</span>
              <span role="columnheader">
                <span className="sr-only">행동</span>
              </span>
            </div>
            {items.map((row) => {
              const { id, name, status } = row;
              const pending = status === 'active' && row.hasPendingDraft;
              const toggle =
                status === 'suspended'
                  ? ({ id, kind: 'resume', status } as const)
                  : status === 'active'
                    ? ({ id, kind: 'suspend', status } as const)
                    : null;
              const renderAction = (action: FormAction) => {
                const busy = action.id === submitting?.id && action.kind === submitting.kind;
                return (
                  <Button
                    variant="ghost"
                    size="sm"
                    busy={busy}
                    busyLabel={busyLabel[action.kind]}
                    blocked={Boolean(submitting) || checking}
                    disabled={unknown}
                    onClick={(event) => onAction(action, event.currentTarget, name)}
                  >
                    {actionLabel[action.kind]}
                  </Button>
                );
              };
              return (
                <div key={id} className="grid-row forms-columns" role="row">
                  <span role="cell" className="cell-stack">
                    <span className="cell-strong forms-row-name" tabIndex={-1}>
                      {name}
                    </span>
                    <span className="field-help">{row.fileFormat.toUpperCase()}</span>
                  </span>
                  <span role="cell" className="cell-muted">
                    {row.group?.label ?? '없음'}
                  </span>
                  <span role="cell" className="cell-muted">
                    {row.editionLabel}
                  </span>
                  <span role="cell" className="forms-number">
                    {row.pageCount}
                  </span>
                  <span role="cell">
                    <span
                      className={
                        pending ? 'status status-warning' : 'status ' + statusClass[status]
                      }
                    >
                      {pending ? '사용 중 · 바뀐 설정 적용 전' : stateLabel[status]}
                    </span>
                  </span>
                  <span role="cell" className="cell-actions">
                    <Link className="btn btn-ghost btn-sm" to={formSetupPath(id)}>
                      {status === 'setup' ? '설정하기' : '공용 폼 설정'}
                    </Link>
                    {toggle && renderAction(toggle)}
                    {renderAction({ id, kind: 'delete' })}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="table-note">
            사용 중지한 양식은 새 작성에서 고를 수 없습니다. 이미 만든 문서와 작성 중인 작업은
            그대로 쓸 수 있고, 다시 사용하면 파일과 설정이 그대로 돌아옵니다. "설정 전" 양식은 직원
            선택 목록에 나오지 않습니다.
          </div>
        </>
      )}
    </DataTable>
  );
}
