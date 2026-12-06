import { http, HttpResponse } from 'msw';
import { expect, it, vi } from 'vitest';
import { ApiError, ConnectionError, createApiClient } from '../../src/api/client';
import { documentsApi } from '../../src/api/documents';
import { server } from '../msw/server';

const origin = 'http://wccm.test/api/v1';
const id = '00000000-0000-4000-8000-000000000001';
const caseId = '00000000-0000-4000-8000-000000000002';
const formId = '00000000-0000-4000-8000-000000000003';
const revisionId = '00000000-0000-4000-8000-000000000004';
const requestId = '00000000-0000-4000-8000-000000000005';
const date = '2026-11-22';
const time = date + 'T00:00:00Z';
const form = { id: formId, name: '가상 양식', editionLabel: '' };
const selectable = { ...form, group: { code: 1, label: '가상 묶음' }, pageCount: 1 };
const jobForm = {
  formId,
  revisionId,
  name: form.name,
  editionLabel: '',
  fileFormat: 'hwp',
  pageCount: 1,
  fields: [],
};
const patient = {
  name: '가상 이름',
  phone: '',
  phoneCountry: '',
  address: '',
  occupation: '',
  rrn: '',
  birthDate: null,
  canAccessRrn: false,
};
const caseValues = {
  name: '가상 사건',
  diagnoses: [{ major: null, sub: null, text: '가상 병명' }],
};
const documentRow = { id, name: '가상 문서', form, createdDate: date };
const document = {
  ...documentRow,
  fileFormat: 'hwp',
  fileSize: 4,
  revisionId,
  caseId,
  version: 2,
  savedAt: time,
  savedByName: '가상 직원',
};
const job = {
  forms: [jobForm],
  commonItems: [],
  dateItemId: id,
  patient,
  case: caseValues,
  writer: { authorDefault: '가상 직원', writeDateDefault: date },
};
const edit = {
  document,
  fields: [],
  commonValues: [],
  patient,
  case: caseValues,
  writer: { authorValue: '가상 직원', writeDate: date },
};
const current = { requestId, isCurrent: () => true };

it('C15·C17·C19·C20·C23은 실제 서버 응답 모양을 읽는다', async () => {
  const last = {
    items: [{ commonItemId: id, value: '' }],
    savedByName: '가상 직원',
    savedAt: time,
  };
  server.use(
    http.get(origin + '/selectable-forms', () => HttpResponse.json({ items: [selectable] })),
    http.get(origin + '/document-jobs/' + id, () => HttpResponse.json(job)),
    http.get(origin + '/cases/' + caseId + '/last-common-values', () => HttpResponse.json(last)),
    http.get(origin + '/cases/' + caseId + '/documents', () =>
      HttpResponse.json({ items: [documentRow] }),
    ),
    http.get(origin + '/documents/' + id + '/edit-values', () => HttpResponse.json(edit)),
  );
  const api = documentsApi(createApiClient());
  expect(await api.listSelectableForms()).toEqual({ items: [selectable] });
  expect(await api.readJob(id)).toEqual(job);
  expect(await api.readLastCommonValues(caseId)).toEqual(last);
  expect(await api.list(caseId)).toEqual({ items: [documentRow] });
  expect(await api.readEditValues(id)).toEqual(edit);
  server.use(
    http.get(origin + '/cases/' + caseId + '/last-common-values', () =>
      HttpResponse.json({ items: null }),
    ),
  );
  expect(await api.readLastCommonValues(caseId)).toEqual({ items: null });
});

it('C16은 JSON과 요청 번호를 보내고 C26은 본문 없이 204를 받는다', async () => {
  const body = { id, formIds: [formId] };
  server.use(
    http.post(origin + '/cases/' + caseId + '/document-jobs', async ({ request }) => {
      expect(request.headers.get('idempotency-key')).toBe(requestId);
      expect(request.headers.get('x-wccm-client')).toBe('app');
      expect(await request.json()).toEqual(body);
      return HttpResponse.json(
        { id, startedAt: time },
        { status: 201, headers: { Location: '/api/v1/document-jobs/' + id } },
      );
    }),
    http.delete(origin + '/documents/' + id, async ({ request }) => {
      expect(request.headers.get('idempotency-key')).toBe(requestId);
      expect(await request.text()).toBe('');
      return new HttpResponse(null, { status: 204 });
    }),
  );
  const api = documentsApi(createApiClient());
  expect(await api.startJob(caseId, body, current)).toEqual({ id, startedAt: time });
  await expect(api.remove(id, current)).resolves.toBeUndefined();
});

it('C18은 HWP와 HWPX 바이트를 읽고 빈 파일과 길이 불일치를 거절한다', async () => {
  const path = origin + '/document-jobs/' + id + '/forms/' + formId + '/file';
  const api = documentsApi(createApiClient());
  for (const contentType of [
    'application/x-hwp',
    'application/hwp+zip',
    ' Application/HWP+ZIP ; x=y',
  ]) {
    server.use(
      http.get(path, () =>
        HttpResponse.arrayBuffer(Uint8Array.of(1, 2).buffer, {
          headers: { 'Content-Type': contentType },
        }),
      ),
    );
    expect(await api.readJobFile(id, formId)).toEqual(Uint8Array.of(1, 2));
  }
  server.use(
    http.get(path, () =>
      HttpResponse.arrayBuffer(new ArrayBuffer(0), {
        headers: { 'Content-Type': 'application/x-hwp' },
      }),
    ),
  );
  await expect(api.readJobFile(id, formId)).rejects.toBeInstanceOf(ConnectionError);
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(Uint8Array.of(1), {
      headers: { 'Content-Type': 'application/x-hwp', 'Content-Length': '2' },
    }),
  );
  try {
    await expect(api.readJobFile(id, formId)).rejects.toBeInstanceOf(ConnectionError);
  } finally {
    fetch.mockRestore();
  }
});

it('C18은 허용하지 않는 파일 형식을 거절한다', async () => {
  const path = origin + '/document-jobs/' + id + '/forms/' + formId + '/file';
  server.use(
    http.get(path, () =>
      HttpResponse.arrayBuffer(Uint8Array.of(1, 2).buffer, {
        headers: { 'Content-Type': 'application/pdf' },
      }),
    ),
  );
  await expect(documentsApi(createApiClient()).readJobFile(id, formId)).rejects.toBeInstanceOf(
    ConnectionError,
  );
});

it('API 오류를 공통 오류로 전달하고 잘못된 성공 응답은 거절한다', async () => {
  const api = documentsApi(createApiClient());
  const path = origin + '/document-jobs/' + id;
  server.use(
    http.get(path, () =>
      HttpResponse.json({ error: { code: 'JOB_ENDED', traceId: 'test-trace' } }, { status: 409 }),
    ),
  );
  const failed = api.readJob(id);
  await expect(failed).rejects.toBeInstanceOf(ApiError);
  await expect(failed).rejects.toMatchObject({
    code: 'JOB_ENDED',
    status: 409,
    traceId: 'test-trace',
  });
  server.use(
    http.get(path, () =>
      HttpResponse.json({ ...job, patient: { ...patient, canAccessRrn: 'false' } }),
    ),
  );
  await expect(api.readJob(id)).rejects.toBeInstanceOf(ConnectionError);
});

const documentUrl = origin + '/documents/' + id;
const saved = { id, version: 2, savedAt: time, savedByName: '가상 직원' };
const saveMeta = { name: document.name, ...edit.writer, commonValues: [] };

it('C21은 저장 문서의 정보와 버전을 읽는다', async () => {
  server.use(http.get(documentUrl, () => HttpResponse.json(document)));
  await expect(documentsApi(createApiClient()).read(id)).resolves.toEqual(document);
});

it('C24와 C25는 요청 번호와 meta를 먼저 보내고, 본문을 바꾼 경우에 파일을 보낸다', async () => {
  const first = { ...saveMeta, id, formId, jobId: revisionId };
  const next = { ...saveMeta, version: saved.version };
  const file = new File([Uint8Array.of(1, 2)], 'document.hwpx', { type: 'application/hwp+zip' });
  async function inspect(request: Request, meta: object, withFile: boolean) {
    expect(request.headers.get('idempotency-key')).toBe(requestId);
    expect(request.headers.get('x-wccm-client')).toBe('app');
    const form = await request.formData();
    expect([...form.keys()]).toEqual(withFile ? ['meta', 'file'] : ['meta']);
    expect(form.get('meta')).toBe(JSON.stringify(meta));
    if (withFile) {
      const uploaded = form.get('file') as File;
      expect(uploaded.name).toBe(file.name);
      expect(new Uint8Array(await uploaded.arrayBuffer())).toEqual(Uint8Array.of(1, 2));
    }
  }
  const created = { ...saved, version: 1, createdDate: date };
  const unchanged = { ...saved, unchanged: true };
  server.use(
    http.post(origin + '/cases/' + caseId + '/documents', async ({ request }) => {
      await inspect(request, first, true);
      return HttpResponse.json(created, { status: 201 });
    }),
    http.put(documentUrl, async ({ request }) => {
      await inspect(request, next, false);
      return HttpResponse.json(unchanged);
    }),
  );
  const api = documentsApi(createApiClient());
  await expect(api.create(caseId, first, file, current)).resolves.toEqual(created);
  await expect(api.update(id, next, undefined, current)).resolves.toEqual(unchanged);
  server.use(
    http.put(documentUrl, async ({ request }) => {
      await inspect(request, next, true);
      return HttpResponse.json({ ...saved, version: 3 });
    }),
  );
  await expect(api.update(id, next, file, current)).resolves.toEqual({ ...saved, version: 3 });
});

const bytes = Uint8Array.of(1, 2).buffer;
const downloadHeaders = (name: string, type: string) => ({
  'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
  'Content-Type': type,
  'Content-Length': '2',
});

it.each([
  ['original', '가상.hwpx', 'application/hwp+zip'],
  ['pdf', '가상.pdf', 'application/pdf'],
] as const)('C22 %s 내려받기의 버전, 크기, 파일 이름을 확인한다', async (format, name, type) => {
  const headers = { ...downloadHeaders(name, type), 'X-Wccm-Version': '2' };
  const api = documentsApi(createApiClient());
  server.use(
    http.get(documentUrl + '/file', ({ request }) => {
      expect(Object.fromEntries(new URL(request.url).searchParams)).toEqual({
        version: '2',
        format,
        download: 'true',
      });
      return HttpResponse.arrayBuffer(bytes, { headers });
    }),
  );
  const file = await api.downloadDocument(id, 2, format);
  expect(file.name).toBe(name);
  expect(file.blob.type).toBe(type);
  expect(new Uint8Array(await file.blob.arrayBuffer())).toEqual(new Uint8Array(bytes));

  const fetch = vi.spyOn(globalThis, 'fetch');
  try {
    for (const badHeaders of [
      { ...headers, 'Content-Length': '3' },
      { ...headers, 'X-Wccm-Version': '3' },
      { ...headers, 'Content-Disposition': 'attachment' },
      { ...headers, 'Content-Type': 'text/html' },
    ]) {
      fetch.mockResolvedValue(new Response(bytes, { headers: badHeaders }));
      await expect(api.downloadDocument(id, 2, format)).rejects.toBeInstanceOf(ConnectionError);
    }
    fetch.mockResolvedValue(
      new Response(new ArrayBuffer(0), {
        headers: { ...headers, 'Content-Length': '0' },
      }),
    );
    await expect(api.downloadDocument(id, 2, format)).rejects.toBeInstanceOf(ConnectionError);
  } finally {
    fetch.mockRestore();
  }
});

it('C22는 filename*에 언어 태그가 있어도 UTF-8 파일 이름을 읽는다', async () => {
  const name = '가상 이름.pdf';
  server.use(
    http.get(documentUrl + '/file', () =>
      HttpResponse.arrayBuffer(bytes, {
        headers: {
          ...downloadHeaders(name, 'application/pdf'),
          'Content-Disposition': `attachment; filename*=UTF-8'ko'${encodeURIComponent(name)}`,
          'X-Wccm-Version': '2',
        },
      }),
    ),
  );
  await expect(
    documentsApi(createApiClient()).downloadDocument(id, 2, 'pdf'),
  ).resolves.toMatchObject({ name });
});

const exportInput = {
  caseId,
  format: 'pdf' as const,
  documents: [
    { id, version: 2 },
    { id: revisionId, version: 1 },
  ],
};
const exportUrl = origin + '/documents/export';

it('C27은 파일의 크기와 이름을 확인하고 부분 성공에서 빠진 문서 번호를 읽는다', async () => {
  const headers = downloadHeaders('가상 사건.zip', 'application/zip');
  const api = documentsApi(createApiClient());
  server.use(
    http.post(exportUrl, async ({ request }) => {
      expect(request.headers.has('idempotency-key')).toBe(false);
      expect(request.headers.get('x-wccm-client')).toBe('app');
      const input = (await request.json()) as { allowPartial: boolean };
      expect(input).toEqual({ ...exportInput, allowPartial: input.allowPartial });
      return HttpResponse.arrayBuffer(bytes, {
        headers: input.allowPartial
          ? { ...headers, 'X-Wccm-Export-Excluded': `${id}, ${revisionId}` }
          : headers,
      });
    }),
  );
  await expect(api.exportDocuments(exportInput)).resolves.toMatchObject({
    name: '가상 사건.zip',
    blob: { size: 2, type: 'application/zip' },
    excludedDocumentIds: [],
  });
  await expect(api.exportDocuments({ ...exportInput, allowPartial: true })).resolves.toMatchObject({
    excludedDocumentIds: [id, revisionId],
  });
  const fetch = vi.spyOn(globalThis, 'fetch');
  try {
    fetch.mockResolvedValue(
      new Response(bytes, { headers: { ...headers, 'Content-Length': '3' } }),
    );
    await expect(api.exportDocuments(exportInput)).rejects.toBeInstanceOf(ConnectionError);
  } finally {
    fetch.mockRestore();
  }
});

it('C27은 요청한 문서 번호만 ZIP의 제외 목록에 둔다', async () => {
  const headers = downloadHeaders('가상 사건.zip', 'application/zip');
  server.use(
    http.post(exportUrl, () =>
      HttpResponse.arrayBuffer(bytes, {
        headers: { ...headers, 'X-Wccm-Export-Excluded': `${caseId}, ${revisionId}, ${formId}` },
      }),
    ),
  );
  const api = documentsApi(createApiClient());
  await expect(api.exportDocuments({ ...exportInput, allowPartial: true })).resolves.toMatchObject({
    excludedDocumentIds: [revisionId],
  });
});

it.each([
  ['TARGET_DELETED', 404, { target: 'document', documentIds: [id] }],
  [
    'VERSION_CONFLICT',
    409,
    { conflicts: [{ documentId: id, latestVersion: 3, savedAt: time, savedByName: '가상 직원' }] },
  ],
  ['CONVERT_FAILED', 422, { failures: [{ documentId: id, reason: 'timeout', retryable: true }] }],
] as const)('C27 %s의 details를 그대로 읽는다', async (code, status, details) => {
  server.use(
    http.post(exportUrl, () => HttpResponse.json({ error: { code, details } }, { status })),
  );
  const failed = documentsApi(createApiClient()).exportDocuments(exportInput);
  await expect(failed).rejects.toBeInstanceOf(ApiError);
  await expect(failed).rejects.toMatchObject({ code, details });
});

it('R9: C27은 제외 목록에서 대소문자를 정리하고 같은 번호는 한 번만 반환한다', async () => {
  server.use(
    http.post(exportUrl, () =>
      HttpResponse.arrayBuffer(bytes, {
        headers: {
          ...downloadHeaders('가상 사건.zip', 'application/zip'),
          'X-Wccm-Export-Excluded': `${id.toUpperCase()}, ${id}, ${revisionId}, ${revisionId}`,
        },
      }),
    ),
  );
  const api = documentsApi(createApiClient());
  await expect(api.exportDocuments({ ...exportInput, allowPartial: true })).resolves.toMatchObject({
    excludedDocumentIds: [id, revisionId],
  });
});
