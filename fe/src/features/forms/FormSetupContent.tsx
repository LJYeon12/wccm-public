import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/client';
import { emptyChecks, formSetupApi, type FormField, type FormSettings } from '../../api/formSetup';
import { formSetupMessages as text, withInquiry } from '../../api/messages';
import { formatKstDateTime } from '../../api/patients';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { CompareView } from '../../components/CompareView';
import { Notice } from '../../components/Notice';
import { useToast } from '../../components/Toast';
import {
  DocumentEngineError,
  openDocument,
  type DocumentEngine,
  type FieldMark,
} from '../../editor/engine/document-engine';
import { downloadFile, pdfFileName } from '../../editor/output/sampleOutput';
import { SetupComparison } from './SetupComparison';
import { FieldSummaries, SetupFields } from './SetupFields';
import { SetupPreview } from './SetupPreview';
import { setupCheckKinds, type SetupCheckKind, type SetupOutputKind } from './setupChecks';
import {
  emptyFieldMode,
  fillSample,
  isUndecided,
  sortFields,
  setupControlId,
  type SampleLength,
} from './setupFieldValues';
import { useFormSetup } from './useFormSetup';

const statuses = {
  setup: '설정 전 · 직원 목록에 안 보임',
  active: '사용 중',
  suspended: '사용 중지',
};
const emptySeen = new Set<SetupCheckKind>();

export function FormSetupContent({
  initial,
  bytes,
  original,
}: {
  initial: FormSettings;
  bytes: Uint8Array;
  original: DocumentEngine;
}) {
  const runtime = useAppRuntime();
  const toast = useToast();
  const notice = useRef<HTMLDivElement>(null);
  const handledFocusKey = useRef(0);
  const applyButton = useRef<HTMLButtonElement>(null);
  const advance = useRef(false);
  const stepTitle = useRef<HTMLHeadingElement>(null);
  const flow = useFormSetup(
    initial,
    () => notice.current?.focus(),
    () => {
      advance.current = true;
    },
  );
  const data = flow.input?.data ?? initial;
  const { fields, form, draft, applied } = data;
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string>();
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [hideComparison, setHideComparison] = useState(false);
  const [comparisonPreference, setComparisonPreference] = useState<{
    step: boolean;
    expanded: boolean;
  }>();
  const [length, setLength] = useState<SampleLength>('normal');
  const [showSample, setShowSample] = useState(false);
  const [sampleDoc, setSampleDoc] = useState<{
    data: FormSettings;
    length: SampleLength;
    doc: DocumentEngine;
  }>();
  const [seen, setSeen] = useState<{ key: string; kinds: ReadonlySet<SetupCheckKind> }>();
  const [outputBusy, setOutputBusy] = useState<SetupOutputKind>();
  const [outputError, setOutputError] = useState('');
  const output = useRef<AbortController | null>(null);
  const kind = flow.state.kind;
  const conflict = kind === 'conflict';
  const saving = kind === 'saving';
  const checking = kind === 'checking';
  const pending = saving || checking || kind === 'unknown';
  const closed = kind === 'closed';
  const locked = pending || closed || kind === 'readonly' || Boolean(outputBusy);
  const undecided = fields.filter(isUndecided).length;
  const changed = flow.inputDirty;
  const alreadyApplied = Boolean(applied && !draft && !changed);
  const checkReason =
    changed || !draft
      ? alreadyApplied
        ? '저장한 설정이 이미 직원에게 적용되어 있습니다.'
        : '바꾼 설정을 먼저 저장하세요.'
      : undecided
        ? '모든 칸을 정해 저장해야 대조할 수 있습니다.'
        : '';
  const canCompare = !locked && !conflict && !checkReason;
  const error = 'error' in flow.state ? flow.state.error : undefined;
  const missingChecks = error?.details['missingChecks'];
  const missingPreview =
    error?.code === 'FORM_NOT_READY' &&
    Array.isArray(missingChecks) &&
    missingChecks.includes('preview');
  const persisted = draft?.checks ?? emptyChecks;
  const previewChecked = Boolean(persisted.preview);
  const canApply = canCompare && previewChecked;
  const comparisonStep = !checkReason && !previewChecked;
  const expanded =
    comparisonPreference?.step === comparisonStep ? comparisonPreference.expanded : comparisonStep;
  const seenKey = JSON.stringify(data.basis);
  const displayedSeen = seen?.key === seenKey ? seen.kinds : emptySeen;
  const newChecks = setupCheckKinds.filter((mode) => displayedSeen.has(mode) && !persisted[mode]);
  const samplePreview =
    !pending && !closed && kind !== 'readonly' && !conflict && !checkReason && showSample;
  const activeSample =
    samplePreview && sampleDoc?.data === data && sampleDoc.length === length
      ? sampleDoc.doc
      : undefined;
  const applyNote =
    alreadyApplied && applied
      ? formatKstDateTime(applied.appliedAt) +
        ' ' +
        applied.appliedByName +
        ' 적용. 새 문서부터 이 설정을 씁니다.'
      : checkReason ||
        (previewChecked
          ? '적용하면 새로 시작하는 문서부터 씁니다. 이미 시작한 작업은 그대로입니다.'
          : '가상값 대조를 마쳐야 적용할 수 있습니다.');

  const markSeen = useCallback(
    (mode: SetupCheckKind) => {
      setSeen((previous) => {
        if (previous?.key === seenKey && previous.kinds.has(mode)) return previous;
        return {
          key: seenKey,
          kinds: new Set([...(previous?.key === seenKey ? previous.kinds : []), mode]),
        };
      });
    },
    [seenKey],
  );
  const previewDrawn = useCallback(() => {
    if (activeSample) markSeen('preview');
  }, [activeSample, markSeen]);

  useEffect(() => {
    if (!samplePreview) return;
    let active = true;
    let result: DocumentEngine | undefined;
    void openDocument(bytes)
      .then((doc) => {
        if (!active) {
          doc.close();
          return;
        }
        result = doc;
        fillSample(doc, data, length);
        setSampleDoc({ data, length, doc });
      })
      .catch((error: unknown) => {
        result?.close();
        result = undefined;
        if (active) {
          setShowSample(false);
          setOutputError(outputMessage(error, 'preview'));
        }
      });
    return () => {
      active = false;
      const retired = result;
      if (retired) {
        setSampleDoc((previous) => (previous?.doc === retired ? undefined : previous));
        retired.close();
      }
    };
  }, [bytes, data, length, samplePreview]);

  useEffect(
    () => () => {
      output.current?.abort();
    },
    [],
  );
  useLayoutEffect(() => {
    const focusKey = flow.focusKey;
    if (!flow.focus || handledFocusKey.current === focusKey) return;
    function moveFocus(target: HTMLElement | null) {
      if (!target) return;
      target.focus();
      handledFocusKey.current = focusKey;
    }
    if (flow.focus === 'first-error') {
      const first = Object.keys(flow.fields)[0];
      const field =
        first && fields.find(({ fieldRef }) => first.startsWith('setup-' + fieldRef + ':'));
      const frame = requestAnimationFrame(() => {
        if (onlyOpen && field && !isUndecided(field)) {
          setOnlyOpen(false);
          return;
        }
        const control = first ? document.getElementById(first) : null;
        moveFocus(control ?? notice.current);
      });
      return () => cancelAnimationFrame(frame);
    }
    moveFocus(notice.current);
  }, [flow.focus, flow.focusKey, flow.fields, fields, onlyOpen]);
  useLayoutEffect(() => {
    if (advance.current && canApply) {
      advance.current = false;
      applyButton.current?.focus();
    }
  }, [canApply]);
  useLayoutEffect(() => {
    if (flow.action === 'apply' && flow.savedNotice) stepTitle.current?.focus();
  }, [flow.action, flow.savedNotice]);

  function showUndecided() {
    setOnlyOpen(true);
    document.getElementById('setup-only-open')?.focus();
  }

  function focusField(ref: string) {
    requestAnimationFrame(() => {
      const control = document.getElementById(setupControlId(ref, 'mode'));
      control?.focus();
    });
  }
  function selectFromPreview(field: FormField) {
    setOnlyOpen(false);
    setSelected(field.fieldRef);
    focusField(field.fieldRef);
  }
  function goToPage(next: number) {
    setShowSample(false);
    setPage(next);
  }
  function add(mark: FieldMark, label: string) {
    if (locked || fields.some((field) => field.fieldRef === mark.fieldRef)) return;
    flow.changeFields((existing) =>
      sortFields(
        [
          ...existing,
          {
            ...emptyFieldMode(null),
            fieldRef: mark.fieldRef,
            pageNo: mark.pageNo,
            label,
            sortOrder: 0,
          },
        ],
        original,
      ),
    );
    setSelected(mark.fieldRef);
    setOnlyOpen(false);
    focusField(mark.fieldRef);
    toast.show(label + '을 더했습니다. 처리와 값의 출처를 정한 뒤 설정을 저장하세요.');
  }
  function remove(field: FormField) {
    setShowSample(false);
    setOutputError('');
    const visible = onlyOpen ? fields.filter(isUndecided) : fields;
    const index = visible.findIndex(({ fieldRef }) => fieldRef === field.fieldRef);
    const next = visible[index + 1] ?? visible[index - 1];
    flow.changeFields(
      (existing) =>
        sortFields(
          existing.filter(({ fieldRef }) => fieldRef !== field.fieldRef),
          original,
        ),
      field.fieldRef,
    );
    setSelected(next?.fieldRef);
    if (next) focusField(next.fieldRef);
    else requestAnimationFrame(() => document.getElementById('setup-only-open')?.focus());
    toast.show(field.label + '을 칸 목록에서 뺐습니다. 설정을 저장해야 반영됩니다.');
  }
  function edit(field: FormField, patch: Partial<FormField>) {
    setShowSample(false);
    setOutputError('');
    flow.changeFields(
      (existing) =>
        existing.map((row) => (row.fieldRef === field.fieldRef ? { ...row, ...patch } : row)),
      field.fieldRef,
    );
  }
  function startSave(submission: Parameters<typeof flow.submit>[0]) {
    setShowSample(false);
    setHideComparison(false);
    setOutputError('');
    flow.submit(submission);
  }
  async function createOutput(mode: SetupOutputKind) {
    if (!canCompare || output.current) return;
    const controller = new AbortController();
    output.current = controller;
    setOutputBusy(mode);
    setOutputError('');
    let doc: DocumentEngine | undefined;
    try {
      doc = await openDocument(bytes);
      if (controller.signal.aborted) return;
      fillSample(doc, data, length);
      const extension = form.fileFormat;
      const type = extension === 'hwp' ? 'application/x-hwp' : 'application/hwp+zip';
      const contents = new Uint8Array(doc.export(extension));
      if (mode === 'hwp') {
        downloadFile(new Blob([contents], { type }), '가상값.' + extension);
      } else {
        const filled = new File([contents], 'sample.' + extension, { type });
        const pdf = await formSetupApi(runtime.api, form.id).pdf(
          { basis: data.basis },
          filled,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        downloadFile(pdf.blob, pdfFileName(pdf.disposition, '가상값.pdf'));
      }
      markSeen(mode);
    } catch (error) {
      if (controller.signal.aborted || (error instanceof ApiError && error.handled)) return;
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        setShowSample(false);
        setHideComparison(false);
        void flow.compareLatest(error);
      } else if (error instanceof ApiError && error.code === 'TARGET_DELETED') {
        flow.leave();
      } else {
        setOutputError(outputMessage(error, mode));
      }
    } finally {
      doc?.close();
      output.current = null;
      if (!controller.signal.aborted) setOutputBusy(undefined);
    }
  }

  if (closed)
    return (
      <Notice
        tone="error"
        actions={
          <Link className="btn btn-secondary btn-sm" to="/admin/forms">
            양식 목록·등록으로
          </Link>
        }
      >
        {text.deleted}
      </Notice>
    );
  const latest = flow.latest?.value.data;
  const saveBusy = (saving || checking) && flow.action === 'save';
  const applyBusy = (saving || checking) && flow.action === 'apply';
  return (
    <>
      <header className="setup-page-header">
        <div className="setup-page-context">
          <Link className="link" to="/admin/forms">
            ‹ 양식 목록·등록
          </Link>
          <span className="page-kicker">관리자 · 공용 폼 설정</span>
        </div>
        <h1 className="t-card-title" data-page-title tabIndex={-1}>
          {form.name}
        </h1>
        <dl>
          <div>
            <dt>형식</dt>
            <dd>
              {form.fileFormat.toUpperCase()} · {form.pageCount}쪽
            </dd>
          </div>
          <div>
            <dt>상태</dt>
            <dd>
              {form.status === 'active' && draft
                ? '사용 중 · 저장한 설정 적용 전'
                : statuses[form.status]}
            </dd>
          </div>
        </dl>
        {changed && <span className="field-help">저장 안 함</span>}
      </header>
      <div className="setup-content">
        {conflict && (
          <Notice
            ref={notice}
            tone="error"
            title={hideComparison ? text.conflictHiddenTitle : text.conflictTitle}
            details={
              !hideComparison && latest ? (
                <CompareView
                  mineLabel={changed ? '내 입력 (저장 안 됨)' : '이 화면의 설정'}
                  mine={<FieldSummaries data={data} />}
                  latest={<FieldSummaries data={latest} />}
                />
              ) : undefined
            }
            actions={
              hideComparison ? (
                <Button size="sm" onClick={() => setHideComparison(false)}>
                  비교 다시 보기
                </Button>
              ) : (
                <>
                  {latest ? (
                    <Button
                      size="sm"
                      onClick={() => {
                        flow.loadLatest();
                        setOnlyOpen(false);
                        setShowSample(false);
                        setOutputError('');
                      }}
                    >
                      최신 설정 불러오기
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => void flow.retryLatest()}>
                      최신 설정 다시 확인
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => setHideComparison(true)}>
                    불러오기 취소
                  </Button>
                </>
              )
            }
          >
            {hideComparison
              ? changed
                ? text.conflictHidden
                : text.conflictWithoutInput
              : latest
                ? changed
                  ? text.conflictWithInput
                  : text.conflictWithoutInput
                : text.latestReadFailed}
          </Notice>
        )}
        {kind === 'loaded' && (
          <Notice tone="warning" ref={notice}>
            {flow.mine ? text.latestLoadedWithInput : text.latestLoaded}
          </Notice>
        )}
        {kind === 'checking' && <Notice tone="neutral">{text.checking(flow.actionName)}</Notice>}
        {kind === 'unknown' && (
          <Notice
            ref={notice}
            tone="warning"
            actions={
              <Button size="sm" onClick={() => void flow.checkNow()}>
                다시 확인
              </Button>
            }
          >
            {withInquiry(text.unknown(flow.actionName), flow.inquiryId)}
          </Notice>
        )}
        {!conflict && error && (
          <Notice ref={notice} tone={kind === 'readonly' ? 'neutral' : 'error'}>
            {withInquiry(
              error.code === 'FORM_NOT_READY'
                ? missingPreview
                  ? text.previewCheckHint
                  : text.notReady
                : error.code === 'NOT_DONE'
                  ? text.notDone[flow.action]
                  : error.message,
              flow.inquiryId,
            )}
          </Notice>
        )}
        {flow.savedNotice && (
          <Notice tone="success">
            {flow.savedNotice}
            {draft?.undecidedCount ? ' 아직 정하지 않은 칸 ' + draft.undecidedCount + '개' : ''}
          </Notice>
        )}
        {!changed && !conflict && !pending && Boolean(draft?.undecidedCount) && (
          <Notice
            tone="info"
            actions={
              <Button size="sm" onClick={showUndecided}>
                아직 정하지 않은 칸만 보기
              </Button>
            }
          >
            아직 정하지 않은 칸 {draft?.undecidedCount}개 · 설정은 저장되어 있습니다. 모든 칸을 정해
            저장해야 가상값 대조와 직원에게 적용을 할 수 있습니다.{' '}
            {applied
              ? '그동안 직원은 지금까지 적용한 설정을 그대로 씁니다.'
              : '그동안 이 양식은 "설정 전"으로 직원 목록에 나오지 않습니다.'}
          </Notice>
        )}
        {outputError && <Notice tone="error">{outputError}</Notice>}
        <div className="setup-work">
          <SetupPreview
            doc={activeSample ?? original}
            page={page}
            originalPageCount={original.pageCount}
            sample={Boolean(activeSample)}
            fields={fields}
            selected={selected}
            locked={locked || samplePreview}
            onPage={setPage}
            onSelect={selectFromPreview}
            onAdd={add}
            onDrawn={previewDrawn}
          >
            <SetupComparison
              expanded={expanded}
              toggleExpanded={() =>
                setComparisonPreference({ step: comparisonStep, expanded: !expanded })
              }
              length={length}
              onLength={(next) => {
                setOutputError('');
                setLength(next);
                if (next === 'long') setShowSample(true);
              }}
              showSample={showSample && !changed}
              onPreview={() => {
                setOutputError('');
                setShowSample(!showSample);
              }}
              onOutput={(mode) => void createOutput(mode)}
              onRecord={() => startSave({ action: 'checks', kinds: newChecks })}
              canRecord={newChecks.length > 0 && (previewChecked || displayedSeen.has('preview'))}
              ready={canCompare}
              reason={checkReason}
              persisted={persisted}
              seen={displayedSeen}
              busy={outputBusy}
              recording={(saving || checking) && flow.action === 'checks'}
              checking={checking}
              fileFormat={form.fileFormat}
            />
          </SetupPreview>
          <SetupFields
            data={data}
            mine={flow.mine}
            onlyOpen={onlyOpen}
            setOnlyOpen={setOnlyOpen}
            selected={selected}
            locked={locked}
            errors={flow.fields}
            onSelect={(field) => {
              goToPage(field.pageNo);
              setSelected(field.fieldRef);
            }}
            onPage={goToPage}
            onEdit={edit}
            onRemove={remove}
          />
        </div>
        <section className="setup-dock" aria-labelledby="setup-steps">
          <h2 id="setup-steps" tabIndex={-1} ref={stepTitle}>
            적용 순서
          </h2>
          <ol aria-label="단계 상태">
            <li aria-current={!alreadyApplied && checkReason ? 'step' : undefined}>
              {changed || (!draft && !applied) ? '저장 안 함' : '저장함'}
            </li>
            <li aria-current={comparisonStep ? 'step' : undefined}>
              {previewChecked || alreadyApplied ? '대조 마침' : '대조'}
            </li>
            <li aria-current={!checkReason && previewChecked ? 'step' : undefined}>
              {alreadyApplied ? '적용함' : '적용 전'}
            </li>
          </ol>
          <span className="field-help" id="setup-apply-note">
            {applyNote}
          </span>
          <div className="btn-row">
            <Link className="btn btn-ghost" to="/admin/forms">
              취소
            </Link>
            <Button
              variant={changed ? 'primary' : 'secondary'}
              busy={saveBusy}
              busyLabel={checking ? '설정 저장' : '저장하는 중…'}
              disabled={!saveBusy && (!flow.canSave || locked)}
              onClick={() => startSave({ action: 'save' })}
            >
              설정 저장
            </Button>
            <Button
              ref={applyButton}
              variant="primary"
              aria-describedby="setup-apply-note"
              busy={applyBusy}
              busyLabel={checking ? '직원에게 적용' : '적용하는 중…'}
              disabled={!applyBusy && !canApply}
              onClick={() => startSave({ action: 'apply' })}
            >
              직원에게 적용
            </Button>
          </div>
        </section>
      </div>
    </>
  );
}

function outputMessage(error: unknown, mode: SetupCheckKind) {
  if (error instanceof DocumentEngineError) {
    if (error.code === 'unsupported-check' || error.code === 'field-not-found')
      return text.sampleFailed;
    return error.message;
  }
  const fallback = mode === 'pdf' ? text.pdfFailed : text.sampleFailed;
  if (!(error instanceof ApiError)) return fallback;
  const message =
    error.code === 'SERVER_BUSY'
      ? text.pdfBusy
      : error.code === 'CONVERT_FAILED'
        ? text.pdfConvertFailed
        : fallback;
  return withInquiry(message, error.traceId);
}
