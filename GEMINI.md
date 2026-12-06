# Gemini CLI 작업 안내

이 프로젝트의 규칙 원본은 `AGENTS.md`입니다. Gemini CLI는 아래 줄로 같은 규칙을 불러옵니다. 규칙을 바꿀 때는 이 파일이 아니라 `AGENTS.md`를 고칩니다(2026-11-15 병렬 작업 lane 도입 때 추가).

@./AGENTS.md

## 스킬

스킬 원본은 `.agents/skills`에 있습니다. 작업에 맞는 스킬의 `SKILL.md`를 직접 읽고 따릅니다. 예를 들어 계획은 `task-tree`, Backend 코드는 `backend-rules`, Frontend 코드는 `frontend-rules`입니다.

## 훅과 검토 에이전트

Gemini에는 이 프로젝트의 훅과 검토 에이전트 설정이 없습니다. 그래서 시작할 때와 마칠 때 아래 검사를 직접 돌립니다.

```powershell
& .\.agents\skills\task-tree\scripts\check-tree.ps1 -Outline -Lanes
```

Gemini가 만든 결과는 Claude나 Codex의 `backend-reviewer`, `frontend-reviewer`가 검토합니다(AGENTS.md 병렬 작업 절).

## 디자인

화면의 색, 글꼴, 간격은 루트의 `DESIGN.md`를 따릅니다.

@./DESIGN.md
