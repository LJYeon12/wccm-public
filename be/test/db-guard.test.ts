import { describe, expect, it } from 'vitest';
import { assertTestDatabase } from './helpers/db.js';

describe('시험 DB 이름 확인', () => {
  it('_test로 끝나는 DB만 받는다', () => {
    expect(() => assertTestDatabase('postgresql://u:p@127.0.0.1:5432/wccm_test')).not.toThrow();
    expect(() => assertTestDatabase('postgresql://u:p@127.0.0.1:5432/wccm_dev')).toThrow();
  });
});
