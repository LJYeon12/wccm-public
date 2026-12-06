import { QueryClient } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { AppRuntime } from '../../src/app/runtime';
import type { DocumentEditValues, JobForm } from '../../src/api/documents';
import { createWorkSession } from '../../src/editor/fill/workSession';
import type { DocumentValues } from '../../src/editor/fill/formatForDocument';

const fill = vi.hoisted(() => vi.fn());
vi.mock('../../src/editor/fill/fillFormDocument', () => ({ fillFormDocument: fill }));

const date = '2026-11-22';
const form: JobForm = {
  formId: 'form',
  name: '가상 양식',
  editionLabel: '',
  pageCount: 2,
  fields: [],
  fileFormat: 'hwp',
  revisionId: 'revision',
};
const values: DocumentValues = {
  patient: { name: '가상 이름', rrn: '', phone: '', address: '', occupation: '' },
  caseName: '',
  diagnosisText: '',
  authorValue: '',
  writeDate: date,
  commonValues: [],
};
const filled = {
  kind: 'filled',
  bytes: Uint8Array.of(1),
  templatePageCount: 2,
  filledPageCount: 3,
};
const file = () => Promise.resolve(Uint8Array.of(4));

it('같은 ID로 실패 문서만 다시 채우고 완료한 다른 문서는 그대로 둔다', async () => {
  fill
    .mockReset()
    .mockResolvedValueOnce({ kind: 'failed', code: 'field-link-failed' })
    .mockResolvedValue(filled);
  const store = createWorkSession();
  const work = store.startNew('case', 'job', [form, { ...form, formId: 'second' }], date);
  const [bad, good] = work.documents;
  expect(bad?.id).toMatch(/^[a-f\d-]{36}$/u);
  expect(bad?.name).toBe('가상 양식 20261122');
  expect(work.jobId).toBe('job');
  await store.fill(work.id, bad!.id, values, file);
  await store.fill(work.id, good!.id, values, file);
  expect(store.getNew(work.id)?.documents[0]?.result).toMatchObject({ kind: 'failed' });
  const kept = store.getNew(work.id)?.documents[1];
  await store.retry(work.id, bad!.id, file);
  expect(store.getNew(work.id)?.documents[0]).toMatchObject({ id: bad!.id, result: filled });
  expect(store.getNew(work.id)?.documents[1]).toBe(kept);
  expect(fill).toHaveBeenCalledTimes(3);
});

it('이탈한 작업에 늦게 온 채우기 결과를 되살리지 않는다', async () => {
  let complete!: (result: typeof filled) => void;
  fill.mockReset().mockReturnValue(
    new Promise<typeof filled>((resolve) => {
      complete = resolve;
    }),
  );
  const store = createWorkSession();
  const work = store.startNew('case', 'job', [form], date);
  const pending = store.fill(work.id, work.documents[0]!.id, values, file);
  store.end(work.id);
  complete(filled);
  await pending;
  expect(store.get(work.id)).toBeUndefined();
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

function editValues(): DocumentEditValues {
  return {
    document: {
      id: 'document',
      caseId: 'case',
      name: '가상 문서',
      form: { id: form.formId, name: form.name, editionLabel: '' },
      revisionId: form.revisionId,
      createdDate: date,
      savedAt: date,
      savedByName: '가상 직원',
      version: 7,
      fileFormat: 'hwp',
      fileSize: 1,
    },
    fields: [],
    commonValues: [],
    writer: { authorValue: '', writeDate: date },
    case: { name: '', diagnoses: [] },
    patient: { ...values.patient, phoneCountry: '', birthDate: null, canAccessRrn: false },
  };
}

it('C23 버전을 수정 시작 기준으로 유지하고 세션 종료 때 작업을 지운다', () => {
  const runtime = new AppRuntime(new QueryClient());
  const bytes = Uint8Array.of(7);
  const work = runtime.workSession.startEdit(editValues(), bytes, {
    name: '고친 이름',
    saveValues: { ...values, authorValue: '이번 문서 담당자' },
  });
  expect(work).toMatchObject({
    documentId: 'document',
    caseId: 'case',
    version: 7,
    bytes,
    name: '고친 이름',
    saveValues: { authorValue: '이번 문서 담당자' },
  });
  expect(work).not.toHaveProperty('jobId');
  runtime.clearPrivateState();
  expect(runtime.workSession.get(work.id)).toBeUndefined();
});

it('문서 작업 화면을 오갈 때 유지하고 사건 상세로 나가면 정리한다', () => {
  const runtime = new AppRuntime(new QueryClient());
  const navigate = () => Promise.resolve();
  runtime.attachNavigation('/cases/case/documents/new/values', navigate);
  const work = runtime.workSession.startNew('case', 'job', [form], date);
  expect(runtime.workSession.startNew('case', 'job', [form], date)).toBe(work);
  runtime.attachNavigation('/cases/case/work/job', navigate);
  expect(runtime.workSession.get(work.id)).toBe(work);
  runtime.attachNavigation('/cases/case/work/job/documents/' + work.documents[0]!.id, navigate);
  expect(runtime.workSession.get(work.id)).toBe(work);
  runtime.attachNavigation('/cases/case/documents', navigate);
  expect(runtime.workSession.get(work.id)).toBeUndefined();
});

it('수정 작업은 같은 문서의 세 작업 경로에서 유지하고 다른 경로에서 지운다', () => {
  const runtime = new AppRuntime(new QueryClient());
  const navigate = () => Promise.resolve();
  const path = '/cases/case/documents/document/refill';
  runtime.attachNavigation(path, navigate);
  const work = runtime.workSession.startEdit(editValues(), Uint8Array.of(7));
  const preview = '/cases/case/work/' + work.id;
  for (const route of [path, preview + '/documents/document', preview]) {
    runtime.attachNavigation(route, navigate);
    expect(runtime.workSession.get(work.id)).toBe(work);
  }
  runtime.attachNavigation(preview + '/documents/other', navigate);
  expect(runtime.workSession.get(work.id)).toBeUndefined();
});

it('작성 날짜를 바꿔 다시 채우면 같은 문서 번호에 작성 날짜와 기본 이름을 갱신한다', async () => {
  fill.mockReset().mockResolvedValue(filled);
  const store = createWorkSession();
  const work = store.startNew('case', 'job', [form], date);
  const id = work.documents[0]!.id;
  await store.fill(work.id, id, values, file);
  const nextDate = '2026-11-25';
  await store.fill(work.id, id, { ...values, writeDate: nextDate }, file);
  expect(store.getNew(work.id)?.documents[0]).toMatchObject({
    id,
    name: '가상 양식 20261125',
    saveValues: { writeDate: nextDate },
  });
});

it.each(['종료', '교체'])('작업 %s 후 도착한 양식은 엔진에 전달하지 않는다', async (action) => {
  const fillWasm = vi.fn();
  fill.mockReset().mockImplementation(async (_form, _values, loadFile: typeof file) => {
    try {
      await loadFile();
      fillWasm();
      return filled;
    } catch {
      return { kind: 'failed', code: 'file-request-failed' };
    }
  });
  let finishRequest!: (bytes: Uint8Array) => void;
  const response = new Promise<Uint8Array>((resolve) => {
    finishRequest = resolve;
  });
  const load = vi.fn((_jobId: string, _formId: string, _signal: AbortSignal) => response);
  const store = createWorkSession();
  const first = store.startNew('case', 'job', [form], date);
  const filling = store.fill(first.id, first.documents[0]!.id, values, load);
  expect(load).toHaveBeenCalledOnce();
  const signal = load.mock.calls[0]![2];
  const replacement = action === '교체' ? store.startNew('other', 'job', [form], date) : undefined;
  if (!replacement) store.end(first.id);
  finishRequest(Uint8Array.of(4));
  await filling;
  expect(signal.aborted).toBe(true);
  expect(fillWasm).not.toHaveBeenCalled();
  expect(store.get(first.id)).toBe(replacement);
});

it('실패 뒤 받은 양식 파일과 당시 입력값을 다시 쓴다', async () => {
  const requests = vi.fn(file);
  fill
    .mockReset()
    .mockImplementationOnce(async (_form, _values, load: typeof file) => {
      await load();
      return { kind: 'failed', code: 'export-failed' };
    })
    .mockImplementationOnce(async (_form, input: DocumentValues, load: typeof file) => {
      expect(input.patient.name).toBe(values.patient.name);
      expect(input.writeDate).toBe('2026-11-25');
      expect(await load()).toEqual(Uint8Array.of(4));
      return filled;
    });
  const store = createWorkSession();
  const work = store.startNew('case', 'job', [form], date);
  const id = work.documents[0]!.id;
  const input = { ...values, writeDate: '2026-11-25', patient: { ...values.patient } };
  await store.fill(work.id, id, input, requests);
  expect(store.getNew(work.id)?.documents[0]?.name).toBe('가상 양식 20261125');
  input.patient.name = '나중에 고친 값';
  input.writeDate = '2026-11-26';
  await store.retry(work.id, id, requests);
  expect(store.getNew(work.id)?.documents[0]).toMatchObject({
    id,
    name: '가상 양식 20261125',
    result: filled,
    saveValues: { writeDate: '2026-11-25' },
  });
  expect(requests).toHaveBeenCalledOnce();
});

it('저장 문서는 C21과 그 버전의 C22를 읽어 메모리 작업으로 엽니다', async () => {
  const store = createWorkSession();
  const saved = editValues().document;
  const bytes = Uint8Array.of(7);
  type Reader = Parameters<typeof store.openSaved>[2];
  const read = vi.fn<Reader['read']>(() => Promise.resolve(saved));
  const readOriginalFile = vi.fn<Reader['readOriginalFile']>(() => Promise.resolve(bytes));
  const work = await store.openSaved('case', 'document', { read, readOriginalFile });
  expect(work).toMatchObject({ kind: 'saved', caseId: 'case', baseline: saved, bytes });
  expect(work!.id).toMatch(/^[a-f\d-]{36}$/u);
  expect(work!.id).not.toBe(saved.id);
  expect(read).toHaveBeenCalledOnce();
  const [readId, options] = read.mock.calls[0]!;
  expect(readId).toBe(saved.id);
  expect(options?.signal).toBeInstanceOf(AbortSignal);
  expect(readOriginalFile).toHaveBeenCalledExactlyOnceWith(saved.id, saved.version, options);
  const path = '/cases/case/work/' + work!.id;
  store.keepForPath(path);
  store.keepForPath(path + '/documents/document');
  expect(store.get(work!.id)).toBe(work);
  store.keepForPath('/cases/case/documents/document/refill');
  expect(store.get(work!.id)).toBe(work);
  expect(createWorkSession().get(work!.id)).toBeUndefined();
  store.keepForPath('/cases/case/documents');
  expect(store.get(work!.id)).toBeUndefined();
});

it('다른 사건의 파일은 읽지 않고 로그아웃 뒤 도착한 파일로 작업을 만들지 않습니다', async () => {
  const store = createWorkSession();
  const saved = editValues().document;
  const read = vi.fn(() => Promise.resolve(saved));
  let finish!: (bytes: Uint8Array) => void;
  const readOriginalFile = vi.fn(
    () =>
      new Promise<Uint8Array>((resolve) => {
        finish = resolve;
      }),
  );
  await expect(store.openSaved('other', 'document', { read, readOriginalFile })).rejects.toThrow();
  expect(readOriginalFile).not.toHaveBeenCalled();
  const opening = store.openSaved('case', 'document', { read, readOriginalFile });
  await Promise.resolve();
  store.clear();
  finish(Uint8Array.of(7));
  await expect(opening).resolves.toBeUndefined();
});

it('저장 응답은 보낸 이름과 값으로 해당 문서의 기준만 바꿉니다', async () => {
  fill.mockReset().mockResolvedValue(filled);
  const store = createWorkSession();
  const work = store.startNew('case', 'job', [form, { ...form, formId: 'second' }], date);
  const [first, second] = work.documents;
  await store.fill(work.id, first!.id, values, file);
  const sent = {
    name: ' 가상 새 이름 ',
    saveValues: { ...values, commonValues: [{ commonItemId: 'item', value: '값' }] },
  };
  const saved = {
    id: first!.id,
    version: 1,
    savedAt: date,
    savedByName: '가상 직원',
    createdDate: date,
  };
  store.acceptSave(work.id, first!.id, undefined, saved, sent);
  const next = store.getNew(work.id)?.documents;
  expect(next?.[0]?.baseline).toEqual({
    version: 1,
    name: '가상 새 이름',
    savedAt: date,
    savedByName: '가상 직원',
    createdDate: date,
    saveValues: {
      authorValue: values.authorValue,
      writeDate: date,
      commonValues: [{ commonItemId: 'item', value: '값' }],
    },
  });
  expect(next?.[1]).toBe(second);
  sent.saveValues.commonValues[0]!.value = '나중에 입력한 값';
  store.acceptSave(
    work.id,
    first!.id,
    1,
    { ...saved, version: 2 },
    { ...sent, name: '가상 다음 이름' },
  );
  store.acceptSave(work.id, first!.id, 1, saved, sent);
  expect(next?.[0]?.baseline?.saveValues?.commonValues[0]?.value).toBe('값');
  expect(store.getNew(work.id)?.documents[0]?.baseline).toMatchObject({
    version: 2,
    name: '가상 다음 이름',
  });
});

it('저장 문서를 다시 저장하면 새 버전과 이름을 기억합니다', async () => {
  const store = createWorkSession();
  const previous = editValues().document;
  const work = (await store.openSaved('case', 'document', {
    read: () => Promise.resolve(previous),
    readOriginalFile: file,
  }))!;
  const sent = { name: '바꾼 이름', saveValues: values };
  store.acceptSave(work.id, previous.id, previous.version, { ...previous, version: 8 }, sent);
  expect(store.get(work.id)).toMatchObject({
    baseline: {
      ...previous,
      version: 8,
      name: sent.name,
      saveValues: { authorValue: '', writeDate: date, commonValues: [] },
    },
  });
  store.end(work.id);
  store.acceptSave(work.id, previous.id, 8, { ...previous, version: 9 }, sent);
  expect(store.get(work.id)).toBeUndefined();
});

it('C25가 본문을 바꾸면 보낸 파일을 새 버전의 작업에 보관합니다', async () => {
  const store = createWorkSession();
  const previous = editValues().document;
  const work = (await store.openSaved('case', 'document', {
    read: () => Promise.resolve(previous),
    readOriginalFile: file,
  }))!;
  const bytes = Uint8Array.of(2, 3);
  store.acceptSave(
    work.id,
    previous.id,
    previous.version,
    { ...previous, version: 8 },
    {
      name: previous.name,
      saveValues: values,
      file: { bytes, format: 'hwpx' },
    },
  );
  expect(store.get(work.id)).toMatchObject({
    bytes,
    baseline: { version: 8, fileFormat: 'hwpx', fileSize: 2 },
  });
});

it('수정 작업을 저장하면 새 기준과 파일을 남기고 값 반영 상태를 지웁니다', () => {
  const store = createWorkSession();
  const edit = editValues();
  const work = store.startEdit(edit, Uint8Array.of(4), { valuesApplied: true });
  const bytes = Uint8Array.of(2, 3);
  const receipt = { id: edit.document.id, version: 8, savedAt: date, savedByName: '가상 직원' };
  const saveValues = { ...edit.writer, authorValue: '저장한 담당자', commonValues: [] };
  store.acceptSave(work.id, work.documentId, work.version, receipt, {
    name: '저장한 이름',
    saveValues,
    file: { bytes, format: 'hwpx' },
  });
  expect(store.get(work.id)).toMatchObject({
    kind: 'edit',
    documentId: receipt.id,
    version: 8,
    bytes,
    format: 'hwpx',
    valuesApplied: false,
    baseline: {
      version: 8,
      savedAt: receipt.savedAt,
      savedByName: receipt.savedByName,
      name: '저장한 이름',
      saveValues,
    },
  });
});
