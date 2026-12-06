# 필수 시험 배치

[시험 계획](README.md)

문서 작성 상태: 2026-11-11 초안. 같은 날 사용자 검토 완료.

backend-rules와 frontend-rules가 "반드시 갖출 시험"으로 정한 것을 어느 폴더에, 언제 쓸지 정했습니다. 시험의 내용은 각 규칙 파일이 원본입니다. 여기에는 둘 곳과 쓰는 때만 적습니다.

## 1. Backend 필수 시험

원본: [backend-rules 필수 시험](../../../.agents/skills/backend-rules/references/07-testing.md)

### 자료를 바꾸는 요청마다 (BR-TE-01~07)

자료를 바꾸는 요청 하나를 만들 때마다 그 요청의 시험 파일 안에 아래 일곱 가지를 모두 둡니다. 파일 위치는 `be/test/<영역>/<요청 번호>-<이름>.test.ts`입니다(제안). 영역은 backend-rules의 모듈 이름(accounts, patients, cases, forms, documents, requests)을 따릅니다.

| 규칙 | 내용 | 메모 |
|---|---|---|
| BR-TE-01 | 정상 저장과 저장 확인 정보 | FS-10-03의 저장자·저장 시간도 여기서 확인 |
| BR-TE-02 | 로그인하지 않음, 중지된 계정, 업무 진입 전 단계 | |
| BR-TE-03 | 권한 없음 | 담당이 아닌 직원, 관리자 전용 요청을 부른 직원, 남의 자료 번호 |
| BR-TE-04 | 입력 오류와 모르는 필드 | 명세의 길이 경계는 여기서 확인 |
| BR-TE-05 | 같은 요청 번호 두 번, 내용이 다른 같은 번호, 닫은 번호 | |
| BR-TE-06 | 버전 충돌과 대상 삭제 | 버전을 비교하는 요청만 |
| BR-TE-07 | 민감값이 없음 | `be/test/helpers/sensitive.ts`(7.4.2에서 만듦)로 성공·오류·충돌 응답, 저장 요청 기록, 로그를 함께 검사 |

읽기만 하는 요청(B3, B9, B11, B22, B23 등)은 BR-TE-02, BR-TE-03, BR-TE-07과 명세의 검수 기준을 확인합니다.

### 실제 PostgreSQL로 하는 동시성 시험 (BR-TE-08~14)

| 규칙 | 내용 | 파일(제안) | 쓰는 때 |
|---|---|---|---|
| BR-TE-08 | 같은 사건에 저장 두 건 동시 | `be/test/concurrency/case-save.test.ts` | B13을 만들 때 |
| BR-TE-09 | 담당 변경 또는 완료와 저장이 동시 | `be/test/concurrency/case-action.test.ts` | B18, B19 중 먼저 만드는 것 |
| BR-TE-10 | 계정 중지 또는 권한 해제와 저장이 동시 | `be/test/concurrency/account-stop.test.ts` | A17 또는 A20을 만들 때 |
| BR-TE-11 | 두 관리자가 서로를 동시에 해제 | `be/test/concurrency/last-admin.test.ts` | A20을 만들 때 |
| BR-TE-12 | 문서 저장과 공통 항목 삭제가 동시 | `be/test/concurrency/common-item-delete.test.ts` | C3과 C24가 모두 생긴 때 |
| BR-TE-13 | 결과 확인 요청이 처리 중인 원래 요청과 겹침 | `be/test/concurrency/request-check.test.ts` | 결과 확인 요청을 만들 때 |
| BR-TE-14 | 일부러 만든 교착의 재시도와 `SERVER_BUSY` | `be/test/concurrency/deadlock-retry.test.ts` | `lib/tx`의 재시도를 만들 때 |

동시성 시험은 `be/vitest.config.ts`의 `fileParallelism: false` 아래에서 돕니다. 한 파일 안에서 두 요청을 동시에 보내야 하므로 DB 연결을 두 개 이상 씁니다.

### 바깥 실패 (BR-TE-15~17)

| 규칙 | 내용 | 파일(제안) | 쓰는 때 |
|---|---|---|---|
| BR-TE-15 | 객체 저장소 올리기 실패 | `be/test/external/object-store.test.ts` | C5 또는 C24를 만들 때 |
| BR-TE-16 | 메일 발송 실패 | `be/test/external/mail.test.ts` | A9를 만들 때 |
| BR-TE-17 | 임시 파일이 남지 않음 | `be/test/external/temp-files.test.ts` | 파일을 받는 첫 요청을 만들 때 |

## 2. Frontend 필수 시험

원본: [frontend-rules 필수 시험](../../../.agents/skills/frontend-rules/references/07-testing.md), [입력·저장 상태와 API 호출](../../design/frontend/04-state-and-api.md) 10절

F04 10절의 목록은 frontend-rules에서 FR-TE-07~14로 옮겨져 있습니다. 아래 표의 "F04 10절" 열은 같은 항목의 원래 이름입니다.

| 규칙 | F04 10절 | 파일(제안) | 쓰는 때 |
|---|---|---|---|
| FR-TE-07 | 요청 번호, 비밀값만 다른 요청(T13), 기록에 남는 실패 | `fe/test/api/request-id.test.ts` | 요청 함수를 처음 만들 때. 비밀값 항목은 A6, A7, A10, A21 화면을 만들 때 더함 |
| FR-TE-08 | 결과 확인 | `fe/test/api/save-flow.test.tsx` | `useSaveFlow`를 만들 때. 첫 저장 화면보다 먼저 |
| FR-TE-09 | 충돌 | `fe/test/api/save-flow.test.tsx` | 위와 같음 |
| FR-TE-10 | 자동 확인 | `fe/test/api/auto-check.test.tsx` | A5 또는 B11을 부르는 첫 화면을 만들 때 |
| FR-TE-11 | 화면 전체를 바꾸는 응답 | `fe/test/app/global-responses.test.tsx` | 공통 틀(오류 경계)을 만들 때 |
| FR-TE-12 | 글자 수와 생년월일 | `shared/test/text.test.ts`(있음), `shared/test/birth-date.test.ts` | 함수를 만들 때. 서버 시험도 같은 함수를 씀 |
| FR-TE-13 | C3 목록 버전, 전체 저장 순서와 건너뛰기, R2 가르기, ZIP 크기 비교 | 해당 화면의 시험 파일(S-51, S-45) | 해당 화면을 만들 때 |
| FR-TE-14 | 민감값 | `fe/test/app/sensitive-storage.test.tsx` | 로그인과 로그아웃을 만들 때 |
| FR-TE-15 | 접근성 | 각 부품과 화면 시험 안 | 입력이나 버튼이 있는 부품마다. axe 검사는 `fe/test/helpers/axe.ts` |

**F04 10절에만 있는 문장.** F04 10절 끝의 "시안의 시나리오 시험은 화면 동작의 기준으로 이어 씁니다"는 [시나리오 대응표](02-scenario-map.md)가 맡습니다.

## 3. 7.4.1에서 정한 시험 범위 하한

[시험 계획 5절](README.md#5-시험-범위-하한)에 적었습니다. 요약하면 `be/`만 80%이고, 이미 `npm run check`에 들어 있습니다.

## 4. 작업을 마칠 때의 시험 대응표

기능 하나를 마칠 때 내는 시험 대응표(BR-TE-22, FR-TE-06)는 이 계획의 [명세 대응표](01-spec-map.md)와 [시나리오 대응표](02-scenario-map.md)에서 그 기능의 줄을 가져와 씁니다. 실제로 돌린 시험만 적고, 돌리지 못한 시험은 따로 적습니다. 이 계획에 있는데 쓰지 않은 시험이 있으면 그 이유도 적습니다.
