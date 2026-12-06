---
name: backend-rules
description: 산재환자 노무 관리 프로그램의 Backend(Node.js, TypeScript, Fastify, Prisma, PostgreSQL) 코드를 쓰거나 고치거나 검토할 때 따르는 프로젝트 규칙입니다. 구조와 계층, 트랜잭션과 락 순서, 요청 번호와 버전 비교, 권한 검사, 민감값과 로그, 오류 코드와 외부 호출, 운영, 스타일, 필수 시험을 설계 문서 근거와 함께 점검표로 제공합니다.
---

# backend-rules

이 프로젝트의 Backend 코드를 쓸 때 따르는 규칙입니다. 규칙의 원본은 설계 문서이고, 이 스킬은 그 규칙을 개발할 때 빠짐없이 지키도록 점검 문장과 근거 링크로 모은 것입니다. 2026-11-08 ROOT7.2.6.2에서 작성했습니다.

## 우선순위

1. 사용자 지시
2. [기능명세](../../../docs/design/spec/README.md)와 [Backend 설계 문서](../../../docs/design/backend/README.md)
3. 이 스킬
4. 일반 스킬: prisma-patterns, typescript-patterns, security-review, error-handling, api-design, postgres-patterns

규칙이 설계 문서와 다르면 설계 문서를 따르고, 이 스킬을 고칩니다. 일반 스킬이 이 스킬과 다르면 이 스킬을 따릅니다. 설계 문서에 없는 규칙은 "(제안)"으로 표시했습니다. 제안은 사용자 검토 전까지 바꿀 수 있습니다.

## 작업 순서

1. **쓰기 전에:** 바꿀 요청이나 작업에 해당하는 참고 파일을 읽습니다. 요청이 정해져 있으면 [API 명세](../../../docs/design/backend/api/README.md)의 해당 요청(A, B, C 번호)도 읽습니다. 명세에 없는 동작을 만들어 넣지 않습니다.
2. **쓰는 동안:** 요청 처리와 업무 규칙은 시험을 먼저 쓰고 실패를 확인한 뒤 구현합니다([필수 시험](references/07-testing.md)의 BR-TE-18~22). 규칙 번호를 기억해 두고, 규칙과 다르게 해야 하면 멈추고 사용자께 여쭙니다.
3. **마친 뒤:** [점검표](references/checklist.md)로 스스로 점검합니다. 그다음 읽기 전용 검토 에이전트로 독립 검토를 받습니다. 맡길 때 바뀐 파일, 요청 번호, 시험 대응표(BR-TE-22)를 함께 넘깁니다. 검토 결과와 남은 문제를 사용자께 보고합니다.

## 참고 파일

| 파일 | 규칙 번호 | 내용 |
|---|---|---|
| [구조와 계층](references/01-structure.md) | BR-ST | 폴더, 계층, Fastify 플러그인, 스키마 |
| [데이터 정합성](references/02-data-integrity.md) | BR-DI | 검사 순서, 트랜잭션, 락 순서, 요청 번호, 버전 비교, 교착 재시도, 시간 한도, Prisma 함정 |
| [보안과 민감값](references/03-security.md) | BR-SE | 세션과 권한 검사, 객체 단위 권한, 응답 필드, 민감값, 로그 가림, 파일과 Chromium |
| [오류와 외부 호출](references/04-errors-external.md) | BR-ER | 오류 코드, 오류 변환 위치, 저장 여부, 외부 호출의 시간 한도와 재시도 |
| [운영](references/05-operations.md) | BR-OP | 설정, 시작과 종료, 연결 풀, 예약 작업, 상태 확인, 로그 |
| [스타일](references/06-style.md) | BR-SY | TypeScript, 이름, Prisma 사용, 시각과 날짜 |
| [필수 시험](references/07-testing.md) | BR-TE | 시험을 먼저 쓰는 범위와 순서, 요청마다 갖출 시험, 실제 DB로 할 동시성 시험 |
| [넘어온 항목 대조](references/08-carryover.md) | | 설계 문서가 "Backend 검토 harness"로 넘긴 항목과 규칙 번호의 대응 |
| [개발 환경 단계로 넘길 것](references/09-handoff.md) | | 설정 파일과 시험 도구로 옮길 규칙 |
| [점검표](references/checklist.md) | | 작업을 마칠 때 보는 짧은 목록 |

## 하지 않는 것

- 명세와 설계 문서에 없는 기능, 요청, 필드를 더하지 않습니다.
- 규칙 문장을 이 스킬에 길게 옮겨 적지 않습니다. 원본 링크를 따라가 읽습니다.
- 실제 환자 자료, 비밀번호, 키를 코드, 시험 자료, 로그, 문서에 넣지 않습니다.
