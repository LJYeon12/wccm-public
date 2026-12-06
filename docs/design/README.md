# 설계 문서 안내

> chatgpt 작성

이 폴더에는 기능명세부터 화면 시안과 디자인 시스템, Backend 설계까지의 설계 산출물이 있습니다. 화면 쪽은 설계 단계 순서대로 폴더를 나눴고, Backend 문서는 [backend](backend/README.md) 한 폴더에 있습니다(2026-11-08 문서 정리).

| 순서 | 폴더 | 무엇이 있나요 | 상태 |
|---|---|---|---|
| 1 | [spec](spec/README.md) | 기능명세: 목차, 10개 분야별 명세, 표로 탐색하는 HTML | 노션 v0.3 사용자 답변 반영 |
| 2 | [flow](flow/flows.md) | 업무 흐름도 F-00~F-11 원본과 자동 생성 그림(`drawio/`) | 2026-10-10 사용자 확인 |
| 3 | [ia](ia/ia.md) | 정보 구조(IA): 정보 관계, 메뉴·화면 계층, 역할별 이동, 화면 목록과 대응표. 자동 생성 그림(`drawio/`) | 2026-10-10 사용자 검토 완료 |
| 4 | [ux](ux/uiux.md) | 화면 흐름과 상태, 시안의 검토 범위. [인터랙션 설계](ux/interaction.md): 응답 끊김, 안내 색, 초점, 입력 오류 시점의 공통 규칙과 화면별 상태 점검표 | 검토용 초안. 인터랙션 설계는 2026-11-01 사용자 검토 완료 |
| 5 | [wireframes](wireframes/claude/canvas.json) | Claude Design 시안 21개 보드([테스트](../quality/wireframe-tests/claude/README.md))와 이전 [ChatGPT 시안](wireframes/codex/index.html) | 2026-10-17 자동 테스트 기준 사용자 확인, 직접 검토 남음 |
| 6 | [system](system/README.md) | 디자인 시스템 기초: 토큰(CSS 변수), 기본 컴포넌트, 상태별 [견본 페이지](system/index.html) | 2026-10-18 사용자 검토 완료 |
| 7 | [ui](ui/README.md) | UI 시안 v1: 21개 화면을 클릭되는 Claude Design 보드로 그림([캔버스](ui/canvas.json)) | 2026-11-01 완료 판정, 2026-11-03 사용자 사용성 테스트 통과. 디자인 결정 5개는 2026-11-08 확정 |
| 8 | [backend](backend/README.md) | Backend 설계: [기술 설계](backend/architecture/README.md), [DB 설계](backend/database/README.md), [인증·권한 설계](backend/auth-permissions.md), [API 명세서](backend/api/README.md), [백업·복구·운영 통합 검토](backend/architecture/backup-recovery-review.md) | 각 문서에 사용자 검토 범위가 있음. 고객 승인 전 |
| 9 | [frontend](frontend/README.md) | Frontend 설계: [화면 기술과 전체 구조](frontend/01-stack-and-structure.md), [넘겨받은 항목 대조표](frontend/02-handoffs.md), [부품과 화면 나누기](frontend/03-components-screens.md), [입력·저장 상태와 API 호출](frontend/04-state-and-api.md), [rhwp 편집기 넣기](frontend/05-editor.md). 설치형 앱 껍데기는 [기술 설계](backend/architecture/06-desktop-app.md)에 있음 | 2026-11-10 작성과 대조 완료, 문서마다 사용자 검토 완료. 고객 승인 전 |

업무 규칙의 원본은 1번 기능명세입니다. 다른 문서와 규칙이 다르면 기능명세를 따릅니다. 처음 Backend 문서들은 이 폴더 바로 아래에 낱장으로 있었고, 2026-11-08 `backend/` 폴더로 옮겼습니다.

## 원본과 그림

`flow`와 `ia`의 Markdown 문서가 원본입니다. 각 폴더의 `drawio/`는 원본의 Mermaid 블록에서 만든 draw.io 파일과 SVG·PNG입니다. 그림을 직접 고치지 말고 원본을 고친 뒤 다시 만듭니다.

| 그림 | 다시 만드는 명령 |
|---|---|
| 업무 흐름도 | `node .dev/tools/render-flowchart.mjs <node_modules 경로> --png` |
| 정보 구조 | `node .dev/tools/render-ia.mjs <node_modules 경로> --png` |
| 기능명세 HTML | `node .dev/tools/render-spec.mjs <node_modules 경로>` |

노션의 "플로우 차트"와 "IA" 페이지에는 그림별 draw.io 열기 링크가 있습니다. 원본을 고치면 이 링크도 다시 만듭니다.

## 관련 문서

- [문서 지도](../README.md)
- [디자인 검증 결과](../quality/design-review.md): 6/5 디자인 검증의 UX 리뷰와 대조 결과
- [PRD](../project/prd.md)
