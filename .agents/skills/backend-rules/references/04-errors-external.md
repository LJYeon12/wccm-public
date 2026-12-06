# 오류와 외부 호출 (BR-ER)

- API = [API 공통 규칙](../../../../docs/design/backend/api/01-common-rules.md)

## 오류

- **BR-ER-01** 오류 코드는 API 6절의 표와 2~4번 문서에서 더한 코드만 씁니다. 새 코드가 필요하면 먼저 API 명세에 더합니다. 근거: [API 6절](../../../../docs/design/backend/api/01-common-rules.md#6-오류-코드).
- **BR-ER-02** 오류는 정해진 한 곳에서 코드로 바꿉니다. 근거: [오류를 코드로 바꾸는 곳 (K8)](../../../../docs/design/backend/api/01-common-rules.md#오류를-코드로-바꾸는-곳-k8-사용자-확인).
- **BR-ER-03** `SERVER_ERROR`는 "트랜잭션이 취소됐다"는 뜻으로만 씁니다. 커밋한 뒤의 일(디스크 사본, 알림 메일)이 실패해도 성공으로 답하고 서버 기록에만 남깁니다. 예외는 A9의 발송 실패입니다. 근거: [오류가 뜻하는 저장 여부](../../../../docs/design/backend/api/01-common-rules.md#오류가-뜻하는-저장-여부).
- **BR-ER-04** Prisma 중복 오류(`P2002`)는 제약 이름으로 어느 칸인지 가려 `DUPLICATE_VALUE`의 `field`를 고릅니다(N8). 근거: [양식·문서 API 넘기는 것](../../../../docs/design/backend/api/04-forms-documents.md#13-넘기는-것).
- **BR-ER-05** 오류 응답의 `message`에는 SQL, 내부 경로, 들어온 값을 넣지 않습니다. 근거: [API 5절](../../../../docs/design/backend/api/01-common-rules.md#5-응답-모양).

## 외부 호출

- **BR-ER-06** 외부 호출(객체 저장소, Email Delivery, Vault)은 트랜잭션 밖에서 합니다(BR-DI-06).
- **BR-ER-07** 객체 저장소에 올리기가 실패하면 `SERVER_BUSY`(503, `Retry-After`)로 답합니다. 저장되지 않았다는 확실한 답입니다. 근거: [양식·문서 API의 파일을 올리는 요청](../../../../docs/design/backend/api/04-forms-documents.md#파일을-올리는-요청).
- **BR-ER-08** 메일 재시도는 원본대로 합니다. 인증번호는 다시 보내지 않고, 비밀번호 찾기 링크와 주소 변경 알림은 1분, 5분 뒤 최대 두 번 다시 보냅니다. 근거: [다시 시도하는 방법](../../../../docs/design/backend/architecture/03-monitoring-mail.md#다시-시도하는-방법-제안).
- **BR-ER-09 (제안)** 외부 호출마다 시간 한도를 둡니다. 한도 없이 기다리지 않습니다.
  - 객체 저장소 올리기와 받기: 연결 5초, 전체 30초
  - Email Delivery(SMTP): 10초
  - Vault: 5초. 시작할 때만 부르며, 실패하면 서버를 켜지 않습니다(BR-OP-01).

  수치는 개발 환경 단계에서 실제 크기의 파일로 재고 고칩니다.
- **BR-ER-10 (제안)** 결과가 애매한 외부 실패(요청은 보냈지만 응답이 끊김)는 성공으로 단정하지 않습니다. 객체 저장소는 같은 이름으로 다시 올려도 되므로 다시 합니다. 메일은 위 BR-ER-08을 따릅니다.
