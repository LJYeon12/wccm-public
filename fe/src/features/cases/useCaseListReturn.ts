import { useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { useLocation } from 'react-router';
import { record } from '../../api/client';
import type { CaseSearchInput, MyCasesInput } from '../../api/cases';
import { useAppRuntime } from '../../app/AppContext';
import type { AppRuntime } from '../../app/runtime';

interface ReturnPoint<Input> {
  key: string;
  input: Input;
  openedId: string;
  scrollY: number;
}

const searchMemory = new WeakMap<AppRuntime, ReturnPoint<CaseSearchInput>>();
const myCasesMemory = new WeakMap<AppRuntime, ReturnPoint<MyCasesInput>>();
const registered = new WeakSet<AppRuntime>();

export function useCaseSearchReturn() {
  return useCaseListReturn('/cases', searchMemory);
}

export function useMyCasesReturn() {
  return useCaseListReturn('/me', myCasesMemory);
}

function useCaseListReturn<Input>(
  origin: '/cases' | '/me',
  memory: WeakMap<AppRuntime, ReturnPoint<Input>>,
) {
  const runtime = useAppRuntime();
  const location = useLocation();
  const [point] = useState(() => {
    const saved = memory.get(runtime);
    const returnKey = record(location.state)['caseListKey'];
    return saved?.key === (returnKey ?? location.key) ? saved : undefined;
  });
  const row = useRef<HTMLAnchorElement>(null);

  function remember(event: MouseEvent<HTMLAnchorElement>, input: Input, id: string) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;

    if (!registered.has(runtime)) {
      runtime.registerCleanup(() => {
        searchMemory.delete(runtime);
        myCasesMemory.delete(runtime);
      });
      registered.add(runtime);
    }
    memory.set(runtime, { key: location.key, input, openedId: id, scrollY: window.scrollY });
  }

  return {
    point,
    row,
    remember,
    detailState: { from: origin, caseListKey: location.key },
  };
}

export function useReturnFocus(
  returning: Pick<ReturnType<typeof useCaseListReturn>, 'point' | 'row'>,
  ready: boolean,
  fallback: RefObject<HTMLElement | null>,
) {
  const { row, point } = returning;
  const pending = useRef(Boolean(point));

  useLayoutEffect(() => {
    if (!pending.current || !ready) return;
    pending.current = false;
    const target = row.current;
    if (!target || !point) {
      fallback.current?.focus();
      return;
    }
    target.focus({ preventScroll: true });
    if (point.scrollY !== window.scrollY) window.scrollTo(0, point.scrollY);
    const bounds = target.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > window.innerHeight) {
      target.scrollIntoView?.({ block: 'nearest' });
    }
  }, [fallback, pending, point, ready, row]);
}
