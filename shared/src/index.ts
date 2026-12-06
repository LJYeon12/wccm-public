// 서버와 화면이 함께 쓰는 것만 둡니다.
// - API 요청·응답 타입: be의 OpenAPI 명세에서 만듭니다(`npm run api:types`). 손으로 고치지 않습니다.
// - 글자 수, 생년월일 같은 함수: 구현 단계에서 시험을 먼저 쓰고 더합니다(Frontend 설계 04 8절).
export type { paths, components, operations } from './api/schema.js';
export { countChars } from './text.js';
export {
  FIELD_REF_PATTERN,
  formatFieldRef,
  isFieldRef,
  parseFieldRef,
  type FieldRefCell,
  type FieldRefParts,
} from './api/field-ref.js';
export {
  birthDateFromRrn,
  checkPhone,
  checkRrn,
  formatPhoneForDisplay,
  hasControlChars,
  type PhoneCheck,
  type RrnCheck,
} from './patient-input.js';
