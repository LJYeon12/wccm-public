// S-20 환자 찾기 검색어 해석·검사와 메모리 저장소(FR-ST-08, FR-SE-01, FR-SE-02, FR-SE-05).
// 검색어와 연 환자는 주소나 브라우저 저장소가 아니라 앱 인스턴스별 메모리에만 둡니다.
import { countChars, hasControlChars } from '@wccm/shared';
import type { AppRuntime } from '../../app/runtime';
import { record } from '../../api/client';
import { patientMessages } from '../../api/messages';

export type ParsedSearchQuery =
  | { ok: true; query: string; kind: 'name' | 'phone_last4' | 'birth6'; key: string }
  | { ok: false; message: string };

/** 서버 B3(`normalizeSearch`)와 같은 규칙으로 검색어를 해석하고 검사합니다. */
export function parsePatientSearchQuery(raw: string): ParsedSearchQuery {
  if (hasControlChars(raw)) return { ok: false, message: patientMessages.queryInvalidChar };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, message: patientMessages.queryRequired };
  if (countChars(trimmed) > 100) return { ok: false, message: patientMessages.queryTooLong };

  const digits = trimmed.replace(/[\s-]/gu, '');
  if (/^\d+$/.test(digits)) {
    if (digits.length === 4) {
      return { ok: true, query: trimmed, kind: 'phone_last4', key: digits };
    }
    if (digits.length === 6) {
      return { ok: true, query: trimmed, kind: 'birth6', key: digits };
    }
    return { ok: false, message: patientMessages.queryDigitsLength };
  }
  return { ok: true, query: trimmed, kind: 'name', key: trimmed.replace(/\s/gu, '') };
}

export interface PatientSearchMemoryState {
  query: string;
  page: number;
  openedId: string;
}

export class PatientSearchStore {
  private current: PatientSearchMemoryState | null = null;
  private handledResetKeys = new Set<string>();
  private epoch = 0;
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getEpoch = (): number => this.epoch;

  get(): PatientSearchMemoryState | null {
    return this.current ? { ...this.current } : null;
  }

  save(next: PatientSearchMemoryState): void {
    this.current = { ...next };
  }

  clearSearch(): void {
    this.current = null;
  }

  clearAll(): void {
    this.current = null;
    this.handledResetKeys.clear();
  }

  shouldReset(locationKey: string, state: unknown): boolean {
    return record(state)['resetSearch'] === true && !this.handledResetKeys.has(locationKey);
  }

  applyResetIfNeeded(locationKey: string, state: unknown): void {
    if (!this.shouldReset(locationKey, state)) return;
    this.handledResetKeys.add(locationKey);
    this.current = null;
    this.epoch += 1;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

const stores = new WeakMap<AppRuntime, PatientSearchStore>();

export function getPatientSearchStore(runtime: AppRuntime): PatientSearchStore {
  let store = stores.get(runtime);
  if (!store) {
    store = new PatientSearchStore();
    stores.set(runtime, store);
    // 로그아웃이나 세션이 끝나면 검색 메모리 저장소를 비웁니다(FR-SE-05).
    runtime.registerCleanup(() => {
      store?.clearAll();
    });
  }
  return store;
}
