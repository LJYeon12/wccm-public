-- 양식 설정 판의 트리거(8.5.2). 직접 쓴 SQL이며 schema.prisma에는 나타나지 않습니다(BR-DI-24).
--
-- 1. 적용 조건(DB 설계 03 3절 121행, 2026-11-11 사용자 결정 R4): 적용 시각을 적으려면 대조 시각 네 개가 모두 있고
--    아직 정하지 않은 칸(03 4절)이 하나도 없어야 합니다. 서버(C14)가 먼저 확인하고, 이 트리거가 한 번 더 막습니다.
-- 2. 적용한 판 보호(03 3절 131행, 2026-11-19 지휘 결정 Q1): 적용한 판과 그 칸 설정은 고치거나 지우지 못합니다.
--    고치는 중인 판에 적용 시각을 처음 적는 UPDATE(OLD.applied_at이 비어 있음)만 허용합니다.
-- 오류 문구에는 행 값을 넣지 않습니다. 서버는 이 오류를 일반 서버 오류로 답합니다(정상 흐름에서는 나지 않음).

CREATE FUNCTION "form_revisions_check_apply"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.check_preview_at IS NULL OR NEW.check_hwp_at IS NULL
     OR NEW.check_pdf_at IS NULL OR NEW.check_print_at IS NULL THEN
    RAISE EXCEPTION '대조를 마치지 않은 양식 판은 적용할 수 없습니다.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'form_revisions_apply_ready';
  END IF;
  -- 아직 정하지 않은 칸: 처리 방식이 비었거나, 값 넣기인데 출처가 비었거나, 고정 내용인데 내용이 비었음(03 4절).
  IF EXISTS (
    SELECT 1 FROM form_fields f
     WHERE f.revision_id = NEW.id
       AND (f.mode IS NULL
            OR (f.mode = 'value' AND f.source_key IS NULL)
            OR (f.mode = 'fixed' AND coalesce(f.fixed_text, '') = ''))
  ) THEN
    RAISE EXCEPTION '정하지 않은 칸이 남은 양식 판은 적용할 수 없습니다.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'form_revisions_apply_ready';
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER "form_revisions_apply_ready" BEFORE INSERT OR UPDATE OF applied_at ON "form_revisions"
  FOR EACH ROW WHEN (NEW.applied_at IS NOT NULL) EXECUTE FUNCTION "form_revisions_check_apply"();

CREATE FUNCTION "form_revisions_reject_applied"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION '적용한 양식 판은 고치거나 지울 수 없습니다.'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'form_revisions_applied_locked';
END;
$fn$;

CREATE TRIGGER "form_revisions_applied_locked" BEFORE UPDATE OR DELETE ON "form_revisions"
  FOR EACH ROW WHEN (OLD.applied_at IS NOT NULL) EXECUTE FUNCTION "form_revisions_reject_applied"();

-- 칸 설정은 옛 행이 속한 판과 새 행이 속한 판을 모두 봅니다. 적용한 판의 행을 빼내거나 넣는 것도 막습니다.
CREATE FUNCTION "form_fields_reject_applied"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF (TG_OP IN ('UPDATE', 'DELETE') AND EXISTS (
        SELECT 1 FROM form_revisions r WHERE r.id = OLD.revision_id AND r.applied_at IS NOT NULL))
     OR (TG_OP IN ('INSERT', 'UPDATE') AND EXISTS (
        SELECT 1 FROM form_revisions r WHERE r.id = NEW.revision_id AND r.applied_at IS NOT NULL)) THEN
    RAISE EXCEPTION '적용한 양식 판의 칸 설정은 고치거나 지울 수 없습니다.'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'form_fields_applied_locked';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$fn$;

CREATE TRIGGER "form_fields_applied_locked" BEFORE INSERT OR UPDATE OR DELETE ON "form_fields"
  FOR EACH ROW EXECUTE FUNCTION "form_fields_reject_applied"();
