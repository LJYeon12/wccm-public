# 운영 (BR-OP)

서버 구성과 운영 절차의 원본은 [인프라 관리](../../../../docs/design/backend/architecture/04-infrastructure.md), [감시, 알림, 메일](../../../../docs/design/backend/architecture/03-monitoring-mail.md), [운영 절차](../../../../docs/operations/runbook.md)입니다.

- **BR-OP-01 (제안)** 시작할 때 설정값(환경 변수)을 스키마로 검사하고, 틀리거나 빠지면 서버를 켜지 않습니다. Vault에서 키를 받지 못해도 켜지 않습니다.
- **BR-OP-02 (제안)** 종료 신호(`SIGTERM`)를 받으면 새 요청을 받지 않고, 처리 중인 요청이 끝나기를 최대 20초 기다린 뒤 DB 연결을 닫습니다. Docker 종료 대기 시간은 30초로 둡니다. 트랜잭션 한도가 5초이므로 처리 중인 저장은 그 안에 끝납니다. 근거: [배포와 되돌리기](../../../../docs/design/backend/architecture/04-infrastructure.md#배포와-되돌리기-제안).
- **BR-OP-03 (제안)** 처리하지 못한 예외(`uncaughtException`, `unhandledRejection`)가 나면 기록을 남기고 프로세스를 끝냅니다. Docker 재시작 정책이 다시 켭니다.
- **BR-OP-04 (제안)** DB 연결 풀 크기는 처음에 10으로 둡니다. 서버 CPU 2개의 Prisma 기본값(5)은 동시 50명 검수 기준에 비해 작을 수 있습니다. 성능 검수에서 재고 고칩니다. Prisma 버전에 따라 풀을 정하는 곳이 다르므로(v7부터 드라이버 어댑터) 개발 환경 단계에서 버전을 고정할 때 함께 정합니다.
- **BR-OP-05** 예약 작업(오래된 기록 정리, 문서 파일 정리, 사본 채우기)은 정해진 주기와 조건대로 만듭니다. 결과는 Healthchecks.io에 신호를 보냅니다. 근거: [오래된 기록 정리](../../../../docs/design/backend/architecture/04-infrastructure.md#오래된-기록-정리-제안-인증권한-설계-14절에서-넘어옴), [감시 항목](../../../../docs/design/backend/architecture/03-monitoring-mail.md#감시-항목과-경고-기준-제안-로그-2분은-사용자-결정).
- **BR-OP-06 (제안)** 예약 작업은 같은 작업이 겹쳐 돌지 않게 PostgreSQL 권고 락으로 한 번에 하나만 돌게 합니다. 정리 작업은 이미 없는 파일을 지우는 일을 성공으로 처리합니다. 근거: [복구 뒤 정리 작업](../../../../docs/design/backend/architecture/02-backup-recovery.md#백업-대상과-같은-시점-복구).
- **BR-OP-07** 상태 확인 요청 `GET /api/v1/health`는 원본대로 DB에 짧은 질의만 하고 "정상"과 "이상"만 답합니다. 근거: [API 14절](../../../../docs/design/backend/api/01-common-rules.md#14-상태-확인-요청-2026-11-08-백업복구운영-통합-검토-제안).
- **BR-OP-08** 교착과 재시도, 외부 호출 실패, 메일 발송 실패는 문의 번호와 함께 서버 기록에 남깁니다. 감시가 세는 수치(메일 실패 하루 3건 등)를 셀 수 있게 남깁니다. 근거: [API 10절](../../../../docs/design/backend/api/01-common-rules.md#10-교착-오류와-재시도), [감시 항목](../../../../docs/design/backend/architecture/03-monitoring-mail.md#감시-항목과-경고-기준-제안-로그-2분은-사용자-결정).
- **BR-OP-09** DB 구조 변경은 한 배포에서 열과 표를 더하는 변경만 합니다. 지우거나 이름을 바꾸는 변경은 다음 배포에서 합니다. 근거: [배포와 되돌리기](../../../../docs/design/backend/architecture/04-infrastructure.md#배포와-되돌리기-제안).
- **BR-OP-10** 복구 뒤 세션 종료 이유 `recovery`, 복구 안내(A5, A23)는 원본대로 만듭니다. 근거: [운영 절차 5절](../../../../docs/operations/runbook.md#5-db-시점-복구), [계정 API A23](../../../../docs/design/backend/api/02-accounts-auth.md#a23-복구-안내-확인-post-apiv1merecovery-noticeseen).
