// S-23 환자 원본 수정. FS-01-02·03, FS-10-01·02, B6·B7·B8.
// 2026-11-19 지휘 결정(lane l 질문 1, 2): 시안대로 결과 확인 중과 아직 확인하지 못함에서 칸을 잠그고,
// 폼 옆 "내 입력"은 최신 내용을 불러온 상태에서만 보입니다(.dev/notes/task-tree/conductor-decisions.md).
import { useQuery } from '@tanstack/react-query';
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { formatPhoneForDisplay } from '@wccm/shared';
import { ApiError, record } from '../../api/client';
import {
  failureReason,
  patientMessages,
  patientRrnDuplicateNamed,
  withInquiry,
  withReason,
} from '../../api/messages';
import {
  parsePatientUpdateResult,
  patientDetailQueryKey,
  patientsApi,
  type PatientDetail,
} from '../../api/patients';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { CompareView } from '../../components/CompareView';
import { Crumbs } from '../../components/Crumbs';
import { Notice } from '../../components/Notice';
import { Page } from '../../components/Page';
import { ProgressText } from '../../components/ProgressText';
import {
  formatRrnInput,
  isUnmappedPatientRejection,
  normalizePatientFormValue,
  patientErrorSummary,
  patientFieldErrors,
  PatientForm,
  validatePatientForm,
  type PatientFormField,
  type PatientFormValue,
} from '../../features/patients/PatientForm';
import './patients.css';

interface EditValue extends Omit<PatientFormValue, 'rrn'> {
  // null이면 번호 변경 없이 보냅니다(B8 `rrn`은 바꿀 때만). 빈 문자열은 열린 칸을 비운 입력입니다.
  newRrn: string | null;
  rrnMasked: string;
  canAccessRrn: boolean;
}

const m = patientMessages;

function phoneNumber(phone: string, country: string): string {
  const display = formatPhoneForDisplay(phone);
  return display.startsWith(country) ? display.slice(country.length).trim() : display;
}

function patientValue(patient: PatientDetail): EditValue {
  return {
    name: patient.name,
    newRrn: null,
    rrnMasked: patient.rrnMasked,
    canAccessRrn: patient.canAccessRrn,
    phoneCountry: patient.phoneCountry,
    phoneNumber: phoneNumber(patient.phone, patient.phoneCountry),
    occupation: patient.occupation,
    address: patient.address,
  };
}

function normalize(value: EditValue): EditValue {
  const { rrn, ...form } = normalizePatientFormValue({ ...value, rrn: value.newRrn ?? '' });
  return { ...value, ...form, newRrn: value.newRrn === null ? null : rrn };
}

// 시안 316행 cmpVals: 충돌 비교와 "내 입력"은 앞뒤 공백을 지우고 빈 값은 "(비어 있음)"으로 보입니다.
// 주민번호는 양쪽 모두 가립니다(FR-SE-09). 13자리가 아닌 값은 시안보다 안전하게 모두 가립니다.
const EMPTY = '(비어 있음)';
function shown(value: string): string {
  return value.trim() || EMPTY;
}
function comparisonFields(value: EditValue) {
  const draft = value.newRrn?.replace(/[\s-]/gu, '');
  const masked =
    draft === undefined
      ? value.rrnMasked
      : draft === ''
        ? EMPTY
        : /^\d{13}$/.test(draft)
          ? `${draft.slice(0, 6)}-${draft[6]}******`
          : '******-*******';
  const phone = `${value.phoneCountry.trim()} ${value.phoneNumber.trim()}`;
  return [
    { key: 'name', label: '이름', value: shown(value.name) },
    { key: 'rrn', label: '주민번호', value: masked },
    { key: 'phoneNumber', label: '연락처', value: shown(phone) },
    { key: 'occupation', label: '직업', value: shown(value.occupation) },
    { key: 'address', label: '주소', value: shown(value.address) },
  ] as const;
}

export function PatientEditPage() {
  const { patientId = '' } = useParams();
  const runtime = useAppRuntime();
  const query = useQuery({
    queryKey: [...patientDetailQueryKey(patientId), 'edit'],
    queryFn: ({ signal }) => patientsApi(runtime.api).detail(patientId, signal),
    gcTime: 0,
  });
  const patient = query.data;
  const detailPath = `/patients/${patientId}`;
  // S-21(PatientDetailPage)과 같은 갈래: 없는 번호이면 다시 불러와도 같으므로 "없는 환자입니다."를 보입니다.
  const notFound =
    query.error instanceof ApiError &&
    (query.error.code === 'TARGET_DELETED' || query.error.code === 'VALIDATION_FAILED');

  return (
    <div className="patient-page-root">
      <header className="page-header">
        <div className="page-header-inner">
          <Crumbs
            items={[
              { to: '/patients', label: '환자 찾기' },
              { to: detailPath, label: patient?.name ?? '환자 상세' },
              { label: '정보 수정' },
            ]}
          />
          <div className="page-header-row">
            <div className="page-header-main">
              <h1 className="t-card-title" tabIndex={-1} data-page-title="">
                환자 정보 수정
              </h1>
              <span className="field-help">{m.editSubtitle}</span>
            </div>
          </div>
        </div>
      </header>
      <Page>
        <div className="page-form">
          {patient ? (
            <PatientEditor key={patientId} patient={patient} />
          ) : (
            <div className="patient-notices">
              {query.isPending ? (
                <ProgressText>{m.detailLoading}</ProgressText>
              ) : notFound ? (
                <Notice
                  tone="error"
                  actions={
                    <Link className="btn btn-secondary btn-sm" to="/patients">
                      환자 찾기로
                    </Link>
                  }
                >
                  {m.detailNotFound}
                </Notice>
              ) : (
                <Notice
                  tone="error"
                  actions={
                    <Button size="sm" onClick={() => void query.refetch()}>
                      다시 불러오기
                    </Button>
                  }
                >
                  {withInquiry(
                    m.editLoadError,
                    query.error instanceof ApiError ? query.error.traceId : '',
                  )}
                </Notice>
              )}
            </div>
          )}
        </div>
      </Page>
    </div>
  );
}

function PatientEditor({ patient }: { patient: PatientDetail }) {
  const runtime = useAppRuntime();
  const api = patientsApi(runtime.api);
  const id = useId();
  const detailPath = `/patients/${patient.id}`;
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const revealNoticeRef = useRef<HTMLDivElement>(null);
  const conflictRef = useRef<HTMLHeadingElement>(null);
  const collapsedRef = useRef<HTMLDivElement>(null);
  const successRef = useRef<HTMLHeadingElement>(null);
  const rrnRef = useRef<HTMLInputElement>(null);
  const revealRequest = useRef<AbortController | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [revealError, setRevealError] = useState<ApiError | null>(null);
  const [denied, setDenied] = useState(false);
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [compareOpen, setCompareOpen] = useState(true);
  // 시안 441행 loadLatest의 mine. 저장을 누르면 거둡니다(시안 merged = 불러온 상태, 지휘 결정 질문 2).
  const [mine, setMine] = useState<ReturnType<typeof comparisonFields> | null>(null);

  useEffect(() => () => revealRequest.current?.abort(), []);

  function closeRrn() {
    revealRequest.current?.abort();
    revealRequest.current = null;
    setRevealed(null);
    setRevealing(false);
    // 지난 B7 오류가 저장 뒤나 불러온 뒤에 다시 보이지 않게 함께 지웁니다(검토 R4).
    setRevealError(null);
  }

  const flow = useSaveUnit<EditValue>(
    {
      id: `patient-edit:${patient.id}`,
      action: '저장',
      scope: 'business',
      kicker: `${patient.name} · 환자 정보 수정`,
      unsavedTitle: m.editUnsavedTitle,
      unsavedMessage: m.editUnsavedMessage,
      unsavedHelp: m.editUnsavedHelp,
      unsavedDetail: (kind) =>
        kind === 'conflict' ? m.editUnsavedConflict : mine ? m.editUnsavedMine : undefined,
      // 시안 382행: 불러온 상태는 저장 전까지 미저장으로 봅니다. 떠나면 폼 옆 내 입력이 사라지기 때문입니다.
      alsoUnsaved: mine !== null,
      focusResult: () => (successRef.current ?? noticeRef.current)?.focus(),
    },
    {
      initial: { value: patientValue(patient), version: patient.version },
      normalize,
      validate: (value) =>
        validatePatientForm(
          { ...value, rrn: value.newRrn ?? '' },
          { validateRrn: value.newRrn !== null },
        ),
      send: ({ input, version, requestId, isCurrent }) => {
        if (revealRequest.current) closeRrn();
        setRevealError(null);
        setMine(null);
        const { name, phoneCountry, phoneNumber, address, occupation, newRrn } = input;
        return api.update(
          patient.id,
          {
            version,
            name,
            phoneCountry,
            phoneNumber,
            address,
            occupation,
            ...(newRrn === null ? {} : { rrn: newRrn }),
          },
          { requestId, isCurrent },
        );
      },
      accept: (raw, sent) => {
        const saved = parsePatientUpdateResult(raw);
        closeRrn();
        setSavedVersion(saved.version);
        // B8 성공 응답에는 가린 번호가 없습니다. 저장 뒤에는 결과 화면만 보이고, S-21이 B6으로 다시 읽습니다.
        return {
          version: saved.version,
          value: {
            ...sent,
            // 결과 확인에는 연락처가 없어 보낸 값을 유지합니다.
            ...('phone' in saved && {
              phoneCountry: saved.phoneCountry,
              phoneNumber: phoneNumber(saved.phone, saved.phoneCountry),
            }),
            newRrn: null,
          },
        };
      },
      discardRejectedInput: (input, error) => {
        if (error.code !== 'RRN_ACCESS_DENIED') return input;
        closeRrn();
        setDenied(true);
        return { ...input, newRrn: null };
      },
      check: (requestId, isCurrent) => runtime.api.checkRequest(requestId, isCurrent),
      readLatest: async (isCurrent) => {
        closeRrn();
        setMine(null);
        setCompareOpen(true);
        const latest = await api.detail(patient.id, undefined, isCurrent);
        return { value: patientValue(latest), version: latest.version };
      },
      invalidate: () => {
        void runtime.queryClient.invalidateQueries({ queryKey: patientDetailQueryKey(patient.id) });
        void runtime.queryClient.invalidateQueries({ queryKey: ['patient-search'] });
      },
    },
  );

  const { input, state } = flow;
  const error = 'error' in state ? state.error : null;
  const conflict = state.kind === 'conflict';
  const checking = state.kind === 'checking';
  const unknown = state.kind === 'unknown';
  const saving = state.kind === 'saving';
  // 시안 380행: 저장 중, 결과 확인 중, 아직 확인하지 못함에서는 칸을 잠급니다(지휘 결정 질문 1).
  const locked = saving || checking || unknown || state.kind === 'readonly';
  const done = savedVersion !== null && state.kind === 'clean';
  const canReveal = !denied && input?.canAccessRrn === true;
  const showRrn = revealed !== null && canReveal && !conflict;
  const formValue = input ? { ...input, rrn: input.newRrn ?? revealed ?? '' } : undefined;
  const existing = record(error?.details['existingPatient']);
  const duplicate =
    error?.code === 'DUPLICATE_VALUE' &&
    error.details['field'] === 'rrn' &&
    Boolean(flow.fields['rrn']) &&
    typeof existing['id'] === 'string' &&
    typeof existing['name'] === 'string'
      ? { id: existing['id'], name: existing['name'] }
      : null;
  const hasDuplicate = duplicate !== null;
  const errors = formValue
    ? patientFieldErrors(formValue, flow.fields, error, {
        duplicateRrnMessage: duplicate ? patientRrnDuplicateNamed(duplicate.name) : undefined,
      })
    : {};
  const summary = patientErrorSummary(errors, {
    actionLabel: '저장',
    excludeDuplicateRrn: hasDuplicate,
  });
  const notDone = state.kind === 'failed' && error?.code === 'NOT_DONE';
  const failed =
    (state.kind === 'failed' && !notDone) ||
    (state.kind === 'invalid' && isUnmappedPatientRejection(error));
  const mineId = (field: string) => `${id}-mine-${field}`;
  const currentMine = conflict && input ? comparisonFields(input) : [];
  const latest = flow.latest ? comparisonFields(flow.latest.value) : [];

  useLayoutEffect(() => {
    if (showRrn) rrnRef.current?.focus();
  }, [showRrn]);

  useLayoutEffect(() => {
    if (done) successRef.current?.focus();
  }, [done]);

  // I-4. 결과 확인 중으로 바뀌면(저장 중에서, 또는 "다시 확인"을 눌러) 그 안내로 초점을 옮깁니다.
  useLayoutEffect(() => {
    if (flow.focus === 'first-error' && !hasDuplicate) {
      const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (invalid) {
        invalid.focus();
        return;
      }
    }
    if (flow.focus === 'conflict') conflictRef.current?.focus();
    else if (flow.focus || checking) noticeRef.current?.focus();
  }, [flow.focus, flow.focusKey, checking, hasDuplicate]);

  // B7 오류는 새로 생겼을 때만 그 안내로 초점을 옮깁니다. 지울 때 다른 안내로 초점이 튀지 않게 따로 둡니다(검토 R5).
  useLayoutEffect(() => {
    if (revealError) revealNoticeRef.current?.focus();
  }, [revealError]);

  async function revealRrn() {
    if (!canReveal || !flow.canSave || revealRequest.current) return;
    const controller = new AbortController();
    revealRequest.current = controller;
    setRevealing(true);
    setRevealError(null);
    try {
      const rrn = await api.revealRrn(patient.id, controller.signal);
      if (!controller.signal.aborted) setRevealed(formatRrnInput(rrn));
    } catch (failure) {
      if (controller.signal.aborted || (failure instanceof ApiError && failure.handled)) return;
      const next = failure instanceof ApiError ? failure : new ApiError(500, 'SERVER_ERROR');
      if (next.code === 'RRN_ACCESS_DENIED') {
        setDenied(true);
        flow.change(
          (current) => (current.newRrn === null ? current : { ...current, newRrn: null }),
          'rrn',
        );
      }
      setRevealError(next);
    } finally {
      if (!controller.signal.aborted) {
        setRevealing(false);
        revealRequest.current = null;
      }
    }
  }

  function change(field: PatientFormField, value: string) {
    if (!input || locked) return;
    if (field === 'rrn') {
      if (showRrn) flow.change({ ...input, newRrn: value === revealed ? null : value }, field);
      return;
    }
    flow.change({ ...input, [field]: value }, field);
  }

  function loadLatest() {
    if (!flow.latest || !input) return;
    setMine(comparisonFields(input));
    setSavedVersion(null);
    flow.loadLatest();
  }

  // 시안 bnConflictMin: 비교를 닫거나 다시 열면 같은 자리의 새 안내로 초점을 옮깁니다(I-4).
  const compareToggled = useRef(false);
  useLayoutEffect(() => {
    if (!compareToggled.current) return;
    compareToggled.current = false;
    (compareOpen ? conflictRef : collapsedRef).current?.focus();
  }, [compareOpen]);

  function toggleCompare(open: boolean) {
    compareToggled.current = true;
    setCompareOpen(open);
  }

  const retry = (
    <Button size="sm" onClick={() => void flow.save()}>
      다시 저장
    </Button>
  );

  if (done)
    return (
      <div className="result-panel patient-edit-result" role="status">
        <span className="status status-done">저장됨</span>
        <h2 ref={successRef} tabIndex={-1}>
          {m.editDoneTitle}
        </h2>
        <p className="field-help">{m.editDoneHelp}</p>
        <Link className="btn btn-primary" to={detailPath}>
          환자 상세로 이동
        </Link>
      </div>
    );

  return (
    <>
      <div className="form-notices patient-notices">
        <span className="sr-only" role="status">
          {saving ? m.editBusyStatus : ''}
        </span>
        {!input && <Notice tone="error">{m.detailNotFound}</Notice>}
        {summary && <Notice tone="error">{summary}</Notice>}
        {(checking || unknown) && (
          // 시안 108행 #bn-unknown: 결과 확인 중(회색)과 아직 확인하지 못함(노랑)은 같은 안내 자리입니다.
          <Notice
            ref={noticeRef}
            tone={unknown ? 'warning' : 'neutral'}
            actions={
              unknown ? (
                <Button size="sm" onClick={() => void flow.checkNow()}>
                  다시 확인
                </Button>
              ) : undefined
            }
          >
            {unknown ? withInquiry(m.editUnknown, flow.inquiryId) : m.editChecking}
          </Notice>
        )}
        {revealError && !conflict && !checking && !unknown && (
          <Notice
            ref={revealNoticeRef}
            tone="error"
            actions={
              revealError.code === 'RRN_ACCESS_DENIED' ? undefined : (
                <Button size="sm" onClick={() => void revealRrn()}>
                  다시 시도
                </Button>
              )
            }
          >
            {withInquiry(
              revealError.code === 'RRN_ACCESS_DENIED' ? m.editRrnDeniedHelp : m.editRrnLoadError,
              revealError.traceId,
            )}
          </Notice>
        )}
        {notDone && (
          <Notice ref={noticeRef} tone="error" actions={retry}>
            {m.editNotDone}
          </Notice>
        )}
        {failed && error && (
          <Notice ref={noticeRef} tone="error" actions={retry}>
            {withInquiry(
              error.code === 'RRN_ACCESS_DENIED'
                ? m.editRrnDenied
                : withReason(m.editFailed, failureReason(error.code)),
              flow.inquiryId,
            )}
          </Notice>
        )}
        {duplicate && (
          <Notice
            ref={noticeRef}
            tone="error"
            actions={
              <Link className="btn btn-secondary btn-sm" to={`/patients/${duplicate.id}`}>
                기존 환자 보기
              </Link>
            }
          >
            같은 주민번호의 환자가 이미 있습니다: <b>{duplicate.name}</b>. {m.editDuplicateTail}
          </Notice>
        )}
        {conflict && !compareOpen && (
          <Notice
            ref={collapsedRef}
            tone="error"
            actions={
              <Button size="sm" onClick={() => toggleCompare(true)}>
                비교 다시 보기
              </Button>
            }
          >
            {m.editConflictClosed}
          </Notice>
        )}
        {conflict && compareOpen && (
          <div
            className="notice notice-error patient-edit-conflict"
            role="alert"
            aria-labelledby={`${id}-conflict`}
          >
            <span className="notice-mark" aria-hidden="true" />
            <h2 ref={conflictRef} tabIndex={-1} className="notice-title" id={`${id}-conflict`}>
              {m.editConflictTitle}
            </h2>
            {flow.latest ? (
              <>
                <p>{m.editConflictBody}</p>
                <CompareView
                  rows={currentMine.map((field, index) => ({
                    label: field.label,
                    mine: field.value,
                    latest: latest[index]?.value,
                  }))}
                />
                <div className="patient-edit-conflict-actions">
                  <Button variant="primary" onClick={loadLatest}>
                    최신 내용 불러오기
                  </Button>
                  <Button onClick={() => toggleCompare(false)}>불러오기 취소</Button>
                  <p className="field-help">{m.editConflictHelp}</p>
                </div>
              </>
            ) : error?.code === 'VERSION_CONFLICT' ? (
              <ProgressText>최신 내용을 불러오는 중입니다…</ProgressText>
            ) : (
              <>
                <p>{withInquiry(m.editLoadError, flow.inquiryId)}</p>
                <Button size="sm" onClick={() => void flow.retryLatest()}>
                  다시 불러오기
                </Button>
              </>
            )}
          </div>
        )}
        {mine && (
          <Notice ref={noticeRef} tone="warning" title={m.editLoadedTitle}>
            {m.editLoadedBody}
          </Notice>
        )}
      </div>
      {formValue && (
        <div className={mine ? 'patient-edit-layout has-mine' : 'patient-edit-layout'}>
          <PatientForm
            formRef={formRef}
            value={formValue}
            errors={errors}
            readOnly={locked}
            saving={saving}
            blocked={!flow.canSave}
            submitLabel={failed || notDone ? '다시 저장' : '저장'}
            busyLabel="저장 중…"
            cancelTo={detailPath}
            cancelState={{ focusLeave: true }}
            onChange={change}
            onSubmit={() => void flow.save()}
            footerInfo={
              flow.dirty ? (
                <span className="hint-inline">{m.editDirty}</span>
              ) : (
                <span className="save-info">{m.editFootInfo}</span>
              )
            }
            extraDescribedBy={
              mine
                ? {
                    name: mineId('name'),
                    rrn: mineId('rrn'),
                    phoneCountry: mineId('phoneNumber'),
                    phoneNumber: mineId('phoneNumber'),
                    occupation: mineId('occupation'),
                    address: mineId('address'),
                  }
                : undefined
            }
            customRrnField={({ inputId, errorId, hasError }) => {
              const helpId = `${inputId}-help`;
              const describedBy = [helpId, hasError && errorId, mine && mineId('rrn')]
                .filter(Boolean)
                .join(' ');
              return (
                <>
                  <div className="rrn-row">
                    <input
                      ref={rrnRef}
                      id={inputId}
                      className="input rrn-input"
                      type="text"
                      inputMode={showRrn ? 'numeric' : undefined}
                      autoComplete="off"
                      value={showRrn ? formValue.rrn : (input?.rrnMasked ?? '')}
                      readOnly={!showRrn || locked}
                      onChange={(event) => change('rrn', formatRrnInput(event.target.value))}
                      aria-required="true"
                      aria-invalid={hasError || undefined}
                      aria-describedby={describedBy}
                    />
                    {!showRrn && (
                      <Button
                        size="sm"
                        disabled={!canReveal}
                        blocked={!flow.canSave}
                        busy={revealing}
                        busyLabel="불러오는 중…"
                        aria-describedby={helpId}
                        onClick={() => void revealRrn()}
                      >
                        번호 수정
                      </Button>
                    )}
                  </div>
                  <span id={helpId} className="field-help">
                    {showRrn
                      ? m.editRrnRevealedHelp
                      : canReveal
                        ? m.editRrnMaskedHelp
                        : m.editRrnDeniedHelp}
                  </span>
                </>
              );
            }}
          />
          {mine && (
            <aside className="patient-edit-mine" aria-labelledby={`${id}-mine`}>
              <h2 id={`${id}-mine`}>
                내 입력 <span className="patient-edit-mine-ro">읽기 전용</span>
              </h2>
              <p className="field-help">{m.editMineHelp}</p>
              <dl className="kv kv-compact">
                {mine.map((field) => (
                  <Fragment key={field.key}>
                    <dt>{field.label}</dt>
                    <dd id={mineId(field.key)}>{field.value}</dd>
                  </Fragment>
                ))}
              </dl>
            </aside>
          )}
        </div>
      )}
    </>
  );
}
