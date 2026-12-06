// 검색어 강조(FR-TE-01 시험 먼저). 기대 결과:
// - 부품과 화면 나누기 5절 "검색어 강조": 띄어쓰기를 무시하고 일치, 원래 글자 위치로 되돌림, <mark class="hit">, HTML 문자열 금지(M2)
// - 환자·사건 API B3 이름 검색: 입력에서 공백을 모두 뺀 값이 공백을 뺀 이름에 들어 있음
// - S-20 시안의 match(): 처음 일치한 곳만, 일치한 글자 사이의 공백도 강조
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  birthHighlightSegments,
  Highlight,
  nameHighlightSegments,
  phoneHighlightSegments,
} from '../../src/components/Highlight';
import { findA11yViolations } from '../helpers/axe';

describe('nameHighlightSegments', () => {
  it('이름 안의 검색어를 강조 조각으로 나눈다', () => {
    expect(nameHighlightSegments('홍길동', '길동')).toEqual([
      { text: '홍', hit: false, start: 0 },
      { text: '길동', hit: true, start: 1 },
    ]);
  });

  it('이름의 띄어쓰기를 무시하고 찾고, 맞은 글자 사이의 공백도 강조한다', () => {
    expect(nameHighlightSegments('홍 길동', '홍길')).toEqual([
      { text: '홍 길', hit: true, start: 0 },
      { text: '동', hit: false, start: 3 },
    ]);
  });

  it('검색어의 공백도 모두 빼고 찾는다', () => {
    expect(nameHighlightSegments('홍길동', '길 동')).toEqual([
      { text: '홍', hit: false, start: 0 },
      { text: '길동', hit: true, start: 1 },
    ]);
  });

  it('처음 일치한 곳만 강조한다', () => {
    expect(nameHighlightSegments('가나가나', '가나')).toEqual([
      { text: '가나', hit: true, start: 0 },
      { text: '가나', hit: false, start: 2 },
    ]);
  });

  it('이모지가 앞에 있어도 위치를 글자 단위로 센다', () => {
    expect(nameHighlightSegments('😀홍길동', '길동')).toEqual([
      { text: '😀홍', hit: false, start: 0 },
      { text: '길동', hit: true, start: 2 },
    ]);
  });

  it('맞지 않거나 검색어가 비면 null이다', () => {
    expect(nameHighlightSegments('홍길동', '김')).toBeNull();
    expect(nameHighlightSegments('홍길동', '  ')).toBeNull();
  });

  it('H1: 탭과 전각 공백을 포함한 \\s 공백을 무시한다', () => {
    expect(nameHighlightSegments('홍\t길\u3000동', '길동')).toEqual([
      { text: '홍\t', hit: false, start: 0 },
      { text: '길\u3000동', hit: true, start: 2 },
    ]);
  });

  it('H2: 영어 이름은 서버 LIKE와 같이 대소문자를 구분한다', () => {
    expect(nameHighlightSegments('Kim MinSu', 'min')).toBeNull();
    expect(nameHighlightSegments('Kim MinSu', 'Min')).toEqual([
      { text: 'Kim ', hit: false, start: 0 },
      { text: 'Min', hit: true, start: 4 },
      { text: 'Su', hit: false, start: 7 },
    ]);
  });
});

describe('phoneHighlightSegments', () => {
  it('연락처 끝 4자리 숫자를 강조한다(S-20 시안)', () => {
    expect(phoneHighlightSegments('+821027415583', '5583')).toEqual([
      { text: '+82102741', hit: false, start: 0 },
      { text: '5583', hit: true, start: 9 },
    ]);
  });

  it('하이픈이나 공백이 섞인 연락처에서도 끝 4자리 범위를 강조한다', () => {
    expect(phoneHighlightSegments('010-2741-55-83', '55-83')).toEqual([
      { text: '010-2741-', hit: false, start: 0 },
      { text: '55-83', hit: true, start: 9 },
    ]);
  });

  it('끝 4자리가 맞지 않거나 4자리가 아니면 null이다', () => {
    expect(phoneHighlightSegments('+821027415583', '2741')).toBeNull();
    expect(phoneHighlightSegments('+821055831111', '5583')).toBeNull();
    expect(phoneHighlightSegments('+821027415583', '558')).toBeNull();
  });
});

describe('birthHighlightSegments', () => {
  it('가린 주민번호의 앞 6자리를 강조한다(S-20 시안)', () => {
    expect(birthHighlightSegments('850312-1******', '850312')).toEqual([
      { text: '850312', hit: true, start: 0 },
      { text: '-1******', hit: false, start: 6 },
    ]);
  });

  it('앞 6자리가 맞지 않거나 6자리가 아니면 null이다', () => {
    expect(birthHighlightSegments('850312-1******', '850313')).toBeNull();
    expect(birthHighlightSegments('850312-1******', '85031')).toBeNull();
  });
});

describe('Highlight', () => {
  it('맞은 글자를 mark.hit로 그린다', () => {
    const { container } = render(<Highlight text="홍 길동" query="길동" />);
    const marks = container.querySelectorAll('mark.hit');
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveTextContent('길동');
    expect(container).toHaveTextContent('홍 길동');
  });

  it('맞지 않으면 글자만 그린다', () => {
    const { container } = render(<Highlight text="홍길동" query="김" />);
    expect(container.querySelector('mark')).toBeNull();
    expect(container).toHaveTextContent('홍길동');
  });

  it('이름에 HTML 모양 글자가 있어도 글자로만 그린다(M2)', () => {
    const name = '<img src=x onerror=alert(1)>';
    const { container } = render(<Highlight text={name} query="img" />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('img', { selector: 'mark' })).toBeInTheDocument();
    expect(container).toHaveTextContent(name);
  });

  it('연락처 끝 4자리와 생년월일 6자리 모드로 강조한다', () => {
    const { container, rerender } = render(
      <Highlight mode="phone_last4" text="+821027415583" query="5583" />,
    );
    expect(container.querySelector('mark.hit')).toHaveTextContent('5583');

    rerender(<Highlight mode="birth6" text="850312-1******" query="850312" />);
    expect(container.querySelector('mark.hit')).toHaveTextContent('850312');
    expect(container).toHaveTextContent('850312-1******');
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    const { container } = render(<Highlight text="홍 길동" query="길동" />);
    expect(await findA11yViolations(container)).toEqual([]);
  });
});
