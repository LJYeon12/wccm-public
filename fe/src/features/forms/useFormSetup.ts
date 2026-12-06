import { useQueryClient } from '@tanstack/react-query';
import { countChars, hasControlChars } from '@wccm/shared';
import { useRef, useState } from 'react';
import { record } from '../../api/client';
import { formSetupMessages as text } from '../../api/messages';
import { formsKey } from '../../api/forms';
import {
  emptyChecks,
  formSetupApi,
  parseApplied,
  parseChecksSaved,
  parseSettingsSaved,
  type FormSettings,
} from '../../api/formSetup';
import { useAppRuntime, useSaveUnit } from '../../app/AppContext';
import type { SetupCheckKind } from './setupChecks';
import {
  fieldNameError,
  formFieldControl,
  normalizeSettings,
  setupControlId,
} from './setupFieldValues';

type Action = 'save' | 'checks' | 'apply';
type Submission =
  | { action: 'save' | 'apply'; kinds?: never }
  | { action: 'checks'; kinds: readonly SetupCheckKind[] };
type Input = { data: FormSettings } & Submission;
const actionNames: Record<Action, string> = { save: '저장', checks: '대조 기록', apply: '적용' };

function snapshot(data: FormSettings) {
  return { value: { data, action: 'save' } satisfies Input, version: data.basis.draftVersion ?? 0 };
}

function validated({ data }: Input) {
  const errors: Record<string, string> = {};
  data.fields.forEach((field) => {
    const message = fieldNameError(field.label);
    if (message) errors[setupControlId(field.fieldRef, 'mode')] = message;
    if (field.mode === 'fixed' && field.fixedText) {
      const fixed = setupControlId(field.fieldRef, 'fixed');
      if (hasControlChars(field.fixedText.replace(/\r\n/g, '\n').replace(/\n/g, '')))
        errors[fixed] = text.fixedTextInvalid;
      else if (countChars(field.fixedText.trim()) > 500) errors[fixed] = text.fixedTextTooLong;
    }
  });
  return errors;
}

export function useFormSetup(
  initial: FormSettings,
  focusResult: () => void,
  advanceToApply: () => void,
) {
  const runtime = useAppRuntime();
  const api = formSetupApi(runtime.api, initial.form.id);
  const cache = useQueryClient();
  const request = useRef<Submission>({ action: 'save' });
  const [action, setAction] = useState<Action>('save');
  const [mine, setMine] = useState<FormSettings>();
  const [savedNotice, setSavedNotice] = useState('');
  const flow = useSaveUnit<Input>(
    {
      id: 'form-setup-' + initial.form.id,
      action: actionNames[action],
      scope: 'admin',
      kicker: '공용 폼 설정',
      unsavedTitle: '저장하지 않은 설정이 있습니다',
      unsavedMessage: '그냥 나가면 바꾼 설정은 남지 않습니다.',
      unsavedHelp: null,
      alsoUnsaved: Boolean(mine),
      unsavedDetail: (kind) =>
        kind === 'loaded' && mine
          ? '최신 설정을 불러온 뒤 아직 저장하지 않았습니다. 나가면 각 칸 아래 "내 입력"은 남지 않습니다.'
          : undefined,
      focusResult,
      saveForLeave: (save) => {
        prepare({ action: 'save' });
        return save();
      },
    },
    {
      initial: snapshot(initial),
      normalize: ({ data }) => ({ data: normalizeSettings(data), action: 'save' }),
      snapshotInput: ({ data }) => ({ data: structuredClone(data), ...request.current }),
      validate: validated,
      send: ({ input, requestId, isCurrent }) => {
        const current = { requestId, isCurrent };
        const { data, action } = input;
        if (action === 'save') return api.save({ basis: data.basis, fields: data.fields }, current);
        if (action === 'checks')
          return api.checks({ basis: data.basis, kinds: [...input.kinds] }, current);
        return api.apply({ basis: data.basis }, current);
      },
      accept: (raw, { data, action }) => {
        if (action === 'apply') {
          const { status, ...applied } = parseApplied(raw);
          const appliedRevisionId = data.basis.draftRevisionId;
          if (!appliedRevisionId) throw new TypeError('적용할 설정 판이 없습니다.');
          return snapshot({
            ...data,
            form: { ...data.form, status },
            applied,
            draft: null,
            basis: { appliedRevisionId, draftRevisionId: null, draftVersion: null },
          });
        }
        const result = action === 'save' ? parseSettingsSaved(raw) : parseChecksSaved(raw);
        const draft = {
          revisionId: result.id,
          version: result.version,
          savedAt: result.savedAt,
          savedByName: result.savedByName,
          revisionNo: 'revisionNo' in result ? result.revisionNo : data.draft!.revisionNo,
          undecidedCount:
            'undecidedCount' in result ? result.undecidedCount : data.draft!.undecidedCount,
          checks: 'checks' in result ? result.checks : emptyChecks,
        };
        return snapshot({
          ...data,
          draft,
          basis: { ...data.basis, draftRevisionId: result.id, draftVersion: result.version },
        });
      },
      onSaved: ({ confirmed }) => {
        if (request.current.action === 'save') {
          setMine(undefined);
          setSavedNotice(confirmed ? '저장된 것을 확인했습니다.' : '설정 저장을 마쳤습니다.');
        } else if (request.current.action === 'checks') {
          setSavedNotice('');
          advanceToApply();
        } else {
          setMine(undefined);
          setSavedNotice(
            confirmed
              ? '적용된 것을 확인했습니다.'
              : '직원에게 적용했습니다. 지금부터 새로 만드는 문서에 씁니다.',
          );
        }
      },
      mapFieldErrors: (_fields, error, sent) => {
        const details = error.details['fields'];
        if (!Array.isArray(details)) return {};
        return Object.fromEntries(
          details.flatMap((entry: unknown) => {
            const value = record(entry);
            const name = value['field'];
            const match =
              typeof name === 'string' ? /^fields\[(\d+)\](?:\.(\w+))?$/.exec(name) : null;
            const field = match ? sent.data.fields[Number(match[1])] : undefined;
            if (!field) return [];
            const message = value['reason'] === 'item_deleted' ? text.itemDeleted : error.message;
            return [[setupControlId(field.fieldRef, formFieldControl(field, match?.[2])), message]];
          }),
        );
      },
      check: runtime.api.checkRequest,
      readLatest: async (isCurrent) => snapshot(await api.read(isCurrent)),
      invalidate: () => void cache.invalidateQueries({ queryKey: formsKey, exact: true }),
    },
  );

  function prepare(next: Submission) {
    const previous = request.current;
    if (previous.action !== next.action || previous.kinds?.join() !== next.kinds?.join()) {
      // 요청 종류나 대조 목록이 바뀌면 새 요청 번호를 씁니다.
      request.current = next;
      flow.change((input) => input);
    }
    setAction(next.action);
    setSavedNotice('');
  }
  function submit(next: Submission) {
    if (!flow.canSave) return;
    prepare(next);
    void flow.save();
  }
  function loadLatest() {
    if (!flow.latest || !flow.input) return;
    setMine(flow.inputDirty ? flow.input.data : undefined);
    flow.loadLatest();
  }
  function changeFields(
    update: (fields: FormSettings['fields']) => FormSettings['fields'],
    field?: string,
  ) {
    setSavedNotice('');
    flow.change(
      (input) => ({ ...input, data: { ...input.data, fields: update(input.data.fields) } }),
      field &&
        Object.keys(flow.fields).find((controlId) => controlId.startsWith('setup-' + field + ':')),
    );
  }
  return {
    ...flow,
    action,
    actionName: actionNames[action],
    mine,
    savedNotice,
    submit,
    loadLatest,
    changeFields,
  };
}
