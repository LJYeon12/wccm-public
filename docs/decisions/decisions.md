# 결정 기록

문서 작성 상태: 2026-11-08 목록 작성. 결정의 원문은 각 문서에 있고, 이 문서는 찾아가는 목록입니다.

고객 승인 상태: 미확인. 아래 기록은 사용자가 내린 결정과 지휘가 확인한 사항입니다. 해당 결정에 대한 고객 승인은 받지 않았습니다. 고객 확인이 필요한 사항은 각 원문에서 확인합니다.

## 목적

검토한 제품·업무·기술 결정과 그 근거를 찾을 수 있게 정리합니다. 2026-11-08 문서 정리에서, 여러 문서에 흩어진 사용자 결정을 한곳에서 찾도록 이 목록을 만들었습니다.

## 읽는 법

사용자 결정은 설계에 반영합니다. 고객 승인은 별도로 확인합니다.

- **업무 규칙의 결정**은 [기능명세](../design/spec/README.md)에 "확정"으로 반영돼 있습니다. 명세 61개마다 상태와 버전이 있으므로 여기에 다시 적지 않습니다.
- **설계와 운영의 결정**은 아래 목록에 있습니다. 제목에 "사용자 결정" 또는 "사용자 선택"이 붙은 구획을 모았습니다.
- 제목이 아닌 문단 안에서 내린 작은 결정(예: 결정 카드 답변의 세부)은 이 목록에 없을 수 있습니다. 그런 결정은 각 문서와 해당 계획 파일(`.dev/plans`)의 "입력·미결정·차단"에 원문 답변과 함께 남아 있습니다.
- 이 목록은 결정 내용을 옮겨 적지 않습니다. 같은 내용이 두 곳에 생겨 어긋나는 일을 막기 위해서입니다.

## 2026-11-28 운영 환경 변경

| 결정 | 근거 문서 |
|---|---|
| Lightsail 서울 2GB, 고객 AWS 계정과 사용자 운영, Terraform 실행과 상태 보관 | [인프라 관리](../design/backend/architecture/04-infrastructure.md#사용자-결정-2026-11-28) |
| pgBackRest와 S3, Parameter Store와 오프라인 사본 | [백업과 복구](../design/backend/architecture/02-backup-recovery.md#백업과-복구) |
| Lightsail 기본 경보, SES 점검 알림과 인증 메일, 기존 외부 감시 유지 | [감시와 메일](../design/backend/architecture/03-monitoring-mail.md#감시와-메일-결정-2026-11-28) |
| 운영 문서 변경과 배포 일정 | [구현 순서](../project/schedule.md#2026-11-28-운영-환경-결정) |

[전환 전 설계와 결정 근거](../design/backend/architecture/oracle-design-history.md)를 보존합니다.

## 기술 선택과 인프라

| 결정 | 문서 |
|---|---|
| [2026-11-04 사용자 선택](../design/backend/architecture/01-stack-and-structure.md#2026-11-04-사용자-선택) | `design/backend/architecture/01-stack-and-structure.md` |
| [2026-11-05 사용자 선택 (서버 기술)](../design/backend/architecture/01-stack-and-structure.md#2026-11-05-사용자-선택-서버-기술) | `design/backend/architecture/01-stack-and-structure.md` |
| [파일의 두 번째 사본 (2026-11-08 사용자 결정)](../design/backend/architecture/02-backup-recovery.md#파일의-두-번째-사본-2026-11-08-사용자-결정) | `design/backend/architecture/02-backup-recovery.md` |
| [문서 버킷의 8일 보존 규칙 (2026-11-08 사용자 결정)](../design/backend/architecture/02-backup-recovery.md#문서-버킷의-8일-보존-규칙-2026-11-08-사용자-결정) | `design/backend/architecture/02-backup-recovery.md` |
| [백업 버킷의 삭제 방지 (2026-11-08 사용자 결정)](../design/backend/architecture/02-backup-recovery.md#백업-버킷의-삭제-방지-2026-11-08-사용자-결정) | `design/backend/architecture/02-backup-recovery.md` |
| [비밀 키의 보관 (2026-11-08 사용자 결정)](../design/backend/architecture/02-backup-recovery.md#비밀-키의-보관-2026-11-08-사용자-결정) | `design/backend/architecture/02-backup-recovery.md` |
| [2026-11-08 감시와 메일 결정(이전)](../design/backend/architecture/oracle-design-history.md#감시와-메일) | `design/backend/architecture/oracle-design-history.md` |
| [감시 항목과 경고 기준 (제안, 로그 2분은 사용자 결정)](../design/backend/architecture/03-monitoring-mail.md#감시-항목과-경고-기준-제안-로그-2분은-사용자-결정) | `design/backend/architecture/03-monitoring-mail.md` |
| [2026-11-08 메일 서비스 선택(이전)](../design/backend/architecture/oracle-design-history.md#감시와-메일) | `design/backend/architecture/oracle-design-history.md` |
| [2026-11-08 인프라 결정(이전)](../design/backend/architecture/oracle-design-history.md#인프라-관리) | `design/backend/architecture/oracle-design-history.md` |
| [2026-11-08 쉬는 서버 회수 대비(이전)](../design/backend/architecture/oracle-design-history.md#인프라-관리) | `design/backend/architecture/oracle-design-history.md` |
| [인증서와 도메인 (사용자 결정은 도메인 명의, 나머지 제안)](../design/backend/architecture/04-infrastructure.md#인증서와-도메인-사용자-결정은-도메인-명의-나머지-제안) | `design/backend/architecture/04-infrastructure.md` |
| [운영 주체와 할 일 (사용자 결정, 그 뒤는 고객 확인)](../design/backend/architecture/04-infrastructure.md#운영-주체와-할-일-사용자-결정-그-뒤는-고객-확인) | `design/backend/architecture/04-infrastructure.md` |
| [5. 이번 검토의 사용자 결정 (2026-11-08)](../design/backend/architecture/backup-recovery-review.md#5-이번-검토의-사용자-결정-2026-11-08) | `design/backend/architecture/backup-recovery-review.md` |

## DB

| 결정 | 문서 |
|---|---|
| [1. 파일 저장 위치 (사용자 결정)](../design/backend/database/01-common-rules.md#1-파일-저장-위치-사용자-결정) | `design/backend/database/01-common-rules.md` |

## 인증과 권한

| 결정 | 문서 |
|---|---|
| [1. 2026-11-05 사용자 결정](../design/backend/auth-permissions.md#1-2026-11-05-사용자-결정) | `design/backend/auth-permissions.md` |
| [동명이인 번호 붙이기 (사용자 결정, 세부는 제안)](../design/backend/auth-permissions.md#동명이인-번호-붙이기-사용자-결정-세부는-제안) | `design/backend/auth-permissions.md` |
| [쉬운 비밀번호 (사용자 결정)](../design/backend/auth-permissions.md#쉬운-비밀번호-사용자-결정) | `design/backend/auth-permissions.md` |
| [이름별 잠금 (사용자 결정, 세부는 제안)](../design/backend/auth-permissions.md#이름별-잠금-사용자-결정-세부는-제안) | `design/backend/auth-permissions.md` |
| [관리자의 잠금 풀기 (2026-11-05 사용자 결정)](../design/backend/auth-permissions.md#관리자의-잠금-풀기-2026-11-05-사용자-결정) | `design/backend/auth-permissions.md` |
| [7. 관리자 권한이 해제된 뒤 열린 관리자 화면 (U1, 사용자 결정)](../design/backend/auth-permissions.md#7-관리자-권한이-해제된-뒤-열린-관리자-화면-u1-사용자-결정) | `design/backend/auth-permissions.md` |
| [등록·변경 완료 알림 (2026-11-05 사용자 결정)](../design/backend/auth-permissions.md#등록변경-완료-알림-2026-11-05-사용자-결정) | `design/backend/auth-permissions.md` |

## API

| 결정 | 문서 |
|---|---|
| [보관 기간 (사용자 결정)](../design/backend/api/01-common-rules.md#보관-기간-사용자-결정) | `design/backend/api/01-common-rules.md` |
| [확인 횟수와 그 뒤 처리 (사용자 결정, 2026-11-05)](../design/backend/api/01-common-rules.md#확인-횟수와-그-뒤-처리-사용자-결정-2026-11-05) | `design/backend/api/01-common-rules.md` |
| [일반 요청의 횟수 상한 (K11, 사용자 결정)](../design/backend/api/01-common-rules.md#일반-요청의-횟수-상한-k11-사용자-결정) | `design/backend/api/01-common-rules.md` |
| [S-04의 입력 칸 (사용자 결정, 2026-11-05)](../design/backend/api/02-accounts-auth.md#s-04의-입력-칸-사용자-결정-2026-11-05) | `design/backend/api/02-accounts-auth.md` |
| [전체 주민번호를 볼 수 있는 사람 (사용자 결정, 2026-11-05)](../design/backend/api/03-patients-cases.md#전체-주민번호를-볼-수-있는-사람-사용자-결정-2026-11-05) | `design/backend/api/03-patients-cases.md` |
| [10. 사용자 결정 (2026-11-05)](../design/backend/api/03-patients-cases.md#10-사용자-결정-2026-11-05) | `design/backend/api/03-patients-cases.md` |
| [1. 이 문서의 바탕이 되는 결정 (사용자 결정, 2026-11-07)](../design/backend/api/04-forms-documents.md#1-이-문서의-바탕이-되는-결정-사용자-결정-2026-11-07) | `design/backend/api/04-forms-documents.md` |
| [12. 사용자 결정 (2026-11-07)](../design/backend/api/04-forms-documents.md#12-사용자-결정-2026-11-07) | `design/backend/api/04-forms-documents.md` |

## 운영과 복구

| 결정 | 문서 |
|---|---|
| [2026-11-08 사용자 결정](../operations/runbook.md#2026-11-08-사용자-결정) | `operations/runbook.md` |
| [잘못 지운 자료 (2026-11-08 사용자 결정: 필요한 자료만 옮김, 고객 확인)](../operations/runbook.md#잘못-지운-자료-2026-11-08-사용자-결정-필요한-자료만-옮김-고객-확인) | `operations/runbook.md` |
| [9. 복구 뒤 직원 안내 (사용자 결정, 고객 확인)](../operations/runbook.md#9-복구-뒤-직원-안내-사용자-결정-고객-확인) | `operations/runbook.md` |
| [10. 정기 복원 시험 (사용자 결정, 고객 확인)](../operations/runbook.md#10-정기-복원-시험-사용자-결정-고객-확인) | `operations/runbook.md` |
| [11. 이메일을 잃은 관리자 (FS-09-09, 사용자 결정)](../operations/runbook.md#11-이메일을-잃은-관리자-fs-09-09-사용자-결정) | `operations/runbook.md` |

## 화면과 사용 경험

| 결정 | 문서 |
|---|---|
| [S-45 기본 배율 (2026-11-01 사용자 결정)](../design/ux/interaction.md#s-45-기본-배율-2026-11-01-사용자-결정) | `design/ux/interaction.md` |
| [시각 방향 (2026-10-18 사용자 선택)](../design/ux/uiux.md#시각-방향-2026-10-18-사용자-선택) | `design/ux/uiux.md` |

## 요구사항

| 결정 | 문서 |
|---|---|
| [묶음 전체 유지·출력 기준 — 최신 사용자 결정](../requirements/forms-medical.md#묶음-전체-유지출력-기준--최신-사용자-결정) | `requirements/forms-medical.md` |

## 일정

| 결정 | 문서 |
|---|---|
| [1. 결정 (2026-11-11, 사용자 질문 창 답변과 이어진 답변)](../project/schedule.md#1-결정-2026-11-11-사용자-질문-창-답변과-이어진-답변): MVP 범위 유지, 날짜를 정하지 않음, 사용자 PC 시연 | `project/schedule.md` |

## 미정과 근거

정하지 않은 항목은 [기술 설계의 미정 표](../design/backend/architecture/05-open-items.md)와 각 문서의 "정하지 않은 것"에 있습니다. 결정을 바꾸면 원문 문서를 고치고, 제목 표시가 바뀌면 이 목록도 고칩니다.

## 관련 문서

- [문서 지도](../README.md)
- [프로젝트 개요](../project/overview.md)
