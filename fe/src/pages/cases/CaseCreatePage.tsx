// S-31 사건 등록(IA S-31, FS-02-01·04·05, FS-10-01, B2·B10).
import { useQuery } from '@tanstack/react-query';
import { countChars } from '@wccm/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  caseDetailPath,
  casesApi,
  diagnosisCategoriesKey,
  parseCreatedCase,
  patientCasesKey,
  type DiagnosisRow,
} from '../../api/cases';
import { ApiError, ConnectionError } from '../../api/client';
import { caseMessages, failureReason, withInquiry, withReason } from '../../api/messages';
import { patientDetailQueryKey, patientsApi } from '../../api/patients';
import type { SaveOutcome } from '../../api/useSaveFlow';
import { useAppRuntime, useAppSnapshot, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Crumbs } from '../../components/Crumbs';
import { Dialog } from '../../components/Dialog';
import { Notice } from '../../components/Notice';
import { ProgressText } from '../../components/ProgressText';
import { TextInput } from '../../components/TextInput';
import {
  diagnosisFields,
  emptyCaseForm,
  incompleteRows,
  mapCaseFormErrors,
  normalizeCaseForm,
  rowField,
  serverRowField,
  validateCaseForm,
  type CaseFormValue,
  type FormRow,
} from '../../features/cases/caseForm';
import { DiagnosisFields } from '../../features/cases/DiagnosisFields';
import '../../features/cases/cases.css';
import '../patients/patients.css';

export function CaseCreatePage() {
  const { patientId = '' } = useParams();
  return <CaseRegistration key={patientId} patientId={patientId} />;
}

type Save = () => Promise<SaveOutcome>;
type IncompleteConfirmation = {
  rows: ReturnType<typeof incompleteRows>;
  settle: (confirmed: boolean) => void;
};

function CaseRegistration({ patientId }: { patientId: string }) {
  const runtime = useAppRuntime();
  const { account } = useAppSnapshot();
  const navigate = useNavigate();
  const patientPath = `/patients/${encodeURIComponent(patientId)}`;
  const api = casesApi(runtime.api);
  const patient = useQuery({
    queryKey: patientDetailQueryKey(patientId),
    queryFn: ({ signal }) => patientsApi(runtime.api).detail(patientId, signal),
  });
  const categories = useQuery({
    queryKey: diagnosisCategoriesKey,
    queryFn: ({ signal }) => api.categories(signal),
    staleTime: Infinity,
  });
  const [caseId] = useState(() => crypto.randomUUID());
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<IncompleteConfirmation | null>(null);
  const pendingConfirmation = useRef<IncompleteConfirmation | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const backToEdit = useRef<HTMLButtonElement>(null);
  const returnToField = useRef<HTMLElement | null>(null);
  const nextRowKey = useRef(0);
  const confirmSaveFromGuard = useRef(false);
  const directGuardSuccess = useRef(false);
  const [submittedRows, setSubmittedRows] = useState<FormRow[]>([]);
  const [serverRejection, setServerRejection] = useState<ApiError | null>(null);
  const focusAfterRemove = useRef<string | null>(null);

  const flow = useSaveUnit<CaseFormValue>(
    {
      id: `case-create:${patientId}`,
      action: '등록',
      scope: 'business',
      kicker: '사건 등록',
      unsavedTitle: '등록하지 않고 나갈까요?',
      saveForLeave: (save) => submit(save, true),
      focusResult: () => noticeRef.current?.focus(),
    },
    {
      initial: { value: emptyCaseForm, version: 0 },
      normalize: normalizeCaseForm,
      validate: validateCaseForm,
      send: async ({ input, requestId, isCurrent }) => {
        const fromGuard = confirmSaveFromGuard.current;
        directGuardSuccess.current = false;
        setSubmittedRows(input.rows);
        try {
          const result = await api.create(
            {
              id: caseId,
              patientId,
              name: input.name,
              diagnoses: input.rows.map(({ major, sub, text }) => ({ major, sub, text })),
            },
            { requestId, isCurrent },
          );
          if (isCurrent()) directGuardSuccess.current = fromGuard;
          return result;
        } catch (error) {
          if (isCurrent() && error instanceof ApiError) setServerRejection(error);
          throw error;
        }
      },
      accept: (raw, sent) => {
        const leave = directGuardSuccess.current;
        directGuardSuccess.current = false;
        const created = parseCreatedCase(raw);
        if (created.id !== caseId) throw new TypeError('다른 사건의 등록 결과입니다.');
        if (!leave) setCreatedId(created.id);
        return { value: sent, version: created.version };
      },
      check: async (requestId, isCurrent) => {
        directGuardSuccess.current = false;
        return api.checkCreation({ requestId, isCurrent });
      },
      readLatest: () => Promise.reject(new ConnectionError()),
      invalidate: () => {
        void runtime.queryClient.invalidateQueries({ queryKey: patientCasesKey(patientId) });
        void runtime.queryClient.invalidateQueries({ queryKey: patientDetailQueryKey(patientId) });
      },
    },
  );

  const input = flow.input ?? emptyCaseForm;
  const { kind } = flow.state;
  const saving = kind === 'saving';
  const checking = kind === 'checking';
  const unknown = kind === 'unknown';
  const locked = saving || checking || unknown || kind === 'readonly' || kind === 'closed';
  const error = 'error' in flow.state ? flow.state.error : undefined;
  const { shown: fieldErrors, unmapped } = mapCaseFormErrors(
    flow.fields,
    input.rows,
    submittedRows,
  );
  const nameError = fieldErrors['name'];
  const tooLong = Object.values(flow.fields).filter((message) =>
    message.includes('자를 줄이세요.'),
  ).length;
  const rejectedFields = serverRejection?.details['fields'];
  const rejectionHasFields =
    typeof serverRejection?.details['field'] === 'string' ||
    (Array.isArray(rejectedFields) && rejectedFields.length > 0);
  const showFailure =
    kind === 'failed' ||
    (kind === 'invalid' && error === serverRejection && (unmapped || !rejectionHasFields));
  const patientError = patient.error instanceof ApiError ? patient.error : undefined;
  const patientMissing =
    patientError?.code === 'TARGET_DELETED' || patientError?.code === 'VALIDATION_FAILED';
  const categoryError = categories.error instanceof ApiError ? categories.error : undefined;

  useEffect(() => {
    if (createdId)
      void navigate(caseDetailPath(createdId), { state: { caseCreated: true, patientId } });
  }, [createdId, navigate, patientId]);

  useEffect(() => () => pendingConfirmation.current?.settle(false), []);

  useLayoutEffect(() => {
    if (flow.focus === 'first-error') {
      (
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? noticeRef.current
      )?.focus();
    } else if (flow.focus || kind === 'checking' || kind === 'closed') {
      noticeRef.current?.focus();
    }
  }, [flow.focus, flow.focusKey, kind]);

  useLayoutEffect(() => {
    const target = focusAfterRemove.current;
    if (!target) return;
    focusAfterRemove.current = null;
    (
      formRef.current?.querySelector<HTMLElement>(`[data-case-field="${target}"]`) ?? addRef.current
    )?.focus();
  }, [input.rows]);

  async function submit(save: Save, fromGuard: boolean): Promise<SaveOutcome> {
    if (!patient.data || patientMissing || pendingConfirmation.current) return 'ignored';
    const missing = incompleteRows(input);
    if (missing.length > 0 && Object.keys(validateCaseForm(input)).length === 0) {
      const confirmed = await new Promise<boolean>((settle) => {
        const next = { rows: missing, settle };
        pendingConfirmation.current = next;
        returnToField.current = null;
        setConfirmation(next);
      });
      if (!confirmed) return 'ignored';
    }
    confirmSaveFromGuard.current = fromGuard;
    try {
      return await save();
    } finally {
      confirmSaveFromGuard.current = false;
    }
  }

  function closeConfirmation(confirmed: boolean) {
    const current = pendingConfirmation.current;
    pendingConfirmation.current = null;
    setConfirmation(null);
    current?.settle(confirmed);
  }

  function editRow(row: FormRow, field: keyof DiagnosisRow) {
    if (locked) return;
    flow.change((previous) => ({
      ...previous,
      rows: previous.rows.map((existing) => (existing.key === row.key ? row : existing)),
    }));
    clearRowErrors(row, field === 'major' ? ['major', 'sub'] : [field]);
  }

  function clearRowErrors(row: FormRow, fields: readonly (keyof DiagnosisRow)[]) {
    const index = submittedRows.findIndex((entry) => entry.key === row.key);
    for (const field of fields) {
      const local = rowField(row, field);
      if (flow.fields[local]) flow.change((previous) => previous, local);
      const server = serverRowField(index, field);
      if (index >= 0 && flow.fields[server]) flow.change((previous) => previous, server);
    }
  }

  function removeRow(index: number) {
    const removed = input.rows[index];
    if (!removed) return;
    const neighbor = input.rows[index + 1] ?? input.rows[index - 1];
    focusAfterRemove.current = neighbor ? rowField(neighbor, 'major') : 'add';
    flow.change((previous) => ({
      ...previous,
      rows: previous.rows.filter((row) => row.key !== removed.key),
    }));
    clearRowErrors(removed, diagnosisFields);
  }

  return (
    <div className="patient-page-root case-create">
      <header className="page-header">
        <div className="page-header-inner">
          <Crumbs
            items={[
              { to: '/patients', label: '환자 찾기' },
              { to: patientPath, label: patient.data?.name ?? '환자 상세' },
              { label: '사건 등록' },
            ]}
          />
          <h1 className="t-card-title" data-page-title="" tabIndex={-1}>
            사건 등록
          </h1>
          {patient.data && (
            <dl className="case-create-meta">
              <div>
                <dt>환자</dt>
                <dd>
                  <Link className="link" to={patientPath}>
                    {patient.data.name}
                  </Link>
                </dd>
              </div>
              <div>
                <dt>담당자</dt>
                <dd>{account?.name} (등록한 사람)</dd>
              </div>
              <div>
                <dt>시작 상태</dt>
                <dd>진행 중 · 10개 구간 미완료</dd>
              </div>
            </dl>
          )}
        </div>
      </header>
      <div className="page case-create-body">
        {patient.isPending && <ProgressText>환자 정보를 불러오는 중입니다…</ProgressText>}
        {patient.isError && (
          <Notice
            tone="error"
            actions={
              patientMissing ? (
                <Link to="/patients" className="btn btn-secondary btn-sm">
                  환자 찾기로
                </Link>
              ) : (
                <Button size="sm" onClick={() => void patient.refetch()}>
                  다시 불러오기
                </Button>
              )
            }
          >
            {withInquiry(
              patientMissing
                ? caseMessages.createPatientDeleted
                : caseMessages.createPatientReadFailed,
              patientError?.traceId ?? '',
            )}
          </Notice>
        )}
        {kind === 'closed' && patient.data && (
          <Notice
            tone="error"
            ref={noticeRef}
            actions={
              <Link to="/patients" className="btn btn-secondary btn-sm">
                환자 찾기로
              </Link>
            }
          >
            {caseMessages.createPatientDeleted}
          </Notice>
        )}
        {showFailure && (
          <Notice
            tone="error"
            ref={noticeRef}
            actions={
              <Button size="sm" onClick={() => void submit(flow.save, false)}>
                다시 등록
              </Button>
            }
          >
            {error?.code === 'NOT_DONE'
              ? caseMessages.createNotDone
              : withInquiry(
                  withReason(caseMessages.createFailed, error ? failureReason(error.code) : ''),
                  flow.inquiryId,
                )}
          </Notice>
        )}
        {kind === 'invalid' && tooLong > 0 && (
          <Notice tone="error" ref={noticeRef}>
            {tooLong}곳의 글자 수가 한도를 넘어 등록하지 않았습니다. 표시된 칸에서 글자 수를
            줄이세요. 자동으로 자르지 않습니다.
          </Notice>
        )}
        {checking && (
          <Notice tone="neutral" ref={noticeRef}>
            {caseMessages.createChecking}
          </Notice>
        )}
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
            {withInquiry(caseMessages.createUnknown, flow.inquiryId)}
          </Notice>
        )}
        {patient.data && !patientMissing && kind !== 'closed' && (
          <form
            className="case-form"
            ref={formRef}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!locked) void submit(flow.save, false);
            }}
          >
            <section
              className="case-form-section case-name-section"
              aria-labelledby="case-name-heading"
            >
              <div>
                <h2 id="case-name-heading">사건 이름</h2>
                <p className="field-help">
                  모든 항목이 선택입니다. 비워 두면 목록에 "이름 없는 사건 · 등록일"로 보입니다.
                </p>
              </div>
              <div className="case-name-field">
                <TextInput
                  label="사건 이름 (선택)"
                  value={input.name}
                  readOnly={locked}
                  onChange={(event) => flow.change({ ...input, name: event.target.value }, 'name')}
                  help="같은 이름의 사건도 등록할 수 있습니다."
                  count={`${countChars(input.name)} / 100자`}
                  error={nameError}
                />
              </div>
            </section>
            <section className="case-form-section" aria-labelledby="diagnosis-heading">
              <div>
                <h2 id="diagnosis-heading">병명·부위</h2>
                <p className="field-help">
                  필요한 만큼 추가합니다. 추가한 순서대로 둡니다. 큰 분류를 바꾸면 그 행의 하위
                  카테고리만 비웁니다.
                </p>
              </div>
              {categories.isPending && <ProgressText>병명 분류를 불러오는 중입니다…</ProgressText>}
              {categories.isError && (
                <Notice
                  tone="error"
                  actions={
                    <Button size="sm" onClick={() => void categories.refetch()}>
                      다시 불러오기
                    </Button>
                  }
                >
                  {withInquiry(caseMessages.categoriesError, categoryError?.traceId ?? '')}
                </Notice>
              )}
              <DiagnosisFields
                rows={input.rows}
                categories={categories.data ?? []}
                errors={fieldErrors}
                locked={locked}
                onChange={editRow}
                onRemove={removeRow}
              />
              <div>
                <Button
                  ref={addRef}
                  size="sm"
                  disabled={locked || !categories.data}
                  onClick={() => {
                    const row = { key: nextRowKey.current++, major: null, sub: null, text: '' };
                    flow.change((previous) => ({ ...previous, rows: [...previous.rows, row] }));
                  }}
                >
                  + 행 추가
                </Button>
              </div>
            </section>
            <div className="case-form-footer">
              <span className="save-info">
                큰 분류가 기타이면 하위 카테고리는 "해당 없음"입니다.
              </span>
              <div className="btn-row">
                <Link className="btn btn-secondary" to={patientPath}>
                  취소
                </Link>
                <Button
                  variant="primary"
                  type="submit"
                  busy={saving}
                  busyLabel="등록 중…"
                  disabled={locked && !saving}
                >
                  {showFailure ? '다시 등록' : '사건 등록'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
      {confirmation && (
        <Dialog
          title="덜 입력한 행이 있습니다"
          kicker="사건 등록"
          initialFocusRef={backToEdit}
          returnFocusRef={returnToField}
          onCancel={() => closeConfirmation(false)}
          actions={
            <>
              <Button
                ref={backToEdit}
                onClick={() => {
                  const first = confirmation.rows[0]?.firstField;
                  returnToField.current =
                    formRef.current?.querySelector<HTMLElement>(`[data-case-field="${first}"]`) ??
                    null;
                  closeConfirmation(false);
                }}
              >
                돌아가서 수정
              </Button>
              <Button variant="primary" onClick={() => closeConfirmation(true)}>
                그대로 저장
              </Button>
            </>
          }
        >
          <ul>
            {confirmation.rows.map((row) => (
              <li key={row.key}>{row.label}</li>
            ))}
          </ul>
          <p className="field-help">
            그대로 저장하면 지금 상태로 등록합니다. 빈 행을 자동으로 지우지 않습니다.
          </p>
        </Dialog>
      )}
    </div>
  );
}
