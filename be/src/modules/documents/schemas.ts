import { Type, type Static } from 'typebox';
import { SaveConfirmation } from '../../lib/save-info.js';
import { DiagnosisRow } from '../cases/schemas.js';
import { FormField, FormGroup } from '../forms/schemas.js';

const closed = { additionalProperties: false };
const id = Type.String({ format: 'uuid' });
const date = Type.String({ format: 'date' });
const time = Type.String({ format: 'date-time' });
const fileFormat = Type.Union([Type.Literal('hwp'), Type.Literal('hwpx')]);
const pageCount = Type.Integer({ minimum: 1 });

export const SelectableForms = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          id,
          name: Type.String(),
          group: FormGroup,
          editionLabel: Type.String(),
          pageCount,
        },
        closed,
      ),
    ),
  },
  closed,
);

export const CaseParams = Type.Object({ caseId: id }, closed);
export const JobParams = Type.Object({ jobId: id }, closed);
export const JobFileParams = Type.Object({ jobId: id, formId: id }, closed);

export const StartJob = Type.Object(
  { id, formIds: Type.Array(id, { minItems: 1, uniqueItems: true }) },
  closed,
);
export type StartJobInput = Static<typeof StartJob>;

export const JobStarted = Type.Object({ id, startedAt: time }, closed);

const LastCommonValue = Type.Object({ commonItemId: id, value: Type.String() }, closed);
export const LastCommonValues = Type.Union([
  Type.Object({ items: Type.Null() }, closed),
  Type.Object(
    { savedByName: Type.String(), savedAt: time, items: Type.Array(LastCommonValue) },
    closed,
  ),
]);

const CommonItem = Type.Object({ id, name: Type.String(), sortOrder: Type.Integer() }, closed);
const JobForm = Type.Object(
  {
    formId: id,
    revisionId: id,
    name: Type.String(),
    editionLabel: Type.String(),
    fileFormat,
    pageCount,
    fields: Type.Array(FormField),
  },
  closed,
);
const PatientValues = Type.Object(
  {
    name: Type.String(),
    phone: Type.String(),
    phoneCountry: Type.String(),
    address: Type.String(),
    occupation: Type.String(),
    rrn: Type.String(),
    birthDate: Type.Union([date, Type.Null()]),
    canAccessRrn: Type.Boolean(),
  },
  closed,
);

const CaseValues = Type.Object(
  { name: Type.String(), diagnoses: Type.Array(DiagnosisRow) },
  closed,
);

export const JobValues = Type.Object(
  {
    forms: Type.Array(JobForm),
    commonItems: Type.Array(CommonItem),
    dateItemId: id,
    patient: PatientValues,
    case: CaseValues,
    writer: Type.Object({ authorDefault: Type.String(), writeDateDefault: date }, closed),
  },
  closed,
);

export const DocumentParams = Type.Object({ documentId: id }, closed);

const version = Type.Integer({ minimum: 1, maximum: 2_147_483_647 });
const downloadFormat = Type.Union([Type.Literal('original'), Type.Literal('pdf')]);

export const DocumentFileQuery = Type.Object(
  {
    version,
    format: Type.Optional(
      Type.Union([Type.Literal('original'), Type.Literal('pdf')], { default: 'original' }),
    ),
    download: Type.Optional(Type.Boolean({ default: false })),
  },
  closed,
);
export type DocumentFileQuery = Static<typeof DocumentFileQuery>;

export function documentExportInput(maxDocuments: number) {
  return Type.Object(
    {
      caseId: id,
      format: downloadFormat,
      documents: Type.Array(Type.Object({ id, version }, closed), {
        minItems: 2,
        maxItems: maxDocuments,
      }),
      allowPartial: Type.Optional(Type.Boolean({ default: false })),
    },
    closed,
  );
}
export type DocumentExportInput = Static<ReturnType<typeof documentExportInput>>;

const documentListProperties = {
  id,
  name: Type.String(),
  form: Type.Object({ id, name: Type.String(), editionLabel: Type.String() }, closed),
  createdDate: date,
};

export const DocumentList = Type.Object(
  { items: Type.Array(Type.Object(documentListProperties, closed)) },
  closed,
);

export const Document = Type.Object(
  {
    ...SaveConfirmation.properties,
    ...documentListProperties,
    caseId: id,
    revisionId: id,
    fileFormat,
    fileSize: Type.Integer({ minimum: 1 }),
  },
  closed,
);

export const EditValues = Type.Object(
  {
    document: Document,
    fields: Type.Array(FormField),
    commonValues: Type.Array(
      Type.Object(
        {
          ...LastCommonValue.properties,
          name: Type.String(),
          sortOrder: Type.Integer(),
          deleted: Type.Boolean(),
        },
        closed,
      ),
    ),
    writer: Type.Object({ authorValue: Type.String(), writeDate: date }, closed),
    patient: PatientValues,
    case: CaseValues,
  },
  closed,
);

const saveMeta = {
  name: Type.String(),
  authorValue: Type.String(),
  writeDate: Type.String(),
  commonValues: Type.Array(LastCommonValue),
};

export const CreateMeta = Type.Object({ ...saveMeta, id, formId: id, jobId: id }, closed);
export const UpdateMeta = Type.Object(
  {
    ...saveMeta,
    version,
    jobId: Type.Optional(id),
  },
  closed,
);
export type CreateDocumentInput = Static<typeof CreateMeta>;
export type UpdateDocumentInput = Static<typeof UpdateMeta>;

export const DocumentCreated = Type.Object(
  { ...SaveConfirmation.properties, createdDate: date },
  closed,
);
export const DocumentSaved = Type.Object(
  { ...SaveConfirmation.properties, unchanged: Type.Optional(Type.Literal(true)) },
  closed,
);
