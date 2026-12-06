// 운영 빌드에 포함되지 않는 통합 견본(FR-TE-02, 17). 실제 환자 자료를 쓰지 않습니다.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App, createQueryClient, routesWithMe } from '../src/app/App';
import { AppRuntime } from '../src/app/runtime';
import { useAppRuntime, useSaveUnit } from '../src/app/AppContext';
import { ApiError, ConnectionError, record } from '../src/api/client';
import { Button } from '../src/components/Button';
import { Notice } from '../src/components/Notice';
import { PageHeader } from '../src/components/Page';
import { TextInput } from '../src/components/TextInput';
import '../src/styles/global.css';

function Sample() {
  const runtime = useAppRuntime();
  const [mode, setMode] = useState('success');
  const flow = useSaveUnit(
    { id: 'sample', action: '저장', scope: 'business' },
    {
      initial: { value: { name: '견본' }, version: 1 },
      normalize: (value) => ({ name: value.name.trim() }),
      validate: (value) => (value.name.trim() ? {} : { name: '이름을 입력하세요.' }),
      send: () =>
        mode === 'connection'
          ? Promise.reject(new ConnectionError())
          : mode === 'conflict'
            ? Promise.reject(new ApiError(409, 'VERSION_CONFLICT'))
            : Promise.resolve({ version: 2 }),
      accept: (raw, sent) => {
        const version = record(raw)['version'];
        if (typeof version !== 'number') throw new TypeError('저장 확인 정보가 없습니다.');
        return { value: sent, version };
      },
      check: () => Promise.reject(new ConnectionError()),
      readLatest: () => Promise.resolve({ value: { name: '최신 견본' }, version: 3 }),
      invalidate: () => {
        void runtime.queryClient.invalidateQueries({ queryKey: ['sample'] });
      },
    },
  );
  const noticeRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (flow.focus === 'first-error') inputRef.current?.focus();
    else if (flow.focus) noticeRef.current?.focus();
  }, [flow.focus, flow.focusKey]);
  return (
    <>
      <PageHeader title="저장 흐름 견본" />
      <TextInput
        ref={inputRef}
        label="견본 이름"
        error={flow.fields['name']}
        value={flow.input?.name ?? ''}
        readOnly={flow.state.kind === 'saving' || flow.state.kind === 'readonly'}
        onChange={(event) => flow.change({ name: event.target.value }, 'name')}
      />
      <p>{flow.dirty ? '저장하지 않은 수정이 있습니다.' : '저장하지 않은 수정이 없습니다.'}</p>
      <div className="btn-row">
        <Button
          variant="primary"
          disabled={!flow.canSave && flow.state.kind !== 'saving'}
          busy={flow.state.kind === 'saving'}
          busyLabel="저장하는 중…"
          onClick={() => {
            void flow.save();
          }}
        >
          저장
        </Button>
      </div>
      {flow.state.kind === 'checking' && flow.notice && (
        <Notice tone={flow.notice.tone}>{flow.notice.message}</Notice>
      )}
      {flow.state.kind === 'unknown' && flow.notice && (
        <Notice
          tone={flow.notice.tone}
          ref={noticeRef}
          title={flow.notice.message}
          actions={
            <Button
              onClick={() => {
                void flow.checkNow();
              }}
            >
              다시 확인
            </Button>
          }
        >
          문의 번호: {flow.inquiryId}
        </Notice>
      )}
      {flow.state.kind === 'conflict' && flow.notice && (
        <Notice
          tone={flow.notice.tone}
          ref={noticeRef}
          title={flow.notice.message}
          actions={
            <Button onClick={flow.loadLatest} disabled={!flow.latest}>
              최신 내용 불러오기
            </Button>
          }
        >
          내 입력: {flow.input?.name}, 최신 값: {flow.latest?.value.name ?? '불러오는 중'}
        </Notice>
      )}
      <label>
        시험 응답{' '}
        <select value={mode} onChange={(event) => setMode(event.target.value)}>
          <option value="success">성공</option>
          <option value="connection">연결 끊김</option>
          <option value="conflict">충돌</option>
        </select>
      </label>
      <div className="btn-row">
        <Button
          onClick={() => runtime.handleGlobalError(new ApiError(503, 'RECOVERY_IN_PROGRESS'))}
        >
          점검 응답
        </Button>
        <Button
          onClick={() =>
            runtime.handleGlobalError(
              new ApiError(426, 'APP_UPDATE_REQUIRED', '', { minVersion: '2.0.0' }),
            )
          }
        >
          업데이트 응답
        </Button>
      </div>
    </>
  );
}
const runtime = new AppRuntime(createQueryClient());
runtime.setAccount({ name: '시험 직원', role: 'admin' }, () =>
  runtime.handleGlobalError(new ApiError(401, 'SESSION_ENDED', '', { reason: 'logout' })),
);
createRoot(document.getElementById('root')!).render(
  <App initialPath="/me" runtime={runtime} routes={routesWithMe(<Sample />)} />,
);
