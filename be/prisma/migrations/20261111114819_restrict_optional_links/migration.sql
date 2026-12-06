-- 지우지 않는 대상(계정, 공통 항목, 분류)을 가리키는 선택 연결의 삭제 동작을 SET NULL에서 RESTRICT로 바꿉니다(8.1.1 검토 R6).
-- 실수로 지워도 적용한 판의 칸 설정이나 저장 기록이 조용히 바뀌지 않게 합니다(DB 01 7절, DB 03 핵심 원칙).
-- DropForeignKey
ALTER TABLE "case_diagnoses" DROP CONSTRAINT "case_diagnoses_major_code_sub_code_fkey";

-- DropForeignKey
ALTER TABLE "case_stages" DROP CONSTRAINT "case_stages_stage_assignee_id_fkey";

-- DropForeignKey
ALTER TABLE "cases" DROP CONSTRAINT "cases_assignee_changed_by_fkey";

-- DropForeignKey
ALTER TABLE "cases" DROP CONSTRAINT "cases_status_changed_by_fkey";

-- DropForeignKey
ALTER TABLE "form_fields" DROP CONSTRAINT "form_fields_common_item_id_fkey";

-- DropForeignKey
ALTER TABLE "form_revisions" DROP CONSTRAINT "form_revisions_applied_by_fkey";

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_status_changed_by_fkey" FOREIGN KEY ("status_changed_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_assignee_changed_by_fkey" FOREIGN KEY ("assignee_changed_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_diagnoses" ADD CONSTRAINT "case_diagnoses_major_code_sub_code_fkey" FOREIGN KEY ("major_code", "sub_code") REFERENCES "diagnosis_categories"("major_code", "code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_stages" ADD CONSTRAINT "case_stages_stage_assignee_id_fkey" FOREIGN KEY ("stage_assignee_id") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_revisions" ADD CONSTRAINT "form_revisions_applied_by_fkey" FOREIGN KEY ("applied_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_fields" ADD CONSTRAINT "form_fields_common_item_id_fkey" FOREIGN KEY ("common_item_id") REFERENCES "common_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── 직접 쓴 SQL (8.1.1 검토 R7) ──
-- 접속기록의 처리한 정보주체는 빈 배열은 되지만 NULL은 안 됩니다(02 5-4절).
ALTER TABLE "access_logs" ADD CONSTRAINT "access_logs_patient_ids_not_null_check" CHECK (patient_ids IS NOT NULL);
-- 인증할 새 이메일도 앞뒤 공백을 지우고 소문자로 저장합니다(인증·권한 설계 12절 4번).
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_email_check" CHECK (email = lower(btrim(email)));
