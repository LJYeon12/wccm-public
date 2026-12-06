import { Link } from 'react-router';
import { ToastProvider } from '../../components/Toast';
import { FormsContent } from '../../features/forms/FormsContent';
import './forms.css';
export function FormsPage() {
  return (
    <div className="staff-screen forms-screen">
      <header className="staff-header">
        <span className="page-kicker">관리자</span>
        <h1 className="t-card-title" tabIndex={-1} data-page-title>
          양식 목록·등록
        </h1>
        <p className="field-help">
          HWP와 HWPX 양식을 등록하고, 직원이 고를 수 있는 양식을 관리합니다.
        </p>
        <nav className="tabs" aria-label="관리자 메뉴">
          <Link className="tab" to="/admin/accounts">
            직원 계정
          </Link>
          <Link className="tab" to="/admin/common-items">
            공통 입력 항목
          </Link>
          <Link className="tab" to="/admin/forms" aria-current="page">
            양식 목록·등록
          </Link>
        </nav>
      </header>
      <ToastProvider>
        <FormsContent />
      </ToastProvider>
    </div>
  );
}
