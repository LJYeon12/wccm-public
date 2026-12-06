// 진행정보 10개 구간의 순서(사람과 사건 데이터 9절). "진행 n/10 · 다음: <구간>" 계산 순서와 같습니다(FS-02-06).
export const STAGE_CODES = [
  'planned_documents',
  'planned_opinion',
  'planned_other',
  'claimed_special_exam',
  'claimed_committee',
  'claimed_other',
  'approved_medical_fee',
  'approved_leave',
  'approved_disability',
  'approved_other',
] as const;

export type StageCode = (typeof STAGE_CODES)[number];

/** 기타 내용을 받는 세 구간(사람과 사건 데이터 9절). 나머지 구간의 note는 응답에서 null입니다. */
export const NOTE_STAGES: ReadonlySet<string> = new Set([
  'planned_other',
  'claimed_other',
  'approved_other',
]);

/** 진행 요약(API 03 2절). 저장하지 않고 구간 행에서 계산합니다. 앞 구간이 미완료여도 뒤 구간 체크를 셉니다. */
export function progressSummary(stages: readonly { stageCode: string; isDone: boolean }[]): {
  doneCount: number;
  nextStage: StageCode | null;
} {
  const done = new Set(stages.filter((s) => s.isDone).map((s) => s.stageCode));
  return {
    doneCount: STAGE_CODES.filter((code) => done.has(code)).length,
    nextStage: STAGE_CODES.find((code) => !done.has(code)) ?? null,
  };
}
