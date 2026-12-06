# 넘어온 항목 대조

여러 설계 문서가 "Backend 검토 harness"로 넘긴 항목입니다(2026-11-08 docs 전체 검색). 2026-11-08 harness의 목표가 "검토 harness"에서 "개발 harness"로 바뀌었고, 넘어온 항목은 모두 이 규칙으로 받습니다. 항목마다 규칙 번호와 시험 번호를 연결합니다. 실제 동작 확인은 구현과 시험 단계의 일입니다.

| 넘긴 곳 | 항목 | 규칙 | 시험 |
|---|---|---|---|
| [API 공통 규칙 4절](../../../../docs/design/backend/api/01-common-rules.md#4-저장-결과-확인-u3) | 결과 확인의 "닫음" 행이 원래 요청을 기다리는 동작 | BR-DI-04 | BR-TE-13 |
| [API 공통 규칙 10절](../../../../docs/design/backend/api/01-common-rules.md#10-교착-오류와-재시도) | 교착과 재시도의 기록, 락 순서를 어긴 코드 찾기 | BR-DI-07, BR-DI-14, BR-OP-08 | BR-TE-14 |
| [API 공통 규칙 12절](../../../../docs/design/backend/api/01-common-rules.md#12-넘기는-것) | 결과 확인의 닫음 행 동작, 교착 재시도, 락 순서 검사 | BR-DI-04, BR-DI-07, BR-DI-14 | BR-TE-13, BR-TE-14 |
| [계정 API 8절](../../../../docs/design/backend/api/02-accounts-auth.md#8-넘기는-것) | A9 발송 실패 뒤 인증 행 지우기 | BR-ER-03 | BR-TE-16 |
| 같은 곳 | 이름 중복 제약 뒤 한 번 더 하기 | BR-DI-22 | |
| 같은 곳 | 관리자로 바뀌면 다시 하기 | BR-DI-02 | |
| [환자·사건 API 2절](../../../../docs/design/backend/api/03-patients-cases.md#2-이-문서에서-쓰는-공통-모양) | 응답에 DB 행을 그대로 보내지 않기(M3) | BR-SE-04, BR-ST-05 | BR-TE-07 |
| [환자·사건 API 12절](../../../../docs/design/backend/api/03-patients-cases.md#12-넘기는-것) | B15 구간 담당자 계정 락, B21 `FOR UPDATE`, 환자 행 락의 자리 | BR-DI-07, BR-DI-11 | BR-TE-09 |
| 같은 곳 | B5 중복 제약 뒤 기존 환자 다시 읽기 | BR-DI-22 | |
| 같은 곳 | 목록에서 사건마다 따로 읽지 않기(M4) | BR-SY-09 | |
| 같은 곳 | B13이 병명 행을 지울 때 사건 조건(M9) | BR-DI-19 | |
| [양식·문서 API 1절](../../../../docs/design/backend/api/04-forms-documents.md#1-이-문서의-바탕이-되는-결정-사용자-결정-2026-11-07) | 요청 처리의 임시 파일이 남지 않기 | BR-SE-10 | BR-TE-17 |
| [양식·문서 API 2절](../../../../docs/design/backend/api/04-forms-documents.md#2-요청-목록) | 역할을 락 뒤에 다시 확인(R11) | BR-DI-02 | BR-TE-10 |
| [양식·문서 API 3절](../../../../docs/design/backend/api/04-forms-documents.md#응답을-만드는-방법-스킬-점검-n6-사용자-확인) | `file_key`, `file_sha256`, `session_id`를 응답에 넣지 않기(N6) | BR-SE-04 | BR-TE-07 |
| [같은 문서 3절](../../../../docs/design/backend/api/04-forms-documents.md#삭제-표시한-양식과-공통-항목-스킬-점검-n7-사용자-확인) | 삭제 표시한 행을 빼거나 넣는 조건(N7) | BR-DI-18 | |
| [같은 문서 3절](../../../../docs/design/backend/api/04-forms-documents.md#락-순서에-더할-자리) | 공통 항목과 양식 행의 락 순서, 문서 저장과 공통 항목 삭제의 교착 | BR-DI-07, BR-DI-11 | BR-TE-12 |
| [같은 문서 C2](../../../../docs/design/backend/api/04-forms-documents.md#c2-공통-항목-목록-저장-put-apiv1common-items) | 공통 항목 이름 바꾸기의 두 단계 처리 | BR-DI-23 | |
| [같은 문서 13절](../../../../docs/design/backend/api/04-forms-documents.md#13-넘기는-것) | 파일이 있는 요청의 요청 번호(R8), 저장 실패 때 올린 파일 지우기(R1) | BR-DI-05, BR-DI-21 | BR-TE-15 |
| 같은 곳 | HWPX 압축 한도, Chromium 격리(N5) | BR-SE-09 | |
| 같은 곳 | 삭제하지 않은 것끼리의 중복 금지 색인, `P2002`의 칸 가리기, C3의 항목 조건(N8) | BR-DI-19, BR-DI-20, BR-ER-04 | |
| [DB 공통 규칙 10절](../../../../docs/design/backend/database/01-common-rules.md#10-한-번에-끝나야-하는-일과-행-잠금-후보) | 행 잠금 후보의 검토 | BR-DI-08~12 | BR-TE-08~11 |
| [사람과 사건 데이터](../../../../docs/design/backend/database/02-people-cases.md#6-환자-patients) | 주민번호 앞 7자리의 별도 보관 확인 | BR-SE-07 | |
| [사람과 사건 데이터 정하지 않은 것](../../../../docs/design/backend/database/02-people-cases.md#정하지-않은-것) | 관리자 수 유지 락의 검사 | BR-DI-10 | BR-TE-11 |
| [양식과 문서 데이터](../../../../docs/design/backend/database/03-forms-documents.md) | 공통 항목 삭제와 연결 추가의 실제 락 동작 | BR-DI-11 | BR-TE-12 |
| [DB 통합 검토 6절](../../../../docs/design/backend/database/04-spec-map.md#6-별도-검토) | 잠금 순서와 교착 재시도 | BR-DI-07, BR-DI-14 | BR-TE-14 |
| 같은 곳 | Prisma `@updatedAt`이 저장 기록을 잘못 바꾸지 않기 | BR-DI-17 | |
| [인증·권한 설계 9절](../../../../docs/design/backend/auth-permissions.md#락-순서) | 그래도 생기는 교착의 재시도와 안내 | BR-DI-14 | BR-TE-14 |
| [같은 문서 9절](../../../../docs/design/backend/auth-permissions.md#계정-행의-락-종류) | 상태와 역할을 바꿀 때 `FOR UPDATE` 먼저 | BR-DI-09 | BR-TE-10 |
| [같은 문서 14절](../../../../docs/design/backend/auth-permissions.md#14-넘기는-것) | 잠금 순서와 "상태·역할 변경은 `FOR UPDATE`" 규칙이 모든 처리에서 지켜지는지 | BR-DI-07, BR-DI-09 | BR-TE-10 |
| [구성과 기술 선택](../../../../docs/design/backend/architecture/01-stack-and-structure.md#2026-11-05-사용자-선택-서버-기술) | 행 잠금이 필요한 곳의 검토 | BR-DI-12 | |
