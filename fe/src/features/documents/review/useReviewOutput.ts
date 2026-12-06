import { useRef, useState, type RefObject } from 'react';
import { ApiError, ConnectionError, record } from '../../../api/client';
import { documentsApi, type DownloadFormat } from '../../../api/documents';
import { DownloadLengthError } from '../../../api/downloadResponse';
import { staffMessages, withInquiry } from '../../../api/messages';
import { useAppRuntime } from '../../../app/AppContext';
import { openDocument } from '../../../editor/engine/document-engine';
import {
  downloadFile,
  printDocument,
  PrintAlreadyOpenError,
  PrintInvocationError,
} from '../../../editor/output/documentOutput';
import { isDeleted } from './reviewModel';
import {
  conversionFailure,
  outputDocuments,
  outputMessages as message,
  type OutputAction,
  type OutputNotice,
  type OutputTarget,
} from './reviewOutputModel';

type FormatDialog = { kind: 'format' };
type PartialDialog = {
  kind: 'partial';
  targets: readonly OutputTarget[];
  failures: { id: string; text: string }[];
};
type OutputScope = { documentId: string } | { documentId?: never };
type OutputResult = OutputScope & OutputNotice;

export function useReviewOutput({
  caseId,
  workId,
  workSignal,
  screen,
  getTarget,
  refreshVersion,
  onTargetError,
}: {
  caseId: string;
  workId: string;
  workSignal: AbortSignal;
  screen: RefObject<AbortController | null>;
  getTarget: (id: string) => OutputTarget | undefined;
  refreshVersion: (
    id: string,
    isCurrent: () => boolean,
    signal: AbortSignal,
  ) => Promise<boolean | undefined>;
  onTargetError: (error: unknown, isCurrent: () => boolean) => Promise<void>;
}) {
  const runtime = useAppRuntime();
  const api = documentsApi(runtime.api);
  const running = useRef(false);
  const [busy, setBusy] = useState<{ action: OutputAction; documentId?: string }>();
  const [notice, setNotice] = useState<OutputResult>();
  const [dialog, setDialog] = useState<FormatDialog | PartialDialog>();
  const [format, setFormat] = useState<DownloadFormat>('original');

  async function run(
    targets: readonly OutputTarget[],
    action: OutputAction,
    scope: OutputScope,
    allowPartial = false,
  ) {
    const visible = screen.current?.signal;
    if (running.current || !visible || visible.aborted || workSignal.aborted) return;
    const signal = AbortSignal.any([workSignal, visible]);
    const isOpen = () => !signal.aborted && Boolean(runtime.workSession.get(workId));
    const matches = ({ id, version }: OutputTarget) => getTarget(id)?.version === version;
    const isCurrent = () => isOpen() && targets.every(matches);

    function show(result: OutputNotice) {
      if (isOpen()) setNotice({ ...result, ...scope });
    }

    function canDeliver() {
      if (!isOpen()) return false;
      if (isCurrent()) return true;
      show({ tone: 'error', message: message.changed });
      return false;
    }

    function retry(label: '다시 받기' | '다시 시도') {
      return { label, run: () => void run(targets, action, scope, allowPartial) };
    }

    setDialog(undefined);
    const [first] = targets;
    if (!first) {
      show({ tone: 'error', message: message.notSaved });
      return;
    }
    if (!canDeliver()) return;

    function showConversionError(error: ApiError, documentId: string) {
      const failures = error.details['failures'];
      const rows = Array.isArray(failures) ? failures.map(record) : [];
      const failed = outputDocuments(
        targets,
        rows.map((item) => item['documentId']),
      );
      const failureFor = (id: string) =>
        conversionFailure(
          rows.find(
            (item) =>
              typeof item['documentId'] === 'string' &&
              item['documentId'].toLowerCase() === id.toLowerCase(),
          ),
        );
      if (targets.length === 1) {
        const failure = failureFor(documentId);
        show({
          tone: 'error',
          message: withInquiry(failure.message, error.traceId),
          ...(failure.retryable && { retry: retry('다시 받기') }),
        });
        return;
      }
      const entries = failed.map(({ id, name }) => ({
        id,
        text: name + ': ' + failureFor(id).message,
      }));
      if (
        !allowPartial &&
        action === 'pdf' &&
        entries.length > 0 &&
        entries.length < targets.length
      ) {
        setDialog({ kind: 'partial', failures: entries, targets });
        return;
      }
      show({
        tone: 'error',
        message: withInquiry(
          entries.length === 0 || entries.length === targets.length
            ? message.downloadFailed
            : message.partialFailed,
          error.traceId,
        ),
        documents: { label: '실패한 문서', entries },
        ...(failed.some(({ id }) => failureFor(id).retryable) && { retry: retry('다시 받기') }),
      });
    }

    async function showVersionConflict(error: ApiError, documentId: string) {
      if (targets.length > 1) {
        const conflicts = error.details['conflicts'];
        const ids = Array.isArray(conflicts)
          ? conflicts.map((item) => record(item)['documentId'])
          : [];
        show({
          tone: 'error',
          message: withInquiry(message.downloadFailed, error.traceId),
          documents: {
            label: '충돌 문서',
            entries: outputDocuments(targets, ids).map(({ id, name }) => ({ id, text: name })),
          },
        });
        return;
      }
      try {
        if (!(await refreshVersion(documentId, isCurrent, signal))) {
          canDeliver();
          return;
        }
        const next = action === 'print' ? message.printAgain : message.downloadAgain;
        show({ tone: 'warning', message: message.latestLoaded + ' ' + next });
      } catch (refreshError) {
        if (isDeleted(refreshError, 'document') || isDeleted(refreshError, 'case')) {
          await removed(refreshError, targets, isOpen);
          return;
        }
        if (!canDeliver()) return;
        const traceId = refreshError instanceof ApiError ? refreshError.traceId : '';
        show({ tone: 'error', message: withInquiry(message.latestFailed, traceId) });
      }
    }

    function showOutputError(error: unknown) {
      if (error instanceof PrintAlreadyOpenError) {
        show({ tone: 'warning', message: message.printAlreadyOpen });
        return;
      }
      if (error instanceof PrintInvocationError) {
        show({ tone: 'warning', message: message.printUnknown });
        return;
      }
      if (error instanceof DownloadLengthError) {
        show({ tone: 'error', message: message.incomplete });
        return;
      }
      if (targets.length > 1 && error instanceof ConnectionError) {
        show({ tone: 'error', message: message.zipConnection, retry: retry('다시 시도') });
        return;
      }
      const traceId = error instanceof ApiError ? error.traceId : '';
      const serverBusy = error instanceof ApiError && error.code === 'SERVER_BUSY';
      const detail =
        action === 'print'
          ? serverBusy
            ? message.tryLater
            : staffMessages.failed
          : serverBusy
            ? message.downloadLater
            : message.downloadFailed;
      show({
        tone: 'error',
        message: withInquiry(detail, traceId),
        ...(scope.documentId && detail === message.downloadFailed && { retry: retry('다시 받기') }),
      });
    }

    running.current = true;
    setBusy({ action, ...scope });
    setNotice(undefined);
    try {
      if (action === 'print') {
        const file = await api.readOriginalFile(first.id, first.version, { signal, isCurrent });
        if (!canDeliver()) return;
        const engine = await openDocument(file, { forDisplay: true });
        try {
          if (!canDeliver()) return;
          printDocument(engine, signal);
          show({ tone: 'success', message: message.printOpened });
        } finally {
          engine.close();
        }
      } else if (targets.length === 1) {
        const file = await api.downloadDocument(first.id, first.version, action, {
          signal,
          isCurrent,
        });
        if (!canDeliver()) return;
        downloadFile(file.blob, file.name);
        show({
          tone: 'success',
          message: action === 'pdf' ? message.pdfDownloaded : message.hwpDownloaded(file.name),
        });
      } else {
        const file = await api.exportDocuments(
          {
            caseId,
            format: action,
            documents: targets.map(({ id, version }) => ({ id, version })),
            allowPartial,
          },
          { signal, isCurrent },
        );
        if (!canDeliver()) return;
        downloadFile(file.blob, file.name);
        const excluded = outputDocuments(targets, file.excludedDocumentIds);
        show(
          excluded.length
            ? {
                tone: 'warning',
                message: message.zipPartial(excluded.length),
                documents: {
                  label: '빠진 문서',
                  entries: excluded.map(({ id, name }) => ({ id, text: name })),
                },
              }
            : { tone: 'success', message: message.zipDownloaded(action, file.name) },
        );
      }
    } catch (error) {
      if (isDeleted(error, 'document') || isDeleted(error, 'case')) {
        await removed(error, targets, isOpen);
        return;
      }
      if (!canDeliver()) return;
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
        await showVersionConflict(error, first.id);
      } else if (
        action !== 'print' &&
        error instanceof ApiError &&
        error.code === 'CONVERT_FAILED'
      ) {
        showConversionError(error, first.id);
      } else {
        showOutputError(error);
      }
    } finally {
      running.current = false;
      if (!signal.aborted) setBusy(undefined);
    }
  }

  async function removed(error: unknown, targets: readonly OutputTarget[], isOpen: () => boolean) {
    if (!isOpen()) return;
    await onTargetError(error, isOpen);
    if (!isOpen() || !isDeleted(error, 'document') || !(error instanceof ApiError)) return;
    const ids = error.details['documentIds'];
    const deleted = Array.isArray(ids)
      ? outputDocuments(targets, ids)
      : targets.length === 1
        ? targets
        : [];
    for (const { id } of deleted) runtime.workSession.closeDocument(workId, id, 'TARGET_DELETED');
    if (targets.length > 1) {
      setNotice({
        tone: 'error',
        message: withInquiry(message.downloadFailed, error.traceId),
        documents: {
          label: '지워진 문서',
          entries: deleted.map(({ id, name }) => ({ id, text: name })),
        },
      });
    }
  }

  return {
    busy,
    notice,
    dialog,
    format,
    setFormat,
    openDialog: () => {
      if (!running.current) setDialog({ kind: 'format' });
    },
    closeDialog: () => setDialog(undefined),
    clearSingleNotice: () => setNotice((current) => (current?.documentId ? undefined : current)),
    outputSingle: (id: string, action: OutputAction) => {
      const target = getTarget(id);
      void run(target ? [target] : [], action, { documentId: id });
    },
    outputAll: (targets: readonly OutputTarget[]) => void run(targets, format, {}),
    outputPartial: () => {
      if (dialog?.kind === 'partial') void run(dialog.targets, 'pdf', {}, true);
    },
  };
}
