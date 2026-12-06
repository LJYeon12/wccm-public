import { countChars, hasControlChars } from '@wccm/shared';
import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { formSetupPath } from '../../app/formSetupPath';
import { record } from '../../api/client';
import { formsApi, parseFormCreated, type FormCreated, type FormMeta } from '../../api/forms';
import { formMessages as text, withInquiry } from '../../api/messages';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { Field, TextInput } from '../../components/TextInput';

type Draft = Pick<FormMeta, 'name' | 'editionLabel'> & { file: File | null };
const empty: Draft = { name: '', editionLabel: '', file: null };
const maxFileBytes = 20 * 1024 * 1024;
const visibleFields = new Set(['file', 'name', 'editionLabel']);
const requiredMark = (
  <span className="field-req" aria-hidden="true">
    {' '}
    (필수)
  </span>
);

function nameError(value: string, max: number, required: string, length: string) {
  if (!value.trim()) return required;
  if (hasControlChars(value)) return text.invalidCharacters;
  return countChars(value) > max ? length : '';
}

function validate(draft: Draft) {
  const errors: Record<string, string> = {};
  if (!draft.file) errors['file'] = text.requiredFile;
  else if (draft.file.size > maxFileBytes) errors['file'] = text.tooLarge;
  const name = nameError(draft.name, 20, text.requiredName, text.nameLength);
  const edition = nameError(draft.editionLabel, 30, text.requiredEdition, text.editionLength);
  if (name) errors['name'] = name;
  if (edition) errors['editionLabel'] = edition;
  return errors;
}

function fileDescription(file: File | null) {
  if (!file) return '고른 파일 없음';
  const kb = file.size / 1024;
  const size = kb >= 1024 ? (kb / 1024).toFixed(1) + 'MB' : Math.ceil(kb) + 'KB';
  return file.name + ' (' + size + ')';
}

type Registration = { id: string; name: string; confirmed: boolean };

export function FormRegistration({
  onRegistered,
}: {
  onRegistered: (result: FormCreated, meta: FormMeta) => void;
}) {
  const runtime = useAppRuntime();
  const [result, setResult] = useState<Registration>();
  const [formId, setFormId] = useState(() => crypto.randomUUID());
  const selectedFileId = useId();
  const noticeRef = useRef<HTMLDivElement>(null);
  const fileButton = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const nameControl = useRef<HTMLInputElement>(null);
  const editionControl = useRef<HTMLInputElement>(null);

  const flow = useSaveUnit<Draft>(
    {
      id: 'form-register',
      action: '등록',
      scope: 'admin',
      focusResult: () => noticeRef.current?.focus(),
    },
    {
      initial: { value: empty, version: 0 },
      normalize: (draft) => ({
        ...draft,
        name: draft.name.trim(),
        editionLabel: draft.editionLabel.trim(),
      }),
      snapshotInput: (draft) => ({ ...draft }),
      checkWhileSaving: false,
      validate,
      send: ({ input: { file, ...meta }, requestId, isCurrent }) => {
        setResult(undefined);
        if (!file) throw new TypeError('등록할 양식 파일이 없습니다.');
        return formsApi(runtime.api).register({ ...meta, id: formId }, file, {
          requestId,
          isCurrent,
        });
      },
      accept: (raw, { name, editionLabel }) => {
        const accepted = parseFormCreated(raw);
        if (accepted.id !== formId) throw new TypeError('다른 양식의 등록 결과입니다.');
        onRegistered(accepted, { id: accepted.id, name, editionLabel });
        setResult({ id: accepted.id, name, confirmed: false });
        setFormId(crypto.randomUUID());
        return { value: empty, version: 0 };
      },
      onSaved: ({ confirmed }) => {
        if (confirmed) setResult((saved) => saved && { ...saved, confirmed });
      },
      check: (id, isCurrent) => runtime.api.checkRequest(id, isCurrent),
      readLatest: () => Promise.reject(new Error('C5는 버전을 비교하지 않습니다.')),
      invalidate: () => {},
      mapFieldErrors: (fields, error) => {
        if (error.code === 'FILE_TOO_LARGE') return { file: text.tooLarge };
        if (error.code === 'FILE_UNSUPPORTED') {
          const reason = error.details['reason'];
          return {
            file:
              reason === 'pdf'
                ? text.pdf
                : reason === 'encrypted'
                  ? text.encrypted
                  : reason === 'unreadable'
                    ? text.unreadable
                    : text.format,
          };
        }
        if (error.code === 'DUPLICATE_VALUE') {
          if (error.details['field'] === 'name') return { name: text.duplicateName };
          if (error.details['field'] === 'file') {
            const existing = record(error.details['existingForm'])['name'];
            return {
              file:
                text.duplicateFile +
                (typeof existing === 'string' ? ' 등록한 양식: ' + existing : ''),
            };
          }
        }
        return Object.fromEntries(
          Object.entries(fields).filter(([field]) => visibleFields.has(field)),
        );
      },
    },
  );

  const { fields, focusKey, focus, state, inquiryId } = flow;
  const draft = flow.input ?? empty;
  const busy = state.kind === 'saving';
  const checking = state.kind === 'checking';
  const unknown = state.kind === 'unknown';
  const success = state.kind === 'clean' || state.kind === 'dirty' ? result : undefined;
  const fileError =
    fields['file'] ?? (draft.file && draft.file.size > maxFileBytes ? text.tooLarge : '');

  useLayoutEffect(() => {
    if (success) noticeRef.current?.focus();
  }, [success]);
  useLayoutEffect(() => {
    if (!focusKey || !focus) return;
    const control = [
      fields['file'] && fileButton,
      fields['name'] && nameControl,
      fields['editionLabel'] && editionControl,
    ].find(Boolean);
    if (focus === 'first-error' && control) control.current?.focus();
    else noticeRef.current?.focus();
  }, [fields, focus, focusKey]);

  function change(field: keyof Draft, edit: (previous: Draft) => Draft) {
    setResult(undefined);
    flow.change(edit, field);
  }

  function choose(file: File) {
    change('file', (previous) => ({ ...previous, file }));
    if (file.size <= maxFileBytes)
      change('name', (previous) => ({ ...previous, name: file.name.replace(/\.[^.]+$/, '') }));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!flow.canSave) return;
    setResult(undefined);
    void flow.save();
  }

  const error = 'error' in state ? state.error : undefined;
  const errorText =
    error?.code === 'NOT_DONE'
      ? text.registerNotDone
      : error?.code === 'SERVER_ERROR'
        ? text.registerFailed
        : error?.message;

  return (
    <aside className="split-side">
      <section className="section section-pad" aria-labelledby="form-registration-title">
        <h2 id="form-registration-title">새 양식 등록</h2>
        <form className="side-form" onSubmit={submit} noValidate>
          <Field
            label="양식 파일"
            labelEnd={requiredMark}
            help="HWP·HWPX, 파일당 20MB까지"
            error={fileError}
          >
            {(control) => (
              <div className="forms-file-picker">
                <input
                  id={control.id}
                  ref={fileInput}
                  type="file"
                  accept=".hwp,.hwpx"
                  disabled={busy || checking || unknown}
                  hidden
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = '';
                    if (file && !busy && !checking && !unknown) choose(file);
                  }}
                />
                <Button
                  ref={fileButton}
                  size="sm"
                  busy={busy || checking}
                  busyLabel="파일 고르기"
                  disabled={unknown}
                  aria-invalid={control['aria-invalid']}
                  aria-describedby={[control['aria-describedby'], selectedFileId]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => fileInput.current?.click()}
                >
                  파일 고르기
                </Button>
                <span className="field-help" id={selectedFileId}>
                  {fileDescription(draft.file)}
                </span>
              </div>
            )}
          </Field>
          <TextInput
            label="표시 이름"
            labelEnd={requiredMark}
            required
            ref={nameControl}
            help="직원의 양식 선택 목록에 보이는 이름입니다. 파일 이름으로 채웁니다."
            count={countChars(draft.name) + ' / 20'}
            error={fields['name']}
            value={draft.name}
            readOnly={busy}
            onChange={(event) => {
              const name = event.currentTarget.value;
              change('name', (previous) => ({ ...previous, name }));
            }}
          />
          <TextInput
            label="판본·개정일"
            labelEnd={requiredMark}
            required
            ref={editionControl}
            placeholder="예: 2025.01 개정"
            count={countChars(draft.editionLabel) + ' / 30'}
            error={fields['editionLabel']}
            value={draft.editionLabel}
            readOnly={busy}
            onChange={(event) => {
              const editionLabel = event.currentTarget.value;
              change('editionLabel', (previous) => ({ ...previous, editionLabel }));
            }}
          />
          <Button
            variant="primary"
            type="submit"
            busy={busy || checking}
            busyLabel={busy ? '검사하고 등록하는 중…' : '등록'}
            disabled={!busy && !checking && !flow.canSave}
          >
            등록
          </Button>
        </form>
        {checking && <Notice tone="neutral">{text.registerChecking}</Notice>}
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
            {withInquiry(text.registerUnknown, inquiryId)}
          </Notice>
        )}
        {errorText &&
          (state.kind === 'failed' ||
            (state.kind === 'invalid' &&
              !Object.keys(fields).length &&
              focus === 'first-error')) && (
            <Notice tone="error" ref={noticeRef}>
              {withInquiry(errorText, inquiryId)}
            </Notice>
          )}
        {success && (
          <Notice
            tone="success"
            ref={noticeRef}
            actions={
              <Link className="btn btn-primary btn-sm" to={formSetupPath(success.id)}>
                공용 폼 설정으로
              </Link>
            }
          >
            {(success.confirmed ? '등록된 것을 확인했습니다: ' : '등록했습니다: ') +
              success.name +
              '. 아직 직원 선택 목록에 나오지 않습니다. 공용 폼 설정에서 칸을 연결하고 가상값으로 대조한 뒤 직원에게 적용하세요.'}
          </Notice>
        )}
        <p className="field-help">
          PDF는 원본 대조용이라 편집 양식으로 등록하지 않습니다. 등록한 양식도 공용 폼 설정에서
          가상값 대조를 마치고 "직원에게 적용"을 해야 직원 선택 목록에 나옵니다.
        </p>
      </section>
    </aside>
  );
}
