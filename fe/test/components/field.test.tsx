// 입력 칸(FR-TE-01 시험 먼저, FR-TE-15). 기대 결과:
// - FR-UI-13: 보이는 라벨을 htmlFor/id로 연결, 오류 칸은 aria-invalid와 aria-describedby로 오류 문구 연결, placeholder를 라벨 대신 쓰지 않음
// - FR-UI-15, I-6: HTML maxlength를 쓰지 않음
// - UI 시안 S-22: div.field, label.field-label, aria-required, .field-help, .field-error
// - 디자인 시스템 견본 "입력 칸": 필수 표시 .field-req "필수", 비밀번호 칸
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Field, PasswordInput, TextInput } from '../../src/components/TextInput';
import { findA11yViolations } from '../helpers/axe';

describe('TextInput', () => {
  it('보이는 라벨로 칸 이름을 붙인다(FR-UI-13)', () => {
    render(<TextInput label="이름" defaultValue="" />);
    const input = screen.getByRole('textbox', { name: '이름' });
    expect(input).toHaveClass('input');
    expect(input.closest('.field')).not.toBeNull();
  });

  it('필수 칸은 aria-required이고, 표시를 켜면 "필수"를 보인다', () => {
    render(<TextInput label="이름" required requiredMark defaultValue="" />);
    const input = screen.getByRole('textbox', { name: '이름' });
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(screen.getByText('필수')).toHaveClass('field-req');
  });

  it('도움말을 설명으로 연결한다', () => {
    render(
      <TextInput label="이름" help="띄어쓰기와 하이픈은 그대로 저장합니다." defaultValue="" />,
    );
    expect(screen.getByRole('textbox', { name: '이름' })).toHaveAccessibleDescription(
      '띄어쓰기와 하이픈은 그대로 저장합니다.',
    );
  });

  it('오류가 있으면 aria-invalid이고 오류 문구를 도움말보다 먼저 연결한다(FR-UI-13)', () => {
    render(
      <TextInput
        label="이름"
        help="띄어쓰기와 하이픈은 그대로 저장합니다."
        error="이름을 입력하세요."
        defaultValue=""
      />,
    );
    const input = screen.getByRole('textbox', { name: '이름' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(
      '이름을 입력하세요. 띄어쓰기와 하이픈은 그대로 저장합니다.',
    );
    expect(screen.getByText('이름을 입력하세요.')).toHaveClass('field-error');
  });

  it('오류가 없으면 aria-invalid를 두지 않는다', () => {
    render(<TextInput label="이름" defaultValue="" />);
    expect(screen.getByRole('textbox', { name: '이름' })).not.toHaveAttribute('aria-invalid');
  });

  it('글자 수를 칸 아래에 보인다(I-6)', () => {
    render(<TextInput label="이름" count="3 / 100" defaultValue="홍길동" />);
    expect(screen.getByText('3 / 100')).toHaveClass('field-count');
  });

  it('입력한 값을 바깥 상태로 넘긴다', async () => {
    const user = userEvent.setup();
    function Controlled() {
      const [value, setValue] = useState('');
      return (
        <>
          <TextInput label="이름" value={value} onChange={(e) => setValue(e.target.value)} />
          <output>{value}</output>
        </>
      );
    }
    render(<Controlled />);
    await user.type(screen.getByRole('textbox', { name: '이름' }), '홍길동');
    expect(screen.getByRole('status')).toHaveTextContent('홍길동');
  });

  it('maxlength를 붙이지 않는다(FR-UI-15)', () => {
    render(<TextInput label="이름" defaultValue="" />);
    expect(screen.getByRole('textbox', { name: '이름' })).not.toHaveAttribute('maxlength');
  });

  it('라벨을 화면에서 숨겨도 이름은 남는다(S-22 국가번호)', () => {
    render(<TextInput label="국가번호" hideLabel defaultValue="" />);
    expect(screen.getByRole('textbox', { name: '국가번호' })).toBeInTheDocument();
    expect(screen.getByText('국가번호')).toHaveClass('sr-only');
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    const { container } = render(
      <>
        <TextInput label="이름" required requiredMark help="도움말" error="오류" defaultValue="" />
        <TextInput label="사업장 이름" count="4 / 50" defaultValue="한빛건설" />
      </>,
    );
    expect(await findA11yViolations(container)).toEqual([]);
  });
});

describe('PasswordInput', () => {
  it('비밀번호 칸을 라벨로 찾을 수 있다', () => {
    render(<PasswordInput label="새 비밀번호" defaultValue="" />);
    const input = screen.getByLabelText('새 비밀번호');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveClass('input');
  });

  it('오류를 연결한다', () => {
    render(
      <PasswordInput label="새 비밀번호" error="숫자 8자리 이상으로 입력하세요." defaultValue="" />,
    );
    const input = screen.getByLabelText('새 비밀번호');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('숫자 8자리 이상으로 입력하세요.');
  });

  it('접근성 검사에 걸리는 것이 없다', async () => {
    const { container } = render(<PasswordInput label="새 비밀번호" defaultValue="" />);
    expect(await findA11yViolations(container)).toEqual([]);
  });
});

// I-5, FR-UI-12: 로그인 이유 같은 외부 안내를 도움말과 오류에 더해 읽어야 합니다(검토 R17).
describe.each([
  ['TextInput', TextInput],
  ['PasswordInput', PasswordInput],
] as const)('%s 외부 안내 연결', (_, Input) => {
  it('외부 안내와 도움말, 오류를 함께 연결하고 오류가 없어져도 안내를 유지한다', () => {
    const draw = (error?: string) => (
      <>
        <p id="login-reason">30분 동안 사용하지 않아 로그아웃되었습니다.</p>
        <Input
          label="이름"
          aria-describedby="login-reason"
          help="이름 뒤 번호까지 입력하세요."
          error={error}
          defaultValue=""
        />
      </>
    );
    const { rerender } = render(draw('이름을 입력하세요.'));
    expect(screen.getByLabelText('이름')).toHaveAccessibleDescription(
      '30분 동안 사용하지 않아 로그아웃되었습니다. 이름을 입력하세요. 이름 뒤 번호까지 입력하세요.',
    );
    rerender(draw());
    expect(screen.getByLabelText('이름')).toHaveAccessibleDescription(
      '30분 동안 사용하지 않아 로그아웃되었습니다. 이름 뒤 번호까지 입력하세요.',
    );
  });

  it('내부 도움말이 없어도 외부 안내를 연결한다', () => {
    render(
      <>
        <p id="login-reason">다시 로그인하세요.</p>
        <Input label="이름" aria-describedby="login-reason" defaultValue="" />
      </>,
    );
    expect(screen.getByLabelText('이름')).toHaveAccessibleDescription('다시 로그인하세요.');
  });
});

it('Field를 직접 쓰는 입력 칸도 외부 안내와 도움말을 함께 연결한다', () => {
  render(
    <>
      <p id="field-reason">입력 내용을 확인하세요.</p>
      <Field label="이름" aria-describedby="field-reason" help="도움말">
        {(control) => <input {...control} />}
      </Field>
    </>,
  );
  expect(screen.getByLabelText('이름')).toHaveAccessibleDescription(
    '입력 내용을 확인하세요. 도움말',
  );
});
