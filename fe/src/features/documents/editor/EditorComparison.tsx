import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../../components/Button';
import { Notice } from '../../../components/Notice';
import { openDocument, type DocumentEngine } from '../../../editor/engine/document-engine';

export function EditorComparison({
  title,
  name,
  bytes,
  help,
}: {
  title: string;
  name: string;
  bytes: Uint8Array;
  help: string;
}) {
  const [document, setDocument] = useState<DocumentEngine | null>();
  const [page, setPage] = useState(1);
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    let engine: DocumentEngine | undefined;
    void openDocument(bytes, { forDisplay: true })
      .then((opened) => {
        if (!active) {
          opened.close();
          return;
        }
        engine = opened;
        setDocument(opened);
      })
      .catch(() => {
        if (active) setDocument(null);
      });
    return () => {
      active = false;
      engine?.close();
    };
  }, [bytes]);
  useLayoutEffect(() => {
    if (!document || !canvas.current) return;
    try {
      const { width, height } = document.getPageSize(page);
      canvas.current.width = Math.ceil(width);
      canvas.current.height = Math.ceil(height);
      document.renderPageToCanvas(page, canvas.current);
    } catch {
      queueMicrotask(() => setFailed(true));
    }
  }, [document, page]);

  return (
    <aside className="document-editor-compare" aria-label={title}>
      <h2>{title}</h2>
      <p className="field-help">{name}</p>
      {document === undefined && <Notice tone="neutral">미리보기를 불러오는 중입니다…</Notice>}
      {(document === null || failed) && <Notice tone="error">미리보기를 만들지 못했습니다.</Notice>}
      {document && (
        <>
          {document.pageCount > 1 && (
            <div className="btn-row">
              <Button
                size="sm"
                variant="ghost"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                ‹ 이전 쪽
              </Button>
              <span className="t-num" role="status">
                {page} / {document.pageCount}쪽
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={page >= document.pageCount}
                onClick={() => setPage(page + 1)}
              >
                다음 쪽 ›
              </Button>
            </div>
          )}
          <div
            className="document-editor-compare-paper"
            role="region"
            aria-label={title + ' 문서 그림'}
            tabIndex={0}
          >
            <canvas
              ref={canvas}
              role="img"
              aria-label={'문서 미리보기 ' + page + '쪽'}
              hidden={failed}
            />
          </div>
        </>
      )}
      <p className="field-help">{help}</p>
    </aside>
  );
}
