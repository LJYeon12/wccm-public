import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { commonItemsApi, commonItemsKey } from '../../api/commonItems';
import { ApiError } from '../../api/client';
import { withInquiry } from '../../api/messages';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { ToastProvider } from '../../components/Toast';
import { CommonItemsEditor } from '../../features/common-items/CommonItemsEditor';
import { CommonItemsAside } from '../../features/common-items/CommonItemsAside';
import './common-items.css';

export function CommonItemsPage() {
  const runtime = useAppRuntime();
  const list = useQuery({
    queryKey: commonItemsKey,
    queryFn: ({ signal }) => commonItemsApi(runtime.api).list(() => !signal.aborted, signal),
    staleTime: Infinity,
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
  });
  return (
    <div className="staff-screen common-items-screen">
      <header className="staff-header">
        <span className="page-kicker">관리자</span>
        <h1 className="t-card-title" tabIndex={-1} data-page-title>
          공통 입력 항목
        </h1>
        <p className="field-help">
          직원이 문서를 만들 때 양식과 관계없이 모든 항목을 이 순서대로 봅니다.
        </p>
        <nav className="tabs" aria-label="관리자 메뉴">
          <Link className="tab" to="/admin/accounts">
            직원 계정
          </Link>
          <Link className="tab" to="/admin/common-items" aria-current="page">
            공통 입력 항목
          </Link>
          <Link className="tab" to="/admin/forms">
            양식 목록·등록
          </Link>
        </nav>
      </header>
      <ToastProvider>
        {list.data && list.isFetchedAfterMount ? (
          <CommonItemsEditor initial={list.data} />
        ) : (
          <div className="page page-split">
            <section className="data-table split-main" aria-labelledby="common-items-title">
              <div className="data-table-bar">
                <h2 className="data-table-title" id="common-items-title">
                  일반 항목
                </h2>
              </div>
              <div className="table-state">
                {list.isError ? (
                  <Notice
                    tone="error"
                    actions={
                      <Button size="sm" onClick={() => void list.refetch()}>
                        다시 불러오기
                      </Button>
                    }
                  >
                    {withInquiry(
                      '내용을 불러오지 못했습니다.',
                      list.error instanceof ApiError ? list.error.traceId : '',
                    )}
                  </Notice>
                ) : (
                  <span role="status">항목을 불러오는 중입니다…</span>
                )}
              </div>
            </section>
            <CommonItemsAside name="작성 날짜" />
          </div>
        )}
      </ToastProvider>
    </div>
  );
}
