import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useAppRuntime } from '../../app/AppContext';
import { ApiError, record } from '../../api/client';
import { errorMessage, withInquiry } from '../../api/messages';
import {
  staffAccountsApi,
  staffQueryKey,
  type StaffAccount,
  type StaffAction,
} from '../../api/staffAccounts';
import { StaffAccountForm } from '../../features/accounts/StaffAccountForm';
import { Button } from '../../components/Button';
import { DisabledReason } from '../../components/DisabledReason';
import { Notice } from '../../components/Notice';
import { ToastProvider, useToast } from '../../components/Toast';

export function StaffAccountsPage() {
  return (
    <ToastProvider>
      <StaffAccounts />
    </ToastProvider>
  );
}
function StaffAccounts() {
  const runtime = useAppRuntime();
  const toast = useToast();
  const [dialog, setDialog] = useState<{ target: StaffAccount; action: StaffAction } | null>(null);
  const [changed, setChanged] = useState('');
  const changedRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let active = true;
    if (changed)
      queueMicrotask(() => {
        if (active) changedRef.current?.focus();
      });
    return () => {
      active = false;
    };
  }, [changed]);
  const query = useQuery({
    queryKey: staffQueryKey,
    queryFn: ({ signal }) => staffAccountsApi(runtime.api).list(signal),
    retry: false,
  });
  const items = query.data ?? [];
  const [now, setNow] = useState(Date.now);
  // 잠금 만료는 외부 시계와 동기화합니다.
  useEffect(() => {
    const next = (query.data ?? [])
      .map((item) => (item.loginLockedUntil ? Date.parse(item.loginLockedUntil) : 0))
      .filter((time) => time > now)
      .sort((a, b) => a - b)[0];
    if (next === undefined) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(Math.max(1, next - Date.now()), 2147483647),
    );
    return () => clearTimeout(timer);
  }, [query.data, now]);
  const usableAdmins = items.filter(
    (item) =>
      item.role === 'admin' &&
      item.status === 'active' &&
      item.setupStep === null &&
      item.emailVerified,
  ).length;
  function refresh() {
    void runtime.queryClient.invalidateQueries({ queryKey: staffQueryKey });
  }
  function onChanged(error: ApiError) {
    setDialog(null);
    const current = record(error.details['current']);
    const state =
      current['status'] === 'suspended'
        ? '사용 중지'
        : current['status'] === 'active'
          ? '사용 중'
          : '';
    const role = current['role'] === 'admin' ? '관리자' : current['role'] === 'staff' ? '직원' : '';
    setChanged(errorMessage(error.code) + (role || state ? ` 현재 상태: ${role} ${state}.` : ''));
    refresh();
  }
  return (
    <div className="staff-screen">
      <header className="staff-header">
        <span className="page-kicker">관리자</span>
        <h1 ref={titleRef} className="t-card-title" tabIndex={-1} data-page-title>
          직원 계정
        </h1>
        <p className="field-help">로그인 이름과 권한, 사용 상태를 관리합니다.</p>
        <nav className="tabs" aria-label="관리자 메뉴">
          <Link className="tab" to="/admin/accounts" aria-current="page">
            직원 계정
          </Link>
          <Link className="tab" to="/admin/common-items">
            공통 입력 항목
          </Link>
          <Link className="tab" to="/admin/forms">
            양식 목록·등록
          </Link>
        </nav>
      </header>
      {changed && (
        <Notice ref={changedRef} tone="error">
          {changed}
        </Notice>
      )}
      <div className="page page-split">
        <section className="data-table split-main" aria-labelledby="staff-list-title">
          <div className="data-table-bar">
            <h2 className="data-table-title" id="staff-list-title">
              계정 목록{query.data ? ` (${items.length}명)` : ''}
            </h2>
          </div>
          {query.isPending ? (
            <div className="table-state" role="status">
              계정 목록을 불러오는 중입니다…
            </div>
          ) : query.isError ? (
            <div className="table-state">
              <Notice
                tone="error"
                actions={<Button onClick={() => void query.refetch()}>다시 불러오기</Button>}
              >
                {withInquiry(
                  '내용을 불러오지 못했습니다.',
                  query.error instanceof ApiError ? query.error.traceId : '',
                )}
              </Notice>
            </div>
          ) : (
            <>
              {items.length === 0 ? (
                <div className="table-state">등록된 계정이 없습니다.</div>
              ) : (
                <div role="table" aria-label="계정 목록" className="grid-body">
                  <div role="row" className="grid-row grid-head acct-cols">
                    <span role="columnheader">로그인 이름</span>
                    <span role="columnheader">권한</span>
                    <span role="columnheader">상태</span>
                    <span role="columnheader">
                      <span className="sr-only">행동</span>
                    </span>
                  </div>
                  {[...items]
                    .sort((a, b) => a.loginName.localeCompare(b.loginName, 'ko'))
                    .map((item) => {
                      const usable =
                        item.status === 'active' &&
                        item.role === 'admin' &&
                        item.setupStep === null &&
                        item.emailVerified;
                      const last = usable && usableAdmins <= 1;
                      const reason = last
                        ? '마지막 사용 가능한 관리자라 중지하거나 권한을 해제할 수 없습니다.'
                        : item.isSelf
                          ? '내 계정은 내가 중지하거나 권한을 해제할 수 없습니다. 필요하면 다른 관리자에게 요청하세요.'
                          : null;
                      const locked =
                        item.status === 'active' &&
                        item.loginLockedUntil !== null &&
                        Date.parse(item.loginLockedUntil) > now;
                      const status =
                        item.status === 'suspended'
                          ? '사용 중지'
                          : locked
                            ? '로그인 잠김'
                            : item.setupStep === 'change_password'
                              ? '첫 로그인 대기'
                              : item.setupStep === 'verify_email'
                                ? '이메일 인증 대기'
                                : '사용 중';
                      const open = (action: StaffAction) => {
                        setChanged('');
                        setDialog({ target: item, action });
                      };
                      return (
                        <div key={item.id} role="row" className="grid-row acct-cols">
                          <span
                            role="cell"
                            className="cell-strong"
                            tabIndex={-1}
                            id={`staff-name-${item.id}`}
                          >
                            {item.loginName}
                            {item.isSelf && <span className="field-help"> (나)</span>}
                          </span>
                          <span role="cell">{item.role === 'admin' ? '관리자' : '직원'}</span>
                          <span role="cell" className="cell-stack">
                            <span
                              className={`status ${item.status === 'suspended' ? 'status-neutral' : locked || item.setupStep ? 'status-warning' : 'status-done'}`}
                            >
                              {status}
                            </span>
                            {locked && (
                              <span className="field-help">
                                {new Intl.DateTimeFormat('sv-SE', {
                                  timeZone: 'Asia/Seoul',
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                }).format(new Date(item.loginLockedUntil!))}
                                까지 · 비밀번호를 여러 번 틀려 잠김
                              </span>
                            )}
                            {item.status === 'suspended' && (
                              <span className="field-help">로그인할 수 없음</span>
                            )}
                            {!locked && item.status === 'active' && item.setupStep && (
                              <span className="field-help">
                                {item.setupStep === 'verify_email'
                                  ? '계정은 사용 중 · 복구 이메일 첫 인증 전이라 업무에 들어갈 수 없음'
                                  : '계정은 사용 중 · 첫 비밀번호 변경 전이라 업무에 들어갈 수 없음'}
                              </span>
                            )}
                            {item.role === 'admin' && !usable && (
                              <span className="field-help">사용 가능한 관리자 수에 들지 않음</span>
                            )}
                          </span>
                          <span role="cell" className="cell-actions">
                            {locked && (
                              <StaffAccountForm
                                key={`${item.id}-unlock`}
                                target={item}
                                action="unlock-login"
                                refresh={refresh}
                                onDone={toast.show}
                                onChanged={onChanged}
                                onUnlocked={() => {
                                  (
                                    document.getElementById(`staff-name-${item.id}`) ??
                                    titleRef.current
                                  )?.focus();
                                }}
                              />
                            )}
                            <Button variant="ghost" size="sm" onClick={() => open('name')}>
                              이름 변경
                            </Button>
                            {item.role === 'staff' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => open('password-reset')}
                              >
                                비밀번호 재설정
                              </Button>
                            )}
                            <DisabledReason reason={reason}>
                              {(blocked) => (
                                <>
                                  {item.status === 'active' ? (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      {...blocked}
                                      onClick={() => open('suspend')}
                                    >
                                      사용 중지
                                    </Button>
                                  ) : (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => open('resume')}
                                    >
                                      다시 사용
                                    </Button>
                                  )}
                                  {item.role === 'admin' && (
                                    <Button
                                      variant="ghost"
                                      size="sm"
                                      {...blocked}
                                      onClick={() => open('revoke-admin')}
                                    >
                                      관리자 권한 해제
                                    </Button>
                                  )}
                                </>
                              )}
                            </DisabledReason>
                            {item.role === 'staff' && item.status === 'active' && (
                              <Button variant="ghost" size="sm" onClick={() => open('grant-admin')}>
                                관리자 권한 주기
                              </Button>
                            )}
                          </span>
                        </div>
                      );
                    })}
                </div>
              )}
              <div className="table-note">
                관리자 계정의 비밀번호는 여기서 재설정할 수 없습니다. 관리자는 로그인 화면의 "관리자
                비밀번호 찾기"로 되찾습니다.
              </div>
            </>
          )}
        </section>
        <aside className="split-side">
          <StaffAccountForm refresh={refresh} onDone={toast.show} onChanged={onChanged} />
        </aside>
      </div>
      {dialog && (
        <StaffAccountForm
          key={`${dialog.target.id}-${dialog.action}`}
          {...dialog}
          refresh={refresh}
          onClose={() => setDialog(null)}
          onDone={toast.show}
          onChanged={onChanged}
          conflictRef={changedRef}
        />
      )}
    </div>
  );
}
