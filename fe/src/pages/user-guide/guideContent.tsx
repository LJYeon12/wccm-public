import type { ReactNode } from 'react';
import type { Capture } from '../../features/onboarding/GuideCaptures';

interface Task {
  title: string;
  steps: ReactNode;
  captures: readonly Capture[];
}

export const commonTopics = [
  { id: 'patient', title: '환자 등록' },
  { id: 'case', title: '사건 등록' },
  { id: 'document', title: '문서 만들기' },
  { id: 'output', title: '출력' },
] as const;

export const adminTopic = { id: 'admin', title: '관리자 작업' } as const;
export type GuideTopic = (typeof commonTopics)[number]['id'] | typeof adminTopic.id;
export const guideTopics = [...commonTopics, adminTopic];

export function readGuideTopic(state: unknown): GuideTopic | undefined {
  if (typeof state !== 'object' || state === null || !('guideTopic' in state)) return;
  return guideTopics.find(({ id }) => id === state.guideTopic)?.id;
}

export const commonTasks: Record<Exclude<GuideTopic, 'admin'>, Task> = {
  patient: {
    title: '환자 등록',
    steps: (
      <ol>
        <li>
          <strong>환자 찾기</strong>에서 환자 이름을 검색하세요. 이미 등록된 환자라면 검색 결과에서
          그 환자를 여세요.
        </li>
        <li>
          등록되지 않은 환자라면 <strong>새 환자 등록</strong>을 누르세요. 이름, 주민번호, 연락처,
          주소, 직업을 입력하세요.
        </li>
        <li>
          <strong>등록</strong>을 누르고 환자 상세에서 등록한 내용을 확인하세요.
        </li>
      </ol>
    ),
    captures: ['s22'],
  },
  case: {
    title: '사건 등록',
    steps: (
      <ol>
        <li>
          환자 상세의 사건 목록에서 <strong>사건 등록</strong>을 누르세요.
        </li>
        <li>
          필요한 사건 정보를 입력하고 <strong>사건 등록</strong>을 누르세요.
        </li>
        <li>사건 상세에서 등록한 내용을 확인하세요.</li>
      </ol>
    ),
    captures: ['s31'],
  },
  document: {
    title: '문서 만들기',
    steps: (
      <ol>
        <li>
          사건 상세의 <strong>작성 문서</strong>에서 <strong>문서 만들기</strong>를 누르세요.
        </li>
        <li>사용할 양식 묶음을 고르세요. 문서에 넣을 환자 정보와 공통 입력값을 확인하세요.</li>
        <li>문서를 채운 뒤 미리보기에서 내용을 확인하세요. 필요한 문서를 저장하세요.</li>
      </ol>
    ),
    captures: ['s41', 's42'],
  },
  output: {
    title: '출력',
    steps: (
      <ol>
        <li>
          사건 상세의 <strong>작성 문서</strong>에서 저장한 문서를 여세요.
        </li>
        <li>
          미리보기에서 내용을 확인하세요. <strong>HWP 내려받기</strong>,{' '}
          <strong>PDF 내려받기</strong> 또는 <strong>인쇄</strong>를 누르세요.
        </li>
        <li>저장 또는 인쇄 창에서 위치나 프린터를 고르세요.</li>
      </ol>
    ),
    captures: ['s45'],
  },
};

export const adminTasks: readonly Task[] = [
  {
    title: '직원 계정',
    steps: (
      <ol>
        <li>
          <strong>관리자</strong> 메뉴에서 <strong>직원 계정</strong>을 여세요.
        </li>
        <li>
          <strong>새 직원 계정</strong>에서 이름과 초기 비밀번호를 입력하고{' '}
          <strong>계정 만들기</strong>를 누르세요.
        </li>
        <li>
          계정을 만든 뒤 안내에 표시된 로그인 이름과 직접 정한 초기 비밀번호를 새 직원에게 알려
          주세요.
        </li>
      </ol>
    ),
    captures: ['s50'],
  },
  {
    title: '공통 입력 항목',
    steps: (
      <ol>
        <li>
          <strong>관리자</strong> 메뉴에서 <strong>공통 입력 항목</strong>을 여세요.
        </li>
        <li>
          새 항목이 필요하면 <strong>항목 추가</strong>를 누르세요. 항목의 이름과 순서를 확인하고{' '}
          <strong>변경 저장</strong>을 누르세요.
        </li>
      </ol>
    ),
    captures: ['s51'],
  },
  {
    title: '양식 목록·등록',
    steps: (
      <ol>
        <li>
          <strong>관리자</strong> 메뉴에서 <strong>양식 목록·등록</strong>을 여세요. 목록에서 이미
          등록한 양식을 확인하세요.
        </li>
        <li>
          <strong>새 양식 등록</strong>에서 HWP 또는 HWPX를 고르고 필요한 항목을 입력하세요.
        </li>
        <li>
          <strong>등록</strong>을 누르고 양식 목록에 새 항목이 표시되는지 확인하세요.
        </li>
      </ol>
    ),
    captures: ['s52'],
  },
  {
    title: '공용 폼 설정',
    steps: (
      <ol>
        <li>
          <strong>양식 목록·등록</strong>에서 대상 양식의 <strong>공용 폼 설정</strong>을 여세요.{' '}
          <strong>쪽에서 칸 고르기</strong>로 칸을 고르고, 이름을 입력한 뒤{' '}
          <strong>이 칸 더하기</strong>를 누르세요.
        </li>
        <li>
          추가한 칸의 처리 방식에서 <strong>값 넣기</strong>를 고르세요. 값의 출처를 선택하세요.
        </li>
        <li>
          <strong>설정 저장</strong>을 누르고 저장 완료를 확인하세요.
        </li>
        <li>
          <strong>가상값으로 미리보기</strong>를 열어 값이 들어간 위치, 쪽 수, 글꼴과 줄바꿈을
          확인하세요. <strong>긴 값</strong>으로 칸 넘침을 확인한 뒤{' '}
          <strong>대조를 마쳤습니다</strong>를 누르세요.
        </li>
        <li>
          <strong>직원에게 적용</strong>을 누르고 적용 완료 안내를 확인하세요.
        </li>
      </ol>
    ),
    captures: ['s53'],
  },
];
