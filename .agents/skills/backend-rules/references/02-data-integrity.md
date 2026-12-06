# 데이터 정합성 (BR-DI)

동시성, 정합성, 무결성 규칙입니다. 대부분 설계 문서에 이미 정해져 있으므로 원본을 읽고 따릅니다.

- API = [API 공통 규칙](../../../../docs/design/backend/api/01-common-rules.md)
- 권한 = [인증·권한 설계](../../../../docs/design/backend/auth-permissions.md)
- DB = [DB 공통 규칙](../../../../docs/design/backend/database/01-common-rules.md)

## 검사 순서

- **BR-DI-01** 자료를 바꾸는 요청은 정해진 순서로 검사합니다. 순서는 세션, 역할, 입력 형식, 트랜잭션 시작과 요청 번호 기록, 락, 대상 존재, 트랜잭션 안 권한과 상태, 버전 비교, DB 제약입니다. 앞에서 막히면 뒤로 가지 않습니다. 근거: [API 8절](../../../../docs/design/backend/api/01-common-rules.md#8-저장-충돌과-삭제를-가르는-순서).
- **BR-DI-02** 락을 잡은 뒤 계정 상태와 역할, 사건 담당자와 상태를 다시 확인합니다(⑤). 요청 시작 때의 확인(①~④)만 믿지 않습니다. 관리자 요청은 관리자인지도 락 뒤에 다시 확인합니다. 근거: [검사 단계](../../../../docs/design/backend/auth-permissions.md#검사-단계), [양식·문서 API 2절의 R11](../../../../docs/design/backend/api/04-forms-documents.md#2-요청-목록).
  - API 명세의 요청별 처리 순서에 "권한과 상태 확인" 칸이 비어 있거나 사건 상태만 적혀 있어도, 계정 상태 다시 확인은 모든 저장에 적용합니다. 근거는 같은 검사 단계 표의 ⑤와 FS-09-03 "중지 직후 처리 중이던 저장" 행입니다. (2026-11-08 검증에서 보완)
  - (제안) 내 계정 행을 잠그는 공통 함수는 잠근 계정의 상태와 역할을 돌려줍니다. 서비스는 계정이 중지됐으면 `SESSION_ENDED`(`account_suspended`)로 답하고, 관리자 판단도 이 값으로 합니다. 요청 시작 때의 `account.role`을 쓰지 않습니다. 오류 코드는 설계 문서에 적혀 있지 않아 제안입니다.

## 트랜잭션과 요청 번호

- **BR-DI-03** 자료를 바꾸는 요청은 `Idempotency-Key`를 받고, 트랜잭션 맨 앞에서 저장 요청 기록에 넣습니다. 같은 번호의 처리, 닫은 번호, 비밀값을 뺀 해시 비교를 원본대로 합니다. 근거: [API 3절](../../../../docs/design/backend/api/01-common-rules.md#3-요청-번호-같은-요청-다시-보내기).
- **BR-DI-04** 결과 확인 요청은 "닫음" 행을 넣어 "처리되지 않음"을 분명히 답합니다. 근거: [API 4절](../../../../docs/design/backend/api/01-common-rules.md#4-저장-결과-확인-u3).
- **BR-DI-05** 파일을 올리는 저장은 파일을 올리기 전에 요청 번호를 먼저 찾아봅니다. 근거: [양식·문서 API의 파일을 올리는 요청](../../../../docs/design/backend/api/04-forms-documents.md#파일을-올리는-요청).
- **BR-DI-06** 트랜잭션 안에서 바깥 호출(객체 저장소, 메일, PDF 만들기, Vault)을 하지 않습니다. 근거: [API 10절 K3](../../../../docs/design/backend/api/01-common-rules.md#10-교착-오류와-재시도).

## 락

- **BR-DI-07** 락은 정해진 순서로만 잡습니다. 순서는 요청 번호 기록, 최초 설정 행, 이름 권고 락, 직원 계정 행, 공통 항목 목록 행, 공통 항목 행, 양식 행, 환자 행, 사건 행, 사건에 딸린 행입니다. 계정 행 여러 개는 계정 번호 순서로 잡습니다. 근거: [락 순서](../../../../docs/design/backend/auth-permissions.md#락-순서).
- **BR-DI-08** 사건에 딸린 저장과 삭제는 사건 행 락(`FOR NO KEY UPDATE`)을 먼저 잡습니다. 근거: [DB 10절](../../../../docs/design/backend/database/01-common-rules.md#10-한-번에-끝나야-하는-일과-행-잠금-후보).
- **BR-DI-09** 업무 저장은 내 계정 행을 `FOR KEY SHARE`로 잡습니다. 계정 상태나 역할을 바꾸는 일은 대상 계정 행을 `FOR UPDATE`로 먼저 잡습니다. 그냥 `UPDATE` 문으로 대신하지 않습니다. 근거: [계정 행의 락 종류](../../../../docs/design/backend/auth-permissions.md#계정-행의-락-종류).
- **BR-DI-10** 관리자 수가 줄 수 있는 일(관리자 중지, 권한 해제)은 최초 설정 행을 먼저 잠근 뒤 관리자 수를 셉니다. 근거: [마지막 관리자 지키기](../../../../docs/design/backend/auth-permissions.md#마지막-관리자-지키기-db-통합-검토-a6).
- **BR-DI-11** 요청별 락 자리는 API 명세의 "처리" 칸을 그대로 따릅니다. 예: B15의 구간 담당자 계정 락, B21의 `FOR UPDATE`, B8의 사건 행 `FOR SHARE`, C16의 공통 항목 목록 행 `FOR SHARE`, 공통 항목 삭제의 `FOR UPDATE`. 근거: [환자·사건 API](../../../../docs/design/backend/api/03-patients-cases.md), [락 순서에 더할 자리](../../../../docs/design/backend/api/04-forms-documents.md#락-순서에-더할-자리).
- **BR-DI-12** Prisma는 행 잠금을 기본 기능으로 지원하지 않으므로, 트랜잭션 안에서 저장소의 직접 SQL로 잠급니다(BR-ST-03). 근거: [DB 10절](../../../../docs/design/backend/database/01-common-rules.md#10-한-번에-끝나야-하는-일과-행-잠금-후보).

## 충돌, 재시도, 시간 한도

- **BR-DI-13** 저장 충돌은 버전 번호 비교로 막습니다. 고친 행이 0개이면 같은 트랜잭션에서 다시 읽어 삭제와 충돌을 가립니다. 삭제를 충돌보다 먼저 알립니다. 근거: [API 8절](../../../../docs/design/backend/api/01-common-rules.md#8-저장-충돌과-삭제를-가르는-순서), [DB 3절](../../../../docs/design/backend/database/01-common-rules.md#3-저장-충돌-제안).
  - 예외: 사건 행을 먼저 잠근 영역 저장(B13, B15, B17)은 영역 행이 사건과 함께만 지워지므로 0행이면 언제나 `VERSION_CONFLICT`입니다. 근거: [환자·사건 API 7절](../../../../docs/design/backend/api/03-patients-cases.md#7-영역별-저장). (2026-11-08 검증에서 보완)
  - `VERSION_CONFLICT`의 `details`에는 `latestVersion`, `savedByName`, `savedAt`을 넣습니다. 근거: [API 6절](../../../../docs/design/backend/api/01-common-rules.md#6-오류-코드).
- **BR-DI-14** 교착(`40P01`), 직렬화 실패(`40001`), 락 대기 초과(`55P03`)는 트랜잭션 전체를 최대 3번까지 다시 합니다. Prisma `P2034`와 `P2010` 안의 번호를 모두 봅니다. 그래도 실패하면 `SERVER_BUSY`로 답합니다. 근거: [API 10절](../../../../docs/design/backend/api/01-common-rules.md#10-교착-오류와-재시도).
- **BR-DI-15** 시간 한도는 트랜잭션 5초, 명령 4초, 락 대기 3초, 연결 대기 2초, 멈춘 트랜잭션 30초입니다. 근거: 같은 곳.
- **BR-DI-16** 격리 수준은 PostgreSQL 기본값(Read Committed)을 그대로 씁니다. 충돌은 격리 수준이 아니라 락과 버전 비교로 막습니다. (제안. 설계 문서는 락과 버전 비교만 적었고 격리 수준을 따로 적지 않았습니다.)
  - 예외로 [양식 설정 읽기(C10)](../../../../docs/design/backend/api/04-forms-documents.md#c10-설정-읽기-get-apiv1formsformidsettings)는 양식, 판, 칸, 공통 항목을 같은 시점의 값으로 읽기 위해 `Repeatable Read`를 씁니다.

## 저장 기록과 삭제

- **BR-DI-17** 저장자와 저장 시각, 마지막 저장자 이름은 서버가 직접 채웁니다. Prisma `@updatedAt`에 맡기지 않습니다. `updateMany`는 `@updatedAt`을 고치지 않기 때문입니다. 근거: [DB 5절](../../../../docs/design/backend/database/01-common-rules.md#5-저장자와-저장-시각-제안), [DB 통합 검토 6절](../../../../docs/design/backend/database/04-spec-map.md#6-별도-검토).
- **BR-DI-18** 삭제 표시를 쓰는 표(공용 양식, 공통 항목)는 요청마다 삭제한 것을 뺄지 넣을지 정해진 대로 조건(`deletedAt: null`)을 직접 씁니다. 근거: [삭제 표시한 양식과 공통 항목](../../../../docs/design/backend/api/04-forms-documents.md#삭제-표시한-양식과-공통-항목-스킬-점검-n7-사용자-확인).
- **BR-DI-19** 여러 행을 지우는 명령에는 범위 조건(사건 번호, 항목 번호)을 빠뜨리지 않습니다. 예: B13이 병명 행을 지울 때 사건 조건, C3이 지난 값을 지울 때 항목 조건. 근거: [환자·사건 API](../../../../docs/design/backend/api/03-patients-cases.md)(M9), [양식·문서 API](../../../../docs/design/backend/api/04-forms-documents.md)(N8).
- **BR-DI-20** 삭제하지 않은 행끼리의 중복 금지(양식 이름과 파일, 공통 항목 이름, 기본 날짜 하나)는 부분 고유 색인으로 만듭니다. Prisma 스키마로 표현할 수 없으면 직접 쓴 SQL 이전 파일로 만듭니다. 근거: 같은 문서(N8).
- **BR-DI-21** 파일은 덮어쓰지 않고 새 이름으로 올립니다. 놓은 파일과 고아 파일은 8일 뒤 정리 작업이 지웁니다. 저장 실패 때 막 올린 파일은 실패로 답하기 전에 바로 지웁니다. 근거: [DB 1절과 8절](../../../../docs/design/backend/database/01-common-rules.md#1-파일-저장-위치-사용자-결정), [저장 전 채우기 결과](../../../../docs/design/backend/api/04-forms-documents.md#저장-전-채우기-결과를-서버에-두지-않습니다-db-통합-검토-a8)(R1).
- **BR-DI-22** 중복 제약에 걸려 다시 해야 하는 처리(동명이인 번호, 같은 주민번호 환자)는 원본에 적힌 대로 한 번 더 하거나 기존 행을 다시 읽습니다. 근거: [계정 API](../../../../docs/design/backend/api/02-accounts-auth.md), [환자·사건 API](../../../../docs/design/backend/api/03-patients-cases.md)(B5).
- **BR-DI-23** 공통 항목 두 개의 이름을 서로 바꾸는 저장은 목록 행 락 안에서 서버가 먼저 겹침을 확인하고, 바꿀 행의 이름을 두 단계로 고칩니다. 중간에 중복 금지 색인에 걸리지 않게 하기 위해서입니다. 근거: [양식·문서 API C2](../../../../docs/design/backend/api/04-forms-documents.md#c2-공통-항목-목록-저장-put-apiv1common-items).
- **BR-DI-24** 계산 열(`GENERATED ALWAYS AS ... STORED`)은 스키마에 `@default(dbgenerated("<식>"))`로 적습니다. 식은 PostgreSQL이 `\d`로 보여 주는 정규화한 모양(`' '::text`처럼)과 같아야 합니다. 보통 열로 적으면 다음 `migrate dev`가 `DROP DEFAULT`를 만들어 이전이 실패하고, 스키마에서 빼면 열을 지웁니다. `dbgenerated`는 서버 코드가 그 열에 쓰는 것을 막지 못하므로, 쓰지 않는지는 검토로 지킵니다. 부분 고유 색인, 검사 제약, 트리거는 직접 쓴 SQL 이전 파일에 두어도 다음 `migrate dev`가 지우지 않습니다. 개발 DB도 이전 파일로만 바꿉니다. 손으로 바꾸면 다음 `migrate dev`가 DB 초기화를 요구합니다. 근거: [migrate dev 시험](../../../../.dev/spikes/migrate-dev/README.md)(2026-11-11, 7.4.3).
