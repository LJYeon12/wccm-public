import { expect, it, vi } from 'vitest';
import { saveAllDocuments } from '../../src/editor/fill/saveAllDocuments';

type Candidate = Omit<Parameters<typeof saveAllDocuments>[1][number], 'validate'>;

it('전체 저장은 한 문서씩 보내고 실패 뒤에도 계속하며 다섯 결과의 합계를 냅니다', async () => {
  let finishFirst!: (value: 'failed') => void;
  const first = vi.fn(
    () =>
      new Promise<'failed'>((resolve) => {
        finishFirst = resolve;
      }),
  );
  const next = vi.fn(() => Promise.resolve('saved' as const));
  const excluded = vi.fn(() => Promise.resolve('saved' as const));
  const candidates = [
    { id: 'new', caseId: 'case', state: () => 'clean', saved: () => false, save: first },
    { id: 'dirty', caseId: 'case', state: () => 'dirty', saved: () => true, save: next },
    {
      id: 'loaded',
      caseId: 'case',
      state: () => 'loaded',
      saved: () => true,
      save: () => Promise.resolve('unchanged'),
    },
    {
      id: 'failed',
      caseId: 'case',
      state: () => 'failed',
      saved: () => true,
      save: () => Promise.resolve('pending'),
    },
    { id: 'invalid', caseId: 'case', state: () => 'invalid', saved: () => true, save: excluded },
    ...(['clean', 'conflict', 'checking', 'unknown', 'closed', 'saving', 'readonly'] as const).map(
      (state) => ({
        id: state,
        caseId: 'case',
        state: () => state,
        saved: () => true,
        save: excluded,
      }),
    ),
    { id: 'other', caseId: 'other-case', state: () => 'dirty', saved: () => true, save: excluded },
  ] satisfies Candidate[];
  const task = saveAllDocuments(
    'case',
    candidates.map((row) => ({
      ...row,
      validate: () => row.id !== 'invalid',
    })),
  );
  expect(first).toHaveBeenCalledOnce();
  expect(next).not.toHaveBeenCalled();
  finishFirst('failed');
  const result = await task;
  expect(excluded).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledOnce();
  expect(result.totals).toEqual({ saved: 1, unchanged: 1, failed: 1, unknown: 1, skipped: 8 });
  expect(result.documents.slice(0, 5)).toEqual([
    { id: 'new', result: 'failed' },
    { id: 'dirty', result: 'saved' },
    { id: 'loaded', result: 'unchanged' },
    { id: 'failed', result: 'unknown' },
    { id: 'invalid', result: 'skipped' },
  ]);
  expect(result.documents.map(({ id }) => id)).not.toContain('other');
});

it('앞 문서를 보낸 뒤 상태를 다시 확인하고 작업이 끝났으면 남은 문서를 보내지 않습니다', async () => {
  const abort = new AbortController();
  let state: 'dirty' | 'conflict' = 'dirty';
  const next = vi.fn(() => Promise.resolve('saved' as const));
  const candidates = [
    {
      id: 'first',
      caseId: 'case',
      state: () => 'dirty',
      saved: () => true,
      save: () => {
        state = 'conflict';
        return Promise.resolve('saved');
      },
    },
    { id: 'second', caseId: 'case', state: () => state, saved: () => true, save: next },
    {
      id: 'third',
      caseId: 'case',
      state: () => 'dirty',
      saved: () => true,
      save: () => {
        abort.abort();
        return Promise.resolve('failed');
      },
    },
    { id: 'fourth', caseId: 'case', state: () => 'dirty', saved: () => true, save: next },
  ] satisfies Candidate[];
  const result = await saveAllDocuments(
    'case',
    candidates.map((row) => ({
      ...row,
      validate: () => true,
    })),
    abort.signal,
  );
  expect(next).not.toHaveBeenCalled();
  expect(result.totals).toEqual({ saved: 1, unchanged: 0, failed: 1, unknown: 0, skipped: 2 });
});

it('동기 호출 예외는 실패, async 저장의 예외는 결과 모름으로 세고 다음 문서를 계속 보냅니다', async () => {
  const fail = vi.fn(() => {
    throw new Error('가상 저장 예외');
  });
  const reject = vi.fn(async () => {
    await Promise.resolve();
    throw new Error('가상 저장 응답 실패');
  });
  const save = vi.fn(() => Promise.resolve('saved' as const));
  const documents = [
    { id: 'throws', save: fail },
    { id: 'rejects', save: reject },
    { id: 'next', save },
  ].map((document) => ({
    ...document,
    caseId: 'case',
    state: () => 'dirty' as const,
    saved: () => true,
    validate: () => true,
  }));
  const result = await saveAllDocuments('case', documents);
  expect(fail).toHaveBeenCalledOnce();
  expect(reject).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledOnce();
  expect(result.totals).toEqual({ saved: 1, unchanged: 0, failed: 1, unknown: 1, skipped: 0 });
  expect(result.documents).toEqual([
    { id: 'throws', result: 'failed' },
    { id: 'rejects', result: 'unknown' },
    { id: 'next', result: 'saved' },
  ]);
});

it('상태, 저장 여부, 화면 검사에서 난 예외가 나머지 저장을 중단하지 않습니다', async () => {
  const broken = () => {
    throw new Error('화면 상태 읽기 실패');
  };
  const row = {
    caseId: 'case',
    state: () => 'clean' as const,
    saved: () => false,
    validate: () => true,
    save: () => Promise.resolve('saved' as const),
  };
  const result = await saveAllDocuments('case', [
    { ...row, id: 'state', state: broken },
    { ...row, id: 'saved', saved: broken },
    { ...row, id: 'validate', validate: broken },
    { ...row, id: 'next' },
  ]);
  expect(result.totals).toEqual({ saved: 1, unchanged: 0, failed: 3, unknown: 0, skipped: 0 });
});

it('입력 오류 문서를 다시 검사하고 실패하면 요청을 보낼 때 제외합니다', async () => {
  const validate = vi.fn(() => false);
  const save = vi.fn(() => Promise.resolve('saved' as const));
  const result = await saveAllDocuments('case', [
    {
      id: 'invalid',
      caseId: 'case',
      state: () => 'invalid',
      saved: () => true,
      validate,
      save,
    },
  ]);
  expect(validate).toHaveBeenCalledOnce();
  expect(save).not.toHaveBeenCalled();
  expect(result.totals.skipped).toBe(1);
  expect(result.documents).toEqual([{ id: 'invalid', result: 'skipped' }]);
});
