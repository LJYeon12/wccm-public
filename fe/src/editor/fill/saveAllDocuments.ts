import type { SaveOutcome, SaveState } from '../../api/useSaveFlow';

type DocumentResult = 'saved' | 'unchanged' | 'failed' | 'unknown' | 'skipped';

export interface SaveAllDocument {
  id: string;
  caseId: string;
  state: () => SaveState['kind'];
  saved: () => boolean;
  validate: () => boolean;
  save: () => Promise<SaveOutcome>;
}

const resultFor = {
  saved: 'saved',
  unchanged: 'unchanged',
  failed: 'failed',
  pending: 'unknown',
  ignored: 'skipped',
} satisfies Record<SaveOutcome, DocumentResult>;

export function canSaveDocument(document: SaveAllDocument): boolean {
  switch (document.state()) {
    case 'clean':
      return !document.saved();
    case 'dirty':
    case 'failed':
    case 'invalid':
    case 'loaded':
      return true;
    default:
      return false;
  }
}

type DocumentOutcome = { id: string; result: DocumentResult };

export function summarizeSaveResults(documents: readonly DocumentOutcome[]) {
  const totals: Record<DocumentResult, number> = {
    saved: 0,
    unchanged: 0,
    failed: 0,
    unknown: 0,
    skipped: 0,
  };
  for (const { result } of documents) totals[result]++;
  return { totals, documents };
}

/** S-45 전체 저장 순서와 집계. 요청 번호와 결과 확인은 각 문서의 저장 흐름에서 관리합니다. */
export async function saveAllDocuments(
  caseId: string,
  candidates: readonly SaveAllDocument[],
  signal?: AbortSignal,
) {
  const documents: DocumentOutcome[] = [];
  for (const document of candidates) {
    if (document.caseId !== caseId) continue;
    let result: DocumentResult = 'skipped';
    let awaitingSave = false;
    try {
      if (!signal?.aborted && canSaveDocument(document) && document.validate()) {
        const response = document.save();
        awaitingSave = true;
        result = resultFor[await response];
      }
    } catch {
      // 동기 검사·호출 예외는 실패입니다. 저장 Promise가 거절되면 전송 여부를 알 수 없어 결과 모름으로 셉니다.
      result = awaitingSave ? 'unknown' : 'failed';
    }
    documents.push({ id: document.id, result });
  }
  return summarizeSaveResults(documents);
}
