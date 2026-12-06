import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { formatFieldRef, parseFieldRef } from '@wccm/shared';
import type { FormField } from '../../api/formSetup';
import { formSetupMessages as text } from '../../api/messages';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import type { DocumentEngine, FieldMark } from '../../editor/engine/document-engine';
import { fieldNameError } from './setupFieldValues';

function pageSize(doc: DocumentEngine, page: number) {
  try {
    return doc.getPageSize(page);
  } catch {
    return undefined;
  }
}

type Props = {
  doc: DocumentEngine;
  page: number;
  originalPageCount: number;
  sample: boolean;
  fields: FormField[];
  selected: string | undefined;
  locked: boolean;
  onPage: (page: number) => void;
  onSelect: (field: FormField) => void;
  onAdd: (mark: FieldMark, name: string) => void;
  children: ReactNode;
  onDrawn: () => void;
};

export function SetupPreview({
  doc,
  page,
  originalPageCount,
  sample,
  fields,
  selected,
  locked,
  onPage,
  onSelect,
  onAdd,
  children,
  onDrawn,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const previewScroll = useRef<HTMLDivElement>(null);
  const candidateOutline = useRef<HTMLSpanElement>(null);
  const label = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLButtonElement>(null);
  const focusCandidateLabel = useRef(false);
  const [picking, setPicking] = useState(false);
  const [candidate, setCandidate] = useState<{ mark: FieldMark; name: string; error: string }>();
  const [renderError, setRenderError] = useState(false);
  const pageCount = doc.pageCount;
  const currentPage = Math.min(page, pageCount);
  const size = pageSize(doc, currentPage);
  const marks = (sample ? [] : fields)
    .filter((field) => field.pageNo === currentPage)
    .flatMap((field) => {
      const mark = doc.getFieldMark(currentPage, field.fieldRef);
      return mark ? [{ field, mark }] : [];
    });
  const shownCandidate = candidate?.mark.pageNo === currentPage && !sample ? candidate : undefined;

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      const surface = canvas.current;
      if (!surface) return;
      try {
        const size = doc.getPageSize(currentPage);
        surface.width = Math.ceil(size.width);
        surface.height = Math.ceil(size.height);
        doc.renderPageToCanvas(currentPage, surface);
        setRenderError(false);
        onDrawn();
      } catch {
        setRenderError(true);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [doc, currentPage, onDrawn]);

  const candidateMark = shownCandidate?.mark;
  useLayoutEffect(() => {
    if (!candidateMark) return;
    if (focusCandidateLabel.current) {
      focusCandidateLabel.current = false;
      label.current?.focus();
    }
    const preview = previewScroll.current;
    const outline = candidateOutline.current?.getBoundingClientRect();
    if (!preview || !outline) return;
    const visible = preview.getBoundingClientRect();
    // 이름 입력 영역이 생겨 미리보기가 줄어들어도 선택한 자리를 그 안에 보입니다.
    if (outline.top < visible.top || outline.bottom > visible.bottom) {
      preview.scrollTop += (outline.top + outline.bottom - visible.top - visible.bottom) / 2;
    }
  }, [candidateMark]);

  function choose(event: MouseEvent<HTMLCanvasElement>) {
    if (locked || sample || renderError) return;
    if (!size) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const mark = doc.hitTest(
      currentPage,
      ((event.clientX - bounds.left) * size.width) / bounds.width,
      ((event.clientY - bounds.top) * size.height) / bounds.height,
    );
    if (!mark) return;
    const existing = existingField(mark);
    if (existing) {
      setCandidate(undefined);
      setPicking(false);
      onSelect(existing);
    } else {
      focusCandidateLabel.current = true;
      setCandidate({ mark, name: '', error: '' });
    }
  }

  function existingField(mark: FieldMark) {
    const { sectionIndex, paragraphIndex, cells } = parseFieldRef(mark.fieldRef);
    const paragraphRef = formatFieldRef({ sectionIndex, paragraphIndex, cells });
    return (
      fields.find((field) => field.fieldRef === paragraphRef) ??
      fields.find((field) => field.fieldRef === mark.fieldRef) ??
      marks.find((entry) => entry.mark.fieldRef === mark.fieldRef)?.field
    );
  }

  function adjacentMark(mark: FieldMark, step: -1 | 1) {
    const { charOffset, ...paragraph } = parseFieldRef(mark.fieldRef);
    if (charOffset === undefined) return null;
    const next = charOffset + step;
    if (next < 0 || next > 999_999) return null;
    const fieldRef = formatFieldRef({ ...paragraph, charOffset: next });
    const nextMark = doc.getFieldMark(currentPage, fieldRef);
    return nextMark?.fieldRef === fieldRef ? nextMark : null;
  }

  const existingCandidate = candidateMark && existingField(candidateMark);
  const candidateOffset = candidateMark && parseFieldRef(candidateMark.fieldRef).charOffset;
  const earlier = candidateMark && adjacentMark(candidateMark, -1);
  const later = candidateMark && adjacentMark(candidateMark, 1);

  function move(next: number) {
    setCandidate(undefined);
    onPage(next);
  }

  function position(mark: FieldMark) {
    if (!size) return undefined;
    const { width, height } = size;
    return {
      left: (mark.x / width) * 100 + '%',
      top: (mark.y / height) * 100 + '%',
      width: (mark.width / width) * 100 + '%',
      height: (mark.height / height) * 100 + '%',
    };
  }

  return (
    <section className="setup-preview" aria-labelledby="setup-preview-title">
      <header className="setup-preview-head">
        <h2 id="setup-preview-title">{sample ? '가상값 미리보기' : '칸 위치 미리보기'}</h2>
        <Button
          size="sm"
          variant="ghost"
          disabled={currentPage === 1}
          onClick={() => move(currentPage - 1)}
        >
          ‹ 이전 쪽
        </Button>
        <span className="t-num">
          {currentPage} / {pageCount}쪽
        </span>
        <Button
          size="sm"
          variant="ghost"
          disabled={currentPage === pageCount}
          onClick={() => move(currentPage + 1)}
        >
          다음 쪽 ›
        </Button>
      </header>
      {children}
      {sample && pageCount !== originalPageCount && (
        <div className="setup-pick field-help">
          원본 {originalPageCount}쪽 · 가상값 미리보기 {pageCount}쪽
        </div>
      )}
      <div
        ref={previewScroll}
        className="setup-preview-scroll"
        role="region"
        aria-label="문서 그림 스크롤"
        tabIndex={0}
      >
        {renderError && <Notice tone="error">{text.pageFailed}</Notice>}
        <div
          className={'setup-paper' + (picking && !sample ? ' is-picking' : '')}
          hidden={renderError}
          style={size && { maxWidth: size.width }}
        >
          <canvas
            ref={canvas}
            role="img"
            aria-label={(sample ? '가상값' : '양식') + ' 쪽 미리보기 ' + currentPage + '쪽'}
            onClick={choose}
          />
          {marks.map(({ field, mark }) => (
            <button
              type="button"
              key={field.fieldRef}
              className={'setup-mark' + (selected === field.fieldRef ? ' is-selected' : '')}
              style={position(mark)}
              aria-label={field.label + ' 칸 설정으로 이동'}
              onClick={() => onSelect(field)}
            />
          ))}
          {shownCandidate && (
            <span
              ref={candidateOutline}
              className="setup-mark is-selected"
              style={position(shownCandidate.mark)}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      {!sample && (
        <div className="setup-pick">
          {shownCandidate ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (locked || existingCandidate) return;
                const error = fieldNameError(shownCandidate.name);
                if (error) {
                  setCandidate({ ...shownCandidate, error });
                  label.current?.focus();
                  return;
                }
                onAdd(shownCandidate.mark, shownCandidate.name.trim());
                setCandidate(undefined);
                setPicking(false);
              }}
            >
              <div className="btn-row">
                <strong>고른 칸: {currentPage}쪽</strong>
                {candidateOffset !== undefined && (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={locked}
                      blocked={!locked && !earlier}
                      aria-describedby={!locked && !earlier ? 'setup-pick-position' : undefined}
                      onClick={() => earlier && setCandidate({ ...shownCandidate, mark: earlier })}
                    >
                      한 글자 앞으로
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={locked}
                      blocked={!locked && !later}
                      aria-describedby={!locked && !later ? 'setup-pick-position' : undefined}
                      onClick={() => later && setCandidate({ ...shownCandidate, mark: later })}
                    >
                      한 글자 뒤로
                    </Button>
                    <span id="setup-pick-position" className="sr-only" aria-live="polite">
                      {candidateOffset === 0 ? '문단 시작' : candidateOffset + '번째 글자 뒤'}
                      {!later && ' · 문단 끝'}
                    </span>
                  </>
                )}
              </div>
              <label className="setup-control">
                <span>칸 이름</span>
                <input
                  ref={label}
                  className="input"
                  value={shownCandidate.name}
                  readOnly={locked}
                  aria-invalid={shownCandidate.error ? true : undefined}
                  aria-describedby={
                    shownCandidate.error ? 'setup-pick-help setup-pick-error' : 'setup-pick-help'
                  }
                  onChange={(event) =>
                    setCandidate({ ...shownCandidate, name: event.currentTarget.value, error: '' })
                  }
                />
              </label>
              <span id="setup-pick-help" className="field-help">
                관리자 화면에 보일 이름입니다. 1~50자. 예: 신청인 성명 칸
              </span>
              {shownCandidate.error && (
                <span id="setup-pick-error" className="field-error">
                  {shownCandidate.error}
                </span>
              )}
              {existingCandidate && (
                <span id="setup-pick-duplicate" className="field-help" role="status">
                  이미 설정한 칸입니다: {existingCandidate.label}
                </span>
              )}
              <div className="btn-row">
                <Button
                  size="sm"
                  onClick={() => {
                    setCandidate(undefined);
                    setPicking(false);
                    requestAnimationFrame(() => pick.current?.focus());
                  }}
                >
                  취소
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={locked}
                  blocked={!locked && Boolean(existingCandidate)}
                  aria-describedby={existingCandidate ? 'setup-pick-duplicate' : undefined}
                >
                  이 칸 더하기
                </Button>
              </div>
            </form>
          ) : (
            <>
              <Button
                ref={pick}
                size="sm"
                disabled={locked || renderError}
                aria-pressed={picking}
                onClick={() => setPicking(!picking)}
              >
                쪽에서 칸 고르기
              </Button>
              <span className="field-help">값을 넣을 자리나 체크 표기를 쪽에서 누르세요.</span>
            </>
          )}
        </div>
      )}
    </section>
  );
}
