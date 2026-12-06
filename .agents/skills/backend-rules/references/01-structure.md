# 구조와 계층 (BR-ST)

설계 문서는 서버 기술(Node.js, TypeScript, Fastify, Prisma)과 검사 단계의 구현 위치까지만 정했습니다. 폴더와 계층은 이 파일에서 처음 제안합니다. 근거는 [구성과 기술 선택](../../../../docs/design/backend/architecture/01-stack-and-structure.md)과 [검사 단계](../../../../docs/design/backend/auth-permissions.md#검사-단계)입니다.

**구조 방식 (2026-11-08 사용자 결정 "지금 제안대로").** DDD(도메인 객체, Aggregate 단위 저장소, domain과 application과 infrastructure 계층)가 아니라 기능별로 묶은 계층 구조입니다. 업무 규칙은 서비스 함수가 정해진 검사 순서대로 처리합니다(트랜잭션 스크립트). 핵심 규칙(락 순서, 버전 비교, 요청 번호, 중복 금지)이 DB 안에서 순서대로 지켜지고, 서버 한 대와 기능 60개 정도의 규모라서 이 방식을 골랐습니다. DDD-lite(순수 판단 함수만 `domain/`으로 분리)와 DDD 전체도 함께 비교해 드렸습니다. 아래 폴더 배치와 BR-ST 규칙의 세부는 여전히 제안입니다.

## 폴더 (제안)

```text
be/                   Backend 폴더. 프로젝트 루트 바로 아래 (2026-11-08 사용자 결정 "backend 경로는 be")
  src/
    app.ts            Fastify 앱을 만들고 플러그인과 모듈을 등록 (listen하지 않음)
    server.ts         설정 읽기, listen, 종료 처리
    config/           환경 변수 스키마와 읽기
    plugins/          db, session(①~④ 검사), error-handler, logger, security-headers
    lib/              tx(트랜잭션, 재시도, 요청 번호), errors(AppError, 코드 표), time, crypto
    modules/
      <영역>/         accounts, patients, cases, forms, documents, requests, health
        routes.ts     주소, 스키마 연결, ④ 관리자 전용 표시(config.adminOnly), 서비스 호출만
        schemas.ts    요청과 응답의 JSON Schema
        service.ts    업무 규칙과 트랜잭션
        repo.ts       DB 접근. 락이 필요한 SQL은 여기에만
    jobs/             정리 작업, 사본 채우기 등 예약 작업
  prisma/             schema.prisma, migrations
  test/
```

Backend 폴더 이름 `be`는 2026-11-08 사용자 결정입니다. 그 안의 폴더 이름은 개발 환경 단계에서 저장소를 만들 때 확정합니다.

## 규칙

- **BR-ST-01 (제안)** 라우트는 입력을 받고 서비스를 부르고 응답을 돌려주는 일만 합니다. 라우트에서 Prisma를 직접 부르지 않습니다.
- **BR-ST-02 (제안)** 업무 규칙과 트랜잭션 경계는 서비스에 둡니다. 트랜잭션은 `lib/tx`의 공통 함수로만 엽니다. 이 함수가 요청 번호 기록, 재시도, 시간 한도를 맡습니다(BR-DI-03~06).
- **BR-ST-03 (제안)** DB 접근은 저장소(repo)에 둡니다. 행 잠금이 필요한 직접 SQL(`$queryRaw`)은 저장소에만 있고, 함수 이름에 잠금 종류를 드러냅니다. 예: `lockCaseForUpdate`.
- **BR-ST-04** 세션, 계정 상태, 업무 진입 관문(①~③)과 역할(④)은 모두 `onRequest` 훅에서 확인합니다. 관리자 전용 경로는 경로 config에 `adminOnly: true`를 둡니다. `preHandler`에서 역할을 확인하지 않습니다. 그러면 본문 해석과 입력 검사가 먼저 돌기 때문입니다(2026-11-12 사용자 결정, ROOT8.1 통합 검토 B-R1). 근거: [검사 단계](../../../../docs/design/backend/auth-permissions.md#검사-단계).
- **BR-ST-05 (제안)** 모든 경로에 요청 스키마와 응답 스키마를 둡니다. 요청 스키마는 `additionalProperties: false`로 모르는 필드를 거절하고, 응답 스키마는 내보낼 필드만 적습니다. Fastify는 응답 스키마에 없는 필드를 내보내지 않으므로, 민감값이 응답에 섞이는 일을 구조로 막습니다(BR-SE-04).
- **BR-ST-06 (제안)** 영역끼리 서로의 저장소를 직접 부르지 않습니다. 다른 영역의 자료가 필요하면 그 영역의 서비스 함수를 부르거나, 같은 트랜잭션 안에서 저장소 함수를 넘겨받습니다. 락 순서(BR-DI-04)를 한곳에서 보기 위해서입니다.
  - (제안, 2026-11-08 검증에서 보완) 예외는 모든 저장이 쓰는 내 계정 행 잠금입니다. 이 함수는 영역 저장소가 아니라 `lib/locks`에 두고 어느 영역이든 부릅니다(BR-DI-02, BR-DI-09).
- **BR-ST-07 (제안)** 공유할 플러그인(db, 설정)만 `fastify-plugin`으로 감쌉니다. 영역 모듈은 감싸지 않아 훅과 데코레이터가 다른 영역으로 새지 않게 합니다.
- **BR-ST-09** 자료 번호(주소의 `patientId`, `caseId` 등과 입력의 번호)와 요청 번호(`Idempotency-Key`)는 UUID 문자열로 받습니다. 스키마는 `{ type: 'string', format: 'uuid' }`이고, 코드의 타입도 문자열입니다. 근거: [API 1절](../../../../docs/design/backend/api/01-common-rules.md#1-주소와-형식), [API 2절](../../../../docs/design/backend/api/01-common-rules.md#2-공통-머리글). (2026-11-08 검증에서 보완)
- **BR-ST-08** 캐시 프로그램(Redis 등)과 별도 작업 대기열 프로그램은 쓰지 않습니다. 서버는 한 대, 앱 프로세스는 하나입니다. 근거: [DB 공통 규칙 1절](../../../../docs/design/backend/database/01-common-rules.md#서버-디스크-캐시), [인증·권한 설계 4절의 접속 주소별 제한](../../../../docs/design/backend/auth-permissions.md#접속-주소ip별-제한-제안).
