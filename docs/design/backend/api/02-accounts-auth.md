# 계정·인증·관리자 API

[API 명세서 목차](README.md)

문서 작성 상태: 2026-11-05 사용자 검토 완료. 구현 허가나 고객 승인이 아닙니다.

고객 승인 상태: 미확인

## 이 문서의 범위

로그인, 업무 진입 전 단계, 본인 계정, 관리자의 직원 계정 관리 요청을 정합니다.

- 명세: [FS-09](../../spec/09-accounts-auth.md) 전체, [FS-08-01](../../spec/08-roles-case-status.md)의 계정 상태와 권한 검사
- 화면: S-00~S-04, S-50, 그리고 S-10 마이페이지의 본인 정보, 본인 비밀번호 변경, 복구 이메일 변경
- 따르는 문서: [API 공통 규칙](01-common-rules.md), [인증·권한 설계](../auth-permissions.md), [사람과 사건 데이터](../database/02-people-cases.md) 1~5절

S-10의 내 담당 사건 목록은 3번 문서에서 다룹니다.

모든 요청은 공통 규칙을 따릅니다. 이 문서에는 요청마다 다른 점만 적습니다. 표시가 없는 항목은 작성자의 **제안**입니다. 요청 번호(`Idempotency-Key`)는 따로 적지 않으면 공통 규칙 3절대로 붙입니다.

## 1. 요청 목록

| 번호 | 요청 | 부를 수 있는 사람 | 화면 | 명세 |
|---|---|---|---|---|
| A1 | `GET /api/v1/setup` | 누구나 | 앱 시작 | FS-09-01 |
| A2 | `POST /api/v1/setup` | 누구나 (최초 설정 전에만) | S-00 | FS-09-01 |
| A3 | `POST /api/v1/auth/login` | 누구나 | S-01 | FS-09-01 |
| A4 | `POST /api/v1/auth/logout` | 로그인한 사람 | 모든 화면 | FS-09-01 |
| A5 | `GET /api/v1/me` | 로그인한 사람 (업무 진입 전 포함) | 모든 화면, S-10 | FS-08-01, FS-03-05 |
| A6 | `POST /api/v1/me/initial-password` | 비밀번호 변경이 남은 본인 | S-02 | FS-09-02, FS-09-07 |
| A7 | `PUT /api/v1/me/password` | 업무에 들어간 본인 | S-10 | FS-09-06 |
| A8 | `POST /api/v1/me/password-verification` | 로그인한 관리자 본인 | S-03 | FS-09-08 |
| A9 | `POST /api/v1/me/recovery-email/code` | 관리자 본인 | S-03, S-10 | FS-09-08 |
| A10 | `POST /api/v1/me/recovery-email/verify` | 관리자 본인 | S-03, S-10 | FS-09-08 |
| A11 | `POST /api/v1/password-resets` | 누구나 | S-04 | FS-09-09 |
| A12 | `POST /api/v1/password-resets/inspect` | 누구나 (링크를 가진 사람) | S-04 | FS-09-09 |
| A13 | `POST /api/v1/password-resets/complete` | 누구나 (링크를 가진 사람) | S-04 | FS-09-09 |
| A14 | `GET /api/v1/staff-accounts` | 관리자 | S-50 | FS-09-02~05, 07 |
| A15 | `POST /api/v1/staff-accounts` | 관리자 | S-50 | FS-09-02 |
| A16 | `PUT /api/v1/staff-accounts/{id}/name` | 관리자 | S-50 | FS-09-04 |
| A17 | `POST /api/v1/staff-accounts/{id}/suspend` | 관리자 (자기 계정 제외) | S-50 | FS-09-03 |
| A18 | `POST /api/v1/staff-accounts/{id}/resume` | 관리자 | S-50 | FS-09-03 |
| A19 | `POST /api/v1/staff-accounts/{id}/grant-admin` | 관리자 | S-50 | FS-09-05 |
| A20 | `POST /api/v1/staff-accounts/{id}/revoke-admin` | 관리자 (자기 계정 제외) | S-50 | FS-09-05 |
| A21 | `POST /api/v1/staff-accounts/{id}/password-reset` | 관리자 (대상은 직원만) | S-50 | FS-09-07 |
| A22 | `POST /api/v1/staff-accounts/{id}/unlock-login` | 관리자 | S-50 | 인증·권한 설계 4절 |
| A23 | `POST /api/v1/me/recovery-notice/seen` | 로그인한 사람 (업무 진입 전 포함) | 로그인 뒤 첫 화면 | FS-10-09 (2026-11-08 백업·복구·운영 통합 검토에서 더함) |

"업무에 들어간"은 [인증·권한 설계 3절](../auth-permissions.md#업무-진입-전-단계-fs-09-01-02-07-08)의 업무 진입 전 단계를 마쳤다는 뜻입니다. 단계가 남은 사람이 다른 요청을 부르면 `SETUP_REQUIRED`로 거절합니다.

## 2. 이 문서에서 쓰는 공통 모양

### 계정 요약 (`AccountSummary`)

A3, A5와 S-50 목록에서 씁니다.

| 필드 | 뜻 |
|---|---|
| `id` | 계정 번호 |
| `loginName` | 로그인 이름 (예: 홍길동(1)) |
| `baseName` | 기본 이름 (예: 홍길동) |
| `role` | `admin` 또는 `staff` |
| `status` | `active` 또는 `suspended` |
| `setupStep` | 업무 진입 전 단계. `change_password`, `verify_email`, 또는 `null`(마침) |

### 화면이 본 계정 상태 (`expected`)

S-50의 처리 요청(A16~A21)은 화면이 목록에서 본 대상의 상태를 함께 보냅니다.

```json
{ "expected": { "baseName": "홍길동", "role": "staff", "status": "active" } }
```

직원 계정 표에는 버전 번호가 없습니다. 그 대신 서버는 대상 계정 행을 잠근 뒤 이 값과 지금 값을 비교합니다. 하나라도 다르면 `ACCOUNT_CHANGED`로 거절하고 지금 상태를 돌려줍니다. 화면 시안 S-50의 "다른 관리자가 이 계정을 먼저 바꿨습니다" 안내가 이 경우입니다. 다른 관리자가 먼저 바꾼 것을 모른 채 덮어쓰는 일을 막습니다(FS-10-02의 취지, FS-09-03의 "대상 이름과 바뀔 상태를 확인").

### 비밀번호 필드

- 모든 비밀번호는 숫자 4~10자입니다. 서버가 `^[0-9]{4,10}$`로 검사합니다([인증·권한 설계 2절](../auth-permissions.md#로그인-입력)).
- "확인" 필드(`…Confirm`)도 서버가 같은지 검사합니다. 다르면 `VALIDATION_FAILED`의 `confirm_mismatch`입니다.
- 비밀번호, 인증번호, 링크 값은 저장 요청 기록의 내용 해시(`body_sha256`)를 만들 때 **빼고** 계산합니다. 숫자 4자리 비밀번호의 해시는 금방 풀리기 때문입니다. 공통 규칙 3절에 이 규칙을 더했습니다.

### 이 문서에서 더한 오류 코드

공통 규칙의 약속대로 [공통 규칙 6절 표](01-common-rules.md#6-오류-코드)에 더했습니다. `LOGIN_FAILED`, `INSTALL_REQUIRED`, `ALREADY_INSTALLED`, `PASSWORD_INCORRECT`, `PASSWORD_REVERIFY_REQUIRED`, `ACCOUNT_CHANGED`, `LAST_ADMIN`, `SELF_ACTION_FORBIDDEN`, `TARGET_NOT_STAFF`, `EMAIL_IN_USE`, `CODE_INCORRECT`, `CODE_EXPIRED`, `CODE_ATTEMPTS_EXCEEDED`, `NO_PENDING_CODE`, `MAIL_SEND_FAILED`, `RESET_LINK_INVALID`입니다.

`SESSION_ENDED`의 `reason`에도 `password_reverify_locked`를 더했습니다. 비밀번호 다시 확인을 여러 번 틀려 잠금 단계에 이르면 그 세션을 끝내기 때문입니다([인증·권한 설계 3절](../auth-permissions.md#비밀번호-다시-확인)).

## 3. 최초 설정과 로그인

### A1. 최초 설정 여부 `GET /api/v1/setup`

앱을 켤 때 S-00과 S-01 중 어디로 갈지 정합니다.

- 응답: `{ "installed": true }` 또는 `{ "installed": false }`
- 다른 정보(관리자 이름, 수)는 보내지 않습니다.

### A2. 최초 관리자 만들기 `POST /api/v1/setup`

| 항목 | 내용 |
|---|---|
| 입력 | `id`(화면이 만든 계정 번호), `name`(1~50자), `password`, `passwordConfirm` |
| 요청 번호 | 붙이지 않습니다. 로그인 전이라 저장 요청 기록을 쓸 수 없습니다(공통 규칙 3절). |
| 처리 | 한 트랜잭션에서 관리자 계정과 최초 설정 기록을 만듭니다. 최초 설정 기록은 한 줄만 들어가므로 동시에 두 명이 보내도 하나만 성공합니다([인증·권한 설계 8절](../auth-permissions.md#8-최초-관리자-설정-보호)). 같은 트랜잭션에서 공통 항목 목록 행(`common_item_list`, id 1)과 기본 날짜 공통 항목(`kind = 'date'`) 하나를 만들고, 저장 기록 열은 최초 관리자로 채웁니다. 두 행은 저장 기록 열의 계정 연결이 필수라 이전 파일에서 넣을 수 없고, 없으면 C2, C3의 목록 행 락이 아무것도 잡지 못합니다(2026-11-11 사용자 결정, ROOT8.1.1 검토 R5). 기본 날짜 항목의 이름은 8.2 착수 때 S-51 시안에서 확인합니다. |
| 성공 응답 | 201. 세션 쿠키를 함께 보냅니다(로그인한 상태). `AccountSummary`의 `setupStep`은 `verify_email`입니다. 화면은 S-03으로 갑니다. |
| 오류 | `ALREADY_INSTALLED`, `VALIDATION_FAILED` |

**응답이 끊겼을 때 (공통 규칙 3절에서 넘겨받음).** 화면은 A1을 부릅니다.

- `installed: false`이면 처리되지 않은 것입니다. 같은 입력으로 다시 보낼 수 있습니다.
- `installed: true`이면 S-01로 보내고 "최초 설정이 끝났습니다. 정한 이름과 비밀번호로 로그인하세요."라고 안내합니다. 끊긴 응답과 함께 세션 쿠키도 받지 못했을 수 있기 때문입니다. 내 요청이 아니라 다른 사람이 먼저 설정한 경우라면 로그인이 되지 않습니다. 이때는 운영 담당자에게 알려야 합니다. 이 위험은 인증·권한 설계 8절의 남는 위험과 같습니다.

이 방법은 원래 요청이 처리 중일 때 "처리되지 않음"으로 잘못 볼 수 있습니다. 그래도 다시 보낸 요청은 `ALREADY_INSTALLED`가 되므로 두 번 만들어지지 않습니다. 화면은 이때도 위와 같이 S-01로 보냅니다.

### A3. 로그인 `POST /api/v1/auth/login`

| 항목 | 내용 |
|---|---|
| 입력 | `loginName`, `password` |
| 요청 번호 | 붙이지 않습니다(공통 규칙 3절). |
| 처리 | [인증·권한 설계 2절과 4절](../auth-permissions.md#4-추측-시도-제한과-잠금)의 순서를 따릅니다. 이름을 정리하고, 시도를 먼저 세고, 비밀번호를 확인합니다. 이름이 없어도 같은 시간이 걸리게 가짜 해시를 계산합니다. 성공하면 새 세션을 만듭니다. |
| 성공 응답 | 200. 세션 쿠키와 `AccountSummary`. 화면은 `setupStep`에 따라 S-02, S-03, S-10으로 갑니다. |
| 오류 | `LOGIN_FAILED`, `LOGIN_LOCKED`(+`Retry-After`), `ACCOUNT_SUSPENDED`(비밀번호가 맞은 뒤에만), `RATE_LIMITED`(접속 주소별 제한), `INSTALL_REQUIRED` |

로그인 응답이 끊기면 화면은 다시 로그인하게 합니다. 세션이 하나 더 생겨도 사용하지 않는 세션은 30분 뒤 끝나므로 문제가 없습니다.

### A4. 로그아웃 `POST /api/v1/auth/logout`

- 이 세션을 끝내고 쿠키를 지웁니다. 응답은 204입니다.
- 요청 번호를 붙이지 않습니다. 이미 끝난 세션이어도 204로 답합니다.

## 4. 본인 계정

### A5. 내 계정과 상태 확인 `GET /api/v1/me`

[인증·권한 설계 3절](../auth-permissions.md#화면이-서버의-변화를-알아채는-방법-제안)의 "계정 상태 확인 요청"입니다(공통 규칙에서 넘겨받음).

| 항목 | 내용 |
|---|---|
| 응답 | `AccountSummary`에 `recoveryEmail`(관리자 본인만, 전체 주소)을 더합니다. 2026-11-08 `recoveryNotice`도 더했습니다. 보여 줄 복구 안내가 있으면 `{ "restoredTo": 시각, "recoveredAt": 시각 }`, 없으면 `null`입니다(A23). |
| 부르는 때 | 화면이 1분마다, 그리고 앱 창이 다시 앞으로 올 때 부릅니다. S-10의 내 정보를 보일 때도 씁니다. |
| 세션 시간 | 이 요청은 미사용 30분 판단의 `last_seen_at`을 고치지 않습니다. 화면을 켜 두기만 해도 세션이 늘어나지 않게 하기 위해서입니다. |
| 오류 | `SESSION_ENDED`(이유 포함). 업무 진입 전 단계에서도 부를 수 있으므로 `SETUP_REQUIRED`는 내지 않고 `setupStep`으로 알립니다. |

화면은 응답의 `role`, `status`, `setupStep`이 바뀌었으면 메뉴와 버튼을 고칩니다. 관리자 권한이 해제됐으면 U1대로 관리자 화면을 닫고 홈으로 갑니다([인증·권한 설계 7절](../auth-permissions.md#7-관리자-권한이-해제된-뒤-열린-관리자-화면-u1-사용자-결정)). 로그인 중에 관리자 권한을 받아 `setupStep`이 `verify_email`이 되면, 열린 화면은 끊지 않고 다음 화면으로 갈 때 S-03으로 보냅니다([IA](../../ia/ia.md)).

**열린 화면에서 저장하려 할 때 (2026-11-07 사용자 결정, API 통합 검토 T8).** 서버는 명세대로 이메일 인증 전의 업무 요청을 `SETUP_REQUIRED`(`verify_email`)로 막습니다(FS-09-05 "새 관리자는 이메일 인증 전 업무 진입을 보류"). 화면은 이 답을 받으면 미저장 입력을 그대로 두고, S-03의 인증을 그 자리의 창으로 엽니다. 창에서 쓰는 요청은 A8, A9, A10이며 업무 진입 전에도 부를 수 있습니다. 인증을 마치면 창을 닫고 하던 화면으로 돌아가며, 사용자가 다시 저장합니다. 저장되지 않았던 요청이므로 새 요청 번호를 씁니다. 인증을 마치지 않고 창을 닫으면 입력은 화면에 남지만 저장할 수 없고, 다른 화면으로 가면 위의 S-03 이동을 따릅니다. 창의 모양과 문구는 Frontend 설계에서 정합니다.

### A6. 첫 비밀번호 변경 `POST /api/v1/me/initial-password`

| 항목 | 내용 |
|---|---|
| 부를 수 있는 사람 | `setupStep`이 `change_password`인 본인. 이미 바꾼 뒤에 다시 오면(예: 다른 창에서 먼저 바꿈) `ACCOUNT_CHANGED`로 답하고 지금 상태를 돌려줍니다. 화면은 그 상태에 맞는 화면으로 갑니다. |
| 입력 | `newPassword`, `newPasswordConfirm`. 현재 비밀번호는 받지 않습니다(방금 로그인에서 확인함, 인증·권한 설계 R5). |
| 처리 | 내 계정 행 `FOR NO KEY UPDATE`. 새 값이 지금 값(초기값)과 같으면 거절합니다. 바꾸고 `must_change_password`를 끕니다. 세션은 그대로 둡니다. |
| 성공 응답 | `AccountSummary`. 관리자이고 인증한 이메일이 없으면 `setupStep`이 `verify_email`입니다. |
| 오류 | `VALIDATION_FAILED`(`format`, `confirm_mismatch`, `same_as_initial`) |

### A7. 본인 비밀번호 변경 `PUT /api/v1/me/password`

| 항목 | 내용 |
|---|---|
| 입력 | `currentPassword`, `newPassword`, `newPasswordConfirm` |
| 처리 | 내 계정 행 `FOR NO KEY UPDATE`. 현재 비밀번호를 확인하고, 새 값이 현재 값과 다른지 확인합니다. 한 트랜잭션에서 비밀번호를 바꾸고, 이 세션을 뺀 나머지 세션을 끝내고(`password_changed`), 쓰지 않은 비밀번호 찾기 링크를 무효로 합니다([인증·권한 설계 11절](../auth-permissions.md#11-세션-종료-범위-정리)). 이 세션의 `password_verified_at`도 지금으로 고칩니다. |
| 성공 응답 | 204. 이 기기는 로그인과 편집을 그대로 유지합니다(FS-09-06). |
| 오류 | `PASSWORD_INCORRECT`, `VALIDATION_FAILED`(`format`, `confirm_mismatch`, `same_as_current`), `SESSION_ENDED`(`password_reverify_locked`) |

`PASSWORD_INCORRECT`는 로그인 실패 횟수에 함께 셉니다(인증·권한 설계 3절의 제안).

**틀린 횟수는 서버가 따로 커밋합니다 (2026-11-07 사용자 결정, API 통합 검토 T4).** 현재 비밀번호를 다시 받는 요청(A7, A8, A9, A19, A20, A21)은 비밀번호가 틀리면 그 요청의 트랜잭션을 취소하고, 실패 횟수만 따로 커밋합니다. 그래서 요청이 취소돼도 횟수는 남습니다. `PASSWORD_INCORRECT`의 `details`에는 잠금까지 남은 횟수(`remainingAttempts`)를 넣고, 화면은 이 값만 보입니다. 화면은 따로 세지 않습니다. 이 실패는 저장 요청 기록에 남기지 않습니다. 같은 요청 번호로 다시 보내면 비밀번호를 다시 검사하고, 틀리면 횟수가 한 번 더 오릅니다. 실제로 비밀번호를 한 번 더 넣은 것이기 때문입니다.

### A8. 비밀번호 다시 확인 `POST /api/v1/me/password-verification`

S-03에서 로그인 5분이 지나 A9가 `PASSWORD_REVERIFY_REQUIRED`를 돌려줄 때만 씁니다(인증·권한 설계 R1). 다른 요청은 현재 비밀번호를 그 요청의 입력으로 함께 받습니다. 확인과 처리 사이에 틈이 없도록 하기 위해서입니다.

- 입력: `password`
- 성공: 204. 세션의 `password_verified_at`을 지금으로 고칩니다.
- 오류: `PASSWORD_INCORRECT`, `SESSION_ENDED`(`password_reverify_locked`)
- 요청 번호를 붙이지 않습니다. 다시 보내도 결과가 같습니다.

### A9. 복구 이메일 인증번호 받기 `POST /api/v1/me/recovery-email/code`

| 항목 | 내용 |
|---|---|
| 부를 수 있는 사람 | 관리자 본인. 이메일 첫 인증 단계(S-03)에서도 부를 수 있습니다. |
| 입력 | `email`, `currentPassword`(아래 조건일 때 필수) |
| 본인 확인 | 첫 등록은 세션의 `password_verified_at`이 5분 안이면 비밀번호를 받지 않습니다. 5분이 지났으면 `currentPassword`가 필요하고, 없으면 `PASSWORD_REVERIFY_REQUIRED`입니다. 주소 변경(이미 인증한 주소가 있음)은 언제나 `currentPassword`가 필요합니다(FS-09-08). |
| 처리 | 주소를 정리합니다(앞뒤 공백 제거, 소문자). 다른 관리자가 이미 쓰는 주소이면 보내기 전에 막습니다. 내 인증 행(없으면 계정 행)을 잠그고 60초 간격과 연속 발송 상한을 확인합니다. 새 번호를 만들어 인증 행에 넣고(이전 번호는 무효) 발송 기록을 남긴 뒤 커밋합니다. **메일은 커밋 뒤에 보냅니다**(공통 규칙 10절, K3). |
| 발송 실패 | 메일 서비스가 실패를 알리면, 방금 넣은 인증 행을 지우고(60초 간격을 돌려줌) `MAIL_SEND_FAILED`로 답합니다. 같은 트랜잭션에서 저장 요청 기록의 결과도 `MAIL_SEND_FAILED`로 바꿉니다. 결과 확인이 성공(`done`)으로 잘못 답하지 않게 하기 위해서입니다(2026-11-07 API 통합 검토 T5). 사용자는 바로 다시 받을 수 있습니다. 발송 기록은 남겨 연속 5번 상한에 셉니다. 실패를 반복해 상한을 넘기는 일을 막기 위해서입니다. |
| 성공 응답 | 200. `{ "expiresAt": …, "resendAvailableAt": … }` |
| 오류 | `EMAIL_IN_USE`, `PASSWORD_INCORRECT`, `PASSWORD_REVERIFY_REQUIRED`, `RATE_LIMITED`(+`Retry-After`), `MAIL_SEND_FAILED`, `VALIDATION_FAILED`, `ADMIN_REQUIRED`(직원이 부를 때), `SESSION_ENDED`(`password_reverify_locked`) |

이 요청은 커밋 뒤에 메일을 보내므로, 저장 요청 기록에 남는 결과는 "발송 기록을 남김"까지입니다. 응답이 끊겨 결과 확인이 `done`이면 화면은 "인증번호를 보냈습니다. 메일이 오지 않으면 60초 뒤 다시 받으세요."라고 안내합니다. 실제 발송 실패는 확인할 수 없기 때문입니다.

**구현에서 정한 것 (2026-11-14 사용자 결정, ROOT8.2.2 검토 R10, R1, R5).**

- 위 처리 칸의 "내 인증 행(없으면 계정 행)을 잠그고"는 언제나 내 계정 행을 `FOR NO KEY UPDATE`로 잠그는 것으로 했습니다. 60초 간격은 그 뒤 인증 행의 발송 시각을 읽어 확인합니다.
- 인증 행 하나를 고치는 UPDATE로 검사하는 방법([인증·권한 설계 10절](../auth-permissions.md#발송-상한-2026-11-05-일단-채택))을 쓰지 않았습니다. A9, A10, 발송 실패 뒤 지우기가 모두 계정 행 락에서 줄을 서므로 같은 효과입니다.
- 연달아 5번 상한은 메일 발송 기록으로 셉니다.
- 접속 주소별 상한(1시간 20회)은 실제로 보낸 발송만 셉니다. 입력 오류나 60초 간격에 걸려 보내지 않은 요청은 세지 않습니다.
- 발송 실패를 기록하는 중에 DB 오류가 나도 `MAIL_SEND_FAILED`로 답합니다. 이때 요청 기록은 성공으로 남아 결과 확인이 `done`이 되고, 60초 간격도 남을 수 있습니다. 서버 기록에 남깁니다.

### A10. 복구 이메일 인증 `POST /api/v1/me/recovery-email/verify`

| 항목 | 내용 |
|---|---|
| 입력 | `code`(숫자 6자리) |
| 처리 | [인증·권한 설계 10절](../auth-permissions.md#인증번호-확인을-한-명령으로-db-통합-검토-a7)의 한 명령으로 횟수, 만료를 확인하고 횟수를 올립니다. 번호가 맞으면 내 계정 행 `FOR NO KEY UPDATE` 뒤 주소와 첫 인증 시각을 고치고 인증 행을 지웁니다. 주소를 바꾼 경우 쓰지 않은 비밀번호 찾기 링크를 무효로 합니다. 주소 중복 위반은 저장점으로 따로 받아 `EMAIL_IN_USE`로 답하고 기존 주소를 유지합니다(B10). |
| 커밋 뒤 | 주소를 바꾼 경우 예전 주소로 "복구 이메일이 바뀌었습니다" 메일을 보냅니다. 실패해도 변경을 되돌리지 않습니다(인증·권한 설계 10절). |
| 성공 응답 | `AccountSummary`와 `recoveryEmail`. 첫 인증이면 `setupStep`이 `null`이 되어 업무에 들어갑니다. |
| 오류 | `CODE_INCORRECT`(+`remainingAttempts`), `CODE_EXPIRED`, `CODE_ATTEMPTS_EXCEEDED`, `NO_PENDING_CODE`, `EMAIL_IN_USE` |

`CODE_INCORRECT`는 횟수를 올린 기록을 남겨야 하므로 트랜잭션을 커밋한 뒤 답합니다. 그래서 저장 요청 기록에도 남습니다. 같은 요청 번호로 다시 보내면 같은 `CODE_INCORRECT`를 돌려받고 횟수는 다시 오르지 않습니다. 공통 규칙 3절의 "성공한 결과만 남습니다"의 예외이며, 3절에 이 예외를 적었습니다.

**락 순서 (2026-11-14 사용자 결정, ROOT8.2.2 검토 R10).** 처리 칸은 번호를 확인한 뒤 계정 행을 잠근다고 적었습니다. 구현은 내 계정 행 `FOR NO KEY UPDATE`를 먼저 잡고, 그다음 인증번호 확인 명령을 합니다. A9가 계정 행 다음 인증 행 순서이므로, 같은 계정의 두 창에서 A9와 A10이 겹쳐도 교착이 생기지 않게 하기 위해서입니다. 확인 명령은 그대로 한 번이라 번호당 5회 상한도 지켜집니다. 저장점으로 받은 `EMAIL_IN_USE`도 `CODE_INCORRECT`처럼 커밋한 뒤 답하고 저장 요청 기록에 남깁니다.

### A23. 복구 안내 확인 `POST /api/v1/me/recovery-notice/seen`

2026-11-08 백업·복구·운영 통합 검토에서 더했습니다(제안). DB를 과거 시점으로 되돌린 뒤 첫 로그인 안내를 한 번만 보여 주기 위한 요청입니다([운영 절차](../../../operations/runbook.md) 9절, [DB 복구 기록](../database/02-people-cases.md#5-3-복구-기록-recovery_events)).

| 항목 | 내용 |
|---|---|
| 입력 | 없음 |
| 요청 번호 | 붙이지 않습니다. 여러 번 불러도 결과가 같습니다. |
| 처리 | 내 계정의 `recovery_notice_seen_at`을 지금 시각으로 고칩니다. |
| 성공 응답 | 204 |
| 오류 | `SESSION_ENDED` |

화면은 A5의 `recoveryNotice`가 비어 있지 않으면 안내를 보이고, 사용자가 닫으면 이 요청을 부릅니다. 이 요청이 실패하면 다음 로그인 때 안내가 한 번 더 나옵니다. 안내의 모양과 문구는 Frontend 설계에서 정합니다.

## 5. 관리자 비밀번호 찾기 (로그인 전)

세 요청 모두 요청 번호를 붙이지 않습니다. 로그인 전이라 저장 요청 기록을 쓸 수 없습니다(공통 규칙 3절에서 넘겨받음). 응답이 끊겼을 때의 처리를 요청마다 적습니다.

### A11. 재설정 링크 받기 `POST /api/v1/password-resets`

| 항목 | 내용 |
|---|---|
| 입력 | `email` (아래 "확인할 것" 참고) |
| 처리 | 주소로 계정을 찾습니다. 사용 중인 관리자이고 상한 안이면 새 링크를 만들고(이전 링크는 `replaced_at`으로 무효) 발송 기록을 남깁니다. **응답을 먼저 보내고 메일은 그 뒤에 보냅니다.** 응답 시간으로 계정 유무를 알 수 없게 하기 위해서입니다([인증·권한 설계 10절](../auth-permissions.md#발송-상한-2026-11-05-일단-채택)). |
| 성공 응답 | 언제나 202와 같은 안내입니다. 주소가 없거나, 관리자가 아니거나, 중지 계정이거나, 계정별 상한을 넘어도 같습니다. |
| 오류 | 접속 주소별 상한을 넘으면 `RATE_LIMITED`. 계정 유무와 관계없는 제한이라 알려도 됩니다. `VALIDATION_FAILED`(주소 형식) |

응답이 끊기면 화면은 같은 안내를 보이고 "메일이 오지 않으면 잠시 뒤 다시 요청하세요"를 더합니다. 다시 요청하면 이전 링크가 무효가 된다는 시안의 안내는 그대로 둡니다.

**다시 보낼 수 있는 간격은 60초입니다 (2026-11-08 사용자 결정).** 그 전 제안은 15분이었습니다. 15분이면 메일이 늦거나 스팸함으로 간 사람이 15분 동안 새 링크를 받지 못하고, 시안의 안내와도 실제 동작이 어긋났습니다. 60초 안에 다시 요청하면 계정 유무를 숨기기 위해 같은 안내를 보이고 메일은 보내지 않습니다. "1시간 10회" 상한과 "연달아 5번이면 1시간 멈춤"은 그대로입니다([인증·권한 설계](../auth-permissions.md) 10절).

### A12. 링크 확인 `POST /api/v1/password-resets/inspect`

| 항목 | 내용 |
|---|---|
| 입력 | `token` (링크에 든 값) |
| 처리 | 쓸 수 있는 링크인지 **읽기만** 합니다. 사용 처리하지 않습니다(인증·권한 설계 10절). |
| 성공 응답 | 200 `{ "usable": true, "expiresAt": … }`. 계정 이름은 보내지 않습니다. |
| 오류 | `RESET_LINK_INVALID`(`expired`, `used`, `replaced`, `not_usable`) |

링크 값은 주소(경로나 `?` 뒤)가 아니라 요청 내용으로 보냅니다. 서버 접속 기록에 남지 않게 하기 위해서입니다(공통 규칙 9절). 메일의 링크를 눌렀을 때 설치형 앱과 브라우저 중 어디가 열리고 값을 어떻게 이 요청에 넘기는지는 Frontend 설계에서 정합니다.

### A13. 새 비밀번호 정하기 `POST /api/v1/password-resets/complete`

| 항목 | 내용 |
|---|---|
| 입력 | `token`, `newPassword`, `newPasswordConfirm` |
| 처리 | [인증·권한 설계 10절](../auth-permissions.md#비밀번호-찾기-링크를-한-명령으로-db-통합-검토-a7)의 한 명령으로 링크를 사용 처리합니다. 계정 행 `FOR NO KEY UPDATE` 뒤 지금도 사용 중인 관리자인지 확인합니다. 비밀번호를 바꾸고, 그 계정 세션을 모두 끝내고(`email_recovery`), 로그인 잠금을 풉니다. |
| 성공 응답 | 204. 자동 로그인하지 않습니다(FS-09-09). 화면은 S-01로 보냅니다. |
| 오류 | `RESET_LINK_INVALID`, `VALIDATION_FAILED` |

**락 순서 (2026-11-14 사용자 결정, ROOT8.2.2 검토 R10).** 처리 칸은 링크를 사용 처리한 뒤 계정 행을 잠근다고 적었습니다. 구현은 링크의 계정 번호를 잠그지 않고 먼저 읽고, 계정 행 `FOR NO KEY UPDATE`를 잡은 뒤 링크 사용 명령을 합니다. A11, A7, 계정 중지가 계정 행 다음 링크 행 순서이므로 교착을 피하기 위해서입니다. 링크의 계정 번호는 바뀌지 않으므로 먼저 읽어도 안전합니다. 사용 명령은 그대로 한 번이라 두 번 제출해도 한 번만 성공합니다.

응답이 끊기면 화면은 A12를 부릅니다. `used`이면 "비밀번호가 바뀌었을 수 있습니다. 새 비밀번호로 로그인해 보시고, 안 되면 비밀번호 찾기를 다시 요청하세요."라고 안내합니다. 링크는 받은 사람만 가지고 있으므로 `used`는 대부분 내 요청이 처리된 것입니다. `usable`이면 처리되지 않은 것이므로 다시 보낼 수 있습니다.

### S-04의 입력 칸 (사용자 결정, 2026-11-05)

[화면 시안 S-04](../../ui/S04.dc.html)는 "관리자 이름"을 받고, [인증·권한 설계 10절](../auth-permissions.md#비밀번호-찾기-입력-제안)은 "복구 이메일 주소만 받는다"고 제안해 두 문서가 달랐습니다. 사용자께 여쭸고 **복구 이메일 주소**로 정하셨습니다("동의"). 관리자마다 주소가 달라 계정을 하나로 찾을 수 있고, 이름만 아는 사람이 메일을 보내게 만들기 어렵기 때문입니다. 화면 시안은 Frontend 설계에서 고칩니다.

## 6. 직원 계정 관리 (S-50, 관리자)

A14~A22는 모두 관리자만 부릅니다. 직원이 부르면 `ADMIN_REQUIRED`입니다. 처리 요청은 트랜잭션 안에서 내 계정 행을 잠근 뒤 내가 지금도 사용 중인 관리자인지 다시 확인합니다(인증·권한 설계 ⑤).

### A14. 계정 목록 `GET /api/v1/staff-accounts`

| 항목 | 내용 |
|---|---|
| 응답 | `{ "items": [ … ] }`. 직원 수가 많지 않으므로 페이지를 나누지 않습니다. |
| 항목 필드 | `AccountSummary`에 `loginLockedUntil`(로그인 잠금이 풀리는 시각, 잠기지 않았으면 `null`), `emailVerified`(참·거짓), `isSelf`를 더합니다. |
| 보내지 않는 것 | 다른 관리자의 복구 이메일 주소, 비밀번호 관련 값 |

`loginLockedUntil`은 S-50의 잠금 표시에 씁니다. 잠금 표시와 "잠금 풀기"를 시안에 넣는 일은 Frontend 설계로 넘겨져 있습니다([인증·권한 설계 14절](../auth-permissions.md#14-넘기는-것)).

### A15. 계정 만들기 `POST /api/v1/staff-accounts`

| 항목 | 내용 |
|---|---|
| 입력 | `id`(화면이 만든 번호), `name`(1~50자), `initialPassword`, `initialPasswordConfirm` |
| 처리 | 락 순서: 이름 권고 락 → 내 계정 행 `FOR KEY SHARE`. 쓰인 로그인 이름을 읽고 동명이인 번호를 고릅니다([인증·권한 설계 2절](../auth-permissions.md#동명이인-번호-붙이기-사용자-결정-세부는-제안)). `must_change_password`를 켜고 직원으로 만듭니다. 로그인 이름 중복 제약에 걸리면 트랜잭션을 처음부터 한 번 더 합니다. |
| 성공 응답 | 201과 `Location`. `AccountSummary`. 화면은 정해진 `loginName`을 보여 줘 관리자가 직원에게 전달하게 합니다. |
| 오류 | `VALIDATION_FAILED`(`name_length`, `format`, `confirm_mismatch`), `DUPLICATE_VALUE`(`field: "id"`, 화면이 만든 번호가 이미 있음. 화면 코드의 잘못일 때만 남. 2026-11-07 사용자 결정, B5·B10과 같음) |

초기 비밀번호는 응답에 다시 넣지 않습니다. 만든 뒤에는 다시 볼 수 없습니다(FS-09-02).

로그인 이름 중복으로 한 번 더 한 처리도 같은 제약에 걸리면 `SERVER_BUSY`로 답합니다. A16에도 적용합니다(2026-11-14 사용자 결정, 8.2.3 검토 R7).

### A16. 이름 변경 `PUT /api/v1/staff-accounts/{id}/name`

| 항목 | 내용 |
|---|---|
| 입력 | `name`, `expected` |
| 처리 | 락 순서: 새 기본 이름의 권고 락 → 내 계정 행 `FOR KEY SHARE`와 대상 계정 행 `FOR NO KEY UPDATE`(계정 번호 순서). `expected`를 비교합니다. 새 로그인 이름을 정하고 바꿉니다. 과거 저장자 이름과 문서는 그대로입니다(FS-09-04). |
| 성공 응답 | `AccountSummary` |
| 오류 | `ACCOUNT_CHANGED`, `VALIDATION_FAILED`, `TARGET_DELETED`(`account`, 번호가 없을 때) |

정리한 기본 이름이 현재 기본 이름과 같으면 로그인 이름을 그대로 둡니다. 동명이인 번호가 바뀌지 않게 합니다(2026-11-14 사용자 결정, 8.2.3 검토 R7).

### A17. 사용 중지 `POST /api/v1/staff-accounts/{id}/suspend`

| 항목 | 내용 |
|---|---|
| 입력 | `expected` |
| 처리 | [인증·권한 설계 9절](../auth-permissions.md#마지막-관리자-지키기-db-통합-검토-a6)의 순서를 따릅니다. 대상이 관리자이면 최초 설정 행 `FOR UPDATE`를 먼저 잡고, 대상을 뺀 업무에 들어갈 수 있는 관리자 수를 셉니다. 대상 계정 행은 `FOR UPDATE`입니다. 한 트랜잭션에서 상태를 바꾸고, 그 계정 세션을 모두 끝내고(`account_suspended`), 쓰지 않은 링크를 무효로 합니다. |
| 성공 응답 | `AccountSummary` |
| 오류 | `SELF_ACTION_FORBIDDEN`, `LAST_ADMIN`, `ACCOUNT_CHANGED`, `VALIDATION_FAILED`(`target_state`: `expected.status`가 이미 `suspended`) |

직원 계정을 중지하던 중 대상이 관리자로 바뀌어 있으면 트랜잭션을 처음부터 다시 합니다(인증·권한 설계 9절). 담당 사건은 바꾸지 않습니다(FS-09-03).

### A18. 다시 사용 `POST /api/v1/staff-accounts/{id}/resume`

- 입력: `expected`
- 처리: 대상 계정 행 `FOR UPDATE`. 상태만 바꿉니다. 끝난 세션은 되살리지 않습니다(FS-09-03).
- 응답: `AccountSummary`
- 오류: `ACCOUNT_CHANGED`, `VALIDATION_FAILED`(`target_state`: `expected.status`가 이미 `active`)

### A19. 관리자 권한 주기 `POST /api/v1/staff-accounts/{id}/grant-admin`

| 항목 | 내용 |
|---|---|
| 입력 | `currentPassword`(수행 관리자의 비밀번호), `expected` |
| 처리 | 대상 계정 행 `FOR UPDATE`. 대상이 사용 중인 직원인지 확인하고 역할을 바꿉니다. 대상에게 인증한 주소가 이미 있으면 다시 등록하지 않습니다(FS-09-05). |
| 성공 응답 | `AccountSummary`. 인증한 주소가 없으면 대상의 `setupStep`이 `verify_email`이 됩니다. |
| 오류 | `PASSWORD_INCORRECT`, `ACCOUNT_CHANGED`, `VALIDATION_FAILED`(`target_state`: 화면이 보낸 `expected`가 이미 중지 계정이나 관리자), `SESSION_ENDED`(`password_reverify_locked`) |

대상이 그사이 중지되거나 관리자가 됐으면 `expected` 비교에서 `ACCOUNT_CHANGED`입니다. 화면이 처음부터 중지 계정이나 관리자에게 이 요청을 보내면 화면 코드의 잘못이므로 `VALIDATION_FAILED`입니다(2026-11-07 API 통합 검토 T10).

### A20. 관리자 권한 해제 `POST /api/v1/staff-accounts/{id}/revoke-admin`

| 항목 | 내용 |
|---|---|
| 입력 | `currentPassword`, `expected` |
| 처리 | 최초 설정 행 `FOR UPDATE` → 계정 행(대상은 `FOR UPDATE`). 대상을 뺀 관리자 수를 셉니다. 역할만 직원으로 바꾸고 쓰지 않은 링크를 무효로 합니다. 세션은 끝내지 않습니다. 담당 사건과 사용 상태도 바꾸지 않습니다(FS-09-05). |
| 성공 응답 | `AccountSummary` |
| 오류 | `SELF_ACTION_FORBIDDEN`, `LAST_ADMIN`, `PASSWORD_INCORRECT`, `ACCOUNT_CHANGED`, `VALIDATION_FAILED`(`target_state`: `expected.role`이 이미 `staff`), `SESSION_ENDED`(`password_reverify_locked`) |

A17, A18, A20의 `target_state`는 화면이 이미 처리 후 상태인 대상을 보낸 경우입니다. 화면이 본 상태와 현재 상태가 그사이 달라진 경우는 `ACCOUNT_CHANGED`로 구분합니다(2026-11-14 사용자 결정, 8.2.3 검토 R1).

### A21. 직원 비밀번호 재설정 `POST /api/v1/staff-accounts/{id}/password-reset`

| 항목 | 내용 |
|---|---|
| 입력 | `currentPassword`(수행 관리자), `newPassword`, `newPasswordConfirm`, `expected` |
| 처리 | 대상 계정 행 `FOR NO KEY UPDATE`. 대상이 직원인지 확인합니다. 한 트랜잭션에서 비밀번호를 바꾸고, `must_change_password`를 켜고, 그 계정 세션을 모두 끝내고(`password_reset`), 로그인 잠금을 풉니다. |
| 성공 응답 | 204. 화면은 "직원에게 직접 전달하세요"를 안내합니다. |
| 오류 | `TARGET_NOT_STAFF`, `PASSWORD_INCORRECT`, `ACCOUNT_CHANGED`, `VALIDATION_FAILED`, `SESSION_ENDED`(`password_reverify_locked`) |

중지 계정도 재설정할 수 있지만, 재설정만으로는 로그인할 수 없습니다(FS-09-07).

대상 행을 잠그고 수행 관리자의 비밀번호와 대상 존재를 확인한 뒤, `expected` 비교를 대상의 직원 여부 검사보다 먼저 합니다. 그사이 관리자가 된 대상은 `ACCOUNT_CHANGED`로 답하고 현재 상태를 돌려줍니다. `expected`와 현재 상태가 같은 관리자에게 요청한 경우는 `TARGET_NOT_STAFF`입니다(2026-11-14 사용자 결정, 8.2.3 검토 R4).

### A22. 로그인 잠금 풀기 `POST /api/v1/staff-accounts/{id}/unlock-login`

- 입력: 없음. 비밀번호 다시 확인을 받지 않습니다(인증·권한 설계 4절).
- 처리: 대상의 지금 로그인 이름으로 로그인 시도 기록 행의 실패 수와 대기 단계를 0으로 돌립니다. 행이 없으면 아무것도 하지 않고 성공으로 답합니다.
- 응답: 204
- 오류: `TARGET_DELETED`(`account`)

대상 계정 행은 `FOR SHARE`로 잠급니다. 내 계정 행의 `FOR KEY SHARE`와 함께 계정 번호 순서로 잠가 처리 중 이름 변경을 막습니다(2026-11-14 사용자 결정, 8.2.3 검토 R7).

## 7. 명세 대응

| 명세 | 다루는 요청 |
|---|---|
| FS-09-01 | A1, A2, A3, A4, A5(시간 제한, 중지 차단) |
| FS-09-02 | A15, A6 |
| FS-09-03 | A17, A18 |
| FS-09-04 | A16 |
| FS-09-05 | A19, A20, A5(열린 화면 갱신) |
| FS-09-06 | A7 |
| FS-09-07 | A21, A6 |
| FS-09-08 | A8, A9, A10 |
| FS-09-09 | A11, A12, A13 |
| FS-08-01 (계정 부분) | 모든 요청의 세션과 계정 검사, A5 |

| 화면 | 다루는 요청 |
|---|---|
| S-00 | A1, A2 |
| S-01 | A1, A3 |
| S-02 | A6, A4 |
| S-03 | A8, A9, A10, A4 |
| S-04 | A11, A12, A13 |
| S-50 | A14~A22 |
| S-10 (본인 정보 부분) | A5, A7, A9, A10 |

## 8. 넘기는 것

| 항목 | 넘길 곳 |
|---|---|
| 메일 링크를 눌렀을 때 열리는 곳과 링크 값을 A12, A13에 넘기는 방법 | Frontend 설계. 2026-11-09 처리: 링크는 `https://<도메인>/reset#<링크 값>`이고 기본 브라우저에서 엽니다. 화면이 `#` 뒤의 값을 요청 내용에 넣습니다(사용자 결정, [설치형 앱 구조와 배포](../architecture/06-desktop-app.md)) |
| S-04 입력 칸을 복구 이메일 주소로 고치는 일 (2026-11-05 사용자 결정) | Frontend 설계 |
| S-50의 잠금 표시와 "잠금 풀기", `ACCOUNT_CHANGED` 뒤 목록 다시 읽기 | Frontend 설계 |
| A9의 발송 실패 뒤 인증 행 지우기, 이름 중복 제약 뒤 한 번 더 하기, 관리자로 바뀌면 다시 하기 | Backend 검토 harness |
| 메일 발송 서비스 선택 | 2026-11-28 사용자 결정: [Amazon SES](../architecture/03-monitoring-mail.md#메일-발송-amazon-ses-사용자-결정). 2026-11-08 선택은 [전환 전 기록](../architecture/oracle-design-history.md#감시와-메일)에 보존 |

## 정하지 않은 것

| 항목 | 확인 주체 |
|---|---|
| 고객 확인 | 고객 (아직 받지 않았습니다) |

## 관련 문서

- [API 공통 규칙](01-common-rules.md)
- [인증·권한 설계](../auth-permissions.md)
- [사람과 사건 데이터](../database/02-people-cases.md)
