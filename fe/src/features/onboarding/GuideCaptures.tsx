const captions = {
  s32: '사건 진행정보',
  s45: '저장한 문서와 출력',
  s50: '직원 계정',
  s53: '공용 폼 가상값 미리보기',
  s22: '빈 환자 등록 화면',
  s31: '빈 사건 등록 화면',
  s41: '양식 묶음 선택',
  s42: '새 문서의 값 확인·입력',
  s51: '공통 입력 항목',
  s52: '양식 목록·등록',
} as const;

export type Capture = keyof typeof captions;

export function GuideCaptures({ images }: { images: readonly Capture[] }) {
  return images.map((image) => (
    <figure key={image}>
      <img src={`/onboarding-captures/${image}.png`} alt="" decoding="async" />
      <figcaption>{captions[image]}</figcaption>
    </figure>
  ));
}
