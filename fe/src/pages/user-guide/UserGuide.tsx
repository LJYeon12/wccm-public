import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useAppSnapshot } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { GuideCaptures } from '../../features/onboarding/GuideCaptures';
import { OnboardingIntro } from '../../features/onboarding/OnboardingIntro';
import {
  adminTasks,
  adminTopic,
  commonTasks,
  commonTopics,
  guideTopics,
  type GuideTopic,
} from './guideContent';
import './user-guide.css';

// S-11은 마이페이지의 하위 화면입니다. 같은 /me 주소에서 읽던 항목을 이동 상태로 전달합니다.
export function UserGuide({ topic }: { topic: GuideTopic }) {
  const { account } = useAppSnapshot();
  const isAdmin = account?.role === 'admin';
  const current = topic === 'admin' && !isAdmin ? 'patient' : topic;
  const [replay, setReplay] = useState(false);
  const guideTitle = useRef<HTMLHeadingElement>(null);
  const replayButton = useRef<HTMLButtonElement>(null);
  const restoreReplayFocus = useRef(false);
  const taskTitlePrefix = useId();

  function finishReplay() {
    restoreReplayFocus.current = true;
    setReplay(false);
  }

  useLayoutEffect(() => {
    if (replay) return;
    if (restoreReplayFocus.current) {
      restoreReplayFocus.current = false;
      replayButton.current?.focus({ preventScroll: true });
    } else {
      guideTitle.current?.focus({ preventScroll: true });
    }
  }, [replay]);

  useEffect(() => {
    if (!replay) return;
    const returnToGuide = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        finishReplay();
      }
    };
    document.addEventListener('keydown', returnToGuide);
    return () => document.removeEventListener('keydown', returnToGuide);
  }, [replay]);

  if (replay) return <OnboardingIntro replay onFinish={finishReplay} />;

  const task = current === 'admin' ? undefined : commonTasks[current];
  return (
    <div className="onboard-main">
      <header className="onboard-band">
        <div className="onboard-frame">
          <Link className="link return-link" to="/me">
            마이페이지
          </Link>
          <div className="guide-header">
            <h1 ref={guideTitle} tabIndex={-1} data-page-title="">
              사용 가이드
            </h1>
            <Button ref={replayButton} variant="primary" onClick={() => setReplay(true)}>
              기능 소개 다시 보기
            </Button>
          </div>
        </div>
      </header>
      <div className="onboard-frame onboard-content">
        <div className="guide-layout">
          <nav className="guide-topics" aria-labelledby="guide-topics-title">
            <h2 id="guide-topics-title">업무별 따라하기</h2>
            <ul>
              {(isAdmin ? guideTopics : commonTopics).map(({ id, title }) => (
                <li key={id}>
                  <Link
                    to="/me"
                    replace
                    state={{ guideTopic: id }}
                    aria-current={current === id ? 'page' : undefined}
                  >
                    {title}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="guide-content">
            <section className="guide-section" aria-labelledby="guide-topic-title">
              <h2 id="guide-topic-title">{task?.title ?? adminTopic.title}</h2>
              {task ? (
                <>
                  {task.steps}
                  <div className="guide-images">
                    <GuideCaptures images={task.captures} />
                  </div>
                </>
              ) : (
                adminTasks.map(({ title, steps, captures }, index) => {
                  const titleId = `${taskTitlePrefix}-${index}`;
                  return (
                    <section key={title} className="guide-task" aria-labelledby={titleId}>
                      <h3 id={titleId}>{title}</h3>
                      {steps}
                      <GuideCaptures images={captures} />
                    </section>
                  );
                })
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
