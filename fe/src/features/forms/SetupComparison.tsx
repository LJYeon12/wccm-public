import type { FormChecks, FormSettings } from '../../api/formSetup';
import { formSetupMessages as text } from '../../api/messages';
import { Button } from '../../components/Button';
import type { SetupCheckKind, SetupOutputKind } from './setupChecks';
import type { SampleLength } from './setupFieldValues';

const actions = {
  preview: '가상값으로 미리보기',
  hwp: '가상값 HWP 내려받기',
  pdf: '가상값 PDF 내려받기',
};

type Props = {
  expanded: boolean;
  toggleExpanded: () => void;
  length: SampleLength;
  onLength: (length: SampleLength) => void;
  showSample: boolean;
  onPreview: () => void;
  onOutput: (kind: SetupOutputKind) => void;
  onRecord: () => void;
  canRecord: boolean;
  ready: boolean;
  reason: string;
  persisted: FormChecks;
  seen: ReadonlySet<SetupCheckKind>;
  busy: SetupOutputKind | undefined;
  recording: boolean;
  checking: boolean;
  fileFormat: FormSettings['form']['fileFormat'];
};

export function SetupComparison({
  expanded,
  toggleExpanded,
  length,
  onLength,
  showSample,
  onPreview,
  onOutput,
  onRecord,
  canRecord,
  ready,
  reason,
  persisted,
  seen,
  busy,
  recording,
  checking,
  fileFormat,
}: Props) {
  const previewStatus = persisted.preview
    ? '대조 마침'
    : seen.has('preview')
      ? '열어 봄'
      : '확인 전';
  const note =
    reason ||
    (canRecord
      ? '결과를 확인했다면 대조를 마쳤다고 표시하세요.'
      : persisted.preview
        ? '대조 마침'
        : text.previewCheckHint);

  function action(kind: SetupCheckKind) {
    return (
      <li>
        <Button
          size="sm"
          disabled={
            !(kind === 'preview' && showSample) && (!ready || Boolean(busy && busy !== kind))
          }
          busy={busy === kind}
          busyLabel={kind === 'pdf' ? '가상값 PDF를 만드는 중…' : '준비하는 중…'}
          onClick={() => (kind === 'preview' ? onPreview() : onOutput(kind))}
        >
          {kind === 'preview' && showSample
            ? '설정 보기로 돌아가기'
            : kind === 'hwp' && fileFormat === 'hwpx'
              ? '가상값 HWPX 내려받기'
              : actions[kind]}
        </Button>
        <span className="field-help">
          {persisted[kind] ? '대조 완료' : seen.has(kind) ? '열어 봄' : '확인 전'}
        </span>
      </li>
    );
  }

  return (
    <div className="setup-comparison" role="group" aria-labelledby="setup-comparison-title">
      <div className="setup-comparison-head">
        <strong id="setup-comparison-title">가상값 대조</strong>
        <span className="field-help">{reason || previewStatus}</span>
        <div className="setup-comparison-header-actions">
          {!expanded && (
            <Button size="sm" variant="ghost" disabled={!ready && !showSample} onClick={onPreview}>
              {showSample ? '설정 보기로 돌아가기' : actions.preview}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={expanded}
            aria-controls="setup-comparison-body"
            onClick={toggleExpanded}
          >
            {expanded ? '대조 목록 접기' : '대조 목록 펼치기'}
          </Button>
        </div>
      </div>
      <div id="setup-comparison-body" hidden={!expanded} className="setup-comparison-body">
        <div className="setup-sample-length" role="group" aria-label="가상값 길이">
          <span className="field-help">가상값 길이</span>
          <Button
            size="sm"
            aria-pressed={length === 'normal'}
            disabled={!ready || Boolean(busy)}
            onClick={() => onLength('normal')}
          >
            보통 값
          </Button>
          <Button
            size="sm"
            aria-pressed={length === 'long'}
            disabled={!ready || Boolean(busy)}
            onClick={() => onLength('long')}
          >
            긴 값
          </Button>
          <span className="field-help">긴 값으로 바꿔 칸 넘침을 확인하세요.</span>
        </div>
        <div className="setup-comparison-actions">
          <div role="group" aria-labelledby="setup-required-check">
            <strong className="field-help" id="setup-required-check">
              필수
            </strong>
            <ul>{action('preview')}</ul>
          </div>
          <div role="group" aria-labelledby="setup-optional-checks">
            <strong className="field-help" id="setup-optional-checks">
              선택
            </strong>
            <ul>
              {action('pdf')}
              {action('hwp')}
            </ul>
          </div>
        </div>
        <div className="setup-comparison-done">
          <span className="field-help" id="setup-comparison-note">
            {note}
          </span>
          <Button
            size="sm"
            busy={recording}
            busyLabel={checking ? '대조를 마쳤습니다' : '대조 기록을 저장하는 중…'}
            disabled={!recording && (!ready || Boolean(busy) || !canRecord)}
            aria-describedby="setup-comparison-note"
            onClick={onRecord}
          >
            대조를 마쳤습니다
          </Button>
        </div>
      </div>
    </div>
  );
}
