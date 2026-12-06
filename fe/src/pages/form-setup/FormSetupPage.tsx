import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError } from '../../api/client';
import { formSetupApi, type FormSettings } from '../../api/formSetup';
import { formSetupMessages as text, withInquiry } from '../../api/messages';
import { useAppRuntime, useAppSnapshot } from '../../app/AppContext';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { ToastProvider } from '../../components/Toast';
import { openDocument, type DocumentEngine } from '../../editor/engine/document-engine';
import { FormSetupContent } from '../../features/forms/FormSetupContent';
import './form-setup.css';

export function FormSetupPage() {
  const role = useAppSnapshot().account?.role;
  const { formId } = useParams();
  if (role !== 'admin' || !formId) {
    return (
      <div className="setup-page setup-load">
        <h1 data-page-title tabIndex={-1}>
          이 화면을 열 수 없습니다
        </h1>
        <p>{text.denied}</p>
        <Link className="btn btn-secondary" to="/me">
          마이페이지로
        </Link>
      </div>
    );
  }
  return (
    <div className="setup-page">
      <ToastProvider>
        <LoadForm key={formId} formId={formId} />
      </ToastProvider>
    </div>
  );
}

function LoadForm({ formId }: { formId: string }) {
  const runtime = useAppRuntime();
  const api = formSetupApi(runtime.api, formId);
  const query = useQuery({
    queryKey: ['form-setup', formId],
    queryFn: async ({ signal }) => {
      const [settings, file] = await Promise.all([
        api.read(() => !signal.aborted, signal),
        api.file(signal),
      ]);
      if (settings.form.id !== formId) throw new TypeError('다른 양식의 설정입니다.');
      return { settings, bytes: file };
    },
    staleTime: Infinity,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (query.data)
    return (
      <OpenForm key={query.dataUpdatedAt} data={query.data} retry={() => void query.refetch()} />
    );
  if (query.error) {
    const error = query.error instanceof ApiError ? query.error : undefined;
    return (
      <div className="setup-load">
        <Notice
          tone="error"
          actions={
            error?.code === 'TARGET_DELETED' ? (
              <Link className="btn btn-secondary btn-sm" to="/admin/forms">
                양식 목록·등록으로
              </Link>
            ) : (
              <Button size="sm" onClick={() => void query.refetch()}>
                다시 불러오기
              </Button>
            )
          }
        >
          {error?.code === 'TARGET_DELETED'
            ? text.deleted
            : withInquiry(text.loadFailed, error?.traceId)}
        </Notice>
      </div>
    );
  }
  return (
    <p className="setup-load" role="status">
      양식과 설정을 불러오는 중입니다…
    </p>
  );
}

function OpenForm({
  data,
  retry,
}: {
  data: {
    settings: FormSettings;
    bytes: Uint8Array;
  };
  retry: () => void;
}) {
  const [document, setDocument] = useState<DocumentEngine>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { bytes, settings } = data;
  useEffect(() => {
    let open = true;
    let original: DocumentEngine | undefined;
    void openDocument(bytes)
      .then((doc) => {
        if (!open) {
          doc.close();
          return;
        }
        original = doc;
        setDocument(doc);
      })
      .catch(() => {
        if (open) setError(true);
      });
    return () => {
      open = false;
      original?.close();
    };
  }, [attempt, bytes]);
  if (error)
    return (
      <div className="setup-load">
        <Notice
          tone="error"
          actions={
            <Button
              size="sm"
              onClick={() => {
                setError(false);
                setAttempt((previous) => previous + 1);
                retry();
              }}
            >
              다시 불러오기
            </Button>
          }
        >
          {text.openFailed}
        </Notice>
      </div>
    );
  if (!document)
    return (
      <p className="setup-load" role="status">
        양식과 설정을 불러오는 중입니다…
      </p>
    );
  return <FormSetupContent initial={settings} original={document} bytes={bytes} />;
}
