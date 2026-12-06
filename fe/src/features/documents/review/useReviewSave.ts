import { useLayoutEffect, useRef, useState } from 'react';
import { ApiError, ConnectionError, parseApiError, record } from '../../../api/client';
import {
  documentsApi,
  parseDocumentCreated,
  parseDocumentSaved,
  type DocumentSaveValues,
  type WrittenDocument,
} from '../../../api/documents';
import type { SaveAttempt } from '../../../api/useSaveFlow';
import { useAppRuntime, useSaveUnit } from '../../../app/AppContext';
import { useToast } from '../../../components/Toast';
import type { ReviewDraft } from '../../../editor/fill/workSession';
import {
  documentNameError,
  reviewDocuments,
  verifyDocument,
  type ReviewDocument,
} from './reviewModel';

const duplicateName = '같은 사건에 같은 이름의 문서가 있습니다. 다른 이름을 입력하세요.';

export function useReviewSave({
  caseId,
  workId,
  workSignal,
  row,
  onTargetError,
  focusResult,
}: {
  caseId: string;
  workId: string;
  workSignal: AbortSignal;
  row: ReviewDocument;
  onTargetError: (error: unknown, isCurrent: () => boolean) => Promise<void>;
  focusResult: () => void;
}) {
  const runtime = useAppRuntime();
  const api = documentsApi(runtime.api);
  const toast = useToast();
  const { id } = row;
  const [mine, setMine] = useState(() => runtime.workSession.reviewDraft(workId, id)?.mine);
  const [bodyChanged, setBodyChanged] = useState(row.hasBodyChange);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const [latestError, setLatestError] = useState('');
  const [closedReason, setClosedReason] = useState('');
  const active = useRef<AbortController>(null);
  const latest = useRef<WrittenDocument>(null);
  // C23 값은 그 요청의 버전에만 사용합니다. 결과 확인에서 받은 응답도 같은 값으로 반영합니다.
  const submitted = useRef<{
    version: number;
    values: DocumentSaveValues;
    file?: { bytes: Uint8Array; format: WrittenDocument['fileFormat'] };
  }>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    return () => controller.abort();
  }, []);

  function isWorkOpen() {
    return (
      !workSignal.aborted &&
      active.current?.signal.aborted === false &&
      Boolean(runtime.workSession.get(workId))
    );
  }

  function requestSignal() {
    const own = active.current?.signal;
    return own ? AbortSignal.any([workSignal, own]) : workSignal;
  }

  function keepDraft(draft: ReviewDraft | undefined) {
    runtime.workSession.keepReviewDraft(workId, id, draft);
  }

  async function handle(error: unknown, isCurrent: () => boolean) {
    await onTargetError(error, isCurrent);
    if (
      isCurrent() &&
      error instanceof ApiError &&
      (error.code === 'TARGET_DELETED' || error.code === 'JOB_ENDED')
    ) {
      setClosedReason(error.code);
      runtime.workSession.closeDocument(workId, id, error.code);
      submitted.current = null;
      latest.current = null;
      setMine(undefined);
      setBodyChanged(false);
    }
  }

  async function send(attempt: SaveAttempt<string>) {
    const { input: name, version, requestId } = attempt;
    const signal = requestSignal();
    const isCurrent = () => attempt.isCurrent() && !signal.aborted && isWorkOpen();
    const work = runtime.workSession.get(workId);
    const current = work && reviewDocuments(work).find((candidate) => candidate.id === id);
    if (!current?.bytes) throw new ApiError(409, 'JOB_ENDED');
    let values = current.saveValues;
    try {
      if (version && !values) {
        try {
          const source = await api.readEditValues(id, { signal, isCurrent });
          verifyDocument(source.document, caseId, id);
          if (source.document.version !== version) throw new ApiError(409, 'VERSION_CONFLICT');
          values = {
            ...source.writer,
            commonValues: source.commonValues.map(({ commonItemId, value }) => ({
              commonItemId,
              value,
            })),
          };
        } catch (error) {
          // 아직 C25를 보내기 전이므로 읽기 실패에는 저장 결과 확인을 시작하지 않습니다.
          if (error instanceof ConnectionError) throw new ApiError(503, 'SERVER_ERROR');
          throw error;
        }
      }
      if (!isCurrent()) return;
      if (!values) throw new ApiError(409, 'JOB_ENDED');
      const savedFile =
        !version || current.hasBodyChange
          ? { bytes: current.bytes, format: current.format }
          : undefined;
      const file =
        savedFile &&
        new File([Uint8Array.from(savedFile.bytes)], 'document.' + savedFile.format, {
          type: savedFile.format === 'hwp' ? 'application/x-hwp' : 'application/hwp+zip',
        });
      submitted.current = { version, values, ...(savedFile && { file: savedFile }) };
      const meta = { name, ...values, ...(current.jobId && { jobId: current.jobId }) };
      const options = { requestId, signal, isCurrent };
      if (version) return await api.update(id, { ...meta, version }, file, options);
      if (file && current.formId && current.jobId)
        return await api.create(
          caseId,
          { ...meta, id, formId: current.formId, jobId: current.jobId },
          file,
          options,
        );
      throw new ApiError(409, 'JOB_ENDED');
    } catch (error) {
      await handle(error, isCurrent);
      throw error;
    }
  }
  const flow = useSaveUnit(
    {
      id: 'document-review:' + workId + ':' + id,
      scope: 'business',
      action: '저장',
      kicker: '미리보기와 저장',
      focusResult,
      saveBlocked: !row.bytes || loadingLatest,
      alsoUnsaved: Boolean(row.bytes) && (!row.baseline || bodyChanged || mine !== undefined),
    },
    {
      initial: { value: row.name, version: row.baseline?.version ?? 0 },
      normalize: (name) => name.trim(),
      send,
      checkWhileSaving: false,
      accept(raw, name) {
        const request = submitted.current;
        if (!request) throw new ConnectionError();
        const receipt = request.version ? parseDocumentSaved(raw) : parseDocumentCreated(raw);
        const unchanged = 'unchanged' in receipt && receipt.unchanged === true;
        if (receipt.id !== id || receipt.version < request.version) throw new ConnectionError();
        runtime.workSession.acceptSave(workId, id, request.version || undefined, receipt, {
          name,
          saveValues: request.values,
          ...(request.file && { file: request.file }),
        });
        submitted.current = null;
        setBodyChanged(false);
        return { value: name, version: receipt.version, unchanged };
      },
      check: async (requestId, isCurrent) => {
        const current = () => isCurrent() && isWorkOpen();
        const result = await runtime.api.checkRequest(requestId, current);
        if (result.status === 'done' && result.resultStatus >= 400)
          await handle(parseApiError(result.result, result.resultStatus), current);
        return result;
      },
      readLatest: async (isCurrent) => {
        try {
          const info = await api.read(id, {
            signal: requestSignal(),
            isCurrent: () => isCurrent() && isWorkOpen(),
          });
          verifyDocument(info, caseId, id);
          if (isCurrent()) latest.current = info;
          return { value: info.name, version: info.version };
        } catch (error) {
          await handle(error, isCurrent);
          throw error;
        }
      },
      validate: (name) => {
        const error = documentNameError(name);
        return error ? { name: error } : {};
      },
      mapFieldErrors(fields, error) {
        const field = error.details['field'];
        const errors = error.details['fields'];
        if (
          error.code === 'DUPLICATE_VALUE' &&
          (field === 'name' ||
            (Array.isArray(errors) && errors.some((item) => record(item)['field'] === 'name')) ||
            record(errors)['name'] !== undefined)
        )
          return { ...fields, name: duplicateName };
        return fields;
      },
      onSaved: ({ confirmed, dirty, unchanged }) => {
        setMine(undefined);
        if (!dirty) keepDraft(undefined);
        toast.show(
          dirty
            ? '요청한 내용은 저장했습니다. 이후 수정은 아직 저장하지 않았습니다.'
            : unchanged
              ? '바뀐 것 없음'
              : confirmed
                ? '저장된 것을 확인했습니다.'
                : '저장했습니다.',
        );
      },
      invalidate: () =>
        void runtime.queryClient.invalidateQueries({ queryKey: ['case-documents', caseId] }),
    },
  );
  // 내부 화면을 왕복해도 메모리에서 이름을 복구합니다. 화면의 저장 기준은 workSession이 가진 버전입니다.
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (restore.current) return;
    restore.current = true;
    const draft = runtime.workSession.reviewDraft(workId, id);
    if (draft) flow.change(draft.name, 'name');
  });
  function change(name: string) {
    flow.change(name, 'name');
    keepDraft(
      name === row.name && mine === undefined
        ? undefined
        : { name, ...(mine !== undefined && { mine }) },
    );
  }
  async function loadLatest() {
    const info = latest.current;
    if (!info || flow.input === undefined || loadingLatest || bodyChanged || row.hasBodyChange)
      return;
    setLoadingLatest(true);
    setLatestError('');
    const myName = flow.input;
    const isCurrent = isWorkOpen;
    try {
      const bytes = await api.readOriginalFile(id, info.version, {
        isCurrent,
        signal: requestSignal(),
      });
      if (!isCurrent()) return;
      runtime.workSession.replaceSavedVersion(workId, info, bytes);
      flow.replaceBaseline({ value: info.name, version: info.version });
      setMine(myName);
      setBodyChanged(false);
      keepDraft({ name: info.name, mine: myName });
    } catch (error) {
      await handle(error, isCurrent);
      if (!isCurrent()) return;
      if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') await flow.retryLatest();
      else if (error instanceof ApiError && error.code === 'TARGET_DELETED') flow.leave();
      else setLatestError('최신 내용을 불러오지 못했습니다. 다시 시도하세요.');
    } finally {
      if (isCurrent()) setLoadingLatest(false);
    }
  }
  async function refreshOutputVersion(isCurrent: () => boolean, signal: AbortSignal) {
    const info = await api.read(id, { signal, isCurrent });
    if (!isCurrent()) return false;
    verifyDocument(info, caseId, id);
    const file = await api.readOriginalFile(id, info.version, { signal, isCurrent });
    if (!isCurrent()) return false;
    runtime.workSession.replaceSavedVersion(workId, info, file);
    flow.replaceBaseline({ value: info.name, version: info.version }, { notify: false });
    void runtime.queryClient.invalidateQueries({ queryKey: ['case-documents', caseId] });
    return true;
  }

  return {
    flow,
    refreshOutputVersion,
    mine,
    bodyChanged,
    closedReason,
    change,
    loadLatest,
    loadingLatest,
    latestError,
    keepDraft,
  };
}
