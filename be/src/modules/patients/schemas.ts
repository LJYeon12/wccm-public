import { Type, type Static } from 'typebox';
import { SaveConfirmation } from '../../lib/save-info.js';

export const PatientParams = Type.Object(
  { patientId: Type.String({ format: 'uuid' }) },
  { additionalProperties: false },
);
export const SearchPatientsBody = Type.Object(
  { query: Type.String(), page: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }) },
  { additionalProperties: false },
);
export const PatientDetail = Type.Object(
  {
    ...SaveConfirmation.properties,
    name: Type.String(),
    phone: Type.String(),
    phoneCountry: Type.String(),
    address: Type.String(),
    occupation: Type.String(),
    rrnMasked: Type.String(),
    canAccessRrn: Type.Boolean(),
  },
  { additionalProperties: false },
);
export const RevealedRrn = Type.Object({ rrn: Type.String() }, { additionalProperties: false });
export const PatientSearchResult = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          id: Type.String({ format: 'uuid' }),
          name: Type.String(),
          phone: Type.String(),
          rrnMasked: Type.String(),
          inProgressCaseCount: Type.Integer(),
          latestCaseDate: Type.Union([Type.String({ format: 'date' }), Type.Null()]),
        },
        { additionalProperties: false },
      ),
    ),
    page: Type.Integer(),
    pageSize: Type.Literal(20),
    total: Type.Integer(),
    matchKind: Type.Union([
      Type.Literal('name'),
      Type.Literal('phone_last4'),
      Type.Literal('birth6'),
    ]),
  },
  { additionalProperties: false },
);

export const RrnCheckBody = Type.Object({ rrn: Type.String() }, { additionalProperties: false });
export const CreatePatientBody = Type.Object(
  {
    id: Type.String({ format: 'uuid' }),
    name: Type.String(),
    phoneCountry: Type.String(),
    phoneNumber: Type.String(),
    address: Type.String(),
    occupation: Type.String(),
    rrn: Type.String(),
  },
  { additionalProperties: false },
);
export type CreatePatientInput = Static<typeof CreatePatientBody>;
export const UpdatePatientBody = Type.Object(
  {
    version: Type.Integer({ minimum: 1, maximum: 2147483647 }),
    name: Type.String(),
    phoneCountry: Type.String(),
    phoneNumber: Type.String(),
    address: Type.String(),
    occupation: Type.String(),
    rrn: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);
export type UpdatePatientInput = Static<typeof UpdatePatientBody>;
// B8: 가린 번호는 B6으로 조회합니다(2026-11-15 사용자 결정).
export const UpdatedPatient = Type.Object(
  {
    ...SaveConfirmation.properties,
    phone: Type.String(),
    phoneCountry: Type.String(),
  },
  { additionalProperties: false },
);
export const RrnCheckResponse = Type.Union([
  Type.Object({ duplicate: Type.Literal(false) }, { additionalProperties: false }),
  Type.Object(
    {
      duplicate: Type.Literal(true),
      existingPatient: Type.Object(
        {
          id: Type.String({ format: 'uuid' }),
          name: Type.String(),
        },
        { additionalProperties: false },
      ),
    },
    { additionalProperties: false },
  ),
]);
export const CreatedPatient = Type.Object(
  {
    ...SaveConfirmation.properties,
    phone: Type.String(),
    phoneCountry: Type.String(),
    rrnMasked: Type.String(),
  },
  { additionalProperties: false },
);
