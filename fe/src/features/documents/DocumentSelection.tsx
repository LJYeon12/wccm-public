import { useQuery } from '@tanstack/react-query';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../../api/client';
import { documentsApi, type SelectableForm } from '../../api/documents';
import { documentSelectionMessages as text, withInquiry } from '../../api/messages';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';

export type DocumentSelectionState = {
  formIds: string[];
  unavailableFormIds?: string[];
};

// 고정 안내는 고객이 제공한 원본 묶음의 구성에 맞춥니다(docs/forms/README.md).
const groupDescriptions: Readonly<Partial<Record<number, string>>> = {
  1: '국세 증명을 발급받기 위한 민원 신청서와 위임장입니다.',
  2: '제증명 발급을 신청하는 서류입니다.',
  3: '요양급여신청서와 의료기관이 작성하는 신청 소견서입니다.',
  4: '특별진찰을 받을 의료기관의 선택을 확인하는 서류입니다.',
  5: '휴업급여 및 상병보상연금 청구서, 작성 안내, 중증요양상태진단서입니다.',
  6: '본인부담치료비를 청구하고 요양비와 본인부담금을 확인하는 서류입니다.',
  7: '청구·신청서, 소음 확인서, 장해진단서, 주치의 소견서 세 종류, 일시금·연금 선택 확인서입니다.',
  8: '가입자 또는 수급자가 국민연금 증명서 발급을 신청하는 서류입니다.',
};

function formIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

export function DocumentSelection({
  detailPath,
  routeState,
}: {
  detailPath: string;
  routeState: Record<string, unknown>;
}) {
  const runtime = useAppRuntime();
  const navigate = useNavigate();
  const hintId = useId();
  const noticeRef = useRef<HTMLDivElement>(null);
  const unavailable = new Set(formIds(routeState['unavailableFormIds']));
  const hasUnavailable = unavailable.size > 0;
  const [checked, setChecked] = useState(() => new Set(formIds(routeState['formIds'])));
  const query = useQuery({
    queryKey: ['selectable-forms'],
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: 'always',
    queryFn: ({ signal }) => documentsApi(runtime.api).listSelectableForms({ signal }),
  });
  const forms = (query.data?.items ?? []).filter(({ id }) => !unavailable.has(id));
  const selected = forms.filter(({ id }) => checked.has(id));
  const loading = query.isPending || (hasUnavailable && !query.isFetchedAfterMount);
  useLayoutEffect(() => {
    if (hasUnavailable) noticeRef.current?.focus();
  }, [hasUnavailable]);

  function toggle(form: SelectableForm, isChecked: boolean) {
    setChecked((previous) => {
      const next = new Set(previous);
      if (isChecked) next.add(form.id);
      else next.delete(form.id);
      return next;
    });
  }

  function next() {
    if (loading || query.isError || selected.length === 0) return;
    const state: DocumentSelectionState = { formIds: selected.map(({ id }) => id) };
    void navigate(`${detailPath}/new/values`, { state });
  }

  return (
    <div className="document-selection-content">
      {hasUnavailable && (
        <Notice tone="warning" ref={noticeRef}>
          {text.unavailable(unavailable.size)}
        </Notice>
      )}
      {loading ? (
        <div className="pick-list">
          <div className="table-state" role="status">
            {text.loading}
          </div>
        </div>
      ) : query.isError ? (
        <Notice
          tone="error"
          actions={
            <Button size="sm" onClick={() => void query.refetch()}>
              다시 불러오기
            </Button>
          }
        >
          {withInquiry(
            text.readFailed,
            query.error instanceof ApiError ? query.error.traceId : undefined,
          )}
        </Notice>
      ) : forms.length === 0 ? (
        <div className="pick-list">
          <div className="table-state" role="status">
            {text.empty}
          </div>
        </div>
      ) : (
        <div className="page-split document-selection-split">
          <fieldset className="pick-list split-main">
            <legend className="sr-only">사용할 수 있는 양식</legend>
            <div className="document-selection-list-head">
              <h2 className="t-section-title">양식</h2>
              <span className="field-help">{forms.length}개 · 여러 개 고를 수 있습니다</span>
            </div>
            {forms.map((form) => {
              const active = checked.has(form.id);
              const description = form.group ? groupDescriptions[form.group.code] : undefined;
              const id = `select-form-${form.id}`;
              return (
                <label
                  className={`pick-item${active ? ' is-selected' : ''}`}
                  key={form.id}
                  htmlFor={id}
                >
                  <span className="check">
                    <input
                      type="checkbox"
                      id={id}
                      checked={active}
                      onChange={(event) => toggle(form, event.currentTarget.checked)}
                    />
                  </span>
                  <span className="document-selection-form">
                    <strong>{form.name}</strong>
                    {description && <span className="field-help">{description}</span>}
                  </span>
                  <span className="document-selection-meta field-help">
                    <span className="t-num">{form.pageCount}쪽</span>
                    <span>{form.editionLabel}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
          <aside className="split-side document-selection-summary">
            <section className="section section-pad" aria-labelledby="selected-forms">
              <h2 id="selected-forms">선택한 양식</h2>
              {selected.length === 0 ? (
                <p className="field-help">아직 고른 양식이 없습니다.</p>
              ) : (
                <>
                  <ul className="document-selection-summary-list">
                    {selected.map((form) => (
                      <li key={form.id}>
                        <span>
                          {form.name}
                          <span className="field-help">{form.editionLabel}</span>
                        </span>
                        <span className="t-num">{form.pageCount}쪽</span>
                      </li>
                    ))}
                  </ul>
                  <div className="document-selection-total" aria-live="polite">
                    <span>{selected.length}개 양식</span>
                    <span className="t-num">
                      {selected.reduce((pages, form) => pages + form.pageCount, 0)}쪽
                    </span>
                  </div>
                </>
              )}
              <div className="document-selection-next">
                <Button
                  variant="primary"
                  disabled={selected.length === 0}
                  aria-describedby={selected.length === 0 ? hintId : undefined}
                  onClick={next}
                >
                  값 확인으로 <span aria-hidden="true">→</span>
                </Button>
                {selected.length === 0 && (
                  <span className="field-help" id={hintId}>
                    양식을 하나 이상 고르세요.
                  </span>
                )}
              </div>
              <p className="field-help">
                양식의 모든 쪽을 그대로 가져옵니다. 같은 양식으로 만든 문서가 있어도 새 문서로 따로
                만듭니다.
              </p>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
