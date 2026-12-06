import { test as base } from '@playwright/test';
import { ONBOARDING_SEEN_KEY } from '../../src/features/onboarding/seen';

// 기존 업무 시나리오는 기능 소개를 본 프로필에서 시작합니다.
export const test = base.extend({
  context: async ({ context }, provide) => {
    await context.addInitScript((seenKey) => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- 원래 저장소를 call로 넘깁니다.
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        // eslint-disable-next-line no-restricted-syntax -- 기존 시험에서 봤음 표시 읽기만 흉내 냅니다.
        if (key === seenKey && this === window.localStorage) return '1';
        return getItem.call(this, key);
      };
    }, ONBOARDING_SEEN_KEY);
    await provide(context);
  },
});
