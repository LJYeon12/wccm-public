-- CreateTable
CREATE TABLE "staff_accounts" (
    "id" UUID NOT NULL,
    "base_name" TEXT NOT NULL,
    "login_name" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "must_change_password" BOOLEAN NOT NULL,
    "role" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "recovery_email" TEXT,
    "recovery_email_verified_at" TIMESTAMPTZ(3),
    "password_changed_at" TIMESTAMPTZ(3) NOT NULL,
    "recovery_notice_seen_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "installation" (
    "id" BOOLEAN NOT NULL DEFAULT true,
    "initialized_at" TIMESTAMPTZ(3) NOT NULL,
    "first_admin_id" UUID NOT NULL,

    CONSTRAINT "installation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "password_verified_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "revoke_reason" TEXT,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_verifications" (
    "account_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "code_hash" BYTEA NOT NULL,
    "sent_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "attempt_count" INTEGER NOT NULL,

    CONSTRAINT "email_verifications_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "token_hash" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "replaced_at" TIMESTAMPTZ(3),

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "login_throttles" (
    "name_key" TEXT NOT NULL,
    "failed_count" INTEGER NOT NULL,
    "locked_until" TIMESTAMPTZ(3),
    "lock_level" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "login_throttles_pkey" PRIMARY KEY ("name_key")
);

-- CreateTable
CREATE TABLE "auth_mail_sends" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "sent_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "auth_mail_sends_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recovery_events" (
    "id" UUID NOT NULL,
    "recovered_at" TIMESTAMPTZ(3) NOT NULL,
    "restored_to" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "recovery_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_logs" (
    "id" BIGSERIAL NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "account_id" UUID,
    "account_name" TEXT,
    "client_ip" INET NOT NULL,
    "app_version" TEXT,
    "action" TEXT NOT NULL,
    "request_code" TEXT NOT NULL,
    "result" TEXT NOT NULL,
    "patient_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "case_id" UUID,
    "document_id" UUID,
    "prev_hash" BYTEA,
    "row_hash" BYTEA,

    CONSTRAINT "access_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permission_changes" (
    "id" BIGSERIAL NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "actor_id" UUID NOT NULL,
    "actor_name" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "target_name" TEXT NOT NULL,
    "change" TEXT NOT NULL,
    "request_code" TEXT NOT NULL,
    "client_ip" INET NOT NULL,
    "prev_hash" BYTEA,
    "row_hash" BYTEA,

    CONSTRAINT "permission_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patients" (
    "id" UUID NOT NULL,
    "name" TEXT COLLATE "ko-KR-x-icu" NOT NULL,
    "phone" TEXT NOT NULL,
    "phone_country" TEXT NOT NULL,
    "phone_last4" TEXT GENERATED ALWAYS AS ("right"(phone, 4)) STORED,
    "address" TEXT NOT NULL,
    "occupation" TEXT NOT NULL,
    "rrn_ciphertext" BYTEA NOT NULL,
    "rrn_hmac" BYTEA NOT NULL,
    "rrn_head7" TEXT NOT NULL,
    "birth6" TEXT GENERATED ALWAYS AS ("left"(rrn_head7, 6)) STORED,
    "name_compact" TEXT GENERATED ALWAYS AS (regexp_replace(name, '\s+'::text, ''::text, 'g'::text)) STORED,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cases" (
    "id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "status_changed_at" TIMESTAMPTZ(3),
    "status_changed_by" UUID,
    "assignee_id" UUID NOT NULL,
    "assignee_changed_at" TIMESTAMPTZ(3),
    "assignee_changed_by" UUID,
    "basic_version" INTEGER NOT NULL DEFAULT 1,
    "last_changed_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "diagnosis_categories" (
    "major_code" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "diagnosis_categories_pkey" PRIMARY KEY ("major_code","code")
);

-- CreateTable
CREATE TABLE "case_diagnoses" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "major_code" TEXT,
    "sub_code" TEXT,
    "free_text" TEXT NOT NULL,
    "free_text_compact" TEXT GENERATED ALWAYS AS (regexp_replace(free_text, '\s+'::text, ''::text, 'g'::text)) STORED,

    CONSTRAINT "case_diagnoses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_progress" (
    "case_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "case_progress_pkey" PRIMARY KEY ("case_id")
);

-- CreateTable
CREATE TABLE "case_stages" (
    "case_id" UUID NOT NULL,
    "stage_code" TEXT NOT NULL,
    "is_done" BOOLEAN NOT NULL,
    "done_date" DATE,
    "stage_assignee_id" UUID,
    "note" TEXT,

    CONSTRAINT "case_stages_pkey" PRIMARY KEY ("case_id","stage_code")
);

-- CreateTable
CREATE TABLE "disaster_logs" (
    "case_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "disaster_logs_pkey" PRIMARY KEY ("case_id")
);

-- CreateTable
CREATE TABLE "form_groups" (
    "code" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "form_groups_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "forms" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "group_code" INTEGER NOT NULL,
    "edition_label" TEXT NOT NULL,
    "file_key" TEXT NOT NULL,
    "file_format" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "file_sha256" BYTEA NOT NULL,
    "page_count" INTEGER NOT NULL,
    "is_suspended" BOOLEAN NOT NULL DEFAULT false,
    "applied_revision_id" UUID,
    "draft_revision_id" UUID,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_revisions" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "revision_no" INTEGER NOT NULL,
    "applied_at" TIMESTAMPTZ(3),
    "applied_by" UUID,
    "check_preview_at" TIMESTAMPTZ(3),
    "check_hwp_at" TIMESTAMPTZ(3),
    "check_pdf_at" TIMESTAMPTZ(3),
    "check_print_at" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "form_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_fields" (
    "revision_id" UUID NOT NULL,
    "field_ref" TEXT NOT NULL,
    "field_label" TEXT NOT NULL,
    "page_no" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "mode" TEXT,
    "source_key" TEXT,
    "common_item_id" UUID,
    "fixed_text" TEXT,
    "default_checked" BOOLEAN,

    CONSTRAINT "form_fields_pkey" PRIMARY KEY ("revision_id","field_ref")
);

-- CreateTable
CREATE TABLE "common_items" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "common_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "common_item_list" (
    "id" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "common_item_list_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_jobs" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "started_by" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "document_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_job_forms" (
    "job_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "revision_id" UUID NOT NULL,

    CONSTRAINT "document_job_forms_pkey" PRIMARY KEY ("job_id","form_id")
);

-- CreateTable
CREATE TABLE "document_job_items" (
    "job_id" UUID NOT NULL,
    "common_item_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,

    CONSTRAINT "document_job_items_pkey" PRIMARY KEY ("job_id","common_item_id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "form_revision_id" UUID NOT NULL,
    "created_job_id" UUID,
    "name" TEXT NOT NULL,
    "name_key" TEXT GENERATED ALWAYS AS (lower(btrim(name))) STORED,
    "author_value" TEXT,
    "write_date" DATE NOT NULL,
    "file_key" TEXT NOT NULL,
    "file_format" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "file_sha256" BYTEA NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_saved_by" UUID NOT NULL,
    "last_saved_by_name" TEXT NOT NULL,
    "last_saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_common_values" (
    "document_id" UUID NOT NULL,
    "common_item_id" UUID NOT NULL,
    "item_name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "document_common_values_pkey" PRIMARY KEY ("document_id","common_item_id")
);

-- CreateTable
CREATE TABLE "case_last_common_values" (
    "case_id" UUID NOT NULL,
    "job_id" UUID,
    "saved_by" UUID NOT NULL,
    "saved_by_name" TEXT NOT NULL,
    "saved_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "case_last_common_values_pkey" PRIMARY KEY ("case_id")
);

-- CreateTable
CREATE TABLE "case_last_common_value_items" (
    "case_id" UUID NOT NULL,
    "common_item_id" UUID NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "case_last_common_value_items_pkey" PRIMARY KEY ("case_id","common_item_id")
);

-- CreateTable
CREATE TABLE "save_requests" (
    "request_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" TEXT,
    "target_id" UUID,
    "result" JSONB,
    "result_status" INTEGER,
    "body_sha256" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "save_requests_pkey" PRIMARY KEY ("request_id")
);

-- CreateTable
CREATE TABLE "released_files" (
    "file_key" TEXT NOT NULL,
    "released_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_from_storage_at" TIMESTAMPTZ(3),

    CONSTRAINT "released_files_pkey" PRIMARY KEY ("file_key")
);

-- CreateTable
CREATE TABLE "deleted_ids" (
    "id" UUID NOT NULL,
    "deleted_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "deleted_ids_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_accounts_login_name_key" ON "staff_accounts"("login_name");

-- CreateIndex
CREATE UNIQUE INDEX "sessions_token_hash_key" ON "sessions"("token_hash");

-- CreateIndex
CREATE INDEX "sessions_account_id_idx" ON "sessions"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_account_id_idx" ON "password_reset_tokens"("account_id");

-- CreateIndex
CREATE INDEX "auth_mail_sends_account_kind_sent_idx" ON "auth_mail_sends"("account_id", "kind", "sent_at");

-- CreateIndex
CREATE INDEX "access_logs_occurred_at_idx" ON "access_logs"("occurred_at");

-- CreateIndex
CREATE INDEX "access_logs_account_id_idx" ON "access_logs"("account_id");

-- CreateIndex
CREATE INDEX "access_logs_patient_ids_idx" ON "access_logs" USING GIN ("patient_ids");

-- CreateIndex
CREATE UNIQUE INDEX "patients_rrn_hmac_key" ON "patients"("rrn_hmac");

-- CreateIndex
CREATE INDEX "patients_phone_last4_idx" ON "patients"("phone_last4");

-- CreateIndex
CREATE INDEX "patients_birth6_idx" ON "patients"("birth6");

-- CreateIndex
CREATE INDEX "cases_patient_created_idx" ON "cases"("patient_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "cases_assignee_status_created_idx" ON "cases"("assignee_id", "status", "created_at", "id");

-- CreateIndex
CREATE INDEX "cases_assignee_last_changed_idx" ON "cases"("assignee_id", "last_changed_at", "id");

-- CreateIndex
CREATE INDEX "cases_created_idx" ON "cases"("created_at", "id");

-- CreateIndex
CREATE INDEX "case_diagnoses_category_idx" ON "case_diagnoses"("major_code", "sub_code");

-- CreateIndex
CREATE UNIQUE INDEX "case_diagnoses_case_position_key" ON "case_diagnoses"("case_id", "position");

-- CreateIndex
CREATE INDEX "case_stages_stage_assignee_id_idx" ON "case_stages"("stage_assignee_id");

-- CreateIndex
CREATE UNIQUE INDEX "forms_applied_revision_id_key" ON "forms"("applied_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "forms_draft_revision_id_key" ON "forms"("draft_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "form_revisions_form_revision_no_key" ON "form_revisions"("form_id", "revision_no");

-- CreateIndex
CREATE INDEX "form_fields_common_item_id_idx" ON "form_fields"("common_item_id");

-- CreateIndex
CREATE INDEX "document_jobs_case_id_idx" ON "document_jobs"("case_id");

-- CreateIndex
CREATE INDEX "document_jobs_session_id_idx" ON "document_jobs"("session_id");

-- CreateIndex
CREATE INDEX "document_job_forms_revision_id_idx" ON "document_job_forms"("revision_id");

-- CreateIndex
CREATE INDEX "document_job_items_common_item_id_idx" ON "document_job_items"("common_item_id");

-- CreateIndex
CREATE INDEX "documents_case_created_idx" ON "documents"("case_id", "created_at", "id");

-- CreateIndex
CREATE INDEX "documents_form_revision_id_idx" ON "documents"("form_revision_id");

-- CreateIndex
CREATE INDEX "documents_created_job_id_idx" ON "documents"("created_job_id");

-- CreateIndex
CREATE UNIQUE INDEX "documents_case_name_key" ON "documents"("case_id", "name_key");

-- CreateIndex
CREATE INDEX "document_common_values_common_item_id_idx" ON "document_common_values"("common_item_id");

-- CreateIndex
CREATE INDEX "case_last_common_values_job_id_idx" ON "case_last_common_values"("job_id");

-- CreateIndex
CREATE INDEX "case_last_common_value_items_common_item_id_idx" ON "case_last_common_value_items"("common_item_id");

-- CreateIndex
CREATE INDEX "save_requests_created_at_idx" ON "save_requests"("created_at");

-- AddForeignKey
ALTER TABLE "staff_accounts" ADD CONSTRAINT "staff_accounts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_accounts" ADD CONSTRAINT "staff_accounts_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "installation" ADD CONSTRAINT "installation_first_admin_id_fkey" FOREIGN KEY ("first_admin_id") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_mail_sends" ADD CONSTRAINT "auth_mail_sends_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_status_changed_by_fkey" FOREIGN KEY ("status_changed_by") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_assignee_changed_by_fkey" FOREIGN KEY ("assignee_changed_by") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cases" ADD CONSTRAINT "cases_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_diagnoses" ADD CONSTRAINT "case_diagnoses_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_diagnoses" ADD CONSTRAINT "case_diagnoses_major_code_sub_code_fkey" FOREIGN KEY ("major_code", "sub_code") REFERENCES "diagnosis_categories"("major_code", "code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_progress" ADD CONSTRAINT "case_progress_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_progress" ADD CONSTRAINT "case_progress_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_progress" ADD CONSTRAINT "case_progress_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_stages" ADD CONSTRAINT "case_stages_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case_progress"("case_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_stages" ADD CONSTRAINT "case_stages_stage_assignee_id_fkey" FOREIGN KEY ("stage_assignee_id") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disaster_logs" ADD CONSTRAINT "disaster_logs_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disaster_logs" ADD CONSTRAINT "disaster_logs_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disaster_logs" ADD CONSTRAINT "disaster_logs_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_group_code_fkey" FOREIGN KEY ("group_code") REFERENCES "form_groups"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_applied_revision_id_fkey" FOREIGN KEY ("applied_revision_id") REFERENCES "form_revisions"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_draft_revision_id_fkey" FOREIGN KEY ("draft_revision_id") REFERENCES "form_revisions"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_revisions" ADD CONSTRAINT "form_revisions_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "forms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_revisions" ADD CONSTRAINT "form_revisions_applied_by_fkey" FOREIGN KEY ("applied_by") REFERENCES "staff_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_revisions" ADD CONSTRAINT "form_revisions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_revisions" ADD CONSTRAINT "form_revisions_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_fields" ADD CONSTRAINT "form_fields_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "form_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_fields" ADD CONSTRAINT "form_fields_common_item_id_fkey" FOREIGN KEY ("common_item_id") REFERENCES "common_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "common_items" ADD CONSTRAINT "common_items_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "common_items" ADD CONSTRAINT "common_items_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "common_item_list" ADD CONSTRAINT "common_item_list_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "common_item_list" ADD CONSTRAINT "common_item_list_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_jobs" ADD CONSTRAINT "document_jobs_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_jobs" ADD CONSTRAINT "document_jobs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_jobs" ADD CONSTRAINT "document_jobs_started_by_fkey" FOREIGN KEY ("started_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_job_forms" ADD CONSTRAINT "document_job_forms_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "document_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_job_forms" ADD CONSTRAINT "document_job_forms_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "forms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_job_forms" ADD CONSTRAINT "document_job_forms_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "form_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_job_items" ADD CONSTRAINT "document_job_items_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "document_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_job_items" ADD CONSTRAINT "document_job_items_common_item_id_fkey" FOREIGN KEY ("common_item_id") REFERENCES "common_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "forms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_form_revision_id_fkey" FOREIGN KEY ("form_revision_id") REFERENCES "form_revisions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_job_id_fkey" FOREIGN KEY ("created_job_id") REFERENCES "document_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_last_saved_by_fkey" FOREIGN KEY ("last_saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_common_values" ADD CONSTRAINT "document_common_values_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_common_values" ADD CONSTRAINT "document_common_values_common_item_id_fkey" FOREIGN KEY ("common_item_id") REFERENCES "common_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_last_common_values" ADD CONSTRAINT "case_last_common_values_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_last_common_values" ADD CONSTRAINT "case_last_common_values_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "document_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_last_common_values" ADD CONSTRAINT "case_last_common_values_saved_by_fkey" FOREIGN KEY ("saved_by") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_last_common_value_items" ADD CONSTRAINT "case_last_common_value_items_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "case_last_common_values"("case_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_last_common_value_items" ADD CONSTRAINT "case_last_common_value_items_common_item_id_fkey" FOREIGN KEY ("common_item_id") REFERENCES "common_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "save_requests" ADD CONSTRAINT "save_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "staff_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ═════════════════════════════════════════════════════════════════════
-- 아래는 Prisma 스키마로 표현할 수 없어 직접 쓴 SQL입니다(BR-DI-20, DB 통합 검토 7절).
-- 다음 migrate dev가 지우지 않는 것을 2026-11-11 시험으로 확인했습니다(.dev/spikes/migrate-dev).
-- 글자 수는 char_length(코드 포인트)로 셉니다. 서버와 화면의 countChars와 같은 기준입니다.
-- 계산 열(phone_last4, birth6, name_compact, free_text_compact, name_key)과 환자 이름의 ICU 정렬은
-- 위 CREATE TABLE에서 손으로 고쳤습니다.
-- ═════════════════════════════════════════════════════════════════════

-- ── 계정과 로그인 (02 1~5절) ──
ALTER TABLE "staff_accounts"
  ADD CONSTRAINT "staff_accounts_base_name_check" CHECK (char_length(btrim(base_name)) BETWEEN 1 AND 50),
  ADD CONSTRAINT "staff_accounts_role_check" CHECK (role IN ('staff', 'admin')),
  ADD CONSTRAINT "staff_accounts_status_check" CHECK (status IN ('active', 'suspended')),
  ADD CONSTRAINT "staff_accounts_recovery_email_check" CHECK (recovery_email IS NULL OR recovery_email = lower(btrim(recovery_email)));
-- 복구 이메일은 관리자마다 다릅니다(2026-11-05 사용자 결정, 인증·권한 설계 12절).
CREATE UNIQUE INDEX "staff_accounts_recovery_email_key" ON "staff_accounts" (lower(recovery_email)) WHERE recovery_email IS NOT NULL;

ALTER TABLE "installation" ADD CONSTRAINT "installation_single_row_check" CHECK (id = true);

ALTER TABLE "sessions"
  ADD CONSTRAINT "sessions_revoke_reason_check" CHECK (revoke_reason IS NULL OR revoke_reason IN (
    'logout', 'idle_timeout', 'max_age', 'account_suspended', 'password_changed',
    'password_reset', 'email_recovery', 'password_reverify_locked', 'recovery')),
  ADD CONSTRAINT "sessions_revoked_pair_check" CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL));

ALTER TABLE "email_verifications"
  ADD CONSTRAINT "email_verifications_attempt_count_check" CHECK (attempt_count BETWEEN 0 AND 5);

-- 계정마다 쓰지 않고 무효가 아닌 링크는 하나만(02 5절).
CREATE UNIQUE INDEX "password_reset_tokens_live_key" ON "password_reset_tokens" (account_id) WHERE used_at IS NULL AND replaced_at IS NULL;

ALTER TABLE "login_throttles"
  ADD CONSTRAINT "login_throttles_failed_count_check" CHECK (failed_count >= 0),
  ADD CONSTRAINT "login_throttles_lock_level_check" CHECK (lock_level >= 0);

ALTER TABLE "auth_mail_sends"
  ADD CONSTRAINT "auth_mail_sends_kind_check" CHECK (kind IN ('verification_code', 'reset_link', 'email_changed_notice'));

ALTER TABLE "permission_changes"
  ADD CONSTRAINT "permission_changes_change_check" CHECK (change IN (
    'account_created', 'role_granted_admin', 'role_revoked_admin', 'suspended', 'resumed', 'password_reset_by_admin'));

-- ── 환자와 사건 (02 6~10절) ──
-- 연락처는 + 기호와 국가번호를 포함한 숫자 최대 15자리(02 6절의 제안).
ALTER TABLE "patients"
  ADD CONSTRAINT "patients_name_check" CHECK (char_length(name) BETWEEN 1 AND 100),
  ADD CONSTRAINT "patients_phone_check" CHECK (phone ~ '^\+[0-9]{2,15}$'),
  ADD CONSTRAINT "patients_phone_country_check" CHECK (phone_country ~ '^\+[0-9]{1,4}$'),
  ADD CONSTRAINT "patients_address_check" CHECK (char_length(address) BETWEEN 1 AND 300),
  ADD CONSTRAINT "patients_occupation_check" CHECK (char_length(occupation) BETWEEN 1 AND 100),
  ADD CONSTRAINT "patients_rrn_head7_check" CHECK (rrn_head7 ~ '^[0-9]{7}$'),
  ADD CONSTRAINT "patients_version_check" CHECK (version >= 1);

ALTER TABLE "cases"
  ADD CONSTRAINT "cases_name_check" CHECK (char_length(name) <= 100),
  ADD CONSTRAINT "cases_status_check" CHECK (status IN ('in_progress', 'completed')),
  ADD CONSTRAINT "cases_basic_version_check" CHECK (basic_version >= 1);

ALTER TABLE "diagnosis_categories"
  ADD CONSTRAINT "diagnosis_categories_major_code_check" CHECK (major_code IN ('injury', 'disease'));

-- 분류의 짝(02 8절). 하위 분류가 그 큰 분류에 속하는지는 (major_code, sub_code) 연결 제약이 봅니다.
ALTER TABLE "case_diagnoses"
  ADD CONSTRAINT "case_diagnoses_major_code_check" CHECK (major_code IS NULL OR major_code IN ('injury', 'disease', 'other')),
  ADD CONSTRAINT "case_diagnoses_sub_needs_major_check" CHECK (sub_code IS NULL OR major_code IS NOT NULL),
  ADD CONSTRAINT "case_diagnoses_other_has_no_sub_check" CHECK (major_code IS DISTINCT FROM 'other' OR sub_code IS NULL),
  ADD CONSTRAINT "case_diagnoses_free_text_check" CHECK (char_length(free_text) <= 50);

ALTER TABLE "case_progress"
  ADD CONSTRAINT "case_progress_version_check" CHECK (version >= 1);

-- 10개 구간(02 9절). 기타 내용 50, 50, 200자는 2026-11-05 사용자 결정.
ALTER TABLE "case_stages"
  ADD CONSTRAINT "case_stages_stage_code_check" CHECK (stage_code IN (
    'planned_documents', 'planned_opinion', 'planned_other',
    'claimed_special_exam', 'claimed_committee', 'claimed_other',
    'approved_medical_fee', 'approved_leave', 'approved_disability', 'approved_other')),
  ADD CONSTRAINT "case_stages_done_date_check" CHECK (is_done OR done_date IS NULL),
  ADD CONSTRAINT "case_stages_note_check" CHECK (
    note IS NULL
    OR (stage_code IN ('planned_other', 'claimed_other') AND char_length(note) <= 50)
    OR (stage_code = 'approved_other' AND char_length(note) <= 200));

ALTER TABLE "disaster_logs"
  ADD CONSTRAINT "disaster_logs_body_check" CHECK (char_length(body) <= 1000),
  ADD CONSTRAINT "disaster_logs_version_check" CHECK (version >= 1);

-- ── 양식과 공통 항목 (03 1~5절) ──
ALTER TABLE "form_groups"
  ADD CONSTRAINT "form_groups_code_check" CHECK (code BETWEEN 1 AND 8);

ALTER TABLE "forms"
  ADD CONSTRAINT "forms_name_check" CHECK (char_length(name) BETWEEN 1 AND 20),
  ADD CONSTRAINT "forms_edition_label_check" CHECK (char_length(edition_label) BETWEEN 1 AND 30),
  ADD CONSTRAINT "forms_file_format_check" CHECK (file_format IN ('hwp', 'hwpx')),
  ADD CONSTRAINT "forms_file_size_check" CHECK (file_size > 0),
  ADD CONSTRAINT "forms_page_count_check" CHECK (page_count >= 1);
-- 삭제되지 않은 양식끼리만 이름과 파일 중복 금지(03 2절, BR-DI-20).
CREATE UNIQUE INDEX "forms_live_name_key" ON "forms" (name) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX "forms_live_file_sha256_key" ON "forms" (file_sha256) WHERE deleted_at IS NULL;

ALTER TABLE "form_revisions"
  ADD CONSTRAINT "form_revisions_version_check" CHECK (version >= 1),
  ADD CONSTRAINT "form_revisions_applied_pair_check" CHECK ((applied_at IS NULL) = (applied_by IS NULL));

-- 처리 방식과 다른 열의 짝(03 4절). 비어 있는 칸은 "아직 정하지 않은 칸"이라 허용합니다.
ALTER TABLE "form_fields"
  ADD CONSTRAINT "form_fields_field_label_check" CHECK (char_length(btrim(field_label)) BETWEEN 1 AND 50),
  ADD CONSTRAINT "form_fields_mode_check" CHECK (mode IS NULL OR mode IN ('value', 'fixed', 'check', 'manual')),
  ADD CONSTRAINT "form_fields_source_key_check" CHECK (source_key IS NULL OR source_key IN (
    'p.name', 'p.phone', 'p.addr', 'p.job', 'p.rrn', 'p.birth', 'c.name', 'c.dx', 'common', 'w.by', 'w.y', 'w.m', 'w.d')),
  ADD CONSTRAINT "form_fields_mode_columns_check" CHECK (
    mode IS NULL
    OR (mode = 'value' AND fixed_text IS NULL AND default_checked IS NULL
        AND (source_key IS NOT DISTINCT FROM 'common') = (common_item_id IS NOT NULL))
    OR (mode = 'fixed' AND source_key IS NULL AND common_item_id IS NULL AND default_checked IS NULL)
    OR (mode = 'check' AND source_key IS NULL AND common_item_id IS NULL AND fixed_text IS NULL)
    OR (mode = 'manual' AND source_key IS NULL AND common_item_id IS NULL AND fixed_text IS NULL AND default_checked IS NULL));

ALTER TABLE "common_items"
  ADD CONSTRAINT "common_items_kind_check" CHECK (kind IN ('text', 'date')),
  ADD CONSTRAINT "common_items_name_check" CHECK (char_length(btrim(name)) BETWEEN 1 AND 10),
  ADD CONSTRAINT "common_items_date_not_deleted_check" CHECK (kind <> 'date' OR deleted_at IS NULL);
-- 이름 중복은 앞뒤 공백을 지우고 소문자로 바꾼 값으로, 삭제되지 않은 항목끼리만(2026-11-07 사용자 결정 R4).
CREATE UNIQUE INDEX "common_items_live_name_key" ON "common_items" (lower(btrim(name))) WHERE deleted_at IS NULL;
-- 기본 날짜 항목은 하나만(03 5절).
CREATE UNIQUE INDEX "common_items_single_date_key" ON "common_items" (kind) WHERE kind = 'date';

ALTER TABLE "common_item_list"
  ADD CONSTRAINT "common_item_list_single_row_check" CHECK (id = 1),
  ADD CONSTRAINT "common_item_list_version_check" CHECK (version >= 1);

-- ── 작성 문서 (03 7~9절) ──
ALTER TABLE "documents"
  ADD CONSTRAINT "documents_name_check" CHECK (char_length(name) BETWEEN 1 AND 30 AND name !~ '[[:cntrl:]]'),
  ADD CONSTRAINT "documents_file_format_check" CHECK (file_format IN ('hwp', 'hwpx')),
  ADD CONSTRAINT "documents_file_size_check" CHECK (file_size > 0),
  ADD CONSTRAINT "documents_version_check" CHECK (version >= 1);

ALTER TABLE "document_common_values"
  ADD CONSTRAINT "document_common_values_value_check" CHECK (char_length(value) <= 100);

ALTER TABLE "case_last_common_value_items"
  ADD CONSTRAINT "case_last_common_value_items_value_check" CHECK (char_length(value) <= 100);

-- ── 저장 요청 기록 (03 10절, API 공통 규칙 13절 T1) ──
-- "닫음" 행(closed_at 있음)만 kind와 body_sha256을 비울 수 있습니다.
ALTER TABLE "save_requests"
  ADD CONSTRAINT "save_requests_closed_or_complete_check" CHECK (closed_at IS NOT NULL OR (kind IS NOT NULL AND body_sha256 IS NOT NULL));

-- ── 놓은 파일과 지운 번호 기록 트리거 (공통 규칙 8절, 03 10절, DB 통합 검토 A2, A5) ──
-- 문서 행의 파일 이름이 바뀌거나 행이 지워지면(사건 삭제로 함께 지워질 때 포함) 옛 파일 이름을 남깁니다.
-- 코드에서 빠뜨려도 기록이 남게 DB가 합니다. 같은 파일 이름은 한 번만 남깁니다.
CREATE FUNCTION "documents_release_file"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO released_files (file_key, released_at) VALUES (OLD.file_key, now())
      ON CONFLICT (file_key) DO NOTHING;
    INSERT INTO deleted_ids (id, deleted_at) VALUES (OLD.id, now())
      ON CONFLICT (id) DO NOTHING;
    RETURN OLD;
  END IF;
  IF NEW.file_key IS DISTINCT FROM OLD.file_key THEN
    INSERT INTO released_files (file_key, released_at) VALUES (OLD.file_key, now())
      ON CONFLICT (file_key) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER "documents_release_file_on_update" AFTER UPDATE OF file_key ON "documents"
  FOR EACH ROW EXECUTE FUNCTION "documents_release_file"();
CREATE TRIGGER "documents_release_file_on_delete" AFTER DELETE ON "documents"
  FOR EACH ROW EXECUTE FUNCTION "documents_release_file"();

-- ── 기준 자료 ──
-- 양식 그룹 8개(03 1절, docs/forms/README.md의 순서). 그룹 설명 문장은 화면 코드의 상수입니다.
INSERT INTO "form_groups" (code, label, sort_order) VALUES
  (1, '위임장(국세증명신청서)', 1),
  (2, '제증명발급신청서', 2),
  (3, '요양급여신청서 및 소견서', 3),
  (4, '특진의료기관 선택확인서', 4),
  (5, '휴업급여 및 상병보상연금 청구서', 5),
  (6, '본인부담치료비 청구서', 6),
  (7, '장해급여 관련 서류 묶음', 7),
  (8, '국민연금 증명서 발급 신청서', 8);

-- 병명 분류(02 8절, docs/requirements/search.md). 하위 분류 코드는 이 이전 파일에서 정한 값입니다(제안).
-- 최상위 기타(other)는 하위 분류가 없어 행이 없습니다.
INSERT INTO "diagnosis_categories" (major_code, code, label, sort_order) VALUES
  ('injury', 'head_face', '머리·얼굴', 1),
  ('injury', 'neck', '목', 2),
  ('injury', 'shoulder', '어깨', 3),
  ('injury', 'arm_elbow', '팔·팔꿈치', 4),
  ('injury', 'wrist_hand', '손목·손', 5),
  ('injury', 'chest_abdomen', '가슴·배', 6),
  ('injury', 'back_waist', '등·허리', 7),
  ('injury', 'pelvis_hip', '골반·엉덩이', 8),
  ('injury', 'leg_knee', '다리·무릎', 9),
  ('injury', 'ankle_foot', '발목·발', 10),
  ('injury', 'other', '기타', 11),
  ('disease', 'musculoskeletal', '근골격계 질환', 1),
  ('disease', 'cerebro_cardiovascular', '뇌·심혈관 질환', 2),
  ('disease', 'mental', '정신질환', 3),
  ('disease', 'respiratory', '호흡기 질환·진폐', 4),
  ('disease', 'ear', '소음성 난청 등 귀 질환', 5),
  ('disease', 'occupational_cancer', '직업성 암', 6),
  ('disease', 'skin', '피부 질환', 7),
  ('disease', 'poisoning_infection', '중독·감염', 8),
  ('disease', 'other', '기타', 9);
