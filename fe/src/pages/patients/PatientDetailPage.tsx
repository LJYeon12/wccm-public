// S-21 환자 상세 — 환자 기본정보와 마지막 저장자, 수정 진입(IA S-21, FS-01-03, FS-10-03, API B6, S21 시안).
import { useQuery } from '@tanstack/react-query';
import { formatPhoneForDisplay } from '@wccm/shared';
import { Link, useParams } from 'react-router';
import { ApiError } from '../../api/client';
import { patientMessages, withInquiry } from '../../api/messages';
import { formatKstDateTime, patientDetailQueryKey, patientsApi } from '../../api/patients';
import { useAppRuntime } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Crumbs } from '../../components/Crumbs';
import { Notice } from '../../components/Notice';
import { Page } from '../../components/Page';
import { ProgressText } from '../../components/ProgressText';
import { PatientCases } from '../../features/cases/PatientCases';
import './patients.css';

export function PatientDetailPage() {
  const { patientId = '' } = useParams();
  const runtime = useAppRuntime();

  const query = useQuery({
    queryKey: patientDetailQueryKey(patientId),
    enabled: Boolean(patientId),
    queryFn: ({ signal }) => patientsApi(runtime.api).detail(patientId, signal),
  });

  const patient = query.data;
  const notFound =
    query.isError &&
    query.error instanceof ApiError &&
    (query.error.code === 'TARGET_DELETED' || query.error.code === 'VALIDATION_FAILED');

  return (
    <div className="patient-page-root">
      <header className="page-header">
        <div className="page-header-inner">
          <Crumbs items={[{ to: '/patients', label: '환자 찾기' }, { label: '환자 상세' }]} />
          <div className="page-header-row">
            <div className="page-header-main">
              <h1 className="t-card-title" id="h-p" tabIndex={-1} data-page-title="">
                {patient ? patient.name : '환자 상세'}
              </h1>
              {query.isPending && <ProgressText>{patientMessages.detailLoading}</ProgressText>}
              {query.isError && (
                <div className="pt-state">
                  <Notice
                    tone="error"
                    actions={
                      notFound ? (
                        <Link className="btn btn-secondary btn-sm" to="/patients">
                          환자 찾기로
                        </Link>
                      ) : (
                        <Button size="sm" onClick={() => void query.refetch()}>
                          다시 불러오기
                        </Button>
                      )
                    }
                  >
                    {notFound
                      ? patientMessages.detailNotFound
                      : withInquiry(
                          patientMessages.detailError,
                          query.error instanceof ApiError ? query.error.traceId : '',
                        )}
                  </Notice>
                </div>
              )}
              {patient && (
                <>
                  <dl className="pt-info" aria-label="환자 정보">
                    <div>
                      <dt>주민번호</dt>
                      <dd className="t-num">{patient.rrnMasked}</dd>
                    </div>
                    <div>
                      <dt>연락처</dt>
                      <dd className="t-num">{formatPhoneForDisplay(patient.phone)}</dd>
                    </div>
                    <div>
                      <dt>주소</dt>
                      <dd>{patient.address}</dd>
                    </div>
                    <div>
                      <dt>직업</dt>
                      <dd>{patient.occupation}</dd>
                    </div>
                  </dl>
                  <span className="save-info t-caption">
                    마지막 저장 {patient.savedByName} · {formatKstDateTime(patient.savedAt)}
                  </span>
                </>
              )}
            </div>
            {patient && (
              <div className="page-header-actions">
                <Link className="btn btn-secondary" to={`/patients/${patient.id}/edit`}>
                  환자 정보 수정
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>
      <Page>
        {patientId && !notFound && (
          <PatientCases key={patientId} patientId={patientId} patientName={patient?.name} />
        )}
      </Page>
    </div>
  );
}
