// S-22 환자 등록 화면(IA S-22, FS-01-01·02, FS-10-01, API B4·B5, S22 시안, 시나리오 C01~C04).
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { checkRrn } from '@wccm/shared';
import { Link } from 'react-router';
import { ApiError, ConnectionError, record } from '../../api/client';
import { failureReason, patientMessages, withInquiry, withReason } from '../../api/messages';
import {
  parsePatientSaveConfirmation,
  patientDetailQueryKey,
  patientsApi,
} from '../../api/patients';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Crumbs } from '../../components/Crumbs';
import { Notice } from '../../components/Notice';
import { Page } from '../../components/Page';
import {
  emptyPatientFormValue,
  formatRrnReadback,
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

type PreCheckState =
  | { kind: 'idle' }
  | { kind: 'duplicate'; patient: { id: string; name: string } }
  | { kind: 'failed' };

function extractDuplicatePatient(
  error: ApiError | null,
  rrnFieldError: string | undefined,
): { id: string; name: string } | null {
  if (!error || error.code !== 'DUPLICATE_VALUE' || !rrnFieldError) return null;
  if (error.details['field'] !== 'rrn') return null;
  const existing = record(error.details['existingPatient']);
  if (typeof existing['id'] === 'string' && typeof existing['name'] === 'string') {
    return { id: existing['id'], name: existing['name'] };
  }
  return null;
}

/**
 * 등록 실패 안내의 이유(2026-11-19 지휘 결정 P5). 전용 문구가 있는 코드만 이유로 붙입니다.
 * `DUPLICATE_VALUE`의 `field: "id"`는 사용자가 입력을 고쳐 풀 수 없으므로 이유를 붙이지 않습니다.
 */
function createFailureReason(error: ApiError): string {
  if (error.code === 'DUPLICATE_VALUE' && error.details['field'] === 'id') return '';
  return failureReason(error.code);
}

export function PatientCreatePage() {
  const runtime = useAppRuntime();
  const preRrnId = useId();
  const patientIdRef = useRef<string>(crypto.randomUUID());
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  /** 화면의 등록 버튼이나 안내의 "다시 등록"으로 시작한 저장인지 */
  const fromFormSubmitRef = useRef(false);
  /**
   * 미저장 이동 창의 "저장하고 나가기"가 보낸 요청이 바로 성공했는지. 이때는 이동 창이 원래 목적지로 옮기므로
   * 화면은 S-21로 가지 않습니다. 응답이 끊겨 결과 확인으로 성공한 경우는 화면이 S-21로 옮깁니다(검토 R2).
   */
  const guardDirectSuccessRef = useRef(false);
  const preCheckAbortRef = useRef<AbortController | null>(null);

  const [showReadback, setShowReadback] = useState(false);
  const [preCheck, setPreCheck] = useState<PreCheckState>({ kind: 'idle' });

  useEffect(() => () => preCheckAbortRef.current?.abort(), []);

  const flow = useSaveUnit<PatientFormValue>(
    {
      id: 'patient-create',
      action: '등록',
      scope: 'business',
      kicker: patientMessages.createUnsavedKicker,
      unsavedTitle: patientMessages.createUnsavedTitle,
    },
    {
      initial: { value: emptyPatientFormValue, version: 0 },
      normalize: normalizePatientFormValue,
      validate: (value) => validatePatientForm(value),
      send: async ({ input, requestId, isCurrent }) => {
        // 저장 흐름은 검사 뒤 기다림 없이 send를 부르므로, 이 순간의 값이 이번 저장을 시작한 곳입니다.
        const fromGuard = !fromFormSubmitRef.current;
        guardDirectSuccessRef.current = false;
        const raw = await patientsApi(runtime.api).create(
          {
            id: patientIdRef.current,
            name: input.name,
            phoneCountry: input.phoneCountry,
            phoneNumber: input.phoneNumber,
            occupation: input.occupation,
            address: input.address,
            rrn: input.rrn,
          },
          { requestId, isCurrent },
        );
        guardDirectSuccessRef.current = fromGuard;
        return raw;
      },
      accept: (raw, sent) => {
        // 응답 모양이 달라 아래 해석이 실패해도 표시가 남지 않도록 먼저 읽고 지웁니다(검토 P1).
        const leavingByGuard = guardDirectSuccessRef.current;
        guardDirectSuccessRef.current = false;
        const created = parsePatientSaveConfirmation(raw);
        // 2026-11-19 사용자 결정 2: 등록과 결과 확인 성공은 곧바로 S-21로 이동합니다.
        if (!leavingByGuard) {
          queueMicrotask(() => {
            void runtime.forceNavigate(`/patients/${created.id}`, { replace: false });
          });
        }
        return { value: sent, version: created.version };
      },
      check: (requestId, isCurrent) => runtime.api.checkRequest(requestId, isCurrent),
      readLatest: () => Promise.reject(new ConnectionError()),
      invalidate: () => {
        void runtime.queryClient.invalidateQueries({
          queryKey: patientDetailQueryKey(patientIdRef.current),
        });
      },
    },
  );

  const input = flow.input ?? emptyPatientFormValue;
  const state = flow.state;
  const error = 'error' in state ? state.error : null;

  const duplicatePatient = extractDuplicatePatient(error, flow.fields['rrn']);
  const isDuplicate = duplicatePatient !== null;

  const fieldErrors = patientFieldErrors(input, flow.fields, error, {
    duplicateRrnMessage: isDuplicate ? patientMessages.rrnDuplicateField : undefined,
  });

  const errorSummary = patientErrorSummary(fieldErrors, {
    actionLabel: '등록',
    excludeDuplicateRrn: isDuplicate,
  });

  const saving = state.kind === 'saving';
  const checking = state.kind === 'checking';
  const unknown = state.kind === 'unknown';
  // S22 시안 337행: 등록 중, 결과 확인 중, 아직 확인하지 못함에서는 칸을 잠급니다(검토 R1, 지휘 결정 가).
  const locked =
    saving || checking || unknown || state.kind === 'readonly' || state.kind === 'closed';

  function openExistingPatient(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (
      locked ||
      runtime.getSnapshot().verificationRequested ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    // FS-01-02: 중복으로 등록할 수 없는 S-22 입력은 별도 확인 없이 버립니다(2026-11-26).
    event.preventDefault();
    void runtime.forceNavigate(`/patients/${id}`, { replace: false });
  }

  const failedNotice =
    (state.kind === 'failed' && error?.code !== 'NOT_DONE') ||
    (state.kind === 'invalid' && !isDuplicate && isUnmappedPatientRejection(error));

  useLayoutEffect(() => {
    if (!flow.focus) return;
    if (flow.focus === 'first-error') {
      if (isDuplicate) {
        noticeRef.current?.focus();
        return;
      }
      const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      if (invalid) invalid.focus();
      else noticeRef.current?.focus();
    } else {
      noticeRef.current?.focus();
    }
    // 검토 R3: 배너가 있는 동안 다시 그려질 때마다 초점을 끌어오지 않도록, 새 초점 요청(focusKey)과
    // 중복 여부가 바뀔 때만 옮깁니다.
  }, [flow.focus, flow.focusKey, isDuplicate]);

  // 검토 R6, 시안 351행: 응답이 끊겨 결과 확인 중으로 바뀌면 그 안내로 초점을 옮깁니다. "다시 확인"을 누르면
  // 시안 385행과 I-3처럼 확인하는 동안 버튼이 사라지므로, 초점을 잃지 않게 같은 안내로 옮깁니다(검토 P3).
  const previousKindRef = useRef(state.kind);
  useLayoutEffect(() => {
    const previous = previousKindRef.current;
    previousKindRef.current = state.kind;
    if (state.kind === 'checking' && (previous === 'saving' || previous === 'unknown')) {
      noticeRef.current?.focus();
    }
  }, [state.kind]);

  async function submitForm() {
    fromFormSubmitRef.current = true;
    try {
      await flow.save();
    } finally {
      fromFormSubmitRef.current = false;
    }
  }

  function handleChange(field: PatientFormField, nextValue: string) {
    if (locked) return;
    if (field === 'rrn') {
      preCheckAbortRef.current?.abort();
      preCheckAbortRef.current = null;
      setShowReadback(false);
      setPreCheck({ kind: 'idle' });
    }
    flow.change({ ...input, [field]: nextValue }, field);
  }

  function handleRrnBlur() {
    setShowReadback(true);
    const trimmed = input.rrn.trim();
    // 잠긴 동안에는 값이 바뀌지 않으므로 미리 확인(B4)을 다시 보내지 않습니다(검토 P8).
    if (locked) return;
    if (isDuplicate || !checkRrn(trimmed).ok) {
      preCheckAbortRef.current?.abort();
      preCheckAbortRef.current = null;
      setPreCheck({ kind: 'idle' });
      return;
    }
    preCheckAbortRef.current?.abort();
    const controller = new AbortController();
    preCheckAbortRef.current = controller;
    void patientsApi(runtime.api)
      .checkRrn({ rrn: trimmed }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (res.duplicate) {
          setPreCheck({ kind: 'duplicate', patient: res.existingPatient });
        } else {
          setPreCheck({ kind: 'idle' });
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.handled) return;
        setPreCheck({ kind: 'failed' });
      });
  }

  const busyStatusText = saving
    ? patientMessages.createBusyStatus
    : checking
      ? patientMessages.createCheckingStatus
      : '';

  const submitLabel = state.kind === 'failed' || failedNotice ? '다시 등록' : '등록';
  const readback = showReadback ? formatRrnReadback(input.rrn) : '';

  const preCheckNotice =
    !isDuplicate && preCheck.kind === 'duplicate' ? (
      <div id={preRrnId} className="notice notice-warning notice-compact pre-note" role="status">
        <span className="notice-mark" aria-hidden="true" />
        <span>
          같은 주민번호로 등록된 환자가 있습니다:{' '}
          <span className="pre-act">
            <b>{preCheck.patient.name}</b> ·{' '}
            <Link
              to={`/patients/${preCheck.patient.id}`}
              onClick={(event) => openExistingPatient(event, preCheck.patient.id)}
            >
              기존 환자 보기
            </Link>
          </span>
        </span>
      </div>
    ) : !isDuplicate && preCheck.kind === 'failed' ? (
      <div id={preRrnId} className="notice notice-neutral notice-compact pre-note" role="status">
        <span>{patientMessages.rrnPreCheckFailed}</span>
      </div>
    ) : null;

  return (
    <div className="patient-page-root">
      <header className="page-header">
        <div className="page-header-inner">
          <Crumbs items={[{ to: '/patients', label: '환자 찾기' }, { label: '환자 등록' }]} />
          <div className="page-header-row">
            <div className="page-header-main">
              <h1 className="t-card-title" tabIndex={-1} data-page-title="">
                환자 등록
              </h1>
              <span className="field-help">{patientMessages.createSubtitle}</span>
            </div>
          </div>
        </div>
      </header>

      <Page>
        <div className="page-form">
          <div className="form-notices patient-notices">
            <span className="sr-only" role="status">
              {busyStatusText}
            </span>
            {errorSummary && <Notice tone="error">{errorSummary}</Notice>}
            {(checking || unknown) && (
              // 시안 94행 #bn-unknown: 결과 확인 중(회색)과 아직 확인하지 못함(노랑)은 같은 안내 자리입니다.
              // "다시 확인"은 아직 확인하지 못함에서만 보입니다(시안 385행 chkMiss && !chk, I-3).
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
                {unknown
                  ? withInquiry(patientMessages.createUnknown, flow.inquiryId)
                  : patientMessages.createChecking}
              </Notice>
            )}
            {state.kind === 'failed' && error?.code === 'NOT_DONE' && (
              <Notice
                ref={noticeRef}
                tone="error"
                actions={
                  <Button size="sm" onClick={() => void submitForm()}>
                    다시 등록
                  </Button>
                }
              >
                {patientMessages.createNotDone}
              </Notice>
            )}
            {failedNotice && error && (
              <Notice
                ref={noticeRef}
                tone="error"
                actions={
                  <Button size="sm" onClick={() => void submitForm()}>
                    다시 등록
                  </Button>
                }
              >
                {withInquiry(
                  withReason(patientMessages.createFailed, createFailureReason(error)),
                  flow.inquiryId,
                )}
              </Notice>
            )}
            {duplicatePatient && (
              <Notice
                ref={noticeRef}
                tone="error"
                actions={
                  <Link
                    className="btn btn-secondary btn-sm"
                    to={`/patients/${duplicatePatient.id}`}
                    onClick={(event) => openExistingPatient(event, duplicatePatient.id)}
                  >
                    기존 환자 보기
                  </Link>
                }
              >
                같은 주민번호의 환자가 이미 있습니다: <b>{duplicatePatient.name}</b>. 새로 등록하지
                않았습니다. 입력 내용은 그대로 있습니다.
              </Notice>
            )}
          </div>

          <PatientForm
            formRef={formRef}
            value={input}
            errors={fieldErrors}
            readOnly={locked}
            saving={saving}
            blocked={locked}
            submitLabel={submitLabel}
            busyLabel="등록 중…"
            cancelTo="/patients"
            footerInfo={<span className="save-info">{patientMessages.createFootInfo}</span>}
            onChange={handleChange}
            onSubmit={() => void submitForm()}
            onRrnBlur={handleRrnBlur}
            rrnReadback={readback}
            rrnPreCheckNotice={preCheckNotice}
            rrnPreCheckId={preRrnId}
          />
        </div>
      </Page>
    </div>
  );
}
