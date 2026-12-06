export const ONBOARDING_SEEN_KEY = 'wccm-onboarding-seen';

export function hasSeenOnboarding(): boolean {
  try {
    // eslint-disable-next-line no-restricted-syntax -- FS-09-10의 화면 설정 한 개만 읽습니다(FR-SE-02).
    return window.localStorage.getItem(ONBOARDING_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingSeen(): void {
  try {
    // eslint-disable-next-line no-restricted-syntax -- FS-09-10의 봤음 표시 한 개만 저장합니다(FR-SE-02).
    window.localStorage.setItem(ONBOARDING_SEEN_KEY, '1');
  } catch {
    // 저장소를 쓸 수 없어도 이번 실행에서는 로그인이나 최초 설정으로 이어갑니다.
  }
}
