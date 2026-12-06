# 스타일 (FR-SY)

설계 문서에는 화면 코드의 스타일 규칙이 거의 없습니다. 표시가 없는 것은 모두 제안입니다. TypeScript 일반 지침은 [typescript-patterns](../../typescript-patterns/SKILL.md)를 함께 봅니다. 설정은 루트의 `tsconfig.base.json`, `eslint.config.js`, `.prettierrc.json`입니다(2026-11-10 [프로젝트 뼈대 만들기](../../../../.dev/plans/7/4/2/plan.md)).

## TypeScript

- **FR-SY-01** `strict`를 켜고 `any`를 쓰지 않습니다. 서버 응답과 껍데기 값처럼 바깥에서 들어온 값은 `@wccm/shared`의 타입이나 `unknown`으로 받고 좁힙니다. 린트로 막습니다(`no-explicit-any`).
- **FR-SY-02** 상태, 역할, 오류 코드처럼 정해진 값은 문자열을 흩어 쓰지 않고 한곳의 유니언 타입이나 상수로 둡니다. 서버와 같은 값은 `@wccm/shared`의 타입을 씁니다. 저장 단위 상태는 F04 2절의 상태 목록을 판별 유니언 하나로 둡니다.

## 이름

- **FR-SY-03** 코드의 이름은 영어로 씁니다. 부품은 `PascalCase`, 훅은 `useXxx`, 그 밖은 `camelCase`입니다. 부품 이름은 [부품과 화면 나누기](../../../../docs/design/frontend/03-components-screens.md) 3절의 이름(`Button`, `Notice`, `UnsavedDialog` 등)을 그대로 씁니다.
- **FR-SY-04** 설명이 필요한 곳의 주석은 한국어로 쓰고 화면 번호(S-…), 명세 번호(FS-…), 요청 번호(A, B, C), 규칙 번호(I-…, FR-…)를 함께 적습니다. 화면에 보이는 글자는 한국어 문구를 그대로 둡니다.

## 부품과 훅

- **FR-SY-05** 서버 값이나 다른 상태에서 계산할 수 있는 값은 렌더할 때 계산합니다. 효과(`useEffect`)로 상태를 맞추지 않습니다. 효과는 바깥과 맞출 때(구독, 타이머, 초점 이동, 편집기 연결)만 쓰고 정리 함수를 둡니다. 근거: ECC react-patterns.
- **FR-SY-06** 앞 상태에서 다음 상태를 구할 때는 함수형 갱신(`setX((prev) => …)`)을 씁니다. 처리기 안에서 상태를 여러 번 바꿀 때 뒤 호출이 앞 호출을 되돌리지 않는지 확인합니다([click-path-audit](../../click-path-audit/SKILL.md)의 순서 되돌림, 낡은 클로저). 근거: ECC react-patterns, click-path-audit.
- **FR-SY-07** 오류 경계는 그리기 오류만 잡습니다. 요청과 처리기의 오류는 저장 흐름과 요청 함수가 다룹니다. 화면 전체 오류 경계는 `app/`에 하나 둡니다. 근거: ECC react-patterns, [Frontend 설계](../../../../docs/design/frontend/01-stack-and-structure.md) "`fe/` 배치".
- **FR-SY-08** `React.memo`, `useMemo`, `useCallback`은 느린 것이 실제로 확인됐을 때만 씁니다. 목록 키는 자료 번호를 쓰고 순번을 쓰지 않습니다. 근거: ECC react-patterns.
- **FR-SY-09** 같은 묶음 파일(index에서 모두 다시 내보내기)을 만들지 않고 파일을 직접 가져옵니다. 근거: ECC vite-patterns.
- **FR-SY-10** 날짜는 `2026-11-05` 모양, 시각은 한국 시간으로 보입니다. 숫자는 고정폭 숫자이고 표의 숫자 열은 오른쪽 정렬입니다. 근거: design-rules 원칙 7, [API 공통 규칙](../../../../docs/design/backend/api/01-common-rules.md) 1절.
