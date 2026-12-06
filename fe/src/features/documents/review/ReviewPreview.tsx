import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../../../components/Button';
import { Notice } from '../../../components/Notice';
import { openDocument, type DocumentEngine } from '../../../editor/engine/document-engine';

export type ReviewZoom = 'page' | 'width' | number;
const zoomKey = 'wccm-s45-zoom';

export function readReviewZoom(): ReviewZoom {
  try {
    // eslint-disable-next-line no-restricted-syntax -- FR-SE-02, 문서와 무관한 배율 설정만 읽습니다.
    const value = localStorage.getItem(zoomKey);
    if (value === 'page') return 'page';
    const percent = Number(value);
    if (percent >= 50 && percent <= 200) return percent;
  } catch {
    // 화면 설정을 읽을 수 없으면 기본 배율을 씁니다.
  }
  return 'width';
}

export function writeReviewZoom(zoom: ReviewZoom) {
  try {
    // eslint-disable-next-line no-restricted-syntax -- FR-SE-02, 문서와 무관한 배율 설정만 저장합니다.
    localStorage.setItem(zoomKey, String(zoom));
  } catch {
    // 저장소를 쓰지 못해도 현재 화면에서는 배율을 바꿀 수 있습니다.
  }
}

export function ReviewPreview({
  bytes,
  zoom,
  onZoom,
  children,
}: {
  bytes?: Uint8Array | undefined;
  zoom: ReviewZoom;
  onZoom: (mode: ReviewZoom) => void;
  children?: ReactNode;
}) {
  return (
    <section className="review-view" aria-label="페이지 미리보기">
      {bytes ? (
        <LoadedPreview bytes={bytes} zoom={zoom} onZoom={onZoom} />
      ) : (
        <div className="review-view-scroll">{children}</div>
      )}
    </section>
  );
}

function LoadedPreview({
  bytes,
  zoom,
  onZoom,
}: {
  bytes: Uint8Array;
  zoom: ReviewZoom;
  onZoom: (mode: ReviewZoom) => void;
}) {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ source: Uint8Array; engine: DocumentEngine | null }>();
  const [drawingFailed, setDrawingFailed] = useState(false);
  const engine = loaded?.source === bytes ? loaded.engine : undefined;
  const canvas = useRef<HTMLCanvasElement>(null);
  const pageCount = engine?.pageCount ?? 0;
  const currentPage = Math.min(page, pageCount);
  function adjustZoom(step: -25 | 25) {
    const paper = canvas.current;
    const shown = paper?.getBoundingClientRect().width;
    const base = typeof zoom === 'number' ? zoom : shown ? shown / 6 : 100;
    const rounded = step > 0 ? Math.floor(base / 25) : Math.ceil(base / 25);
    onZoom(Math.max(50, Math.min(200, rounded * 25 + step)));
  }

  useEffect(() => {
    let active = true;
    let opened: DocumentEngine | undefined;
    void openDocument(bytes, { forDisplay: true })
      .then((document) => {
        if (!active) {
          document.close();
          return;
        }
        opened = document;
        setLoaded({ source: bytes, engine: document });
      })
      .catch(() => {
        if (active) setLoaded({ source: bytes, engine: null });
      });
    return () => {
      active = false;
      opened?.close();
    };
  }, [bytes, attempt]);

  useLayoutEffect(() => {
    if (!engine || !canvas.current) return;
    try {
      const { width, height } = engine.getPageSize(currentPage);
      if (width <= 0 || height <= 0 || !Number.isFinite(width + height))
        throw new Error('쪽 크기 오류');
      const paper = canvas.current;
      paper.width = Math.ceil(width);
      paper.height = Math.ceil(height);
      paper.style.setProperty('--review-page-width', String(width));
      paper.style.setProperty('--review-page-height', String(height));
      engine.renderPageToCanvas(currentPage, paper);
      queueMicrotask(() => setDrawingFailed(false));
    } catch {
      queueMicrotask(() => setDrawingFailed(true));
    }
  }, [currentPage, engine]);

  function retry() {
    setLoaded(undefined);
    setDrawingFailed(false);
    setAttempt((current) => current + 1);
  }

  return (
    <>
      <div className="review-view-bar">
        <Button
          size="sm"
          variant="ghost"
          disabled={currentPage <= 1}
          onClick={() => setPage(currentPage - 1)}
        >
          ‹ 이전 쪽
        </Button>
        {pageCount > 0 && (
          <span className="t-num" role="status">
            {currentPage} / {pageCount}쪽
          </span>
        )}
        <Button
          size="sm"
          variant="ghost"
          disabled={currentPage >= pageCount}
          onClick={() => setPage(currentPage + 1)}
        >
          다음 쪽 ›
        </Button>
        <span className="review-view-bar-gap" />
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={zoom === 'page'}
          onClick={() => onZoom('page')}
        >
          쪽 전체 맞춤
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={zoom === 'width'}
          onClick={() => onZoom('width')}
        >
          쪽 너비 맞춤
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="축소"
          disabled={zoom === 50}
          onClick={() => adjustZoom(-25)}
        >
          −
        </Button>
        <span className="t-num" aria-live="polite">
          {typeof zoom === 'number' ? zoom + '%' : zoom === 'page' ? '쪽 전체' : '너비'}
        </span>
        <Button
          size="sm"
          variant="ghost"
          aria-label="확대"
          disabled={zoom === 200}
          onClick={() => adjustZoom(25)}
        >
          +
        </Button>
      </div>
      <div className="review-view-scroll" tabIndex={0} aria-label="쪽 미리보기 화면">
        {engine === undefined && <Notice tone="neutral">미리보기를 불러오는 중입니다…</Notice>}
        {(engine === null || drawingFailed) && (
          <Notice
            tone="error"
            actions={
              <Button size="sm" onClick={retry}>
                다시 보기
              </Button>
            }
          >
            미리보기를 만들지 못했습니다. 다른 문서는 계속 볼 수 있습니다.
          </Notice>
        )}
        {engine && (
          <canvas
            ref={canvas}
            role="img"
            aria-label={'문서 미리보기 ' + currentPage + '쪽'}
            hidden={drawingFailed}
            className={'review-paper review-paper-' + (typeof zoom === 'number' ? 'zoom' : zoom)}
            style={typeof zoom === 'number' ? { width: (zoom / 100) * 600 + 'px' } : undefined}
          />
        )}
      </div>
    </>
  );
}
