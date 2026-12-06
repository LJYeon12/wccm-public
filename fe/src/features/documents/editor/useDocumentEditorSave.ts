import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ApiError, ConnectionError, parseApiError } from '../../../api/client';
import {
  documentsApi,
  parseDocumentCreated,
  parseDocumentSaved,
  type DocumentSaveValues,
  type WrittenDocument,
} from '../../../api/documents';
import type { SaveAttempt } from '../../../api/useSaveFlow';
import { useToast } from '../../../components/Toast';
import { useAppRuntime, useSaveUnit } from '../../../app/AppContext';
import { openDocument } from '../../../editor/engine/document-engine';
import type { StudioEditor } from '../../../editor/studio/editor';
import type { StudioDocumentState } from '../../../editor/studio/sdk';
import {
  documentNameError,
  reviewDocuments,
  verifyDocument,
  type ReviewDocument,
} from '../review/reviewModel';
import type { useReviewCase } from '../review/useReviewCase';
import { useStudioDocument } from './useStudioDocument';

type Input = { name: string; body: string };
type Original = { info: WrittenDocument; bytes: Uint8Array };
type FileData = { bytes: Uint8Array; format: WrittenDocument['fileFormat'] };
type Submission = {
  attempt: SaveAttempt<Input>;
  values: DocumentSaveValues;
  file: FileData | undefined;
  editor: StudioEditor;
};
const openedBody = 'opened';
const reappliedBody = 'reapplied';
const duplicateName = '같은 사건에 같은 이름의 문서가 있습니다. 다른 이름을 입력하세요.';

function isDocumentNameDuplicate(error: ApiError) {
  return error.code === 'DUPLICATE_VALUE' && error.details['field'] === 'name';
}

function editToken(state: StudioDocumentState) {
  return state.documentSha256 || state.documentEpoch + ':' + state.changeSeq;
}
async function digest(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes));
  return Array.from(new Uint8Array(hash)).join(',');
}
async function exportBody(editor: StudioEditor, format: FileData['format']): Promise<FileData> {
  try {
    return { bytes: await editor.exportDocument(format), format };
  } catch (error) {
    if (format === 'hwp') throw error;
    const engine = await openDocument(await editor.exportDocument('hwp'));
    try {
      return { bytes: engine.export(format), format };
    } finally {
      engine.close();
    }
  }
}

export function useDocumentEditorSave({
  caseId,
  workId,
  row,
  savedWork,
  host,
  caseSignal,
  onTargetError,
  focusResult,
  onShortcut,
}: {
  caseId: string;
  workId: string;
  row: ReviewDocument;
  savedWork: boolean;
  host: RefObject<HTMLDivElement | null>;
  caseSignal: AbortSignal;
  onTargetError: ReturnType<typeof useReviewCase>['onTargetError'];
  focusResult: () => void;
  onShortcut: () => void;
}) {
  const { id } = row;
  const runtime = useAppRuntime();
  const api = documentsApi(runtime.api);
  const toast = useToast();
  const [draft] = useState(() => runtime.workSession.reviewDraft(workId, id));
  const [closed, setClosed] = useState<ReviewDocument['closedReason']>(row.closedReason);
  const [saved, setSaved] = useState<'saved' | 'unchanged' | 'newChanges'>();
  const [nameCorrection, setNameCorrection] = useState(false);
  const [latest, setLatest] = useState<Original>();
  const [latestFailed, setLatestFailed] = useState(false);
  const [mine, setMine] = useState<{ name: string; bytes: Uint8Array }>();
  const [replacing, setReplacing] = useState(false);
  const mounting = useRef<AbortController>(null);
  const body = useRef({ token: openedBody, reapplied: row.hasBodyChange });
  const unsynced = useRef(false);
  const suppressState = useRef(false);
  const activeReplacement = useRef(false);
  const sent = useRef<Submission>(null);
  const inputBody = useRef(openedBody);
  const initialized = useRef(false);

  useLayoutEffect(() => {
    const controller = new AbortController();
    mounting.current = controller;
    return () => {
      controller.abort();
      sent.current = null;
    };
  }, []);

  function isActive() {
    return mounting.current?.signal.aborted === false && !caseSignal.aborted;
  }

  function isOpen() {
    return isActive() && Boolean(runtime.workSession.get(workId));
  }

  function requestOptions(isCurrent: () => boolean = isOpen) {
    const own = mounting.current?.signal;
    return {
      signal: own ? AbortSignal.any([own, caseSignal]) : caseSignal,
      isCurrent: () => isCurrent() && isOpen(),
    };
  }

  async function handleTarget(error: unknown, isCurrent: () => boolean) {
    if (
      !isCurrent() ||
      !(error instanceof ApiError) ||
      !['TARGET_DELETED', 'JOB_ENDED'].includes(error.code)
    )
      return;
    const reason = error.code === 'JOB_ENDED' ? 'JOB_ENDED' : 'TARGET_DELETED';
    await onTargetError(error, isCurrent);
    if (!isCurrent()) return;
    runtime.workSession.closeDocument(workId, id, reason);
    sent.current = null;
    setMine(undefined);
    setLatest(undefined);
    setClosed(reason);
  }

  async function readOriginal(isCurrent: () => boolean): Promise<Original> {
    const options = requestOptions(isCurrent);
    async function readVersion() {
      const info = await api.read(id, options);
      verifyDocument(info, caseId, id);
      options.signal.throwIfAborted();
      const bytes = await api.readOriginalFile(id, info.version, options);
      return { info, bytes };
    }
    try {
      return await readVersion();
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'VERSION_CONFLICT' || !options.isCurrent())
        throw error;
      return readVersion();
    }
  }

  const studio = useStudioDocument({
    host,
    enabled: !closed && Boolean(row.bytes),
    open: async (editor, signal) => {
      const isCurrent = () => !signal.aborted && isOpen();
      const options = requestOptions(isCurrent);
      let bytes = row.bytes!;
      let refreshed: Original | undefined;
      try {
        if (savedWork && row.baseline && !draft?.compare) {
          try {
            bytes = await api.readOriginalFile(id, row.baseline.version, options);
          } catch (error) {
            if (!(error instanceof ApiError) || error.code !== 'VERSION_CONFLICT') throw error;
            refreshed = await readOriginal(isCurrent);
            bytes = refreshed.bytes;
          }
        }
        signal.throwIfAborted();
        await editor.loadFile(bytes);
        if (!isCurrent()) return;
        if (refreshed) {
          runtime.workSession.replaceSavedVersion(workId, refreshed.info, bytes);
          flow.replaceBaseline(
            {
              value: { name: refreshed.info.name, body: openedBody },
              version: refreshed.info.version,
            },
            { notify: false },
          );
          if (draft?.name !== undefined) flow.change({ name: draft.name, body: openedBody });
        }
        if (draft?.compare) void flow.compareLatest(new ApiError(409, 'VERSION_CONFLICT'));
      } catch (error) {
        await handleTarget(error, options.isCurrent);
        throw error;
      }
    },
    onState: (state) => {
      if (!suppressState.current && isOpen()) updateBody(state);
    },
    onSave: onShortcut,
  });

  function updateBody(state: StudioDocumentState, currentToken?: string) {
    const token =
      state.dirty || unsynced.current
        ? editToken(state)
        : body.current.reapplied
          ? reappliedBody
          : body.current.token;
    const next = currentToken ?? token;
    const input = flow.readInputState();
    if (input.kind === 'saving' || input.kind === 'closed') return;
    flow.updateBody(next);
  }

  function parseReceipt(raw: unknown, version: number) {
    const receipt = version ? parseDocumentSaved(raw) : parseDocumentCreated(raw);
    if (receipt.id !== id || receipt.version < version) throw new ConnectionError();
    return receipt;
  }

  async function confirmEditor(submission: Submission, confirmed: boolean) {
    const { attempt, editor, file } = submission;
    if (!attempt.isCurrent() || !isOpen()) return;
    if (confirmed) editor.setInputLocked(true);
    try {
      if (confirmed) {
        const state = await editor.getDocumentState();
        if (file) {
          const current = await exportBody(editor, file.format);
          const same = (await digest(current.bytes)) === (await digest(file.bytes));
          if (!attempt.isCurrent() || !isOpen()) return;
          if (!same) {
            unsynced.current = true;
            updateBody(state);
            return;
          }
        } else if (state.dirty || unsynced.current) {
          updateBody(state);
          return;
        }
        updateBody(state, attempt.input.body);
      }
      if (attempt.isCurrent() && isOpen()) {
        await editor.notifySaved();
        unsynced.current = false;
      }
    } catch {
      if (confirmed) unsynced.current = true;
      // 서버 확인은 성공했습니다. 편집기 상태를 다시 읽을 때까지 입력은 그대로 둡니다.
    } finally {
      if (confirmed) editor.setInputLocked(false);
    }
  }

  async function send(attempt: SaveAttempt<Input>) {
    const { version, requestId, input } = attempt;
    const options = requestOptions(attempt.isCurrent);
    const work = runtime.workSession.get(workId);
    if (!work) {
      const error = new ApiError(409, 'JOB_ENDED');
      await handleTarget(error, () => attempt.isCurrent() && isActive());
      throw error;
    }
    const current = reviewDocuments(work).find((item) => item.id === id);
    const editor = studio.current.current;
    if (!current?.bytes || !editor) throw new ApiError(500, 'SERVER_ERROR');
    editor.setSaving(true);
    try {
      let values = current.saveValues;
      if (version && !values) {
        try {
          const source = await api.readEditValues(id, options);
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
          if (error instanceof ConnectionError) throw new ApiError(503, 'SERVER_ERROR');
          throw error;
        }
      }
      if (!values) throw new ApiError(500, 'SERVER_ERROR');
      const bodyChanged = input.body !== body.current.token;
      const fileData =
        !version || bodyChanged ? await exportBody(editor, current.format) : undefined;
      if (!options.isCurrent()) return;
      const file =
        fileData &&
        new File([Uint8Array.from(fileData.bytes)], 'document.' + fileData.format, {
          type: fileData.format === 'hwp' ? 'application/x-hwp' : 'application/hwp+zip',
        });
      const submission = { attempt, values, file: fileData, editor };
      sent.current = submission;
      const meta = { name: input.name, ...values, ...(current.jobId && { jobId: current.jobId }) };
      let result: unknown;
      if (version)
        result = await api.update(id, { ...meta, version }, file, { ...options, requestId });
      else if (file && current.jobId && current.formId) {
        result = await api.create(
          caseId,
          { ...meta, id, formId: current.formId, jobId: current.jobId },
          file,
          { ...options, requestId },
        );
      } else throw new ApiError(500, 'SERVER_ERROR');
      parseReceipt(result, version);
      await confirmEditor(submission, false);
      return result;
    } catch (error) {
      await handleTarget(error, options.isCurrent);
      throw error;
    } finally {
      editor.setSaving(false);
    }
  }

  const saveFlow = useSaveUnit(
    {
      id: 'document-editor:' + workId + ':' + id,
      action: '저장',
      scope: 'business',
      focusResult,
      saveBlocked: studio.kind !== 'ready' || Boolean(closed) || replacing,
      alsoUnsaved: Boolean(row.bytes) && ((!row.baseline && !saved) || Boolean(mine)),
    },
    {
      initial: { value: { name: row.name, body: openedBody }, version: row.baseline?.version ?? 0 },
      normalize: ({ name, body: content }) => ({ name: name.trim(), body: content }),
      checkWhileSaving: false,
      send,
      accept(raw, input) {
        const submission = sent.current;
        if (!submission) throw new ConnectionError();
        const { version } = submission.attempt;
        const receipt = parseReceipt(raw, version);
        runtime.workSession.acceptSave(workId, id, version || undefined, receipt, {
          name: input.name,
          saveValues: submission.values,
          ...(submission.file && { file: submission.file }),
        });
        runtime.workSession.keepReviewDraft(workId, id, undefined);
        body.current = { token: input.body, reapplied: false };
        sent.current = null;
        return {
          value: input,
          version: receipt.version,
          unchanged: 'unchanged' in receipt && receipt.unchanged === true,
        };
      },
      check: async (requestId, isCurrent) => {
        const options = requestOptions(isCurrent);
        const result = await runtime.api.checkRequest(requestId, options.isCurrent);
        if (result.status === 'done' && result.resultStatus >= 400)
          await handleTarget(parseApiError(result.result, result.resultStatus), options.isCurrent);
        else if (result.status === 'done' && sent.current && options.isCurrent()) {
          parseReceipt(result.result, sent.current.attempt.version);
          await confirmEditor(sent.current, true);
        }
        return result;
      },
      readLatest: async (isCurrent) => {
        setNameCorrection(false);
        const options = requestOptions(isCurrent);
        setLatest(undefined);
        setLatestFailed(false);
        try {
          const original = await readOriginal(options.isCurrent);
          if (options.isCurrent()) setLatest(original);
          return {
            value: { name: original.info.name, body: openedBody },
            version: original.info.version,
          };
        } catch (error) {
          await handleTarget(error, options.isCurrent);
          if (options.isCurrent()) setLatestFailed(true);
          throw error;
        }
      },
      validate: ({ name }) => {
        const error = documentNameError(name);
        if (error) setNameCorrection(true);
        return error ? { name: error } : {};
      },
      mapFieldErrors: (fields, error) => {
        if (isDocumentNameDuplicate(error)) {
          setNameCorrection(true);
          return { ...fields, name: duplicateName };
        }
        setNameCorrection(Boolean(fields['name']));
        return fields;
      },
      onSaved: ({ dirty, unchanged }) => {
        setMine(undefined);
        setNameCorrection(false);
        setSaved(dirty ? 'newChanges' : unchanged ? 'unchanged' : 'saved');
        if (dirty) toast.show('요청한 내용은 저장했습니다. 이후 수정은 아직 저장하지 않았습니다.');
      },
      invalidate: () =>
        void runtime.queryClient.invalidateQueries({ queryKey: ['case-documents', caseId] }),
    },
  );

  // U2와 U4: 편집기를 여는 동안에도 반영한 값과 가져온 이름을 수정으로 봅니다.
  useLayoutEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    if (draft?.name === undefined && !row.hasBodyChange) return;
    const token = row.hasBodyChange ? reappliedBody : openedBody;
    inputBody.current = token;
    saveFlow.change({ name: draft?.name ?? row.name, body: token });
  });

  // 결과 확인 때 본문의 다음 수정 번호는 실제로 내용이 달라진 경우에만 올립니다.
  const flow = {
    ...saveFlow,
    updateBody(next: string) {
      if (inputBody.current === next) return;
      inputBody.current = next;
      saveFlow.change((previous) => ({ ...previous, body: next }));
    },
  };

  function discardDraft() {
    runtime.workSession.discardEditorDraft(workId, id);
  }

  async function synchronize(flush = false) {
    const editor = studio.current.current;
    if (!editor || suppressState.current || !isOpen()) return;
    const state = await editor.getDocumentState();
    if (!isOpen() || studio.current.current !== editor) return;
    if (flush) flushSync(() => updateBody(state));
    else updateBody(state);
  }

  async function loadLatest() {
    const editor = studio.current.current;
    if (!latest || !editor || activeReplacement.current || flow.input === undefined) return;
    const oldName = flow.input.name;
    activeReplacement.current = true;
    suppressState.current = true;
    editor.setInputLocked(true);
    setReplacing(true);
    let loaded = false;
    try {
      const saved = latest;
      const old = await exportBody(editor, row.format);
      if (!isOpen()) return;
      await editor.loadFile(saved.bytes, { skipUnsavedGuard: true });
      if (!isOpen()) return;
      runtime.workSession.replaceSavedVersion(workId, saved.info, saved.bytes);
      discardDraft();
      body.current = { token: openedBody, reapplied: false };
      inputBody.current = openedBody;
      unsynced.current = false;
      flow.replaceBaseline({
        value: { name: saved.info.name, body: openedBody },
        version: saved.info.version,
      });
      setMine({ name: oldName, bytes: old.bytes });
      loaded = true;
    } catch {
      if (isOpen()) setLatestFailed(true);
    } finally {
      activeReplacement.current = false;
      suppressState.current = false;
      editor.setInputLocked(false);
      if (loaded && isOpen()) editor.focusBody();
      if (isOpen()) setReplacing(false);
    }
  }

  return {
    flow,
    studio,
    closed,
    latest,
    latestFailed,
    mine,
    replacing,
    nameCorrection,
    savedMessage:
      saved === 'saved'
        ? '저장했습니다. 미리보기에서 결과를 확인하세요.'
        : saved === 'unchanged'
          ? '바뀐 것 없음'
          : '',
    loadLatest,
    discardDraft,
    synchronize,
  };
}
