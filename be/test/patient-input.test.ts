import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { createPatientCrypto } from '../src/lib/patient-crypto.js';
import { normalizePatient, normalizeRrn } from '../src/modules/patients/input.js';

/** 입력 검사가 어느 칸, 어떤 이유로 거절했는지(API 4절 입력 검사 표, 8.3.1 통합 검토 R4). */
function rejection(run: () => unknown): { field: string; reason: string } | undefined {
  try {
    run();
  } catch (e) {
    if (e instanceof AppError && e.errorCode === 'VALIDATION_FAILED') {
      return (e.details as { fields: { field: string; reason: string }[] }).fields[0];
    }
    throw e;
  }
  return undefined;
}

const sample = {
  id: '00000000-0000-4000-8000-000000000001',
  name: '가',
  phoneCountry: '+82',
  phoneNumber: '01012345678',
  address: '주소',
  occupation: '직업',
  rrn: '8001011234567',
};
describe('patient input boundaries', () => {
  it.each([
    ['+82', '010-1234-5678', '+821012345678'],
    ['+84', '091-234-5678', '+84912345678'],
    ['+86', '138-0012-3456', '+8613800123456'],
    ['+39', '02 36618 300', '+390236618300'],
  ])('normalizes %s by country', (phoneCountry, phoneNumber, expected) => {
    expect(normalizePatient({ ...sample, phoneCountry, phoneNumber }).phone).toBe(expected);
  });
  it.each(['1', '2', '3', '4', '5', '6', '7', '8'])(
    'accepts supported century marker %s',
    (marker) => {
      expect(normalizeRrn(`000101${marker}123456`)).toBe(`000101${marker}123456`);
    },
  );
  it('uses the Korean date and accepts leap day without an old checksum', () => {
    expect(normalizeRrn('000229-3123456')).toBe('0002293123456');
    expect(normalizeRrn('2611143123456', new Date('2026-11-13T15:00:00Z'))).toBe('2611143123456');
    expect(
      rejection(() => normalizeRrn('2611143123456', new Date('2026-11-13T14:59:59Z'))),
    ).toEqual({ field: 'rrn', reason: 'future' });
    expect(rejection(() => normalizeRrn('0002291123456'))).toEqual({
      field: 'rrn',
      reason: 'birth',
    });
  });
  it.each(['name', 'address', 'occupation'] as const)(
    'checks required text and boundaries for %s',
    (field) => {
      const max = field === 'address' ? 300 : 100;
      expect(normalizePatient({ ...sample, [field]: '가'.repeat(max) })[field]).toHaveLength(max);
      for (const [value, reason] of [
        [' ', 'required'],
        ['가'.repeat(max + 1), 'too_long'],
        ['a\u0000b', 'invalid_char'],
        ['a\nb', 'invalid_char'],
      ] as const) {
        expect(rejection(() => normalizePatient({ ...sample, [field]: value }))).toEqual({
          field,
          reason,
        });
      }
    },
  );
  it.each([
    [{ phoneCountry: '+999' }, 'phoneCountry', 'format'],
    [{ phoneCountry: '' }, 'phoneCountry', 'required'],
    [{ phoneNumber: '123' }, 'phoneNumber', 'format'],
    [{ phoneNumber: '()' }, 'phoneNumber', 'format'],
    [{ phoneNumber: '+821012345678' }, 'phoneNumber', 'format'],
    [{ phoneNumber: 'a123456789' }, 'phoneNumber', 'format'],
    [{ phoneNumber: '1'.repeat(51) }, 'phoneNumber', 'too_long'],
  ])('rejects invalid phone input %j as %s %s', (change, field, reason) => {
    expect(rejection(() => normalizePatient({ ...sample, ...change }))).toEqual({ field, reason });
  });
});
describe('patient cryptography', () => {
  const key = () => randomBytes(32).toString('base64');
  it('round trips, randomizes encryption, compares deterministically and rejects tampering', () => {
    const crypto = createPatientCrypto(key(), key());
    const first = crypto.encrypt(sample.rrn);
    const second = crypto.encrypt(sample.rrn);
    expect(first.equals(second)).toBe(false);
    expect(crypto.decrypt(first)).toBe(sample.rrn);
    expect(crypto.compare(sample.rrn).equals(crypto.compare(sample.rrn))).toBe(true);
    first[first.length - 1] = first[first.length - 1]! ^ 1;
    expect(() => crypto.decrypt(first)).toThrow();
    expect(() => crypto.decrypt(new Uint8Array(2))).toThrow();
  });
  it('rejects absent, malformed, reused and wrong keys', () => {
    const same = key();
    expect(() => createPatientCrypto(same, same)).toThrow();
    expect(() => createPatientCrypto('', key())).toThrow();
    const encrypted = createPatientCrypto(key(), key()).encrypt(sample.rrn);
    expect(() => createPatientCrypto(key(), key()).decrypt(encrypted)).toThrow();
  });
});
