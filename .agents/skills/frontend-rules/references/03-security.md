# 보안과 민감값 (FR-SE)

근거는 [화면 기술과 전체 구조](../../../../docs/design/frontend/01-stack-and-structure.md)(이하 F01), [부품과 화면 나누기](../../../../docs/design/frontend/03-components-screens.md)(F03), [입력·저장 상태와 API 호출](../../../../docs/design/frontend/04-state-and-api.md)(F04), [rhwp 편집기 넣기](../../../../docs/design/frontend/05-editor.md)(F05), [API 공통 규칙](../../../../docs/design/backend/api/01-common-rules.md)(API), [환자·사건 API](../../../../docs/design/backend/api/03-patients-cases.md), [설치형 앱 구조와 배포](../../../../docs/design/backend/architecture/06-desktop-app.md)입니다.

2026-11-10 [검증](../../../../.dev/plans/7/4/6/4/plan.md)의 원문 대조(F6~F9)와 결정 누락 검토(D7, D8)로 고쳤습니다.

**민감값.** API 9절의 목록 그대로입니다. 비밀번호(현재, 새, 초기), 인증번호, 비밀번호 찾기 링크의 값, 세션 값, 주민번호, 연락처, 주소, 병명과 부위, 진행정보와 재해일지의 글, 작성 문서 내용입니다. 화면에서는 이름과 검색어도 주소에 넣지 않습니다(F01 "화면 이동 규칙").

## 주소와 저장소

- **FR-SE-01** 화면 주소(경로와 `?` 뒤), 이동 기록(history)의 상태 값에 민감값, 이름, 검색어를 넣지 않습니다. 자료 번호(UUID)만 넣습니다. S-20의 검색어는 메모리 안의 작은 저장소에 두고, 뒤로 오면 거기서 되살립니다. S-30의 검색 조건도 주소에 넣지 않습니다. 근거: F01 "화면 이동 규칙", F03 4절, F04 1절, API 9절.
  - 예외: 비밀번호 정하기 링크 `/reset#<링크 값>`은 설계로 정한 모양입니다. 화면은 주소에서 값을 읽은 뒤 곧바로 주소에서 지우고, 그 값을 A12, A13의 요청 내용에 넣습니다. 근거: F03 4절, 설치형 앱 구조와 배포.
- **FR-SE-02** `localStorage`, `sessionStorage`, IndexedDB, 쿠키에 환자 자료, 입력값, 검색어를 넣지 않습니다. 넣어도 되는 것은 S-45 배율 같은 화면 설정뿐입니다. 근거: F04 1절.
- **FR-SE-03** TanStack Query 캐시는 메모리에만 둡니다. 디스크에 저장하는 기능(persister)을 쓰지 않습니다. 근거: F04 1절.
- **FR-SE-04** 받은 파일(HWP, PDF, ZIP)은 메모리의 Blob으로만 다룹니다. 디스크에는 사용자가 저장 창에서 위치를 고른 경우만 남습니다. 다 쓴 Blob 주소는 `URL.revokeObjectURL`로 지웁니다. 근거: F04 1절, F05 7절.
- **FR-SE-05** 로그아웃하거나 세션이 끝나면 TanStack Query 캐시 전체(`queryClient.clear()`), 모든 저장 단위, 확인 예약, 검색 저장소, 받아 둔 Blob과 그 주소를 비웁니다. 근거: F04 7절 "세션이 끝날 때 비우는 것".

## 화면에 그리기

- **FR-SE-06** HTML 문자열을 끼워 넣지 않습니다(`dangerouslySetInnerHTML`, `innerHTML`, `insertAdjacentHTML`, `document.write` 금지). 검색어 강조도 글자를 나눠 `<mark>`와 일반 글자로 그립니다. 환자 이름이나 병명이 코드로 실행되지 않게 하기 위해서입니다. 근거: F01 "`fe/` 배치", F03 5절, [환자·사건 API](../../../../docs/design/backend/api/03-patients-cases.md) 12절 M2. 린트로 막습니다.
- **FR-SE-07** 서버 밖 주소는 `shell/`의 `openExternal`로만 열고, `https://`만 받습니다. 근거: F01 "껍데기 기능". 바깥 주소로 가는 링크에 사용자가 넣은 값을 쓰지 않는 것은 (제안)입니다.
- **FR-SE-08** (제안) `console` 등으로 요청, 응답, 입력값을 기록하지 않습니다. 린트(`no-console`)로 막습니다. 화면에서 오류를 알릴 때 서버의 `message`나 응답 본문을 그대로 보이지 않는 것은 F04 3절입니다(FR-SV-11).

## 전체 주민번호 (결정 누락 D7로 더함)

- **FR-SE-09** 전체 주민번호는 B7로 받은 경우만 화면에 있습니다. 받은 번호는 수정 칸에만 넣고, 저장하거나 취소하면 다시 가립니다. "번호 수정"을 누르지 않은 수정에서는 `rrn`을 보내지 않습니다. 충돌 비교에서는 양쪽 모두 가립니다. "번호 수정"은 관리자와 그 환자 사건의 현재 담당자만 씁니다(`canAccessRrn`). 근거: [환자·사건 API](../../../../docs/design/backend/api/03-patients-cases.md) B7, B8, F03 6절.
  - 예외(2026-11-27 사용자 결정): S-42 문서 값 확인 화면은 C17·C23으로 받은 전체 번호를 모든 직원에게 `000101-1000003` 모양으로 보입니다. 이번 문서용 "번호 수정"만 `canAccessRrn`으로 잠급니다. 근거: [양식·문서 API](../../../../docs/design/backend/api/04-forms-documents.md) D2 문단. 이전 문장은 위 본문 그대로입니다.

## 요청 경계와 편집기

- **FR-SE-10** 요청은 같은 출처로만 보냅니다. 세션 쿠키는 저절로 붙고, 화면 코드가 쿠키나 토큰을 읽거나 다루지 않습니다(쿠키는 `HttpOnly`). 근거: F04 3절, F05 6절. 2026-11-11 확인: 쿠키는 앱 프로필의 `Network\Cookies`에 저장되고, Electron 기본 설정에서는 암호화되지 않습니다. 설치 파일을 만들 때 `EnableCookieEncryption` 퓨즈를 켭니다([설치형 앱 구조와 배포](../../../../docs/design/backend/architecture/06-desktop-app.md), 배포 단계).
- **FR-SE-11** (제안) `VITE_`로 시작하는 환경 변수는 화면 코드에 그대로 들어가므로 비밀값을 넣지 않습니다. 운영 빌드에는 소스맵을 싣지 않습니다. 근거: ECC vite-patterns.
- **FR-SE-12** 편집기 화면은 같은 출처의 `/editor/`에서만 열고, 바깥 사이트에서 글꼴이나 코드를 받지 않습니다. 바깥 연결은 Caddy의 CSP로 막습니다. 근거: F05 6절(사용자 결정). CSP의 `script-src`에는 `'wasm-unsafe-eval'`이 꼭 있어야 합니다. 없으면 편집기와 문서 엔진이 모두 멈춥니다. 시험에서 쓴 전체 값은 F05 10절 아래 "확인 결과"에 있습니다(2026-11-11 [기술 확인 시험](../../../../.dev/plans/7/4/3/plan.md)).
- **FR-SE-13** 편집기의 자동 복구 사본은 끄거나, 편집기를 닫을 때, 로그아웃할 때, 앱을 켤 때 지웁니다(FR-ED-06). 근거: F05 6절.
- **FR-SE-14** Electron과 Chromium이 따로 남기는 것(세션 저장소, 양식 자동 완성, 맞춤법 사전, 충돌 보고)에 환자 자료가 남지 않게 껍데기의 세션 설정에서 해당 기능을 끕니다. 2026-11-11 확인: 자동 완성 파일과 충돌 보고 폴더는 생기지 않았고 세션 저장소는 비어 있었습니다. 맞춤법 사전은 바깥에서 받아 왔고, `webPreferences.spellcheck: false`만으로는 멈추지 않았습니다. `session.setSpellCheckerLanguages([])`와 `setSpellCheckerDictionaryDownloadURL`(서버 출처)을 함께 써야 받지 않습니다([기술 확인 시험](../../../../.dev/plans/7/4/3/plan.md)). 근거: F05 10절. (결정 누락 D8로 더함)

2026-11-10 바꾸기 전 번호: 쿠키·토큰(옛 FR-SE-09)은 FR-SE-10, 환경 변수(옛 FR-SE-10)는 FR-SE-11, 편집기 출처(옛 FR-SE-11)는 FR-SE-12, 복구 사본(옛 FR-SE-12)은 FR-SE-13이 되었습니다. 린트 메시지와 다른 파일의 번호도 함께 고쳤습니다.
