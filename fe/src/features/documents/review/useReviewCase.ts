import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { caseHeaderKey, casesApi } from '../../../api/cases';
import { ApiError } from '../../../api/client';
import { useAppRuntime } from '../../../app/AppContext';
import { isDeleted } from './reviewModel';

export function useReviewCase(caseId: string, workId: string, working: boolean) {
  const runtime = useAppRuntime();
  const [controller] = useState(() => new AbortController());
  const [deleted, setDeleted] = useState(false);
  const removed = useRef(false);
  const key = caseHeaderKey(caseId);
  const api = casesApi(runtime.api);
  function remove() {
    removed.current = true;
    controller.abort();
    runtime.workSession.end(workId);
    setDeleted(true);
  }
  async function read(
    signal: AbortSignal | undefined,
    automatic: boolean,
    isCurrent?: () => boolean,
  ) {
    try {
      return await api.header(caseId, signal, automatic, isCurrent);
    } catch (error) {
      if (!signal?.aborted && (isCurrent?.() ?? true) && isDeleted(error, 'case')) remove();
      throw error;
    }
  }
  const header = useQuery({
    queryKey: key,
    enabled: working && !deleted,
    queryFn: ({ signal }) => read(signal, false),
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 0,
  });
  const autoCheck = useEffectEvent(() => {
    if (!working || removed.current || document.visibilityState === 'hidden') return;
    void runtime.queryClient
      .fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => read(signal, true),
        gcTime: 0,
        retry: 0,
      })
      .catch(() => undefined);
  });
  useEffect(() => {
    if (!working || deleted) return;
    const check = () => autoCheck();
    const timer = window.setInterval(check, 60_000);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [working, deleted]);
  async function onTargetError(error: unknown, isCurrent: () => boolean) {
    if (!isCurrent() || removed.current) return;
    if (isDeleted(error, 'case')) remove();
    else if (
      isDeleted(error, 'document') ||
      (error instanceof ApiError && error.code === 'JOB_ENDED')
    ) {
      await read(controller.signal, false, isCurrent).catch(() => undefined);
      if (isCurrent() && !removed.current && isDeleted(error, 'document'))
        void runtime.queryClient.invalidateQueries({ queryKey: ['case-documents', caseId] });
    }
  }
  return { header, deleted, signal: controller.signal, onTargetError };
}
