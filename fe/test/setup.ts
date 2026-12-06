// 모든 화면 시험에 앞서 도는 준비(FR-TE-05).
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { ONBOARDING_SEEN_KEY } from '../src/features/onboarding/seen';
import { recordUnhandledFrame, server, takeUnhandledRequests } from './msw/server';

// MSW 3에서 onUnhandledRequest가 onUnhandledFrame으로 바뀌었습니다(react-testing의 예시는 MSW 2 기준).
beforeAll(() => server.listen({ onUnhandledFrame: recordUnhandledFrame }));
// eslint-disable-next-line @typescript-eslint/unbound-method -- 원래 저장소를 call로 넘깁니다.
const readStorage = Storage.prototype.getItem;
let restoreReadStorage: (() => void) | undefined;
beforeEach(() => {
  // 기존 시험은 소개를 본 프로필에서 시작합니다. 저장소 자체는 비워 둡니다.
  const mock = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
    this: Storage,
    key,
  ) {
    return this === localStorage && key === ONBOARDING_SEEN_KEY ? '1' : readStorage.call(this, key);
  });
  restoreReadStorage = () => mock.mockRestore();
});
afterEach(() => {
  cleanup();
  restoreReadStorage?.();
  server.resetHandlers();
  // 시험끼리 브라우저 저장소를 나눠 쓰지 않습니다. 화면 코드는 환자 자료를 넣지 않습니다(FR-SE-02).
  localStorage.clear();
  sessionStorage.clear();
  // 흉내 내지 않은 요청이 하나라도 나갔으면 그 시험을 실패시킵니다(검토 R2).
  expect(takeUnhandledRequests(), '흉내 내지 않은 요청이 나갔습니다').toEqual([]);
});
afterAll(() => server.close());
