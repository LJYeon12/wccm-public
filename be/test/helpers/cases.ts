// 사건 시험의 공통 준비. 환자는 실제 암호화 함수로 만들고, 시험이 끝나면 만든 행을 지웁니다.
import { randomUUID } from 'node:crypto';
import type { AppInstance } from '../../src/app.js';
import type { PrismaClient } from '../../src/plugins/db.js';
import type { Fixtures } from './fixtures.js';

/**
 * 시험 연결(fx)이 잡은 락 때문에 기다리는 연결 수. 같은 행을 기다리는 두 번째 저장은 첫 번째 대기자 뒤에 줄을 서므로
 * 그 줄까지 따라가 셉니다.
 */
export async function countLockWaiters(fx: Fixtures): Promise<number> {
  await fx.q('SELECT pg_stat_clear_snapshot()');
  const result = await fx.q(
    `WITH RECURSIVE waiting(pid) AS (
       SELECT pid FROM pg_stat_activity
        WHERE datname = current_database() AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
       UNION
       SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid = ANY(pg_blocking_pids(a.pid))
        WHERE a.datname = current_database())
     SELECT count(*)::int AS n FROM waiting`,
  );
  return (result.rows[0] as { n: number }).n;
}

/** 사건 삭제 시험에서 함께 지워지는지 볼 딸린 자료의 번호(DB 통합 검토 2절). */
export interface CaseAttachments {
  documentId: string;
  fileKey: string;
  jobId: string;
  commonItemId: string;
}

/** 10개 구간의 순서(사람과 사건 데이터 9절). 시험의 기대값으로만 씁니다. */
export const STAGE_ORDER = [
  'planned_documents',
  'planned_opinion',
  'planned_other',
  'claimed_special_exam',
  'claimed_committee',
  'claimed_other',
  'approved_medical_fee',
  'approved_leave',
  'approved_disability',
  'approved_other',
] as const;

export class CaseSeeds {
  readonly patientIds: string[] = [];
  readonly formIds: string[] = [];
  private readonly fileKeys: string[] = [];
  private readonly documentIds: string[] = [];
  private readonly commonItemIds: string[] = [];
  private rrnIndex = 0;

  constructor(
    private readonly db: PrismaClient,
    private readonly app: () => AppInstance,
  ) {}

  async patient(createdBy: string, name = '사건 시험 환자'): Promise<string> {
    const id = randomUUID();
    // 다른 시험 파일과 겹치지 않도록 1900년대 남자 번호의 뒷자리를 무작위로 둡니다.
    const tail = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
    const rrn = `${70 + (this.rrnIndex++ % 10)}01011${tail}`;
    const crypto = this.app().patientCrypto;
    await this.db.patient.create({
      data: {
        id,
        name,
        phone: '+821055556666',
        phoneCountry: '+82',
        address: '사건 시험 주소',
        occupation: '시험 직업',
        rrnCiphertext: crypto.encrypt(rrn),
        rrnHmac: crypto.compare(rrn),
        rrnHead7: rrn.slice(0, 7),
        createdBy,
        lastSavedBy: createdBy,
        lastSavedByName: '시험 저장자',
        lastSavedAt: new Date(),
      },
    });
    this.patientIds.push(id);
    return id;
  }

  /** 문서 한 건. 양식과 판을 함께 만듭니다(양식 이름은 겹치지 않게 무작위). */
  async document(
    caseId: string,
    by: string,
  ): Promise<{ id: string; fileKey: string; formId: string; revisionId: string }> {
    const formId = randomUUID();
    const revisionId = randomUUID();
    const audit = this.audit(by);
    await this.db.form.create({
      data: {
        id: formId,
        name: `사건시험양식${randomUUID().slice(0, 8)}`,
        groupCode: 3,
        editionLabel: '시험 판',
        fileKey: `forms/${formId}`,
        fileFormat: 'hwp',
        fileSize: 10,
        fileSha256: Buffer.from(randomUUID()),
        pageCount: 1,
        ...audit,
      },
    });
    this.formIds.push(formId);
    await this.db.formRevision.create({
      data: { id: revisionId, formId, revisionNo: 1, ...audit },
    });
    const id = randomUUID();
    const fileKey = this.fileKey();
    await this.db.document.create({
      data: {
        id,
        caseId,
        formId,
        formRevisionId: revisionId,
        name: `문서${randomUUID().slice(0, 8)}`,
        writeDate: new Date('2026-11-11'),
        fileKey,
        fileFormat: 'hwp',
        fileSize: 10,
        fileSha256: Buffer.from([0]),
        ...audit,
      },
    });
    // 문서를 지우면 트리거가 이 번호를 지운 번호 기록(deleted_ids)에 남기므로 정리 때 지웁니다.
    this.documentIds.push(id);
    return { id, fileKey, formId, revisionId };
  }

  /**
   * 사건에 딸린 자료를 모두 만듭니다(DB 통합 검토 2절의 표): 문서와 저장 당시 공통값, 작성 작업과 고른 양식과
   * 공통 항목, 지난 공통 입력값과 항목별 값. 작성 작업은 로그인 세션에 딸리므로 세션 번호를 받습니다.
   */
  async attachments(caseId: string, by: string, sessionId: string): Promise<CaseAttachments> {
    const doc = await this.document(caseId, by);
    const commonItemId = randomUUID();
    await this.db.commonItem.create({
      data: {
        id: commonItemId,
        kind: 'text',
        name: `항${randomUUID().slice(0, 6)}`,
        sortOrder: 99,
        ...this.audit(by),
      },
    });
    this.commonItemIds.push(commonItemId);
    const jobId = randomUUID();
    await this.db.documentJob.create({
      data: {
        id: jobId,
        caseId,
        sessionId,
        startedBy: by,
        startedAt: new Date(),
        forms: { create: { formId: doc.formId, revisionId: doc.revisionId } },
        items: { create: { commonItemId, name: '시험 항목', sortOrder: 1 } },
      },
    });
    await this.db.documentCommonValue.create({
      data: {
        documentId: doc.id,
        commonItemId,
        itemName: '시험 항목',
        sortOrder: 1,
        value: '시험 값',
      },
    });
    await this.db.caseLastCommonValue.create({
      data: {
        caseId,
        jobId,
        savedBy: by,
        savedByName: '시험',
        savedAt: new Date(),
        items: { create: { commonItemId, value: '시험 값' } },
      },
    });
    return { documentId: doc.id, fileKey: doc.fileKey, jobId, commonItemId };
  }

  private audit(by: string) {
    return { createdBy: by, lastSavedBy: by, lastSavedByName: '시험', lastSavedAt: new Date() };
  }

  /**
   * 문서 파일 이름. 문서를 지우면 트리거가 이 이름을 놓은 파일 기록(released_files)에 남기므로,
   * 다른 시험의 docs/ 이름과 섞이지 않는 접두어를 쓰고 정리 때 지웁니다.
   */
  private fileKey(): string {
    const key = `case-test/${randomUUID()}`;
    this.fileKeys.push(key);
    return key;
  }

  /** 만든 환자의 사건(딸린 행은 함께 지워짐), 놓은 파일과 지운 번호 기록, 공통 항목, 양식, 환자를 지웁니다. */
  async cleanup(): Promise<void> {
    await this.db.case.deleteMany({ where: { patientId: { in: this.patientIds } } });
    await this.db.releasedFile.deleteMany({ where: { fileKey: { in: this.fileKeys } } });
    await this.db.deletedId.deleteMany({ where: { id: { in: this.documentIds } } });
    await this.db.commonItem.deleteMany({ where: { id: { in: this.commonItemIds } } });
    await this.db.formRevision.deleteMany({ where: { formId: { in: this.formIds } } });
    await this.db.form.deleteMany({ where: { id: { in: this.formIds } } });
    await this.db.patient.deleteMany({ where: { id: { in: this.patientIds } } });
  }
}
