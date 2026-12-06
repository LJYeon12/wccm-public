export const demoAdmin = '시연관리자';
export const demoStaff = '시연담당자';
export const demoNamesake = '시연동명이인';
export const demoDate = '2026-10-20';

function patient(name: string, number: 3 | 4 | 5) {
  return {
    name: `시연환자 ${name}`,
    // 1900년 생년월일과 옛 검증 자리와 일치하지 않는 가짜 번호를 씁니다.
    rrn: `000101100000${number}`,
    phoneCountry: '+82',
    phoneNumber: `010-0000-000${number}`,
    address: `시연시 가상로 ${number}`,
    occupation: '시연 직업',
  };
}

export const demoCases = [
  {
    patient: patient('진행', 4),
    name: '시연 요추 사건',
    diagnoses: ['요추 염좌', '오른쪽 어깨 타박상'],
  },
  { patient: patient('문서', 5), name: '시연 문서 사건', diagnoses: ['손목 염좌'] },
] as const;

export const newPatient = patient('신규', 3);
export const demoCommonValues = [
  { name: '계좌번호', value: '시연 계좌' },
  { name: '은행명', value: '시연 은행' },
] as const;

export interface DemoForm {
  groupCode: number;
  folder: string;
  name: string;
  pageCount: number;
  // 첫 쪽에 있는 빈 표 칸의 문단·컨트롤·셀 번호. 실제 양식별 빈 칸을 확인해 골랐습니다.
  cell: readonly [paragraph: number, control: number, cell: number];
  sourceKey?: 'p.name';
}

export const demoForms: readonly DemoForm[] = [
  { groupCode: 1, folder: '01-tax', name: '국세증명 위임장', pageCount: 2, cell: [0, 2, 11] },
  {
    groupCode: 2,
    folder: '02-certificate',
    name: '제증명발급신청서',
    pageCount: 1,
    cell: [2, 1, 10],
    sourceKey: 'p.name',
  },
  {
    groupCode: 3,
    folder: '03-medical-care',
    name: '요양급여 신청 묶음',
    pageCount: 4,
    cell: [0, 2, 4],
  },
  {
    groupCode: 4,
    folder: '04-special-medical',
    name: '특진의료기관 선택확인서',
    pageCount: 1,
    cell: [0, 2, 11],
  },
  {
    groupCode: 5,
    folder: '05-temporary-disability',
    name: '휴업급여 및 상병보상연금',
    pageCount: 3,
    cell: [1, 0, 5],
  },
  {
    groupCode: 6,
    folder: '06-treatment-cost',
    name: '본인부담치료비 청구서',
    pageCount: 2,
    cell: [1, 0, 2],
  },
  {
    groupCode: 7,
    folder: '07-disability-bundle',
    name: '장해급여 청구 묶음',
    pageCount: 7,
    cell: [1, 0, 9],
  },
  {
    groupCode: 8,
    folder: '08-national-pension',
    name: '국민연금 증명서 발급',
    pageCount: 2,
    cell: [1, 0, 0],
  },
];
