import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import { createStudioEditor, type StudioEditor } from '../../../editor/studio/editor';
import { studioStorage } from '../../../editor/studio/recovery';
import type { StudioDocumentState } from '../../../editor/studio/sdk';

export function useStudioDocument({
  host,
  enabled,
  open,
  onState,
  onSave,
}: {
  host: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  open: (editor: StudioEditor, signal: AbortSignal) => Promise<void>;
  onState: (state: StudioDocumentState) => void;
  onSave: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<{ attempt: number; kind: 'ready' | 'failed' }>();
  const current = useRef<StudioEditor>(null);
  const openDocument = useEffectEvent(open);
  const reportState = useEffectEvent(onState);
  const saveShortcut = useEffectEvent(onSave);
  useEffect(() => {
    const container = host.current;
    if (!enabled || !container) return;
    const controller = new AbortController();
    const { signal } = controller;
    let editor: StudioEditor | undefined;
    void (async () => {
      try {
        editor = await createStudioEditor(container, {
          signal,
          announceSaving: false,
          onDocumentState: (state) => reportState(state),
          onSaveShortcut: () => saveShortcut(),
        });
        signal.throwIfAborted();
        await openDocument(editor, signal);
        signal.throwIfAborted();
        current.current = editor;
        setView({ attempt, kind: 'ready' });
      } catch {
        editor?.destroy();
        if (!signal.aborted) setView({ attempt, kind: 'failed' });
      }
    })();
    return () => {
      controller.abort();
      current.current = null;
      editor?.destroy();
      studioStorage.clean();
    };
  }, [attempt, enabled, host]);
  return {
    kind: view?.attempt === attempt ? view.kind : 'loading',
    current,
    retry: () => setAttempt((revision) => revision + 1),
  };
}
