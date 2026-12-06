# 한결 · 산재환자 서식 자동 작성 프로그램 (공개용 사본)

한 노무법인의 사무실 프로그램입니다. 직원이 환자와 사건 정보를 한 번 입력하면, 산재 서식 8종의 해당 칸이 채워집니다. 2026년 12월 납품했고 직원 약 5명이 씁니다.

- 기간: 2026.09 – 2026.12 · 1인 수주
- 역할: 업무 분석, 기술 결정, 보안·검증 기준, 병합 결정. 코드는 AI 하네스(`AGENTS.md`, `.agents/`)가 구현하고, 구현하지 않은 다른 AI의 검토와 테스트를 통과한 변경만 병합했습니다.
- 스택: TypeScript, React 19, TanStack Query, Fastify 5, Prisma, PostgreSQL, Electron, Playwright

> 공개용 사본입니다. 운영 서버의 배포·감시·인프라 설정, 고객사와 나눈 계약·운영 문서, 고객사용 로고는 뺐습니다. 커밋 기록도 새로 시작했습니다. 그래서 일부 문서의 링크는 열리지 않습니다. 테스트의 주민번호와 연락처는 모두 가짜 값입니다.

## 핵심 코드

| 사례 | 내용 | 코드 |
|---|---|---|
| 사건 중심 흐름 | 한 번 입력한 환자·사건 값을 서식별 칸에 채웁니다 | `be/src/modules/forms/`, `be/src/modules/documents/records.ts`, `shared/src/` |
| 바뀐 칸만 교체 | 환자 정보가 바뀌어 문서를 다시 채울 때 작성자·작성일과 당시 양식을 지킵니다 | `be/src/modules/documents/`, `docs/design/backend/api/04-forms-documents.md` |
| 저장이 끊겨도 이어서 | `Idempotency-Key`로 같은 요청을 한 번만 처리하고, 응답을 잃으면 결과를 다시 확인합니다 | `be/src/lib/tx.ts`, `be/src/modules/requests/` |
| 주민번호 보호 | AES-256-GCM 암호화, 별도 키 HMAC 중복 확인, 접속기록을 남긴 뒤에만 열람 | `be/src/lib/patient-crypto.ts`, `be/src/lib/access-log.ts`, `docs/design/backend/access-logs.md` |
| 격리된 PDF 변환 | 외부와 막은 Chromium에서 서식을 PDF로 만듭니다 | `be/src/lib/chromium-pdf.ts`, `be/src/lib/pdf.ts` |
| 설치형 앱 | Electron 앱이 화면을 서버에서 받아 재설치 없이 고칩니다 | `desktop/` |
| 설계와 결정 | 요구사항, 기능명세, 결정 기록 | `docs/requirements/`, `docs/design/spec/`, `docs/decisions/decisions.md` |

---

## 개발 환경

작업 규칙은 [AGENTS.md](AGENTS.md), 제품 문서는 [문서 지도](docs/README.md)에 있습니다.

## 폴더

| 폴더 | 내용 |
|---|---|
| `be/` | 서버. Node.js, TypeScript, Fastify, Prisma, PostgreSQL |
| `fe/` | 화면. React, TypeScript, Vite |
| `shared/` | 서버와 화면이 함께 쓰는 함수와 API 요청·응답 타입 |
| `docs/` | 기획, 설계, 품질 문서 |

## 처음 준비

필요한 것: Node.js 22.12 이상, Docker Desktop.

```sh
npm install
cp be/.env.example be/.env   # <...> 자리에 이 PC에서만 쓸 계정과 비밀번호를 채웁니다
npm run db:up --workspace be
```

이 명령은 개발·시험용 PostgreSQL과 Mailpit을 함께 켭니다. 개발 서버의 인증 메일은
Mailpit에서 받으며, 이 PC의 <http://127.0.0.1:8025>에서 확인합니다. 서버의 기본 SMTP 주소는
`127.0.0.1:1025`입니다. 외부로 메일을 중계하지 않습니다. Mailpit을 다시 만들면 보관된 시험 메일은 사라집니다.

SMTP 설정은 `be/.env.example`을 참고합니다. Oracle Email Delivery의 실제 계정·발신 주소·인증과
발송 검증은 운영 연결 단계에서 진행합니다.

## 자주 쓰는 명령

| 명령 | 하는 일 |
|---|---|
| `npm run check` | 서식, 린트, 타입, 시험을 모두 돌립니다 |
| `npm test` | 시험만 돌립니다. 서버는 시험 범위 80% 하한을 봅니다 |
| `npm run dev --workspace be` | 서버를 켭니다(127.0.0.1:3000) |
| `npm run dev --workspace fe` | 화면 개발 서버를 켭니다(127.0.0.1:5173) |
| `npm run api:types` | 서버 경로 스키마에서 OpenAPI 명세와 TypeScript 타입을 다시 만듭니다 |

환자 자료, 비밀번호, 키는 저장소에 넣지 않습니다.
