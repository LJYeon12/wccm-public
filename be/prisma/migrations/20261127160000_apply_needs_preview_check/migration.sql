-- 적용 조건 완화(ROOT8.7.2.4.6, 2026-11-27 사용자 결정): 적용 시각을 적으려면 미리보기 대조 시각만 있으면 됩니다.
-- HWP, PDF, 인쇄 대조 시각은 기록할 수 있지만 적용을 막지 않습니다. 아직 정하지 않은 칸 검사는 그대로입니다.
-- 직접 쓴 SQL이며 schema.prisma에는 나타나지 않습니다(BR-DI-24). 트리거 자체는 바꾸지 않고 함수만 바꿉니다.
-- 이전 조건(20261119214500_form_revision_triggers): 대조 시각 네 개(미리보기, HWP, PDF, 인쇄)가 모두 있어야 함.

CREATE OR REPLACE FUNCTION "form_revisions_check_apply"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.check_preview_at IS NULL THEN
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
