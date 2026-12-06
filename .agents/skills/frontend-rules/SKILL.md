---
name: frontend-rules
description: 산재환자 노무 관리 프로그램의 Frontend(fe/, React, TypeScript, Vite, TanStack Query, rhwp, Electron 화면) 코드를 쓰거나 고치거나 검토할 때 따르는 프로젝트 규칙입니다. 폴더와 계층, 상태와 저장 흐름(요청 번호, 결과 확인, 충돌, 미저장 이동), 민감값, 화면 표시와 접근성, 편집기 연결, 스타일, 필수 시험을 설계 문서 근거와 함께 점검표로 제공합니다.
---

# frontend-rules

이 프로젝트의 Frontend 코드를 쓸 때 따르는 규칙입니다. 규칙의 원본은 설계 문서이고, 이 스킬은 그 규칙을 코드로 옮길 때 빠짐없이 지키도록 점검 문장과 근거 링크로 모은 것입니다. 2026-11-10 ROOT7.4.6.2에서 작성했습니다.

화면이 **어떻게 동작하는지**는 [ux-rules](../ux-rules/SKILL.md)와 [인터랙션 설계](../../../docs/design/ux/interaction.md), **어떻게 보이는지**는 [design-rules](../design-rules/SKILL.md)와 [DESIGN.md](../../../DESIGN.md)가 정합니다. 이 스킬은 그 결정을 **코드로 어떻게 옮기는지**를 정합니다.

## 우선순위

1. 사용자 지시
2. [기능명세](../../../docs/design/spec/README.md), [IA](../../../docs/design/ia/ia.md), [Frontend 설계 문서](../../../docs/design/frontend/README.md), [API 명세](../../../docs/design/backend/api/README.md)
3. [ux-rules](../ux-rules/SKILL.md), [design-rules](../design-rules/SKILL.md), [DESIGN.md](../../../DESIGN.md), [인터랙션 설계](../../../docs/design/ux/interaction.md)
4. 이 스킬
5. 일반 스킬: [react-testing](../react-testing/SKILL.md), [frontend-a11y](../frontend-a11y/SKILL.md), [click-path-audit](../click-path-audit/SKILL.md), [typescript-patterns](../typescript-patterns/SKILL.md), [e2e-testing](../e2e-testing/SKILL.md), [error-handling](../error-handling/SKILL.md)
6. Impeccable(화면 점검과 다듬기 보조, [AGENTS.md](../../../AGENTS.md)의 범위)

규칙이 설계 문서와 다르면 설계 문서를 따르고, 이 스킬을 고칩니다. 일반 스킬이 이 스킬과 다르면 이 스킬을 따릅니다. 설계 문서에 없는 규칙과 설계 문서가 제안으로 적은 규칙은 "(제안)"으로 표시했습니다. 2026-11-10 사용자 검토("검토 완료")로 제안까지 받아들였고, 바꿀 때는 사용자 확인을 받습니다. 2026-11-10 사용자 결정으로 우선순위와 파일 나눔을 정했습니다([스킬 점검과 구조 정하기](../../../.dev/plans/7/4/6/1/plan.md)).

일반 스킬의 Next.js, 서버 컴포넌트, Zustand, Framer Motion 내용은 이 프로젝트에 해당하지 않습니다.

## 작업 순서

1. **쓰기 전에:** 바꿀 화면의 IA 행, 기능 명세, UI 시안 보드, 그 화면이 부르는 API 요청(A, B, C 번호)을 읽습니다. 그다음 아래 참고 파일 가운데 해당하는 것을 읽습니다. 명세와 시안에 없는 동작을 만들어 넣지 않습니다.
2. **쓰는 동안:** 아래 순서로 만듭니다(2026-11-10 사용자 결정, [필수 시험](references/07-testing.md)의 FR-TE-01~05). 규칙과 다르게 해야 하면 멈추고 사용자께 여쭙니다.
   1. 계산과 흐름(요청 함수, 저장 흐름, 요청 번호, 서버와 함께 쓰는 함수)은 시험을 먼저 쓰고 실패를 확인한 뒤 구현합니다. 한 번 만들면 다음 화면은 다시 쓰지 않습니다.
   2. 화면 동작은 시안 시나리오와 시안 보드를 화면 시험으로 옮겨 먼저 쓰고, 실패를 확인합니다.
   3. 디자인 시스템 부품으로 화면을 만들어 시험을 통과시킵니다.
   4. 화면 모양은 시안 보드와 나란히 캡처해 눈으로 비교합니다.
   5. 여러 화면을 잇는 중요한 흐름만 Playwright 시나리오 시험으로 둡니다.
3. **마친 뒤:** [점검표](references/checklist.md)로 스스로 점검합니다. 그다음 읽기 전용 검토 에이전트로 독립 검토를 받습니다. 맡길 때 바뀐 파일, 화면 번호와 요청 번호, 시험 대응표(FR-TE-06)를 함께 넘깁니다. 검토 결과와 남은 문제를 사용자께 보고합니다.

## 참고 파일

| 파일 | 규칙 번호 | 내용 |
|---|---|---|
| [구조와 계층](references/01-structure.md) | FR-ST | 폴더, 계층, 진입 화면, 주소, `shared` 사용, API 타입 |
| [상태와 저장 흐름](references/02-state-save.md) | FR-SV | 상태를 두는 곳, 요청 함수 한 곳, 요청 번호, 결과 확인, 충돌, 자동 확인, 화면 전체를 바꾸는 응답, 미저장 이동 |
| [보안과 민감값](references/03-security.md) | FR-SE | 주소, 캐시, 브라우저 저장소, 파일, HTML 끼워 넣기, 껍데기 기능, 로그아웃 때 비우기 |
| [화면 표시와 접근성](references/04-ui.md) | FR-UI | 디자인 시스템 부품과 토큰, 안내와 상태, 문구, 초점, 키보드, 라벨 |
| [편집기 연결](references/05-editor.md) | FR-ED | rhwp 감싸기, 채우기, 편집기 저장 단위, 자동 복구 사본, 내려받기와 인쇄 |
| [스타일](references/06-style.md) | FR-SY | TypeScript, 이름, 부품과 훅 작성 |
| [필수 시험](references/07-testing.md) | FR-TE | 시험 도구, 시험을 먼저 쓰는 범위, 갖출 시험, 시나리오 시험 |
| [넘어온 항목 대조](references/08-carryover.md) | | 설계 문서가 7.4로 넘긴 항목과 규칙 번호의 대응 |
| [점검표](references/checklist.md) | | 작업을 마칠 때 보는 짧은 목록 |

## 하지 않는 것

- 명세와 설계 문서에 없는 기능, 화면, 요청, 필드를 더하지 않습니다. 임시 저장, 미저장 복구, 휴지통, 버전 되돌리기는 명세에서 뺀 기능입니다.
- 색, 글꼴, 간격 값을 새로 만들지 않습니다. DESIGN.md를 고치지 않습니다.
- 규칙 문장을 이 스킬에 길게 옮겨 적지 않습니다. 원본 링크를 따라가 읽습니다.
- 실제 환자 자료, 비밀번호, 키를 코드, 시험 자료, 로그, 문서에 넣지 않습니다.
