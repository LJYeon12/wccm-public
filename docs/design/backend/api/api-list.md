# API 목록

[API 명세서 목차](README.md) · [API 대응표와 통합 검토](05-spec-map.md)

문서 작성 상태: 2026-11-07 작성. API 1~4번 문서의 요청 목록 표에서 그대로 옮겼습니다. 요청의 입력, 응답, 오류, 처리 순서는 각 문서에 있습니다. 이 목록과 각 문서가 다르면 각 문서가 맞습니다. 구현 허가나 고객 승인이 아닙니다.

## 한눈에 보기

요청은 모두 74개입니다(2026-11-08 A23을 더함. 그 전에는 73개). 주소는 모두 `/api/v1/`로 시작합니다.

| 묶음 | 문서 | 요청 수 |
|---|---|---|
| 공통 | [공통 규칙](01-common-rules.md) | 1 |
| 계정·인증·관리자 | [계정·인증·관리자 API](02-accounts-auth.md) | 22 |
| 환자·사건·검색 | [환자·사건·검색 API](03-patients-cases.md) | 23 |
| 양식·문서 | [양식·문서 API](04-forms-documents.md) | 27 |

| 방식 | 요청 수 | 뜻 |
|---|---|---|
| `GET` | 24 | 읽기 |
| `POST` | 36 | 만들기, 이름 붙은 행동, 민감값이나 파일 때문에 POST로 보내는 읽기 |
| `PUT` | 9 | 저장 충돌 비교 단위 하나를 통째로 저장 |
| `DELETE` | 4 | 지우기 |

"부를 수 있는 사람"의 "업무에 들어간"은 로그인했고 첫 비밀번호 변경과 관리자 이메일 인증까지 마친 계정입니다([2번 문서 1절](02-accounts-auth.md#1-요청-목록)). 모든 요청이 따르는 머리글, 요청 번호, 오류 모양은 [공통 규칙](01-common-rules.md)에 있습니다.

## 공통

| 번호 | 방식 | 주소 | 부를 수 있는 사람 | 화면 | 명세 |
|---|---|---|---|---|---|
| - | `POST` | `/api/v1/requests/{requestId}/check` | 로그인한 모든 계정 (업무 진입 전 포함) | 저장이 있는 모든 화면 | FS-10-01 |

응답이 끊긴 저장의 결과를 확인합니다([공통 규칙 4절](01-common-rules.md#4-저장-결과-확인-u3)).

## 계정·인증·관리자

자세한 내용: [계정·인증·관리자 API](02-accounts-auth.md)

| 번호 | 방식 | 주소 | 부를 수 있는 사람 | 화면 | 명세 |
|---|---|---|---|---|---|
| A1 | `GET` | `/api/v1/setup` | 누구나 | 앱 시작 | FS-09-01 |
| A2 | `POST` | `/api/v1/setup` | 누구나 (최초 설정 전에만) | S-00 | FS-09-01 |
| A3 | `POST` | `/api/v1/auth/login` | 누구나 | S-01 | FS-09-01 |
| A4 | `POST` | `/api/v1/auth/logout` | 로그인한 사람 | 모든 화면 | FS-09-01 |
| A5 | `GET` | `/api/v1/me` | 로그인한 사람 (업무 진입 전 포함) | 모든 화면, S-10 | FS-08-01, FS-03-05 |
| A6 | `POST` | `/api/v1/me/initial-password` | 비밀번호 변경이 남은 본인 | S-02 | FS-09-02, FS-09-07 |
| A7 | `PUT` | `/api/v1/me/password` | 업무에 들어간 본인 | S-10 | FS-09-06 |
| A8 | `POST` | `/api/v1/me/password-verification` | 로그인한 관리자 본인 | S-03 | FS-09-08 |
| A9 | `POST` | `/api/v1/me/recovery-email/code` | 관리자 본인 | S-03, S-10 | FS-09-08 |
| A10 | `POST` | `/api/v1/me/recovery-email/verify` | 관리자 본인 | S-03, S-10 | FS-09-08 |
| A11 | `POST` | `/api/v1/password-resets` | 누구나 | S-04 | FS-09-09 |
| A12 | `POST` | `/api/v1/password-resets/inspect` | 누구나 (링크를 가진 사람) | S-04 | FS-09-09 |
| A13 | `POST` | `/api/v1/password-resets/complete` | 누구나 (링크를 가진 사람) | S-04 | FS-09-09 |
| A14 | `GET` | `/api/v1/staff-accounts` | 관리자 | S-50 | FS-09-02~05, 07 |
| A15 | `POST` | `/api/v1/staff-accounts` | 관리자 | S-50 | FS-09-02 |
| A16 | `PUT` | `/api/v1/staff-accounts/{id}/name` | 관리자 | S-50 | FS-09-04 |
| A17 | `POST` | `/api/v1/staff-accounts/{id}/suspend` | 관리자 (자기 계정 제외) | S-50 | FS-09-03 |
| A18 | `POST` | `/api/v1/staff-accounts/{id}/resume` | 관리자 | S-50 | FS-09-03 |
| A19 | `POST` | `/api/v1/staff-accounts/{id}/grant-admin` | 관리자 | S-50 | FS-09-05 |
| A20 | `POST` | `/api/v1/staff-accounts/{id}/revoke-admin` | 관리자 (자기 계정 제외) | S-50 | FS-09-05 |
| A21 | `POST` | `/api/v1/staff-accounts/{id}/password-reset` | 관리자 (대상은 직원만) | S-50 | FS-09-07 |
| A22 | `POST` | `/api/v1/staff-accounts/{id}/unlock-login` | 관리자 | S-50 | 인증·권한 설계 4절 |
| A23 | `POST` | `/api/v1/me/recovery-notice/seen` | 로그인한 사람 (업무 진입 전 포함) | 로그인 뒤 첫 화면 | FS-10-09 (2026-11-08 더함, Backend 설계 통합 검토에서 이 목록에 반영) |

## 환자·사건·검색

자세한 내용: [환자·사건·검색 API](03-patients-cases.md)

| 번호 | 방식 | 주소 | 부를 수 있는 사람 | 화면 | 명세 |
|---|---|---|---|---|---|
| B1 | `GET` | `/api/v1/staff-directory` | 업무에 들어간 모든 계정 | S-30, S-32 | FS-08-02, FS-02-06, FS-03-02 |
| B2 | `GET` | `/api/v1/diagnosis-categories` | 업무에 들어간 모든 계정 | S-30, S-31, S-32 | FS-02-04, FS-03-02 |
| B3 | `POST` | `/api/v1/patients/search` | 업무에 들어간 모든 계정 | S-20 | FS-03-01, FS-03-06 |
| B4 | `POST` | `/api/v1/patients/rrn-check` | 업무에 들어간 모든 계정 | S-22 | FS-01-02 |
| B5 | `POST` | `/api/v1/patients` | 업무에 들어간 모든 계정 | S-22 | FS-01-01, FS-01-02 |
| B6 | `GET` | `/api/v1/patients/{patientId}` | 업무에 들어간 모든 계정 | S-21, S-23 | FS-01-03 |
| B7 | `POST` | `/api/v1/patients/{patientId}/rrn/reveal` | 관리자, 또는 그 환자의 사건 하나 이상의 현재 담당자 | S-23 | FS-01-02 |
| B8 | `PUT` | `/api/v1/patients/{patientId}` | 업무에 들어간 모든 계정 | S-23 | FS-01-02, FS-01-03 |
| B9 | `GET` | `/api/v1/patients/{patientId}/cases` | 업무에 들어간 모든 계정 | S-21 | FS-02-02 |
| B10 | `POST` | `/api/v1/cases` | 업무에 들어간 모든 계정 | S-31 | FS-02-01, FS-02-04, FS-02-05 |
| B11 | `GET` | `/api/v1/cases/{caseId}` | 업무에 들어간 모든 계정 | S-32 | FS-02-02, FS-02-06, FS-08-01 |
| B12 | `GET` | `/api/v1/cases/{caseId}/basic` | 업무에 들어간 모든 계정 | S-32 | FS-02-02, FS-02-03 |
| B13 | `PUT` | `/api/v1/cases/{caseId}/basic` | 업무에 들어간 모든 계정 | S-32 | FS-02-03~05, FS-02-09 |
| B14 | `GET` | `/api/v1/cases/{caseId}/progress` | 업무에 들어간 모든 계정 | S-32 | FS-02-06 |
| B15 | `PUT` | `/api/v1/cases/{caseId}/progress` | 업무에 들어간 모든 계정 (진행 중 사건만) | S-32 | FS-02-06, FS-02-07, FS-02-09, FS-08-03 |
| B16 | `GET` | `/api/v1/cases/{caseId}/disaster-log` | 업무에 들어간 모든 계정 | S-32 | FS-02-08 |
| B17 | `PUT` | `/api/v1/cases/{caseId}/disaster-log` | 업무에 들어간 모든 계정 | S-32 | FS-02-08, FS-02-09 |
| B18 | `POST` | `/api/v1/cases/{caseId}/handover` | 관리자 또는 현재 담당자 | S-32 | FS-08-02 |
| B19 | `POST` | `/api/v1/cases/{caseId}/complete` | 관리자 또는 현재 담당자 | S-32 | FS-08-03 |
| B20 | `POST` | `/api/v1/cases/{caseId}/reopen` | 관리자 또는 현재 담당자 | S-32 | FS-08-03 |
| B21 | `DELETE` | `/api/v1/cases/{caseId}` | 관리자 또는 현재 담당자 | S-21 | FS-08-04 |
| B22 | `POST` | `/api/v1/cases/search` | 업무에 들어간 모든 계정 | S-30 | FS-03-02, FS-03-03, FS-03-06 |
| B23 | `GET` | `/api/v1/me/cases` | 업무에 들어간 본인 | S-10 | FS-03-04 |

## 양식·문서

자세한 내용: [양식·문서 API](04-forms-documents.md)

| 번호 | 방식 | 주소 | 부를 수 있는 사람 | 화면 | 명세 |
|---|---|---|---|---|---|
| C1 | `GET` | `/api/v1/common-items` | 관리자 | S-51 | FS-04-04, FS-04-05 |
| C2 | `PUT` | `/api/v1/common-items` | 관리자 | S-51 | FS-04-04 |
| C3 | `DELETE` | `/api/v1/common-items/{itemId}` | 관리자 | S-51 | FS-04-05 |
| C4 | `GET` | `/api/v1/forms` | 관리자 | S-52 | FS-04-01, FS-04-03 |
| C5 | `POST` | `/api/v1/forms` | 관리자 | S-52 | FS-04-01 |
| C6 | `POST` | `/api/v1/forms/{formId}/suspend` | 관리자 | S-52 | FS-04-03 |
| C7 | `POST` | `/api/v1/forms/{formId}/resume` | 관리자 | S-52 | FS-04-03 |
| C8 | `DELETE` | `/api/v1/forms/{formId}` | 관리자 | S-52 | FS-04-03 |
| C9 | `GET` | `/api/v1/forms/{formId}/file` | 관리자 | S-53 | FS-04-02 |
| C10 | `GET` | `/api/v1/forms/{formId}/settings` | 관리자 | S-53 | FS-04-02 |
| C11 | `PUT` | `/api/v1/forms/{formId}/settings` | 관리자 | S-53 | FS-04-02, FS-04-05 |
| C12 | `POST` | `/api/v1/forms/{formId}/settings/checks` | 관리자 | S-53 | FS-04-02 |
| C13 | `POST` | `/api/v1/forms/{formId}/settings/check-pdf` | 관리자 | S-53 | FS-04-02 |
| C14 | `POST` | `/api/v1/forms/{formId}/settings/apply` | 관리자 | S-53 | FS-04-02 |
| C15 | `GET` | `/api/v1/selectable-forms` | 업무에 들어간 모든 계정 | S-41 | FS-06-01, FS-04-03 |
| C16 | `POST` | `/api/v1/cases/{caseId}/document-jobs` | 업무에 들어간 모든 계정 | S-42 | FS-04-05, FS-06-01 |
| C17 | `GET` | `/api/v1/document-jobs/{jobId}` | 작업을 시작한 본인 | S-42 | FS-05-01, FS-05-02, FS-04-04 |
| C18 | `GET` | `/api/v1/document-jobs/{jobId}/forms/{formId}/file` | 작업을 시작한 본인 | S-42, S-45 | FS-06-02 |
| C19 | `GET` | `/api/v1/cases/{caseId}/last-common-values` | 업무에 들어간 모든 계정 | S-42 | FS-05-03 |
| C20 | `GET` | `/api/v1/cases/{caseId}/documents` | 업무에 들어간 모든 계정 | S-32(S-40) | FS-07-01 |
| C21 | `GET` | `/api/v1/documents/{documentId}` | 업무에 들어간 모든 계정 | S-45, S-43 | FS-07-03 |
| C22 | `GET` | `/api/v1/documents/{documentId}/file` | 업무에 들어간 모든 계정 | S-45, S-43 | FS-07-03, FS-07-05, FS-07-06 |
| C23 | `GET` | `/api/v1/documents/{documentId}/edit-values` | 업무에 들어간 모든 계정 | S-42 | FS-07-03, FS-01-03, FS-05-02 |
| C24 | `POST` | `/api/v1/cases/{caseId}/documents` | 업무에 들어간 모든 계정 | S-45, S-43 | FS-07-01, FS-07-02, FS-05-04 |
| C25 | `PUT` | `/api/v1/documents/{documentId}` | 업무에 들어간 모든 계정 | S-45, S-43 | FS-06-04, FS-07-02, FS-05-04 |
| C26 | `DELETE` | `/api/v1/documents/{documentId}` | 업무에 들어간 모든 계정 | S-32(S-40) | FS-07-07 |
| C27 | `POST` | `/api/v1/documents/export` | 업무에 들어간 모든 계정 | S-45 | FS-07-05 |

## 관련 문서

- [API 명세서 목차](README.md)
- [API 대응표와 통합 검토](05-spec-map.md)
- [기능 명세](../../spec/README.md)
