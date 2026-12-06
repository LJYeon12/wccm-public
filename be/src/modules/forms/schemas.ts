import { Type, type Static, type TSchema } from 'typebox';
import { SaveConfirmation } from '../../lib/save-info.js';

const closed = { additionalProperties: false };
const id = Type.String({ format: 'uuid' });
const version = Type.Integer({ minimum: 1 });
const formRef = Type.Object({ id, name: Type.String() }, closed);
const savedAt = Type.String({ format: 'date-time' });
const savedByName = Type.String();

export const CommonItems = Type.Object(
  {
    version,
    savedAt,
    savedByName,
    dateItem: formRef,
    items: Type.Array(
      Type.Object(
        {
          id,
          name: Type.String(),
          sortOrder: Type.Integer(),
          linkedForms: Type.Array(formRef),
        },
        closed,
      ),
    ),
  },
  closed,
);
export const SaveCommonItems = Type.Object(
  {
    version,
    items: Type.Array(Type.Object({ id, name: Type.String() }, closed)),
  },
  closed,
);
export type SaveCommonItemsInput = Static<typeof SaveCommonItems>;
export const CommonItemsSaved = Type.Object({ version, savedAt, savedByName }, closed);
export const ItemParams = Type.Object({ itemId: id }, closed);
export const CommonItemDeleted = Type.Object(
  { listVersion: version, previousListVersion: version },
  closed,
);

export const FormStatus = Type.Union([
  Type.Literal('setup'),
  Type.Literal('active'),
  Type.Literal('suspended'),
]);
export type FormStatusValue = Static<typeof FormStatus>;
const fileFormat = Type.Union([Type.Literal('hwp'), Type.Literal('hwpx')]);
const pageCount = Type.Integer({ minimum: 1 });
const groupCode = Type.Integer({ minimum: 1, maximum: 8 });
const optionalGroupCode = Type.Optional(Type.Union([groupCode, Type.Null()]));
export const FormGroup = Type.Union([
  Type.Object({ code: groupCode, label: Type.String() }, closed),
  Type.Null(),
]);

export const Forms = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          id,
          name: Type.String(),
          editionLabel: Type.String(),
          fileFormat,
          pageCount,
          group: FormGroup,
          status: FormStatus,
          hasPendingDraft: Type.Boolean(),
          savedAt,
          savedByName,
        },
        closed,
      ),
    ),
  },
  closed,
);
export const FormMeta = Type.Object(
  { id, groupCode: optionalGroupCode, name: Type.String(), editionLabel: Type.String() },
  closed,
);
export type FormMetaInput = Static<typeof FormMeta>;
export const FormCreated = Type.Object(
  {
    ...SaveConfirmation.properties,
    status: Type.Literal('setup'),
    fileFormat,
    pageCount,
  },
  closed,
);
export const FormParams = Type.Object({ formId: id }, closed);
export const SuspendForm = Type.Object(
  {
    expected: Type.Object(
      { status: Type.Union([Type.Literal('setup'), Type.Literal('active')]) },
      closed,
    ),
  },
  closed,
);
export const ResumeForm = Type.Object(
  {
    expected: Type.Object({ status: Type.Literal('suspended') }, closed),
  },
  closed,
);
export const FormState = Type.Object({ status: FormStatus }, closed);

// ── 공용 폼 설정 C9~C14 (API 04 6절) ──
const nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const savedAtOrNull = nullable(savedAt);

/** 화면이 C10에서 받아 그대로 돌려보내는 기준(API 04 6절 `basis`) */
export const Basis = Type.Object(
  {
    appliedRevisionId: nullable(id),
    draftRevisionId: nullable(id),
    draftVersion: nullable(version),
  },
  closed,
);
export type BasisInput = Static<typeof Basis>;

/** 칸 설정(API 04 3절 `FormField`). 형식과 범위 검사는 서비스가 해서 칸 위치와 이유를 알립니다. */
export const FormField = Type.Object(
  {
    fieldRef: Type.String(),
    label: Type.String(),
    pageNo: Type.Integer(),
    sortOrder: Type.Integer({ minimum: 0, maximum: 2_147_483_647 }),
    mode: nullable(
      Type.Union([
        Type.Literal('value'),
        Type.Literal('fixed'),
        Type.Literal('check'),
        Type.Literal('manual'),
      ]),
    ),
    sourceKey: nullable(Type.String()),
    commonItemId: nullable(id),
    fixedText: nullable(Type.String()),
    defaultChecked: nullable(Type.Boolean()),
  },
  closed,
);
export type FormFieldInput = Static<typeof FormField>;

export const CHECK_KINDS = ['preview', 'hwp', 'pdf', 'print'] as const;
export type CheckKind = (typeof CHECK_KINDS)[number];
/**
 * 직원에게 적용(C14) 전에 꼭 마쳐야 하는 대조. 2026-11-27 사용자 결정(ROOT8.7.2.4.6)으로 미리보기 하나입니다.
 * HWP, PDF, 인쇄 대조는 기록할 수 있지만 적용을 막지 않습니다. 이전: 네 가지 모두 필수.
 */
export const REQUIRED_CHECK_KINDS = ['preview'] as const satisfies readonly CheckKind[];
const Checks = Type.Object(
  { preview: savedAtOrNull, hwp: savedAtOrNull, pdf: savedAtOrNull, print: savedAtOrNull },
  closed,
);

export const FormSettings = Type.Object(
  {
    form: Type.Object(
      {
        id,
        name: Type.String(),
        editionLabel: Type.String(),
        fileFormat,
        pageCount,
        group: Type.Optional(FormGroup),
        status: FormStatus,
      },
      closed,
    ),
    applied: nullable(
      Type.Object(
        { revisionNo: Type.Integer(), appliedAt: savedAt, appliedByName: Type.String() },
        closed,
      ),
    ),
    draft: nullable(
      Type.Object(
        {
          revisionId: id,
          revisionNo: Type.Integer(),
          version,
          savedAt,
          savedByName,
          checks: Checks,
          undecidedCount: Type.Integer({ minimum: 0 }),
        },
        closed,
      ),
    ),
    basis: Basis,
    fields: Type.Array(FormField),
    commonItems: Type.Array(
      Type.Object({ id, name: Type.String(), sortOrder: Type.Integer() }, closed),
    ),
  },
  closed,
);
export const SaveSettings = Type.Object({ basis: Basis, fields: Type.Array(FormField) }, closed);
export type SaveSettingsInput = Static<typeof SaveSettings>;
export const SettingsSaved = Type.Object(
  {
    ...SaveConfirmation.properties,
    revisionNo: Type.Integer(),
    undecidedCount: Type.Integer({ minimum: 0 }),
  },
  closed,
);
export const RecordChecks = Type.Object(
  {
    basis: Basis,
    kinds: Type.Array(
      Type.Union([
        Type.Literal('preview'),
        Type.Literal('hwp'),
        Type.Literal('pdf'),
        Type.Literal('print'),
      ]),
      {
        minItems: 1,
        maxItems: CHECK_KINDS.length,
        uniqueItems: true,
      },
    ),
  },
  closed,
);
export type RecordChecksInput = Static<typeof RecordChecks>;
export const ChecksRecorded = Type.Object(
  { ...SaveConfirmation.properties, checks: Checks },
  closed,
);
export const ApplySettings = Type.Object({ basis: Basis }, closed);
export const SettingsApplied = Type.Object(
  {
    revisionNo: Type.Integer(),
    appliedAt: savedAt,
    appliedByName: Type.String(),
    status: FormStatus,
  },
  closed,
);
export const CheckPdfMeta = Type.Object({ basis: Basis }, closed);
