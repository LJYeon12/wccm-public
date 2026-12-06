import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useParams } from 'react-router';
import { App, routes } from '../../src/app/App';
import { useAppRuntime } from '../../src/app/AppContext';
import { openDocument } from '../../src/editor/engine/document-engine';
import '../../src/styles/global.css';

function WorkProbe() {
  const { workId = '' } = useParams();
  const work = useAppRuntime().workSession.get(workId);
  const [text, setText] = useState('');
  useEffect(() => {
    if (!work) return;
    const result = work.kind === 'new' ? work.documents[0]?.result : undefined;
    const bytes =
      work.kind === 'edit' || work.kind === 'saved'
        ? work.bytes
        : result?.kind === 'filled'
          ? result.bytes
          : null;
    if (!bytes) return;
    let active = true;
    void openDocument(bytes).then((file) => {
      try {
        const name = file.readField('s0.p0.t2.c11.p0');
        const manual = file.readField('s0.p0.t2.c2.p0');
        if (active)
          setText(
            [
              name,
              manual,
              work.kind === 'edit'
                ? work.version
                : work.kind === 'saved'
                  ? work.baseline.version
                  : file.pageCount,
            ].join(' / '),
          );
      } finally {
        file.close();
      }
    });
    return () => {
      active = false;
    };
  }, [work]);
  return (
    <>
      <h1>{work?.kind === 'edit' ? '편집기 시험' : '미리보기 시험'}</h1>
      <output aria-label="문서의 실제 값">{text}</output>
    </>
  );
}

const params = new URLSearchParams(location.search);
const realReview = params.get('review') === 'real';
const workRoute = 'cases/:caseId/work/:workId';
const testRoutes = routes.map((root) =>
  root.index
    ? root
    : {
        ...root,
        children: [
          ...(root.children ?? []).filter(({ path }) => realReview || path !== workRoute),
          ...(!realReview ? [{ path: workRoute, element: <WorkProbe /> }] : []),
        ],
      },
);
const root = document.getElementById('root');
const path = params.get('path');
if (root && path) {
  history.replaceState(null, '', path);
  createRoot(root).render(
    <StrictMode>
      <App routes={testRoutes} />
    </StrictMode>,
  );
}
