# 개발 환경 단계로 넘길 것

코드 저장소가 생기는 [개발 환경과 구현 계획](../../../../.dev/plans/7/4/plan.md)에서 설정 파일과 시험 도구로 옮길 규칙입니다. 그 단계에서 옮기면 이 목록에 옮긴 곳을 적습니다.

"옮긴 결과" 열은 2026-11-10 [프로젝트 뼈대 만들기](../../../../.dev/plans/7/4/2/plan.md)에서 적었습니다.

| 옮길 곳 | 규칙 | 옮긴 결과 |
|---|---|---|
| `tsconfig.json` | `strict`와 그에 딸린 검사 켜기(BR-SY-01) | 옮김. `tsconfig.base.json`에 `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` 등 |
| ESLint | `any` 금지(BR-SY-01), 라우트 파일에서 Prisma 가져오기 금지(BR-ST-01), `$queryRaw`는 저장소 파일에서만(BR-ST-03), `console.log` 금지(BR-SE-06) | 옮김. `eslint.config.js`. 시험 파일로 규칙이 실제로 걸리는지 확인함. 라우트의 `app.prisma` 사용도 막음(검토 R4). `lib/locks`와 `be/test`는 직접 SQL을 허용 |
| Prettier | 서식 통일 | 옮김. `.prettierrc.json`. 코드 폴더만 대상이고 문서는 손대지 않음 |
| Fastify 설정 | 로그 가림 목록(BR-SE-06), 요청 본문 상한(BR-SE-13), 보안 머리글(BR-SE-14), `Cache-Control: no-store`(BR-SE-05), 신뢰 프록시(`trustProxy`) | 옮김. `be/src/plugins/logger.ts`, `security.ts`, `be/src/config/limits.ts`. 본문 상한은 JSON 1MB이고, 파일 요청의 20MB와 30MB는 상수만 두었으며 경로를 만들 때 적용함. 신뢰 프록시는 환경 변수 `TRUST_PROXY`이고 운영 값은 배포 때 정함 |
| DB 연결 설정 | `statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`, 풀 크기(BR-DI-15, BR-OP-04) | 옮김. `be/src/plugins/db.ts`. 실제 PostgreSQL에서 값이 걸리는지 시험함. 트랜잭션 5초 한도와 연결 대기 2초는 Prisma 기본값(`transactionOptions`)으로 걸었고, `lib/tx`도 같은 상수를 씀 |
| 시험 도구 | 실제 PostgreSQL을 쓰는 동시성 시험(BR-TE-08~14), 응답과 로그에 민감값이 없는지 보는 공통 시험(BR-TE-07) | 도구만 옮김. Vitest, Docker의 PostgreSQL 17(`be/docker-compose.yml`, 시험 DB `wccm_test`), `be/test/helpers/sensitive.ts`. 동시성 시험 자체는 해당 요청을 만들 때 씀 |
| 시험 범위 기준 | 시험 범위 하한을 둘지, 둔다면 몇 %로 할지 사용자께 여쭙니다. ECC `tdd-workflow`는 80% 이상을 씁니다. 시험 먼저 쓰기(BR-TE-18~22)는 2026-11-08 사용자 결정입니다 | 2026-11-10 사용자 결정 "서버만 80%". `be/vitest.config.ts`에서 줄, 분기, 함수, 문장 모두 80%. `npm test`가 이 하한을 봄 |
| Prisma | 버전 고정, 부분 고유 색인의 SQL 이전 파일(BR-DI-20) | 버전만 옮김(7.10.1). SQL 이전 파일은 해당 표를 만들 때 씀 |
| Prisma Migrate 시험 | 직접 쓴 SQL(부분 고유 색인, 트리거, 검사 제약)을 다음 `migrate dev`가 지우려 하는지 확인합니다. 문제가 되면 SQL 전용 도구(예: Flyway)를 다시 검토합니다. DB 구조 변경 도구는 2026-11-05 사용자 선택으로 Prisma Migrate입니다(2026-11-08 사용자 질문 "flyway 쓰나"에서 확인) 2026-11-11 확인: 지우지 않음. 계산 열만 `dbgenerated` 표기가 필요해 BR-DI-24로 더함. Flyway 재검토는 필요 없음([migrate dev 시험](../../../../.dev/spikes/migrate-dev/README.md)) |
| 의존성 | 잠금 파일 커밋, 버전 고정, 취약점 점검 | 옮김. 모든 버전을 정확히 고정(`--save-exact`). 운영 의존성 취약점 0건. 개발 도구(ESLint의 minimatch)에 중간 위험 10건이 있고, 고치려면 큰 버전을 바꿔야 해서 그대로 둠 |
| 서버 코드 폴더 경로 | `be/`(2026-11-08 사용자 결정). 알림 훅은 이 경로를 기본값으로 봅니다. 저장소 구조가 달라지면 훅 설정을 고칩니다 | 그대로 `be/`. 훅 설정은 바꾸지 않음 |
