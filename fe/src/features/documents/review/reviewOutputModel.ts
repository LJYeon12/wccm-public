import { record } from '../../../api/client';
import type { DownloadFormat } from '../../../api/documents';
import type { NoticeTone } from '../../../components/Notice';

export type OutputAction = DownloadFormat | 'print';
export type OutputTarget = { id: string; name: string; version: number };
export type OutputNotice = {
  tone: NoticeTone;
  message: string;
  documents?: { label: string; entries: { id: string; text: string }[] };
  retry?: { label: '다시 받기' | '다시 시도'; run: () => void };
};

export const outputMessages = {
  downloadFailed: '내려받지 못했습니다. 원래 문서는 그대로입니다.',
  incomplete: '내려받기를 끝내지 못했습니다. 다시 받으세요.',
  zipConnection: '불러오지 못했습니다.',
  waiting: '처리가 끝날 때까지 기다리세요.',
  processing: '처리하는 중입니다…',
  notSaved: '다운로드와 인쇄는 저장에 성공한 뒤에 할 수 있습니다.',
  changed: '저장한 문서가 바뀌었습니다. 다시 시도하세요.',
  singleFormat: '저장된 문서 한 개를 선택한 형식으로 받습니다.',
  zipFormat: '이번 작업에서 저장된 문서를 선택한 형식으로 바꿔 ZIP 하나로 받습니다.',
  printUnknown:
    '인쇄 요청이 프린터까지 전달됐는지 확인하지 못했습니다. 자동으로 다시 인쇄하지 않습니다. 필요하면 인쇄를 다시 누르세요.',
  printOpened:
    '인쇄 창을 열었습니다. 프린터, 매수, 단면·양면을 확인하세요. 이 프로그램은 프린터로 요청을 보낸 것까지만 알 수 있습니다. 종이가 모두 나왔는지는 프린터에서 확인하세요.',
  printAlreadyOpen: '인쇄 창이 이미 열려 있습니다. 열린 인쇄 창을 닫은 뒤 인쇄를 다시 누르세요.',
  tryLater: '잠시 뒤 다시 시도하세요.',
  downloadLater: '잠시 뒤 다시 받으세요.',
  latestFailed: '최신 내용을 불러오지 못했습니다. 다시 시도하세요.',
  latestLoaded: '다른 직원이 이 문서를 먼저 저장했습니다. 최신 내용을 불러왔습니다.',
  printAgain: '필요하면 인쇄를 다시 누르세요.',
  downloadAgain: '다시 받으세요.',
  partialFailed: '일부 파일을 만들지 못했습니다.',
  partialTitle: '일부 파일을 만들지 못했습니다',
  pdfDownloaded: 'PDF 파일을 내려받았습니다.',
  hwpDownloaded: (name: string) => 'HWP 파일을 내려받았습니다. 파일 이름: ' + name,
  zipDownloaded: (format: DownloadFormat, name: string) =>
    'ZIP 파일을 내려받았습니다(' + (format === 'pdf' ? 'PDF' : 'HWP') + '). 파일 이름: ' + name,
  zipPartial: (count: number) =>
    '성공한 파일만 ZIP으로 내려받았습니다. 실패한 ' + count + '개는 포함되지 않았습니다.',
};

const reasons: Record<string, string> = {
  font: '글꼴을 바꾸지 못했습니다.',
  render: '쪽을 그리지 못했습니다.',
  timeout: '시간 한도를 넘겼습니다.',
};

export function conversionFailure(value: unknown) {
  const failure = record(value);
  const reason = typeof failure['reason'] === 'string' ? reasons[failure['reason']] : undefined;
  const retryable = failure['retryable'] === true;
  const next = retryable ? outputMessages.downloadAgain : '관리자에게 양식 확인을 요청하세요.';
  return {
    message: ['PDF로 바꾸지 못했습니다.', reason, next].filter(Boolean).join(' '),
    retryable,
  };
}

export function outputDocuments(targets: readonly OutputTarget[], ids: readonly unknown[]) {
  const wanted = new Set(ids.flatMap((id) => (typeof id === 'string' ? [id.toLowerCase()] : [])));
  return targets.filter(({ id }) => wanted.has(id.toLowerCase()));
}
