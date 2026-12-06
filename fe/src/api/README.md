# 공통 통신과 저장 흐름

기준: [입력·저장 상태와 API 호출](../../../docs/design/frontend/04-state-and-api.md).

- `client.ts`: 같은 출처의 통신, 오류 변환, 결과 확인 요청입니다. 응답 타입은 생성된 `@wccm/shared`에서 가져오고, 요청별 `parse`로 외부 값을 검사합니다.
- `useSaveFlow.ts`: 저장 단위의 기준값, 입력값, 요청 번호, 결과 확인과 충돌을 관리합니다. `send`에는 받은 `requestId`와 `isCurrent`를 공통 요청 함수에 그대로 전달합니다.
- `messages.ts`: 화면 문구입니다. 서버 `message`를 표시하지 않습니다.

업무 화면에서는 `app/AppContext.tsx`의 `useSaveUnit`으로 이동 가드와 전역 정리에 연결합니다. `identity.id`는 대상 번호와 저장 영역을 함께 구분하는 안정된 값입니다.

**대상 번호가 바뀌면 저장 단위를 소유한 부품의 React `key`도 바꿔 다시 마운트합니다.** 예: `<PatientEditor key={patientId} patientId={patientId} />`. 훅의 `initial`은 최초 마운트 값입니다. 같은 부품에서 대상 번호만 바뀌면 이전 입력을 버리고 저장을 중지합니다. 이전 자료를 새 대상에 보내지 않기 위한 경계입니다.

화면은 `input`, `dirty`, `canSave`, `notice`, `fields`, `inquiryId`, `focus`를 받아 그립니다. 오류 초점은 `focus`가 지정한 칸이나 안내로 이동합니다. 초점을 옮기는 효과의 의존값에는 `focus`와 `focusKey`를 함께 넣습니다. 같은 종류의 초점 요청이 다시 와도(예: 입력 검사가 같은 이유로 두 번 실패) 다시 옮기기 위해서입니다. 충돌의 최신 값은 `latest`이며, 읽기 실패 뒤에는 `retryLatest`, 적용은 `loadLatest`를 사용합니다.

`resume`는 이메일 인증을 마친 뒤 인증 차단만 해제합니다. 사건 완료나 담당 권한에 따른 읽기 전용은 해제하지 않습니다. 세션 종료 시에는 runtime이 등록된 모든 단위를 닫고 캐시와 등록된 메모리 자원을 정리합니다.
