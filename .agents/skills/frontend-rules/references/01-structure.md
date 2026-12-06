# 구조와 계층 (FR-ST)

근거는 [화면 기술과 전체 구조](../../../../docs/design/frontend/01-stack-and-structure.md)(이하 F01), [부품과 화면 나누기](../../../../docs/design/frontend/03-components-screens.md)(F03), [입력·저장 상태와 API 호출](../../../../docs/design/frontend/04-state-and-api.md)(F04), [rhwp 편집기 넣기](../../../../docs/design/frontend/05-editor.md)(F05)입니다.

**기술.** React와 TypeScript, 한 페이지 앱(SPA)은 2026-11-09 사용자 결정(F01), TanStack Query와 직접 만든 저장 흐름도 2026-11-09 사용자 결정(F04)입니다. Vite와 React Router(데이터 라우터)는 F01의 "함께 쓰는 도구 (제안)"입니다. 버전은 [프로젝트 뼈대 만들기](../../../../.dev/plans/7/4/2/plan.md)에서 고정했습니다(`fe/package.json`). React Router는 2026-11-10 사용자 결정으로 7.18.5입니다. 8.x는 이 PC의 Node 22.16을 지원하지 않습니다. `RouterProvider`는 `react-router`에서 가져옵니다(`react-router/dom`에서 가져오면 시험에서 화면 안쪽이 그려지지 않았음).

## 폴더

```text
fe/
  src/
    app/          진입, 라우터, 공통 틀(상단 메뉴, 오류 경계, 미저장 이동 창)
    pages/        화면 단위(S-00~S-53). 화면 하나가 폴더 하나
    features/     업무 묶음별 영역 부품과 요청: accounts, patients, cases, documents, forms, admin
    components/   디자인 시스템 부품(Button, Field, Notice, Dialog 등)
    api/          요청 함수, 요청 번호, 저장 흐름(useSaveFlow), 오류 코드와 문구(messages.ts)
    editor/       rhwp 연결: engine, fill, studio, output
    shell/        껍데기 기능(window.wccmShell) 감싸기
    styles/       디자인 시스템 CSS를 가져오는 곳
  reset/          비밀번호 정하기 진입(/reset). 업무 앱 코드를 싣지 않음
  test/           부품 시험
```

## 규칙

- **FR-ST-01** 진입 화면은 업무 앱(`/`)과 비밀번호 정하기(`/reset`) 둘입니다. `reset/`은 `src/app`, `src/pages`, `src/features`를 가져오지 않습니다. 근거: F01 "진입 화면", F03 4절.
- **FR-ST-02** 화면 하나가 `pages/`의 폴더 하나입니다. 화면 안에서 따로 저장하는 영역(저장 단위)은 `features/`의 부품 하나로 나눕니다. 예: S-32는 기본정보, 진행정보, 재해일지, 작성 문서 네 영역 부품. 근거: F03 4절, F04 1절.
- **FR-ST-03** 화면 주소는 F03 4절의 표대로 씁니다. 표에 없는 주소를 새로 만들지 않습니다. 주소에는 자료 번호(UUID)만 넣습니다(FR-SE-01). 근거: F03 4절.
- **FR-ST-04** 화면 코드는 `fetch`나 `XMLHttpRequest`를 직접 부르지 않고 `api/`의 요청 함수만 씁니다. 근거: F04 3절.
- **FR-ST-05** 화면 코드는 rhwp(`@rhwp/core`, 편집기 화면)를 직접 부르지 않고 `editor/`의 함수만 씁니다. 근거: F05 1절.
- **FR-ST-06** 화면 코드는 `window.wccmShell`을 직접 읽지 않고 `shell/`의 함수만 씁니다. 껍데기 기능이 없으면(예: 브라우저의 `/reset`) 껍데기 없이 동작합니다. 근거: F01 "껍데기 기능".
- **FR-ST-07** 요청과 응답 타입은 서버의 OpenAPI 명세에서 만든 `@wccm/shared`의 타입을 씁니다. 손으로 따로 적지 않습니다. 서버 경로를 바꾸면 루트에서 `npm run api:types`로 다시 만듭니다. 근거: F01 "`fe/` 배치", [넘겨받은 항목 대조표](../../../../docs/design/frontend/02-handoffs.md) 7.4.
- **FR-ST-08** 서버와 같은 규칙으로 계산하는 함수(글자 수 `countChars`, 생년월일 다시 구하기)는 `shared/`에 두고 서버와 화면이 함께 씁니다. 화면에 따로 베끼지 않습니다. 근거: F04 8절. `shared/` 위치는 2026-11-10 사용자 결정.
- **FR-ST-09** 부품의 입력 상태는 부품이 들고 있지 않고 저장 흐름(FR-SV)에서 받아 그리기만 합니다. 근거: F03 3절, F04 2절 "저장 흐름 부품".
- **FR-ST-10** 영역(`features/`)끼리 서로의 내부 부품이나 상태를 직접 가져오지 않습니다. 함께 쓸 것은 `components/`, `api/`, `shared/`로 올립니다. (제안)
