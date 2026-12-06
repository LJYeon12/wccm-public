# 보안과 민감값 (BR-SE)

OWASP API Security Top 10 2023과 우리 설계를 대조한 결과는 [Backend 고려 항목 조사](../../../../.dev/notes/research/2026-11-08-backend-dev-considerations.md)에 있습니다.

- API = [API 공통 규칙](../../../../docs/design/backend/api/01-common-rules.md)
- 권한 = [인증·권한 설계](../../../../docs/design/backend/auth-permissions.md)

## 인증과 권한

- **BR-SE-01** 세션은 DB 세션 표로 확인합니다. JWT 같은 서명 토큰으로 바꾸지 않습니다. 근거: [구성과 기술 선택](../../../../docs/design/backend/architecture/01-stack-and-structure.md), [인증·권한 3절](../../../../docs/design/backend/auth-permissions.md#3-로그인-세션).
- **BR-SE-02** 자료마다 권한을 확인합니다(객체 단위 권한, OWASP API1). 사건은 현재 담당자나 관리자인지, 전체 주민번호는 관리자나 그 환자 사건의 현재 담당자인지 봅니다. 주소의 번호만 믿지 않습니다. 근거: [역할별 허용 표](../../../../docs/design/backend/auth-permissions.md#5-역할별-허용-표), [전체 주민번호를 볼 수 있는 사람](../../../../docs/design/backend/api/03-patients-cases.md#전체-주민번호를-볼-수-있는-사람-사용자-결정-2026-11-05).
- **BR-SE-03** 로그인 추측 제한(이름별 잠금, 시도를 먼저 세기, 접속 주소별 제한)과 메일 발송 상한은 원본대로 만듭니다. 그 밖의 일반 요청에는 횟수 상한을 두지 않습니다. 근거: [인증·권한 4절](../../../../docs/design/backend/auth-permissions.md#4-추측-시도-제한과-잠금), [10절](../../../../docs/design/backend/auth-permissions.md#10-인증번호-비밀번호-찾기-링크-메일-발송), [API 10절 K11](../../../../docs/design/backend/api/01-common-rules.md#일반-요청의-횟수-상한-k11-사용자-결정).

## 응답과 민감값

- **BR-SE-04** 응답은 명세에 적은 필드만 골라 만듭니다. DB 행을 그대로 돌려주지 않습니다(M3). 특히 주민번호 암호문과 비교값, `file_key`, `file_sha256`, `session_id`는 어느 응답에도 넣지 않습니다(N6). 응답 스키마로 막습니다(BR-ST-05). 근거: [양식·문서 API의 응답을 만드는 방법](../../../../docs/design/backend/api/04-forms-documents.md#응답을-만드는-방법-스킬-점검-n6-사용자-확인).
- **BR-SE-05** 민감값은 저장 요청 기록의 결과, 오류 응답, 충돌 응답, 주소와 검색 조건, 로그에 넣지 않습니다. 모든 응답에 `Cache-Control: no-store`를 붙입니다. 근거: [API 9절](../../../../docs/design/backend/api/01-common-rules.md#9-민감값을-넣지-않는-곳).
- **BR-SE-06 (제안)** 로그 가림 목록입니다. Fastify 로거(Pino)의 `redact`에 아래를 넣고, 요청 내용(body)은 기록하지 않습니다.
  - 머리글의 `cookie`, `set-cookie`, `authorization`
  - 필드 이름이 `password`, `currentPassword`, `newPassword`, `code`, `token`, `rrn`, `phone`, `address`인 값(어느 깊이에 있든)
  - 로그에 남길 것은 방식, 주소(조건 없이), 상태 코드, 문의 번호, 계정 번호, 처리 시간입니다.
- **BR-SE-07** 주민번호는 암호문과 비교값으로 저장하고, 화면에는 앞 7자리만 보냅니다. 전체 번호는 B7로만 풀어서 보냅니다. 근거: [DB 9절](../../../../docs/design/backend/database/01-common-rules.md#9-주민번호-저장-제안-확인-필요), [사람과 사건 데이터](../../../../docs/design/backend/database/02-people-cases.md#6-환자-patients).
- **BR-SE-08** 키와 비밀값은 시작할 때 Vault에서 받아 메모리에만 둡니다. 코드, 이미지, 설정 파일, 시험 자료에 넣지 않습니다. 근거: [비밀 키의 보관](../../../../docs/design/backend/architecture/02-backup-recovery.md#비밀-키의-보관-2026-11-08-사용자-결정), [서버 접속과 비밀값](../../../../docs/design/backend/architecture/04-infrastructure.md#서버-접속과-비밀값-제안).

## 접속기록

- **BR-SE-15** 환자 정보를 다루는 요청과 로그인, 로그아웃은 접속기록(`access_logs`)을 남기고, 계정과 권한을 바꾸는 요청은 권한 변경 기록(`permission_changes`)도 남깁니다. 바꾸는 요청은 저장과 같은 트랜잭션 맨 끝에서, 읽는 요청은 응답 전에 넣고 실패하면 `SERVER_BUSY`로 답합니다. 기록에는 이름, 주민번호, 연락처, 검색어, 요청 본문을 넣지 않습니다. 요청 처리 중에는 해시를 매기지 않고 락도 잡지 않습니다. 해시는 내보내기 작업이 매깁니다. 근거: [API 공통 규칙 15절](../../../../docs/design/backend/api/01-common-rules.md#15-접속기록-남기기-2026-11-08-사용자-결정), [사람과 사건 데이터 5-4절, 5-5절](../../../../docs/design/backend/database/02-people-cases.md#5-4-접속기록-access_logs), [접속기록과 권한 변경 기록 설계](../../../../docs/design/backend/access-logs.md).

## 파일과 PDF

- **BR-SE-09** HWPX 압축 풀기에는 크기와 파일 수 한도를 둡니다. Chromium은 네트워크와 파일 접근을 막고 격리해서 실행합니다(N5, SSRF 대비). 수치와 실행 방식은 개발 환경 단계에서 정합니다. 근거: [양식·문서 API 넘기는 것](../../../../docs/design/backend/api/04-forms-documents.md#13-넘기는-것).
- **BR-SE-10** 요청 처리에 쓴 임시 파일(올린 파일 버퍼, Chromium 작업 파일, ZIP)은 요청이 끝나면 성공이든 실패든 지웁니다. 근거: [양식·문서 API 1절](../../../../docs/design/backend/api/04-forms-documents.md#1-이-문서의-바탕이-되는-결정-사용자-결정-2026-11-07).
- **BR-SE-11** 한글 파일 이름이 깨지지 않게 서버 언어 설정을 UTF-8로 둡니다. 근거: [시험 결과에서 이어지는 조건](../../../../docs/design/backend/architecture/01-stack-and-structure.md#시험-결과에서-이어지는-조건).

## 요청 경계

- **BR-SE-12** 설치형 앱의 `Origin`과 CSRF 막기는 원본 규칙을 따릅니다. 근거: [CSRF 막기](../../../../docs/design/backend/auth-permissions.md#csrf-막기-제안), [API 12절 K10](../../../../docs/design/backend/api/01-common-rules.md#12-넘기는-것).
- **BR-SE-13 (제안)** 요청 본문 크기 기본 상한을 둡니다. 파일을 받는 요청만 따로 큰 상한을 줍니다. 수치는 개발 환경 단계에서 정합니다(OWASP API4).
- **BR-SE-14 (제안)** 보안 머리글을 공통 플러그인에서 붙입니다. 목록은 개발 환경 단계에서 정합니다(OWASP API8).
