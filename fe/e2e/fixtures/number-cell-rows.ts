import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const numberCellRows = [
  { group: '02-certificate', fieldRef: 's0.p2.t1.c12.p0', pageNo: 1, separator: [557.2, 329.75] },
  { group: '02-certificate', fieldRef: 's0.p2.t3.c5.p0', pageNo: 1, separator: [557.8, 578.75] },
  { group: '03-medical-care', fieldRef: 's0.p0.t2.c12.p1', pageNo: 1, separator: [570.85, 188.2] },
  { group: '03-medical-care', fieldRef: 's0.p2.t0.c8.p0', pageNo: 3, separator: [361.55, 165.25] },
  {
    group: '04-special-medical',
    fieldRef: 's0.p0.t2.c5.p1',
    pageNo: 1,
    separator: [355.9, 221.75],
  },
  {
    group: '06-treatment-cost',
    fieldRef: 's0.p1.t0.c15.p0',
    pageNo: 1,
    separator: [453.65, 224.75],
  },
  {
    group: '07-disability-bundle',
    fieldRef: 's0.p4.t0.c5.p0',
    pageNo: 2,
    separator: [501.85, 222.1],
  },
] as const;

export function readForm(group: string): Uint8Array {
  const folder = join(import.meta.dirname, '../../../docs/forms', group);
  const file = readdirSync(folder).find(
    (name) => name.endsWith('.hwp') && (group !== '02-certificate' || name.startsWith('기준-')),
  );
  if (!file) throw new Error('기준 HWP를 찾을 수 없습니다.');
  return readFileSync(join(folder, file));
}
