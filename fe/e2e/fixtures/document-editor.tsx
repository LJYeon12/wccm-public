import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, createQueryClient } from '../../src/app/App';
import { AppRuntime } from '../../src/app/runtime';
import { documentsApi } from '../../src/api/documents';
import { documentEditorPath, documentWorkPath } from '../../src/features/documents/documentPaths';
import '../../src/styles/global.css';

const caseId = '30000000-0000-4000-8000-000000000001';
const documentId = '40000000-0000-4000-8000-000000000001';
const runtime = new AppRuntime(createQueryClient());

async function start() {
  const api = documentsApi(runtime.api);
  const params = new URLSearchParams(location.search);
  const work = await runtime.workSession.openSaved(caseId, documentId, api);
  if (!work) throw new Error('시험용 문서를 읽지 못했습니다.');
  if (params.has('duplicate-name'))
    runtime.workSession.keepReviewDraft(work.id, documentId, { name: '겹치는 이름' });
  const path = params.has('review')
    ? documentWorkPath(caseId, work.id)
    : documentEditorPath(caseId, work.id, documentId);
  history.replaceState(null, '', path);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App runtime={runtime} />
    </StrictMode>,
  );
}

void start();
