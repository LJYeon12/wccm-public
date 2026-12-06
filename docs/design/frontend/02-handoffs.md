# Frontend 설계 — 넘겨받은 항목 대조표

[Frontend 설계 안내](README.md)의 일부입니다. 2026-11-09 작성.

## 찾은 방법

`docs/` 전체에서 "Frontend 설계"라는 말이 나오는 줄 57곳을 모았습니다. 같은 항목이 여러 문서에 반복된 것은 한 줄로 합쳤습니다. 여기에 앞 작업([디자인 결정 확인](../../../.dev/plans/7/3/1/plan.md), [설치형 앱 구조와 배포](../../../.dev/plans/7/3/2/plan.md))이 넘긴 항목을 더했습니다.

다른 말("화면에서", "앱이")로 넘긴 항목은 이 검색으로 찾지 못했을 수 있습니다. 빠진 것은 [대조와 통합 검토](../../../.dev/plans/7/3/4/plan.md)에서 다시 찾습니다.

## 맡을 작업

| 번호 | 맡을 곳 |
|---|---|
| 1 | [화면 기술과 전체 구조](../../../.dev/plans/7/3/3/1/plan.md) (이 작업) |
| 2 | [부품과 화면 나누기](../../../.dev/plans/7/3/3/2/plan.md) |
| 3 | [입력·저장 상태와 API 호출](../../../.dev/plans/7/3/3/3/plan.md) |
| 4 | [rhwp 편집기 넣기](../../../.dev/plans/7/3/3/4/plan.md) |
| 7.4 | [개발 환경과 구현 계획](../../../.dev/plans/7/4/plan.md) |

"시안 고치기"는 확정된 결정을 UI 시안과 화면 코드에 반영하는 일입니다. 화면의 동작을 새로 정하는 일이 아닙니다.

## 이미 처리됨

| 항목 | 처리 |
|---|---|
| 설치형 앱 안의 쿠키 동작 | 7.3.2. [인증·권한 설계](../backend/auth-permissions.md) 3절, 14절 |
| 앱의 `Origin` 값(K10), 앱 버전 머리글과 업데이트 방법 | 7.3.2. [공통 규칙](../backend/api/01-common-rules.md) 2절 |
| 앱을 감싸는 도구, 업데이트, 설치 파일 위치 | 7.3.2. [구성과 기술 선택](../backend/architecture/01-stack-and-structure.md), [인프라 관리](../backend/architecture/04-infrastructure.md) |
| 메일 링크가 열리는 곳과 값 넘기기 | 7.3.2. [계정·인증 API](../backend/api/02-accounts-auth.md) 8절 |
| 껍데기 기능 목록 | 1. [화면 기술과 전체 구조](01-stack-and-structure.md) |
| 검색어를 화면 주소에 두는 방식(S-20) | 1. 주소에 두지 않음(제안). [화면 기술과 전체 구조](01-stack-and-structure.md) |
| 검색어 강조에 HTML 문자열을 끼워 넣지 않기(M2) | 1. 원칙으로 정함. 강조 부품의 모양은 2 |

## 2 — 부품과 화면 나누기

2026-11-09 처리: 아래 13개 항목을 모두 [부품과 화면 나누기](03-components-screens.md)에서 다뤘습니다. 이름 합치기는 2절, 강조와 번호는 5절, 시안 고치기는 6절, 안내 화면은 7절에 있습니다.

| 항목 | 출처 |
|---|---|
| 시안의 `.shell-*`와 디자인 시스템의 `.top-nav` 등 이름 합치기 | [디자인 시스템](../system/README.md) "2026-11-08 디자인 결정" |
| 비밀번호 정하기 링크 화면, 업데이트 안내 화면, "앱으로 접속하세요" 화면의 모양과 문구 | [설치형 앱 구조와 배포](../backend/architecture/06-desktop-app.md) |
| 검색어 강조 부품(글자를 나눠 표시) | [환자·사건 API](../backend/api/03-patients-cases.md) 12절 |
| 같은 날 이름 없는 사건의 번호 표시 | 같은 곳 |
| 시안 고치기: S-04 입력 칸을 복구 이메일 주소로 | [계정·인증 API](../backend/api/02-accounts-auth.md) 8절 |
| 시안 고치기: S-50 잠금 표시와 "잠금 풀기" | [인증·권한 설계](../backend/auth-permissions.md) 4절, 14절, [계정·인증 API](../backend/api/02-accounts-auth.md) 8절 |
| 시안 고치기: S-23 "번호 수정"을 `canAccessRrn`에 따라 잠그고 이유 안내, UI 시안 README의 열린 질문을 결정으로 바꾸기 | [환자·사건 API](../backend/api/03-patients-cases.md) 12절 |
| 시안 고치기: S-42 주민번호 가려 보이기와 "번호 수정" 잠금 (2026-11-27 사용자 결정으로 가림은 없어지고 모든 직원에게 전체를 보임, "번호 수정" 잠금은 유지) | [양식·문서 API](../backend/api/04-forms-documents.md) 넘기는 것 |
| 시안 고치기: S-31, S-32 자리 표시 분류(A, B, C)를 실제 분류(부상, 질환, 기타)로 | [환자·사건 API](../backend/api/03-patients-cases.md) 12절, [DB 명세 대응](../backend/database/04-spec-map.md) |
| 시안 고치기: S-53 "동의·서명 칸에는 기본 체크를 둘 수 없습니다" 지우기 | [양식·문서 API](../backend/api/04-forms-documents.md), [양식과 문서 데이터](../backend/database/03-forms-documents.md) 4절 |
| 시안 고치기: S-40 예시 문서 이름 날짜 형식, 양식명 칸에 판본·개정일 함께 보이기(V3) | [DB 명세 대응](../backend/database/04-spec-map.md) |
| 시안 고치기: S-43 안내를 "서명·날인과 의학적 판단 칸은 대신 작성하지 않습니다"로 | 같은 곳 |
| 점검 안내와 첫 로그인 안내의 최종 문구와 위치 | [운영 절차](../../operations/runbook.md) |

## 3 — 입력·저장 상태와 API 호출

2026-11-09 처리: 아래 16개 항목을 모두 [입력·저장 상태와 API 호출](04-state-and-api.md)에서 다뤘습니다. 항목별 위치는 그 문서 끝의 "넘겨받은 항목 대응" 표에 있습니다. 자동 갱신의 조회 기록은 사용자 결정으로 구분해 남기기로 했고, 연락처와 병명의 문서용 표기는 고객 확인으로 남았습니다.

| 항목 | 출처 |
|---|---|
| 화면 문구와 서버 `message`의 관계, 자동 확인 간격의 구현, 요청 번호를 만드는 코드 | [공통 규칙](../backend/api/01-common-rules.md) 5절, 12절 |
| 비밀값만 다른 요청(A6, A7, A10, A21)의 "고치면 새 번호" 규칙과 시험 | 같은 곳 3절 T13 |
| 계정 상태 확인 요청의 주기, `X-Wccm-Role` 변경 처리(U1: 알리고 홈으로, 미저장 입력 버림, 관리자 메뉴 숨김) | [인증·권한 설계](../backend/auth-permissions.md) 3절, 7절 |
| `ACCOUNT_CHANGED` 뒤 목록 다시 읽기 | [계정·인증 API](../backend/api/02-accounts-auth.md) 8절 |
| `SETUP_REQUIRED`(`verify_email`)를 받으면 미저장 입력을 두고 S-03 인증 창 열기 | 같은 곳 T8 |
| `recoveryNotice` 안내를 닫을 때 요청 부르기 | 같은 곳 |
| 글자 수를 서버와 같은 방식으로 세기(코드 포인트, `\r\n`은 한 글자) | [환자·사건 API](../backend/api/03-patients-cases.md) 12절 |
| B11을 1분마다와 창이 앞으로 올 때 부르기, 재개와 완료를 알아채 진행정보 처리 | 같은 곳 |
| 사건 화면 자동 갱신의 조회 기록을 사람이 연 조회와 다르게 표시할지 | [접속 기록](../backend/access-logs.md) |
| 생년월일을 서버와 같은 규칙으로 다시 구하기. 연락처와 병명의 문서용 표기는 고객 확인 | [양식·문서 API](../backend/api/04-forms-documents.md) |
| C3의 `previousListVersion`으로 화면 버전 바꾸기 | 같은 곳 |
| 전체 저장을 하나씩 보내기, 충돌과 미확인 문서는 다시 보내지 않기 | 같은 곳 |
| 문서나 작업이 없다는 답에 B11을 불러 사건 삭제와 문서 삭제 안내 가르기(R2) | 같은 곳 |
| ZIP 받은 뒤 크기를 `Content-Length`와 비교, `X-Wccm-Export-Excluded` 안내 | 같은 곳 |
| 복구 점검 중(`RECOVERY_IN_PROGRESS`, Caddy 응답) 화면 문구와 열린 입력 처리 | [운영 절차](../../operations/runbook.md) 4절, [기술 설계 미정 표](../backend/architecture/05-open-items.md) |
| `APP_UPDATE_REQUIRED`를 받으면 업데이트 안내 화면으로 | [설치형 앱 구조와 배포](../backend/architecture/06-desktop-app.md) |

## 4 — rhwp 편집기 넣기

2026-11-09 처리: 아래 5개 항목을 모두 [rhwp 편집기 넣기](05-editor.md)에서 다뤘습니다. 항목별 위치는 그 문서 9절에 있습니다. 자동 복구 끄기와 Electron 안의 내려받기는 설계를 정했고, 실제 확인은 7.4로 넘겼습니다(사용자 결정).

| 항목 | 출처 |
|---|---|
| 앱 안 rhwp로 채우기, 다시 채우기, 바뀐 값 계산과 반영, 미리보기, 인쇄 | [양식·문서 API](../backend/api/04-forms-documents.md) |
| 편집기 저장이 `DUPLICATE_VALUE`(`name`)로 막히면 실패 안내 안에서 이름 고치기(R14) | 같은 곳 |
| 이미 저장한 문서에 편집이 없으면 저장 버튼 막기. 처음 만든 문서는 예외(FS-06-03) | [양식과 문서 데이터](../backend/database/03-forms-documents.md) |
| rhwp와 브라우저의 자동 복구 기능 끄기 | [DB 명세 대응](../backend/database/04-spec-map.md) |
| HWP와 PDF 내려받기 동작 | [설치형 앱 구조와 배포](../backend/architecture/06-desktop-app.md) |

## 7.4 — 개발 환경과 구현 계획

2026-11-10 더함: 아래 표 밖에, [입력·저장 상태와 API 호출](04-state-and-api.md) 10절(만들 시험)과 12절(대기 시간 등), [rhwp 편집기 넣기](05-editor.md) 10절(Electron 안 rhwp 확인 목록, 사용자 결정으로 넘김)과 6절(CSP 머리글)도 7.4로 넘깁니다.

| 항목 | 출처 |
|---|---|
| 받은 파일을 PC 디스크에 남기지 않는지, 편집기 자체 복구 사본이 남지 않는지 실제 확인(설계는 4) | [양식·문서 API](../backend/api/04-forms-documents.md), [API 명세 대응](../backend/api/05-spec-map.md) FS-10-07 |
| 실제 HTTPS, 설치 파일과 SmartScreen, Electron 안의 rhwp, 세션 쿠키 저장 위치 | [설치형 앱 구조와 배포](../backend/architecture/06-desktop-app.md) |
| OpenAPI에서 요청·응답 타입 만들기, 도구 버전 고정 | [화면 기술과 전체 구조](01-stack-and-structure.md) |

## 관련 문서

- [Frontend 설계 안내](README.md)
