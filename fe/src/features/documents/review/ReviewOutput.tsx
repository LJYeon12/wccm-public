import { useEffect, useId, useRef } from 'react';
import type { DownloadFormat } from '../../../api/documents';
import { Button } from '../../../components/Button';
import { Dialog } from '../../../components/Dialog';
import { DisabledReason } from '../../../components/DisabledReason';
import { Notice } from '../../../components/Notice';
import {
  outputMessages as message,
  type OutputAction,
  type OutputNotice,
} from './reviewOutputModel';

const actions = [
  { action: 'original', label: 'HWP 내려받기' },
  { action: 'pdf', label: 'PDF 내려받기' },
  { action: 'print', label: '인쇄' },
] as const;

export function ReviewOutputButtons({
  reason,
  busy,
  active,
  notice,
  onOutput,
}: {
  reason: string | null;
  busy: boolean;
  active: OutputAction | undefined;
  notice: OutputNotice | undefined;
  onOutput: (action: OutputAction) => void;
}) {
  const blockedReason = reason ?? (busy ? message.waiting : null);
  return (
    <section className="review-output" aria-label="내보내기">
      <h3>내보내기</h3>
      <DisabledReason reason={blockedReason}>
        {(blocked) =>
          actions.map(({ action, label }) => (
            <Button
              key={action}
              {...blocked}
              size="sm"
              busy={active === action}
              busyLabel={message.processing}
              onClick={() => onOutput(action)}
            >
              {label}
            </Button>
          ))
        }
      </DisabledReason>
      {notice && <ReviewOutputNotice result={notice} blockedReason={blockedReason} />}
    </section>
  );
}

export function ReviewOutputNotice({
  result,
  blockedReason = null,
}: {
  result: OutputNotice;
  blockedReason?: string | null;
}) {
  const retry = result.retry;
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result.tone === 'error') notice.current?.focus();
  }, [result]);
  return (
    <Notice
      ref={notice}
      tone={result.tone}
      details={
        !!result.documents?.entries.length && (
          <>
            <p>{result.documents.label}</p>
            <ul aria-label={result.documents.label}>
              {result.documents.entries.map(({ id, text }) => (
                <li key={id}>{text}</li>
              ))}
            </ul>
          </>
        )
      }
      actions={
        retry && (
          <DisabledReason reason={blockedReason}>
            {(blocked) => (
              <Button size="sm" {...blocked} onClick={retry.run}>
                {retry.label}
              </Button>
            )}
          </DisabledReason>
        )
      }
    >
      {result.message}
    </Notice>
  );
}

export function ReviewZipDialog({
  format,
  count,
  onFormat,
  onCancel,
  onDownload,
}: {
  format: DownloadFormat;
  count: number;
  onFormat: (format: DownloadFormat) => void;
  onCancel: () => void;
  onDownload: () => void;
}) {
  const initial = useRef<HTMLInputElement>(null);
  const reasonId = useId();
  return (
    <Dialog
      kicker="모두 내려받기"
      title="파일 형식을 고르세요"
      initialFocusRef={initial}
      onCancel={onCancel}
      actions={
        <>
          <Button onClick={onCancel}>취소</Button>
          <Button
            variant="primary"
            blocked={count === 0}
            aria-describedby={count === 0 ? reasonId : undefined}
            onClick={onDownload}
          >
            내려받기
          </Button>
        </>
      }
    >
      {count > 0 && <p>{count > 1 ? message.zipFormat : message.singleFormat}</p>}
      {count === 0 && (
        <Notice tone="warning">
          <span id={reasonId}>{message.notSaved}</span>
        </Notice>
      )}
      <fieldset className="form-fieldset review-output-format">
        <legend className="field-help">형식</legend>
        <label className="check">
          <input
            ref={format === 'original' ? initial : undefined}
            type="radio"
            name="review-output-format"
            checked={format === 'original'}
            onChange={() => onFormat('original')}
          />{' '}
          HWP
        </label>
        <label className="check">
          <input
            ref={format === 'pdf' ? initial : undefined}
            type="radio"
            name="review-output-format"
            checked={format === 'pdf'}
            onChange={() => onFormat('pdf')}
          />{' '}
          PDF
        </label>
      </fieldset>
    </Dialog>
  );
}

export function ReviewPartialDialog({
  failures,
  opener,
  onCancel,
  onDownload,
}: {
  failures: readonly { id: string; text: string }[];
  opener: HTMLButtonElement | null;
  onCancel: () => void;
  onDownload: () => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      title={message.partialTitle}
      opener={opener}
      initialFocusRef={cancel}
      onCancel={onCancel}
      actions={
        <>
          <Button ref={cancel} onClick={onCancel}>
            취소
          </Button>
          <Button variant="primary" onClick={onDownload}>
            성공한 파일만 받기
          </Button>
        </>
      }
    >
      <ul>
        {failures.map(({ id, text }) => (
          <li key={id}>{text}</li>
        ))}
      </ul>
      <p>성공한 파일만 ZIP으로 받을까요? 받더라도 전체 성공으로 보지 않습니다.</p>
    </Dialog>
  );
}
