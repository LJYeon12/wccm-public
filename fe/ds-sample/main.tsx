// React 부품 견본(ROOT8.1.3 D3, FR-TE-02). docs/design/system/index.html의 같은 절(id)을 같은 순서와 상태로 그립니다.
// 캡처 비교 전용이며 앱 번들에 들어가지 않습니다. ?dialog=delete|unsaved|pending 이면 확인 창을 연 화면을 그리고,
// ?toast=1 이면 짧은 알림을 띄웁니다.
// 마우스 올림, 누름, 포커스는 디자인 시스템 견본처럼 data-state로 고정해 보입니다.
import { StrictMode, useEffect, useRef, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import '../src/styles/global.css';
import './sample.css';
import { Button } from '../src/components/Button';
import { Dialog } from '../src/components/Dialog';
import { DisabledReason } from '../src/components/DisabledReason';
import { Notice } from '../src/components/Notice';
import { Page, PageHeader } from '../src/components/Page';
import { ProgressText } from '../src/components/ProgressText';
import { PasswordInput, TextInput } from '../src/components/TextInput';
import { ToastProvider, useToast } from '../src/components/Toast';
import { TopNav, type TopNavItem } from '../src/components/TopNav';
import { UnsavedDialog } from '../src/components/UnsavedDialog';

const navItems: TopNavItem[] = [
  { to: '/me', label: '마이페이지' },
  { to: '/patients', label: '환자 찾기' },
  { to: '/cases', label: '사건 검색' },
  { to: '/admin/accounts', label: '관리자', adminOnly: true },
];

const noop = () => undefined;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="s-sec" id={id}>
      <header>
        <h2>{title}</h2>
      </header>
      {children}
    </section>
  );
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'quiet' | 'danger';
const rows: { label: string; variant: Variant; text: string; busy?: string; sm?: boolean }[] = [
  { label: '주요', variant: 'primary', text: '저장', busy: '저장 중…' },
  { label: '보조', variant: 'secondary', text: '취소', busy: '불러오는 중…' },
  { label: '글자', variant: 'ghost', text: '조건 초기화' },
  { label: '조용한 글자', variant: 'quiet', text: '열기', sm: true },
  { label: '위험', variant: 'danger', text: '삭제', busy: '삭제 중…' },
  { label: '작은 버튼', variant: 'secondary', text: '다시 불러오기', busy: '확인 중…', sm: true },
];

function Buttons() {
  return (
    <Section id="buttons" title="버튼">
      <div className="s-matrix" style={{ ['--cols' as string]: 6 }}>
        <span className="s-h" />
        {['기본', '마우스 올림', '누름', '키보드 포커스', '비활성', '처리 중'].map((h) => (
          <span key={h} className="s-h">
            {h}
          </span>
        ))}
        {rows.map((r) => {
          const size = r.sm ? 'sm' : 'md';
          return (
            <div key={r.label} className="s-row">
              <span className="s-rh">{r.label}</span>
              <span>
                <Button variant={r.variant} size={size}>
                  {r.text}
                </Button>
              </span>
              {(['hover', 'active', 'focus'] as const).map((state) => (
                <span key={state}>
                  <Button variant={r.variant} size={size} data-state={state}>
                    {r.text}
                  </Button>
                </span>
              ))}
              <span>
                <Button variant={r.variant} size={size} disabled>
                  {r.text}
                </Button>
              </span>
              <span>
                {r.busy ? (
                  <Button variant={r.variant} size={size} busy busyLabel={r.busy}>
                    {r.text}
                  </Button>
                ) : (
                  <span className="s-cap">해당 없음</span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      <h3>권한이 없어 막힌 행동: 비활성과 이유</h3>
      <DisabledReason reason="현재 담당자와 관리자만 할 수 있습니다.">
        {(blocked) => (
          <>
            <Button {...blocked}>사건 완료</Button>
            <Button {...blocked}>담당 변경</Button>
          </>
        )}
      </DisabledReason>
    </Section>
  );
}

function Inputs() {
  return (
    <Section id="inputs" title="입력 칸">
      <div className="s-matrix" style={{ ['--cols' as string]: 6 }}>
        <span className="s-h" />
        {['기본', '마우스 올림', '포커스', '오류', '비활성', '읽기 전용'].map((h) => (
          <span key={h} className="s-h">
            {h}
          </span>
        ))}
        <div className="s-row">
          <span className="s-rh">한 줄 입력</span>
          <span>
            <TextInput label="환자 이름" required requiredMark defaultValue="홍길동" />
          </span>
          <span>
            <TextInput
              label="환자 이름"
              required
              requiredMark
              defaultValue="홍길동"
              data-state="hover"
            />
          </span>
          <span>
            <TextInput
              label="환자 이름"
              required
              requiredMark
              defaultValue="홍길동"
              data-state="focus"
            />
          </span>
          <span>
            <TextInput
              label="환자 이름"
              required
              requiredMark
              defaultValue=""
              error="환자 이름을 입력하세요."
            />
          </span>
          <span>
            <TextInput label="환자 이름" defaultValue="홍길동" disabled />
          </span>
          <span>
            <TextInput label="환자 이름" defaultValue="홍길동" readOnly />
          </span>
        </div>
      </div>
      <h3>도움말, 글자 수, 비밀번호</h3>
      <div className="form-grid s-narrow">
        <TextInput
          label="주민번호"
          required
          requiredMark
          defaultValue="800101-1234567"
          help="- 없이 13자리를 입력해도 됩니다."
        />
        <TextInput
          label="사업장 이름"
          defaultValue="한빛건설"
          help="공통 입력 항목에 들어갑니다."
          count="4/50자"
        />
        <PasswordInput
          label="새 비밀번호"
          defaultValue="12345678"
          error="숫자 8자리 이상으로 입력하세요."
        />
      </div>
    </Section>
  );
}

function Nav() {
  return (
    <Section id="nav" title="상단 메뉴">
      <div className="s-frame">
        <TopNav items={navItems} isAdmin userName="김민수" roleLabel="직원" onLogout={noop} />
      </div>
      <div className="s-frame">
        <TopNav
          items={navItems}
          isAdmin={false}
          userName="박지현"
          roleLabel="직원"
          onLogout={noop}
        />
      </div>
    </Section>
  );
}

function ShowToast() {
  const toast = useToast();
  useEffect(() => toast.show('저장했습니다.'), [toast]);
  return null;
}

function Notices() {
  return (
    <Section id="notices" title="안내">
      <h3>영역 위 고정 안내</h3>
      <div className="s-col">
        <Notice
          tone="error"
          title="저장하지 못했습니다. 입력 내용은 유지되어 있습니다."
          actions={<Button size="sm">다시 저장</Button>}
        >
          <span className="t-caption t-muted">
            권한이 바뀌어 저장할 수 없습니다. 문의 번호 E-1032
          </span>
        </Notice>
        <Notice
          tone="warning"
          title="다른 직원이 먼저 저장했습니다."
          actions={<Button size="sm">최신 내용과 비교</Button>}
        >
          최신 내용과 비교해 필요한 부분을 옮기세요.
        </Notice>
        <Notice tone="info">이 사건에 저장된 지난 공통 입력값이 없습니다.</Notice>
        <Notice
          tone="success"
          title="3건 중 2건을 만들었습니다."
          actions={<Button size="sm">실패한 문서 다시 만들기</Button>}
        >
          실패한 1건만 다시 시도할 수 있습니다.
        </Notice>
        <Notice tone="neutral">
          완료된 사건은 진행정보를 수정할 수 없습니다. 수정하려면 사건을 재개하세요.
        </Notice>
      </div>
      <h3>진행 상태 글</h3>
      <div className="s-col">
        <ProgressText>미리보기를 불러오는 중입니다.</ProgressText>
        <ProgressText>저장 결과를 확인 중입니다.</ProgressText>
      </div>
      {/* 짧은 알림은 화면 위에 떠서 다른 절의 캡처를 가리므로 ?toast=1일 때만 띄웁니다. */}
      {new URLSearchParams(window.location.search).has('toast') && <ShowToast />}
    </Section>
  );
}

function PageExample() {
  return (
    <Section id="example" title="화면 틀">
      <div className="s-frame">
        <TopNav
          items={navItems}
          isAdmin={false}
          userName="김민수"
          roleLabel="직원"
          onLogout={noop}
        />
        <Page>
          <PageHeader title="환자 찾기" actions={<Button>환자 등록</Button>} />
        </Page>
      </div>
    </Section>
  );
}

function DeleteDialog() {
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      title="사건 삭제"
      onCancel={noop}
      initialFocusRef={cancelRef}
      actions={
        <>
          <Button ref={cancelRef}>취소</Button>
          <Button variant="danger">삭제</Button>
        </>
      }
    >
      <p>
        <b>홍길동 / 요양급여 청구</b> 사건의 문서, 재해일지, 진행정보도 함께 삭제됩니다.
      </p>
      <p>삭제하면 복구할 수 없습니다.</p>
    </Dialog>
  );
}

function DialogScreen({ kind }: { kind: string }) {
  return (
    <>
      <TopNav items={navItems} isAdmin={false} userName="박지현" roleLabel="직원" onLogout={noop} />
      <Page>
        <PageHeader title="사건 상세" />
      </Page>
      {kind === 'delete' && <DeleteDialog />}
      {kind === 'unsaved' && (
        <UnsavedDialog
          kind="unsaved"
          kicker="사건 상세"
          message="진행정보에 저장하지 않은 수정이 있습니다. 나가기 전에 저장할까요?"
          onSaveAndLeave={noop}
          onLeave={noop}
          onCancel={noop}
        />
      )}
      {kind === 'pending' && (
        <UnsavedDialog
          kind="pending"
          action="등록"
          phase="unknown"
          kicker="환자 등록"
          onCheck={noop}
          onLeave={noop}
          onCancel={noop}
        />
      )}
    </>
  );
}

function Sample() {
  const dialog = new URLSearchParams(window.location.search).get('dialog');
  if (dialog) return <DialogScreen kind={dialog} />;
  return (
    <main className="s-wrap">
      <h1 className="t-page-title">디자인 시스템 부품 견본</h1>
      <Buttons />
      <Inputs />
      <Nav />
      <Notices />
      <PageExample />
    </main>
  );
}

// 메뉴 링크(NavLink)가 지금 화면을 알 수 있게 메모리 라우터에 "환자 찾기" 주소를 둡니다.
const router = createMemoryRouter([{ path: '*', element: <Sample /> }], {
  initialEntries: ['/patients'],
});

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </StrictMode>,
  );
}
