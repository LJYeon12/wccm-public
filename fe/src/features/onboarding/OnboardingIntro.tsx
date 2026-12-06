import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { GuideCaptures } from './GuideCaptures';
import './onboarding.css';

// S-05, FS-09-10과 FS-03-07. 첫 실행과 다시 보기가 같은 단계와 문구를 씁니다.
const stages = [
  {
    progress: '환자·사건',
    title: '환자와 사건 관리',
    description:
      '환자를 찾아 등록하고, 환자별로 사건을 관리할 수 있습니다. 사건 상세에서 진행정보와 재해일지를 확인하세요.',
    captures: ['s32'],
  },
  {
    progress: '문서·출력',
    title: '문서 자동 작성과 출력',
    description:
      '양식 묶음을 고르고 값을 확인하면 문서를 채울 수 있습니다. 저장한 문서는 HWP나 PDF로 내려받거나 인쇄할 수 있습니다.',
    captures: ['s45'],
  },
  {
    progress: '관리자 기능',
    title: '관리자 기능',
    description:
      '관리자는 직원 계정과 공통 입력 항목을 관리할 수 있습니다. 양식 목록에서 사용할 양식을 확인하고 새 양식을 등록할 수 있습니다. 공용 폼 설정에서 양식의 칸을 고르고 값을 연결한 뒤, 가상값으로 문서를 대조하고 직원에게 적용할 수 있습니다.',
    captures: ['s50', 's53'],
  },
] as const;

export function OnboardingIntro({
  replay = false,
  onFinish,
}: {
  replay?: boolean;
  onFinish: () => void;
}) {
  const [step, setStep] = useState(0);
  const stage = stages[step]!;
  const final = step === stages.length - 1;
  const title = useRef<HTMLHeadingElement>(null);
  const sectionId = useId();
  const positionId = useId();

  useLayoutEffect(() => {
    title.current?.focus();
  }, [step]);

  return (
    <div className="onboard-main">
      <header className="onboard-band">
        <div className="onboard-frame intro-header">
          <h1 data-page-title="" tabIndex={-1}>
            기능 소개
          </h1>
          <p id={positionId}>
            {step + 1} / {stages.length}단계
          </p>
        </div>
      </header>
      <div className="onboard-frame onboard-content">
        <ol className="intro-progress" aria-label="기능 소개 단계">
          {stages.map((item, index) => (
            <li key={item.title} aria-current={index === step ? 'step' : undefined}>
              {item.progress}
            </li>
          ))}
        </ol>
        <section
          className={final ? 'intro-stage intro-stage-admin' : 'intro-stage'}
          aria-labelledby={sectionId}
        >
          <div className="stage-copy">
            <h2 ref={title} id={sectionId} tabIndex={-1} aria-describedby={positionId}>
              {stage.title}
            </h2>
            <p>{stage.description}</p>
          </div>
          <div className="stage-images">
            <GuideCaptures images={stage.captures} />
          </div>
        </section>
        <footer className="intro-actions" aria-label="단계 이동">
          <Button variant="ghost" onClick={onFinish}>
            건너뛰기
          </Button>
          <div>
            {step > 0 && <Button onClick={() => setStep((current) => current - 1)}>이전</Button>}
            <Button
              variant="primary"
              onClick={final ? onFinish : () => setStep((current) => current + 1)}
            >
              {final ? (replay ? '사용 가이드로 돌아가기' : '시작하기') : '다음'}
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
