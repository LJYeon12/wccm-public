# 스타일 (BR-SY)

설계 문서에는 코드 스타일 규칙이 없습니다. 이 파일은 모두 제안입니다. 일반 지침은 typescript-patterns와 prisma-patterns 스킬을 함께 봅니다.

## TypeScript

- **BR-SY-01 (제안)** `strict`를 켜고 `any`를 쓰지 않습니다. 바깥에서 들어온 값은 `unknown`으로 받고 스키마로 좁힙니다.
- **BR-SY-02 (제안)** 요청과 응답 스키마에서 타입을 만들어 씁니다(예: TypeBox). 스키마와 타입을 따로 손으로 쓰지 않아 둘이 어긋나지 않게 합니다. 도구는 개발 환경 단계에서 정합니다.
- **BR-SY-03 (제안)** 오류는 코드가 붙은 오류 객체 하나(예: `AppError(code, details)`)로 던지고, 오류 변환 플러그인이 응답으로 바꿉니다(BR-ER-02).
- **BR-SY-04 (제안)** 업무 규칙에 쓰는 값(상태, 역할, 구간 코드)은 문자열을 흩어 쓰지 않고 한곳의 상수나 유니언 타입으로 둡니다.

## 이름

- **BR-SY-05 (제안)** 코드의 이름은 영어로 씁니다. 설명이 필요한 곳의 주석은 한국어로 쓰고, 명세 번호(FS-…)나 요청 번호(A, B, C)를 함께 적습니다.
- **BR-SY-06 (제안)** DB의 표와 열 이름은 DB 설계 문서의 이름(snake_case)을 그대로 쓰고, Prisma 모델에서 `@map`과 `@@map`으로 연결합니다. JSON 필드는 camelCase입니다. 근거: [API 1절](../../../../docs/design/backend/api/01-common-rules.md#1-주소와-형식).

## Prisma

- **BR-SY-07** 트랜잭션은 대화형 트랜잭션으로 열고, 시간 한도는 BR-DI-15를 따릅니다.
- **BR-SY-08** `updateMany`와 `deleteMany`를 쓸 때는 저장 기록 열과 범위 조건을 직접 확인합니다(BR-DI-17, BR-DI-19).
- **BR-SY-09** 목록은 한 페이지 20건이며, 사건마다 따로 읽지 않고 한 페이지의 번호로 한 번에 모아 읽습니다(M4). 근거: [환자·사건 API](../../../../docs/design/backend/api/03-patients-cases.md#2-이-문서에서-쓰는-공통-모양).
- **BR-SY-10** `prisma migrate dev`는 개발 DB에서만 씁니다. 운영 DB에는 `prisma migrate deploy`만 씁니다(prisma-patterns의 함정).

## 시각과 날짜

- **BR-SY-11** 시각은 한국 시간대를 붙인 ISO 8601로 초까지 보냅니다. 날짜만 있는 값은 `2026-11-05` 모양입니다. 근거: [DB 6절](../../../../docs/design/backend/database/01-common-rules.md#6-시각과-날짜-제안), [API 1절](../../../../docs/design/backend/api/01-common-rules.md#1-주소와-형식).
