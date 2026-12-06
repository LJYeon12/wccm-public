// 사건 요청의 스키마(환자·사건 API 2, 3, 5, 6절). 응답은 명세의 필드만 적습니다(BR-ST-05, 스킬 점검 M3).
import { Type, type Static, type TSchema } from 'typebox';
import { SaveConfirmation } from '../../lib/save-info.js';
import { STAGE_CODES } from './stages.js';

const Uuid = Type.String({ format: 'uuid' });
const DateOnly = Type.String({ format: 'date' });
const StageCode = Type.Union([
  Type.Literal(STAGE_CODES[0]),
  Type.Literal(STAGE_CODES[1]),
  Type.Literal(STAGE_CODES[2]),
  Type.Literal(STAGE_CODES[3]),
  Type.Literal(STAGE_CODES[4]),
  Type.Literal(STAGE_CODES[5]),
  Type.Literal(STAGE_CODES[6]),
  Type.Literal(STAGE_CODES[7]),
  Type.Literal(STAGE_CODES[8]),
  Type.Literal(STAGE_CODES[9]),
]);

export const PatientCasesParams = Type.Object({ patientId: Uuid }, { additionalProperties: false });
export const CaseParams = Type.Object({ caseId: Uuid }, { additionalProperties: false });

/** 직원 표시(2절). 이름은 지금의 구분 이름입니다. */
export const StaffRef = Type.Object(
  { id: Uuid, name: Type.String(), suspended: Type.Boolean() },
  { additionalProperties: false },
);
/** 진행 요약(2절). */
export const ProgressSummary = Type.Object(
  {
    doneCount: Type.Integer({ minimum: 0, maximum: 10 }),
    nextStage: Type.Union([StageCode, Type.Null()]),
  },
  { additionalProperties: false },
);
/** 병명과 부위 행(6절). 분류 코드가 맞는지는 서비스가 분류 표로 확인합니다. */
export const DiagnosisRow = Type.Object(
  {
    major: Type.Union([
      Type.Literal('injury'),
      Type.Literal('disease'),
      Type.Literal('other'),
      Type.Null(),
    ]),
    sub: Type.Union([Type.String(), Type.Null()]),
    text: Type.String(),
  },
  { additionalProperties: false },
);
export type DiagnosisRowInput = Static<typeof DiagnosisRow>;

export const StaffDirectory = Type.Object(
  { items: Type.Array(StaffRef) },
  { additionalProperties: false },
);
const Category = Type.Object(
  { code: Type.String(), label: Type.String() },
  { additionalProperties: false },
);
export const DiagnosisCategories = Type.Object(
  {
    majors: Type.Array(
      Type.Object(
        {
          code: Type.Union([
            Type.Literal('injury'),
            Type.Literal('disease'),
            Type.Literal('other'),
          ]),
          label: Type.String(),
          subs: Type.Array(Category),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

const CaseStatus = Type.Union([Type.Literal('in_progress'), Type.Literal('completed')]);

export const PatientCases = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          id: Uuid,
          name: Type.String(),
          createdDate: DateOnly,
          lastChangedDate: DateOnly,
          status: CaseStatus,
          assignee: StaffRef,
          progress: ProgressSummary,
          canManage: Type.Boolean(),
          documentCount: Type.Integer({ minimum: 0 }),
          hasDisasterLog: Type.Boolean(),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

export const CreateCaseBody = Type.Object(
  {
    id: Uuid,
    patientId: Uuid,
    name: Type.Optional(Type.String()),
    diagnoses: Type.Optional(Type.Array(DiagnosisRow)),
  },
  { additionalProperties: false },
);
export type CreateCaseInput = Static<typeof CreateCaseBody>;
/** B10 성공 응답은 저장 확인 정보입니다(version은 기본정보 버전). */
export const CreatedCase = SaveConfirmation;

export const CaseHeader = Type.Object(
  {
    id: Uuid,
    name: Type.String(),
    patient: Type.Object({ id: Uuid, name: Type.String() }, { additionalProperties: false }),
    status: CaseStatus,
    assignee: StaffRef,
    createdDate: DateOnly,
    lastChangedDate: DateOnly,
    progress: ProgressSummary,
    canManage: Type.Boolean(),
  },
  { additionalProperties: false },
);

/** 영역 읽기의 저장 정보(공통 규칙 7절에서 id를 뺀 것). */
const saveInfo = {
  version: SaveConfirmation.properties.version,
  savedAt: SaveConfirmation.properties.savedAt,
  savedByName: SaveConfirmation.properties.savedByName,
};

export const CaseBasic = Type.Object(
  { name: Type.String(), diagnoses: Type.Array(DiagnosisRow), ...saveInfo },
  { additionalProperties: false },
);
export const CaseProgressView = Type.Object(
  {
    stages: Type.Array(
      Type.Object(
        {
          code: StageCode,
          isDone: Type.Boolean(),
          doneDate: Type.Union([DateOnly, Type.Null()]),
          assignee: Type.Union([StaffRef, Type.Null()]),
          note: Type.Union([Type.String(), Type.Null()]),
        },
        { additionalProperties: false },
      ),
    ),
    ...saveInfo,
    caseStatus: CaseStatus,
  },
  { additionalProperties: false },
);
/** B16은 저장자와 저장 시각을 보내지 않습니다(FS-02-08). */
export const DisasterLogView = Type.Object(
  { body: Type.String(), version: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false },
);

// ── 영역별 저장(7절). 성공 응답은 저장 확인 정보이고 id는 사건 번호입니다. ──

const Version = Type.Integer({ minimum: 1 });

/** B13. 행을 모두 지웠으면 빈 배열입니다. */
export const SaveBasicBody = Type.Object(
  { version: Version, name: Type.String(), diagnoses: Type.Array(DiagnosisRow) },
  { additionalProperties: false },
);
export type SaveBasicInput = Static<typeof SaveBasicBody>;

/**
 * B15 구간 하나. 날짜는 서비스가 실제 있는 날짜인지 보고 `date`로 답합니다(양식·문서 API의 이유 코드와 같음).
 * 같은 코드가 두 번 오면 서비스가 `duplicate_stage`로 답합니다. 10개이고 겹치지 않으면 모든 코드가 한 번씩 있습니다.
 */
const StageInput = Type.Object(
  {
    code: StageCode,
    isDone: Type.Boolean(),
    doneDate: Type.Union([Type.String(), Type.Null()]),
    assigneeId: Type.Union([Uuid, Type.Null()]),
    note: Type.Union([Type.String(), Type.Null()]),
  },
  { additionalProperties: false },
);
export type StageInputValue = Static<typeof StageInput>;
export const SaveProgressBody = Type.Object(
  { version: Version, stages: Type.Array(StageInput, { minItems: 10, maxItems: 10 }) },
  { additionalProperties: false },
);
export type SaveProgressInput = Static<typeof SaveProgressBody>;

/** B17 */
export const SaveDisasterLogBody = Type.Object(
  { version: Version, body: Type.String() },
  { additionalProperties: false },
);
export type SaveDisasterLogInput = Static<typeof SaveDisasterLogBody>;

// ── 담당 변경, 완료, 재개(8절). 삭제(B21)는 입력이 없습니다. ──

/** 화면이 본 담당자와 상태(8절 `expected`). 완료와 재개는 시작할 수 있는 상태만 받습니다. */
function seenState<S extends TSchema>(status: S) {
  return Type.Object({ assigneeId: Uuid, status }, { additionalProperties: false });
}

/** B18. 상태도 받지만 담당자만 비교합니다(2026-11-07 사용자 결정 T11). */
export const HandoverBody = Type.Object(
  { newAssigneeId: Uuid, expected: seenState(CaseStatus) },
  { additionalProperties: false },
);
export type HandoverInput = Static<typeof HandoverBody>;
/** B19. `expected.status`는 `in_progress`여야 합니다. */
export const CompleteBody = Type.Object(
  { expected: seenState(Type.Literal('in_progress')) },
  { additionalProperties: false },
);
/** B20. `expected.status`는 `completed`여야 합니다. */
export const ReopenBody = Type.Object(
  { expected: seenState(Type.Literal('completed')) },
  { additionalProperties: false },
);
export type CaseStateInput = Static<typeof CompleteBody> | Static<typeof ReopenBody>;
/** B18~B20 성공 응답. 요청 기록에도 이 값만 남습니다. */
export const CaseStateResult = Type.Object(
  { status: CaseStatus, assignee: StaffRef },
  { additionalProperties: false },
);

// ── 사건 검색과 내 담당 사건(9절). 목록은 공통 규칙 5절의 모양이고 한 페이지는 20건입니다. ──

const Page = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const MajorCode = Type.Union([
  Type.Literal('injury'),
  Type.Literal('disease'),
  Type.Literal('other'),
]);
const PatientRef = Type.Object({ id: Uuid, name: Type.String() }, { additionalProperties: false });
const listShape = {
  page: Page,
  pageSize: Type.Literal(20),
  total: Type.Integer({ minimum: 0 }),
};

/**
 * B22. 글자 수와 글자 종류, 하위 분류가 그 큰 분류에 속하는지, 담당자 번호가 있는 계정인지는 서비스가 봅니다.
 * 주소에 남지 않도록 POST로 받고 요청 번호는 붙이지 않습니다(9절, 1절 "검색을 POST로 보내는 이유").
 */
export const SearchCasesBody = Type.Object(
  {
    patientName: Type.String(),
    diagnosisText: Type.String(),
    category: Type.Union([
      Type.Object(
        { major: MajorCode, sub: Type.Union([Type.String(), Type.Null()]) },
        { additionalProperties: false },
      ),
      Type.Null(),
    ]),
    assignee: Type.Union([Type.Literal('all'), Type.Literal('me'), Uuid]),
    status: Type.Union([
      Type.Literal('all'),
      Type.Literal('in_progress'),
      Type.Literal('completed'),
    ]),
    sort: Type.Union([
      Type.Literal('created_desc'),
      Type.Literal('created_asc'),
      Type.Literal('patient_name'),
    ]),
    page: Page,
  },
  { additionalProperties: false },
);
export type SearchCasesInput = Static<typeof SearchCasesBody>;

export const CaseSearchResult = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          id: Uuid,
          name: Type.String(),
          createdDate: DateOnly,
          status: CaseStatus,
          patient: PatientRef,
          assignee: StaffRef,
          diagnoses: Type.Array(
            Type.Object(
              {
                major: DiagnosisRow.properties.major,
                sub: DiagnosisRow.properties.sub,
                text: Type.String(),
                matched: Type.Boolean(),
              },
              { additionalProperties: false },
            ),
          ),
        },
        { additionalProperties: false },
      ),
    ),
    ...listShape,
  },
  { additionalProperties: false },
);

/** B23 주소 조건. 빠지면 진행 중, 등록일 최신순, 첫 페이지입니다(9절). */
export const MyCasesQuery = Type.Object(
  {
    status: Type.Optional(
      Type.Union([Type.Literal('in_progress'), Type.Literal('completed'), Type.Literal('all')]),
    ),
    sort: Type.Optional(
      Type.Union([
        Type.Literal('created_desc'),
        Type.Literal('last_changed_desc'),
        Type.Literal('created_asc'),
      ]),
    ),
    page: Type.Optional(Page),
  },
  { additionalProperties: false },
);
export type MyCasesInput = Static<typeof MyCasesQuery>;

export const MyCases = Type.Object(
  {
    items: Type.Array(
      Type.Object(
        {
          id: Uuid,
          name: Type.String(),
          createdDate: DateOnly,
          lastChangedDate: DateOnly,
          status: CaseStatus,
          patient: PatientRef,
          stagesDone: Type.Array(Type.Boolean(), { minItems: 10, maxItems: 10 }),
          progress: ProgressSummary,
        },
        { additionalProperties: false },
      ),
    ),
    ...listShape,
    assignedTotal: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);
