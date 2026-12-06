// 주민번호와 연락처 검사는 화면과 함께 쓰는 shared 함수입니다(FR-ST-08, 2026-11-15 사용자 승인).
import { checkPhone, checkRrn, hasControlChars } from '@wccm/shared';
import { AppError } from '../../lib/errors.js';
import type { CreatePatientInput, UpdatePatientInput } from './schemas.js';

function invalid(field: string, reason: string): never {
  throw new AppError('VALIDATION_FAILED', { fields: [{ field, reason }] });
}
function text(raw: string, field: string, max: number): string {
  if (hasControlChars(raw)) invalid(field, 'invalid_char');
  const value = raw.trim();
  if (!value) invalid(field, 'required');
  if ([...value].length > max) invalid(field, 'too_long');
  return value;
}
export function normalizeRrn(raw: string, now = new Date()): string {
  const result = checkRrn(raw, now);
  if (!result.ok) invalid('rrn', result.reason);
  return result.value;
}
export function normalizePatient(raw: CreatePatientInput) {
  const input = normalizePatientFields(raw);
  return { id: raw.id.toLowerCase(), ...input, rrn: normalizeRrn(raw.rrn) };
}
export function normalizePatientUpdate(raw: UpdatePatientInput) {
  const input = normalizePatientFields(raw);
  return { ...input, rrn: raw.rrn === undefined ? undefined : normalizeRrn(raw.rrn) };
}
function normalizePatientFields(
  raw: Pick<CreatePatientInput, 'name' | 'address' | 'occupation' | 'phoneCountry' | 'phoneNumber'>,
) {
  const name = text(raw.name, 'name', 100);
  const address = text(raw.address, 'address', 300);
  const occupation = text(raw.occupation, 'occupation', 100);
  const phoneCountry = text(raw.phoneCountry, 'phoneCountry', 4);
  const national = text(raw.phoneNumber, 'phoneNumber', 50);
  const phone = checkPhone(phoneCountry, national);
  if (!phone.ok) invalid(phone.field, phone.reason);
  return {
    name,
    address,
    occupation,
    phoneCountry,
    phone: phone.phone,
  };
}
export function maskRrn(rrn: string): string {
  return `${rrn.slice(0, 6)}-${rrn[6]}******`;
}

export function normalizeSearch(raw: string) {
  const query = text(raw, 'query', 100);
  const digits = query.replace(/[\s-]/gu, '');
  if (/^\d+$/.test(digits)) {
    if (digits.length === 4) return { kind: 'phone_last4' as const, value: digits };
    if (digits.length === 6) return { kind: 'birth6' as const, value: digits };
    invalid('query', 'digits_length');
  }
  return { kind: 'name' as const, value: query.replace(/\s/gu, '') };
}
