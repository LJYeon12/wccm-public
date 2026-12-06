// 시험용 서버 흉내(MSW). 공통 로그인 진입 화면의 내 담당 사건은 기본 빈 목록으로 응답합니다. 다른 응답은 시험에서 등록합니다.
// 흉내 내지 않은 요청은 네트워크 오류로 거절되는데, 화면은 그 오류를 "응답 끊김"으로 다루므로(F04 3절)
// 시험이 그럴듯한 화면을 그리고 통과할 수 있습니다. 그래서 그런 요청을 모아 두고 시험이 끝날 때
// 하나라도 있으면 실패시킵니다(test/setup.ts, FR-TE-05, 검토 R2).
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';

export const server = setupServer(
  http.get('http://wccm.test/api/v1/me/cases', () =>
    HttpResponse.json({ items: [], page: 1, pageSize: 20, total: 0, assignedTotal: 0 }),
  ),
);

const unhandled: string[] = [];

/** server.listen의 onUnhandledFrame에 넣습니다. MSW 기본 오류 처리도 그대로 합니다. */
export async function recordUnhandledFrame({
  frame,
  defaults,
}: {
  frame: { getUnhandledMessage: () => Promise<string> };
  defaults: { error: () => void };
}): Promise<void> {
  unhandled.push(await frame.getUnhandledMessage());
  defaults.error();
}

/** 지금까지 모인 흉내 내지 않은 요청을 꺼내고 목록을 비웁니다. */
export function takeUnhandledRequests(): string[] {
  return unhandled.splice(0, unhandled.length);
}
