import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { useAppRuntime } from '../../app/AppContext';
import { documentValues, validateDocumentValues, type DraftValues } from './documentValuesModel';

type Update = (draft: DraftValues) => DraftValues;

export function useDocumentDraft(initial: DraftValues, canAccessRrn: boolean, restored = initial) {
  const [draft, changeDraft] = useReducer(
    (draft: DraftValues, update: Update) => update(draft),
    restored,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [editingRrn, setEditingRrn] = useState(false);
  const [focusKey, focusErrors] = useReducer((tick: number) => tick + 1, 0);
  const formRef = useRef<HTMLFormElement>(null);
  function change(field: string, update: Update) {
    changeDraft(update);
    setErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
  }
  function validate() {
    const next = validateDocumentValues(draft, canAccessRrn);
    setErrors(next);
    if (!Object.keys(next).length) return true;
    if (next['rrn']) setEditingRrn(true);
    focusErrors();
    return false;
  }
  useLayoutEffect(() => {
    if (!focusKey) return;
    const invalid = [
      ...(formRef.current?.querySelectorAll<HTMLInputElement>('[aria-invalid="true"]') ?? []),
    ];
    const first = invalid[0];
    const target = first?.id.startsWith('s42-date-')
      ? (invalid.find((input) => input.id.startsWith('s42-date-') && !input.value.trim()) ?? first)
      : first;
    target?.focus();
  }, [focusKey]);
  return {
    draft,
    change,
    errors,
    validate,
    editingRrn,
    setEditingRrn,
    formRef,
    normalize: documentValues(draft, initial.patient.phone),
  };
}

export function useDocumentDraftGuard(
  id: string,
  isNew: boolean,
  dirty: boolean,
  onLeave: () => void,
  filled?: { names: readonly string[]; next: string },
) {
  const runtime = useAppRuntime();
  const onLeaveRef = useRef(onLeave);
  useLayoutEffect(() => {
    onLeaveRef.current = onLeave;
  });
  const names = filled?.names.join(', ');
  const count = filled?.names.length ?? 0;
  const next = filled?.next;
  const continueHelp = '계속 입력하려면 "계속 입력"(Enter)이나 Esc를 누르세요.';
  const unsavedTitle = count
    ? '채운 문서 ' + count + '건이 아직 저장되지 않았습니다'
    : '입력한 값이 저장되지 않습니다';
  const unsavedMessage = count
    ? '채운 문서: ' + names
    : '이 화면에는 저장할 곳이 없습니다. "그냥 나가기"를 고르면 이번에 입력하거나 고친 값은 남지 않습니다.';
  const unsavedDetail = count
    ? '채운 문서는 미리보기에서 저장해야 사건에 남습니다. "그냥 나가기"를 고르면 채운 문서 ' +
      count +
      '건과 이번에 입력하거나 고친 값은 남지 않습니다.'
    : undefined;
  const unsavedHelp =
    count && next
      ? continueHelp + ' ' + next
      : continueHelp + ' 값은 "' + (isNew ? '채우기' : '반영') + '"를 눌러야 문서에 쓰입니다.';
  useLayoutEffect(() => {
    runtime.putUnit({
      id,
      dirty,
      scope: 'business',
      phase: 'idle',
      canSave: false,
      action: isNew ? '채우기' : '반영',
      kicker: isNew ? '새 문서 작성' : '보관 문서 수정',
      continueLabel: '계속 입력',
      unsavedTitle,
      unsavedMessage,
      unsavedDetail,
      unsavedHelp,
      save: () => Promise.resolve('ignored'),
      check: () => Promise.resolve(),
      leave: () => onLeaveRef.current(),
      resume: () => undefined,
    });
  }, [runtime, id, isNew, dirty, unsavedTitle, unsavedMessage, unsavedDetail, unsavedHelp]);
  useEffect(() => () => runtime.removeUnit(id), [runtime, id]);
}
