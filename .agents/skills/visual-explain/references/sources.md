# 참고 출처와 설계 선택

스킬의 설계 근거나 확장 방식을 확인할 때 읽습니다. 아래 스킬을 설치하거나 매번 읽을 필요는 없습니다.

2026-10-07에 원문을 확인했습니다. 문장·템플릿·실행 코드를 복사하지 않고 목적과 설계 기준을 참고해 새 지침을 작성했습니다. 원본을 추가로 가져올 때는 그 파일의 라이선스와 저작권 고지를 확인합니다.

| 출처 | 참고한 부분 | 이 스킬에서의 선택 |
|---|---|---|
| [visual-explainer](https://github.com/nicobailon/visual-explainer/blob/main/plugins/visual-explainer/SKILL.md), v0.12.0, [MIT](https://github.com/nicobailon/visual-explainer/blob/main/LICENSE) | 전체 구조부터 보여주기, 그림과 설명 연결, 단계형 설명 | 목적에 맞는 그림과 깊이를 선택합니다. 산출물은 Markdown·Mermaid 등 지정 원본을 기준으로 둡니다. |
| [creating-explainers](https://github.com/analyticalmonk/explain-this/blob/main/skills/creating-explainers/SKILL.md), [MIT](https://github.com/analyticalmonk/explain-this/blob/main/LICENSE) | 작은 예제와 조작으로 작동 원리 설명, 입력 자료에 기반한 구성 | SVG·DOM·Canvas를 내용에 맞게 고릅니다. 자료·독자·학습 목표에 맞는 흐름을 작성합니다. |
| [fact-checking-explainers](https://github.com/analyticalmonk/explain-this/blob/main/skills/fact-checking-explainers/SKILL.md), [MIT](https://github.com/analyticalmonk/explain-this/blob/main/LICENSE) | 주장과 실제 출처를 대조하기, 코드 동작은 구현으로 확인하기 | 그림·분기·수치·설명의 근거를 확인하고 사실·제안·미정·학습용 가정을 구분합니다. |
| [web-artifacts-builder](https://github.com/anthropics/skills/blob/main/skills/web-artifacts-builder/SKILL.md), [Apache-2.0](https://github.com/anthropics/skills/blob/main/skills/web-artifacts-builder/LICENSE.txt) | 상태·라우팅이 있는 복합 HTML과 구성 요소 사용 | 복잡한 요청은 기존 앱 환경을 사용합니다. 빌드 없는 설명 HTML을 기본으로 삼습니다. |

예측·확인 질문·적용 문제는 사용자의 학습 목적을 위한 구성입니다. 학습 효과를 검증한 기능이라는 주장은 하지 않습니다.

이 지침에는 위 스킬의 설치나 실행 호출이 없습니다. 외부 스킬의 특정 폴더·MCP·API 키도 요구하지 않습니다.

추가 형식의 문법이나 실제 도구 사용이 필요하면 해당 공식 문서를 확인합니다.

- [Mermaid 공식 문서](https://mermaid.js.org/intro/)
- [Excalidraw 프로젝트](https://github.com/excalidraw/excalidraw)

확인한 스킬 원문 파일의 Git blob 식별자:

- visual-explainer: `a7f7ea9deccae13e8b88f65c22d792f262ac0c37`
- creating-explainers: `725d1007ae627eec6579e3774ad1c0a729f5edf5`
- fact-checking-explainers: `59cf6e3a20fb3a5b7762bcf6c26bd5436f5c1b7c`
- web-artifacts-builder: `8b39b19f259b4216ecb07574741dd8eaa9863a07`
