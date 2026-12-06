/* eslint-disable @typescript-eslint/require-await -- 시험 대역은 즉시 이행·거절하는 Promise를 만듭니다. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSaveFlow, type SaveFlowOptions } from '../../src/api/useSaveFlow';
import { ApiError, ConnectionError } from '../../src/api/client';

type Input = { name: string };
const initial = { value: { name: '기준' }, version: 1 };
const options = (patch: Partial<SaveFlowOptions<Input>> = {}): SaveFlowOptions<Input> => ({
  initial,
  normalize: (value) => ({ name: value.name.trim() }),
  send: async () => ({ version: 2 }),
  accept: (raw, sent) => ({ value: sent, version: (raw as { version: number }).version }),
  check: async () => ({ status: 'not_done' }),
  readLatest: async () => ({ value: { name: '최신' }, version: 3 }),
  invalidate: () => undefined,
  ...patch,
});
/** 초점 요청을 받아 칸으로 옮기는 화면. 같은 종류의 요청이 다시 와도 옮겨야 합니다(I-4). */
function FocusForm({ config }: { config: SaveFlowOptions<Input> }) {
  const flow = useSaveFlow(config);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (flow.focus === 'first-error') inputRef.current?.focus();
  }, [flow.focus, flow.focusKey]);
  return (
    <>
      <label>
        이름
        <input
          ref={inputRef}
          value={flow.input?.name ?? ''}
          onChange={(event) => flow.change({ name: event.target.value })}
        />
      </label>
      <button onClick={() => void flow.save()}>저장</button>
    </>
  );
}
describe('초점 요청(I-4, 8.1 통합 재검토 R1)', () => {
  it('입력 검사가 같은 이유로 두 번 실패해도 두 번 모두 첫 오류 칸으로 초점을 옮긴다', async () => {
    const user = userEvent.setup();
    render(
      <FocusForm
        config={options({ validate: (v) => (v.name.trim() ? {} : { name: '이름을 입력하세요.' }) })}
      />,
    );
    const input = screen.getByRole('textbox', { name: '이름' });
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(input).toHaveFocus();
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(input).toHaveFocus();
  });
});
function Form({ config }: { config: SaveFlowOptions<Input> }) {
  const flow = useSaveFlow(config);
  return (
    <>
      <label>
        이름
        <input
          value={flow.input?.name ?? ''}
          readOnly={flow.state.kind === 'saving'}
          onChange={(event) => flow.change({ name: event.target.value })}
        />
      </label>
      <p role="status">
        {flow.state.kind} / {flow.dirty ? '수정 있음' : '수정 없음'}
      </p>
      <button
        disabled={!flow.canSave}
        onClick={() => {
          void flow.save();
        }}
      >
        저장
      </button>
      <button
        onClick={() => {
          void flow.checkNow();
        }}
      >
        다시 확인
      </button>
      <button onClick={flow.loadLatest}>최신 내용 불러오기</button>
      <button onClick={flow.leave}>나가기</button>
      <button onClick={flow.resume}>인증 완료</button>
      <button
        onClick={() => {
          void flow.retryLatest();
        }}
      >
        최신 값 다시 읽기
      </button>
      <p>문의 번호: {flow.inquiryId}</p>
      {Object.entries(flow.fields).map(([field, message]) => (
        <p role="alert" key={field}>
          {field}: {message}
        </p>
      ))}
      {flow.latest && <p>최신 값: {flow.latest.value.name}</p>}
    </>
  );
}
afterEach(() => {
  vi.useRealTimers();
});
describe('저장 흐름: 요청 번호와 입력', () => {
  it('성공 뒤 같은 내용을 다시 저장해도 새 번호를 쓴다', async () => {
    const ids: string[] = [];
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async (attempt) => {
            ids.push(attempt.requestId);
            return { version: 2 };
          },
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });
  it('비밀값만 고치는 A6·A7·A10·A21의 공통 규칙은 새 번호를 만든다', async () => {
    const attempts: { id: string; name: string; secret: string }[] = [];
    function SecretForm() {
      const flow = useSaveFlow({
        initial: { value: { name: '시험 계정', secret: '' }, version: 1 },
        normalize: (value) => value,
        send: (attempt) => {
          attempts.push({ id: attempt.requestId, ...attempt.input });
          return Promise.reject(new ApiError(400, 'PASSWORD_INCORRECT'));
        },
        accept: (_raw, value) => ({ value, version: 2 }),
        check: () => Promise.resolve({ status: 'not_done' as const }),
        readLatest: () => Promise.resolve({ value: { name: '시험 계정', secret: '' }, version: 1 }),
        invalidate: () => undefined,
      });
      return (
        <>
          <label>
            비밀값
            <input
              type="password"
              value={flow.input?.secret ?? ''}
              onChange={(event) => flow.change({ name: '시험 계정', secret: event.target.value })}
            />
          </label>
          <button
            onClick={() => {
              void flow.save();
            }}
          >
            비밀값 저장
          </button>
        </>
      );
    }
    const user = userEvent.setup();
    render(<SecretForm />);
    await user.type(screen.getByLabelText('비밀값'), '1234');
    await user.click(screen.getByRole('button', { name: '비밀값 저장' }));
    await user.type(screen.getByLabelText('비밀값'), '5');
    await user.click(screen.getByRole('button', { name: '비밀값 저장' }));
    expect(attempts).toHaveLength(2);
    expect(attempts[0]?.id).not.toBe(attempts[1]?.id);
    expect(attempts[0]?.name).toBe(attempts[1]?.name);
    expect(attempts[0]?.secret).not.toBe(attempts[1]?.secret);
  });
  it('실패 뒤 그대로 재시도하면 같은 번호, 고친 뒤에는 새 번호를 쓴다', async () => {
    const ids: string[] = [];
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async (attempt) => {
            ids.push(attempt.requestId);
            throw new ApiError(503, 'SERVER_BUSY');
          },
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.type(screen.getByRole('textbox'), '더');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(ids).toHaveLength(3);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[1]);
  });
  it('입력을 원래대로 돌리면 미저장 수정이 없다', async () => {
    const user = userEvent.setup();
    render(<Form config={options()} />);
    await user.clear(screen.getByRole('textbox'));
    await user.type(screen.getByRole('textbox'), '기준 ');
    expect(screen.getByRole('status')).toHaveTextContent('수정 없음');
  });
  it.each(['REQUEST_CLOSED', 'REQUEST_ID_REUSED', 'MAIL_SEND_FAILED', 'CODE_INCORRECT'])(
    '%s 뒤 다시 저장하면 새 번호를 쓴다',
    async (code) => {
      const ids: string[] = [];
      const user = userEvent.setup();
      render(
        <Form
          config={options({
            send: async (attempt) => {
              ids.push(attempt.requestId);
              throw new ApiError(409, code);
            },
          })}
        />,
      );
      await user.type(screen.getByRole('textbox'), '수정');
      await user.click(screen.getByRole('button', { name: '저장' }));
      await user.click(screen.getByRole('button', { name: '저장' }));
      expect(ids).toHaveLength(2);
      expect(ids[0]).not.toBe(ids[1]);
    },
  );
  it('함수로 바꾸면 같은 처리기 안의 앞 변경 위에 이어서 바꾼다(FR-SY-06)', async () => {
    function UpdaterForm() {
      const flow = useSaveFlow(options());
      return (
        <>
          <p role="status">{flow.input?.name}</p>
          <button
            onClick={() => {
              flow.change((previous) => ({ name: `${previous.name}!` }));
              flow.change((previous) => ({ name: `${previous.name}?` }));
            }}
          >
            두 번 바꾸기
          </button>
        </>
      );
    }
    const user = userEvent.setup();
    render(<UpdaterForm />);
    await user.click(screen.getByRole('button', { name: '두 번 바꾸기' }));
    expect(screen.getByRole('status')).toHaveTextContent('기준!?');
  });
  it('거절된 입력의 일부를 버리면 입력을 바꾸고 다음 저장은 새 번호를 쓴다(S-23 RRN_ACCESS_DENIED)', async () => {
    const sent: { id: string; name: string }[] = [];
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async (attempt) => {
            sent.push({ id: attempt.requestId, name: attempt.input.name });
            if (sent.length === 1) throw new ApiError(403, 'RRN_ACCESS_DENIED');
            return { version: 2 };
          },
          discardRejectedInput: (input, error) =>
            error.code === 'RRN_ACCESS_DENIED' ? { name: input.name.replace('번호', '') } : input,
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '번호');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('textbox')).toHaveValue('기준');
    expect(screen.getByRole('status')).toHaveTextContent('failed');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(sent.map((item) => item.name)).toEqual(['기준번호', '기준']);
    expect(sent[1]?.id).not.toBe(sent[0]?.id);
  });
});
describe('저장 흐름: 결과 확인', () => {
  async function start(patch: Partial<SaveFlowOptions<Input>>) {
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async () => {
            throw new ConnectionError();
          },
          ...patch,
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    vi.useFakeTimers();
    // 가상 시계 아래에서는 RTL의 userEvent 대기 타이머와 충돌하므로 이 시간 시험만 동기 DOM 사건을 씁니다.
    await act(async () => screen.getByRole('button', { name: '저장' }).click());
    return {
      type: async (_element: HTMLElement, text: string) =>
        act(async () => {
          const input = screen.getByRole<HTMLInputElement>('textbox');
          fireEvent.change(input, { target: { value: input.value + text } });
        }),
      click: async (element: HTMLElement) => act(async () => element.click()),
    };
  }
  it('2·4·8초 뒤 세 번 확인하고 수동으로 다시 확인한다', async () => {
    let count = 0;
    await start({
      check: async () => {
        count++;
        throw new ConnectionError();
      },
    });
    let expected = 0;
    for (const delay of [2000, 4000, 8000]) {
      await act(() => vi.advanceTimersByTimeAsync(delay - 1));
      expect(count).toBe(expected);
      await act(() => vi.advanceTimersByTimeAsync(1));
      expected++;
      expect(count).toBe(expected);
    }
    expect(screen.getByRole('status')).toHaveTextContent('unknown');
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect(count).toBe(3);
    await act(async () => screen.getByRole('button', { name: '다시 확인' }).click());
    expect(count).toBe(4);
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
  });
  it('done 뒤에는 보낸 값을 기준으로 하고 확인 중 입력을 남긴다', async () => {
    const user = await start({
      check: async () => ({ status: 'done', resultStatus: 200, result: { version: 2 } }),
    });
    await user.type(screen.getByRole('textbox'), '새 입력');
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByRole('textbox')).toHaveValue('기준수정새 입력');
    expect(screen.getByRole('status')).toHaveTextContent('수정 있음');
  });
  it('not_done 뒤 저장은 새 번호이며 저장 요청 자체는 자동 재전송하지 않는다', async () => {
    let sends = 0;
    const ids: string[] = [];
    const user = await start({
      send: async (attempt) => {
        sends++;
        ids.push(attempt.requestId);
        throw new ConnectionError();
      },
    });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(sends).toBe(1);
    expect(screen.getByRole('status')).toHaveTextContent('failed');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(ids[0]).not.toBe(ids[1]);
  });
  it('기록된 실패를 done으로 확인해도 성공으로 표시하지 않는다', async () => {
    await start({
      check: async () => ({
        status: 'done',
        resultStatus: 400,
        result: { error: { code: 'CODE_INCORRECT', traceId: 'trace', details: {} } },
      }),
    });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByRole('status')).toHaveTextContent('invalid');
  });
  it('SERVER_BUSY이면 자동 확인을 즉시 멈춘다', async () => {
    let count = 0;
    await start({
      check: async () => {
        count++;
        throw new ApiError(503, 'SERVER_BUSY');
      },
    });
    await act(() => vi.advanceTimersByTimeAsync(14000));
    expect(count).toBe(1);
    expect(screen.getByRole('status')).toHaveTextContent('unknown');
  });
  it('나간 뒤 늦은 성공은 화면을 되살리지 않고 캐시만 무효화한다', async () => {
    let resolve!: (value: unknown) => void;
    const invalidate = vi.fn();
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          invalidate,
          send: () =>
            new Promise((done) => {
              resolve = done;
            }),
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(screen.getByRole('button', { name: '나가기' }));
    await act(async () => resolve({ version: 2 }));
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toHaveTextContent('closed');
  });
});
describe('저장 충돌', () => {
  it('최신 값을 따로 읽고 적용한 뒤 새 버전과 번호로 저장한다', async () => {
    const attempts: { version: number; requestId: string }[] = [];
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async (attempt) => {
            attempts.push(attempt);
            if (attempts.length === 1) throw new ApiError(409, 'VERSION_CONFLICT');
            return { version: 4 };
          },
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('최신 값: 최신')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('기준수정');
    await user.click(screen.getByRole('button', { name: '최신 내용 불러오기' }));
    expect(screen.getByRole('textbox')).toHaveValue('최신');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(attempts[1]?.version).toBe(3);
    expect(attempts[0]?.requestId).not.toBe(attempts[1]?.requestId);
  });
  it('최신 조회 실패 뒤 다시 읽을 수 있다', async () => {
    let reads = 0;
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async () => {
            throw new ApiError(409, 'VERSION_CONFLICT');
          },
          readLatest: async () => {
            if (++reads === 1) throw new ConnectionError();
            return { value: { name: '다시 읽은 값' }, version: 3 };
          },
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(screen.getByRole('button', { name: '최신 값 다시 읽기' }));
    expect(await screen.findByText('최신 값: 다시 읽은 값')).toBeVisible();
  });
});
describe('저장 흐름의 전역 처리와 동시 응답', () => {
  it('이전 확인이 늦어도 다음 저장의 결과 확인을 막지 않는다', async () => {
    const user = userEvent.setup();
    let finishSave!: (value: unknown) => void;
    let finishCheck!: (value: { status: 'not_done' }) => void;
    let sends = 0;
    let checks = 0;
    render(
      <Form
        config={options({
          send: () =>
            ++sends === 1
              ? new Promise((resolve) => {
                  finishSave = resolve;
                })
              : Promise.reject(new ConnectionError()),
          check: () =>
            ++checks === 1
              ? new Promise((resolve) => {
                  finishCheck = resolve;
                })
              : Promise.resolve({ status: 'not_done' }),
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '처음');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(screen.getByRole('button', { name: '다시 확인' }));
    await act(async () => finishSave({ version: 2 }));
    await user.type(screen.getByRole('textbox'), '다음');
    vi.useFakeTimers();
    await act(async () => screen.getByRole('button', { name: '저장' }).click());
    await act(() => vi.advanceTimersByTimeAsync(2000));
    try {
      expect(checks).toBe(2);
      expect(screen.getByRole('status')).toHaveTextContent('failed');
    } finally {
      await act(async () => finishCheck({ status: 'not_done' }));
    }
  });
  it('대상 전환 뒤 늦은 응답은 원래 대상의 캐시만 무효화한다', async () => {
    const user = userEvent.setup();
    let resolve!: (value: unknown) => void;
    const oldInvalidate = vi.fn();
    const newInvalidate = vi.fn();
    const view = render(
      <Form
        config={options({
          unitId: 'old',
          invalidate: oldInvalidate,
          send: () =>
            new Promise((done) => {
              resolve = done;
            }),
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    view.rerender(<Form config={options({ unitId: 'new', invalidate: newInvalidate })} />);
    await act(async () => resolve({ version: 2 }));
    expect(oldInvalidate).toHaveBeenCalledOnce();
    expect(newInvalidate).not.toHaveBeenCalled();
  });
  it('같은 부품의 대상 번호가 바뀌면 이전 입력을 새 대상으로 보내지 않는다', async () => {
    const user = userEvent.setup();
    const sends = vi.fn(() => Promise.resolve({ version: 2 }));
    const view = render(<Form config={options({ unitId: 'first', send: sends })} />);
    await user.type(screen.getByRole('textbox'), '이전 입력');
    view.rerender(<Form config={options({ unitId: 'second', send: sends })} />);
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(sends).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('');
  });
  it('인증 완료만으로 담당자 권한의 읽기 전용을 풀지 않는다', async () => {
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async () => {
            throw new ApiError(403, 'NOT_CASE_OWNER');
          },
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(screen.getByRole('button', { name: '인증 완료' }));
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
  });
  it('서버의 오류 칸 배열을 실제 필드에 연결한다', async () => {
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async () => {
            throw new ApiError(400, 'VALIDATION_FAILED', 'field-trace', {
              fields: [{ field: 'name', reason: 'required' }],
            });
          },
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('alert')).toHaveTextContent('name:');
    expect(screen.getByText('문의 번호: field-trace')).toBeVisible();
  });
  it('이메일 인증 완료 뒤에는 입력을 유지한 채 새 번호로 저장한다', async () => {
    const user = userEvent.setup();
    const ids: string[] = [];
    render(
      <Form
        config={options({
          send: async (attempt) => {
            ids.push(attempt.requestId);
            if (ids.length === 1)
              throw new ApiError(403, 'SETUP_REQUIRED', '', { step: 'verify_email' });
            return { version: 2 };
          },
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '인증 완료' }));
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
    expect(screen.getByRole('textbox')).toHaveValue('기준수정');
  });
  it('비밀번호 변경 필요이면 입력을 버린다', async () => {
    const user = userEvent.setup();
    render(
      <Form
        config={options({
          send: async () => {
            throw new ApiError(403, 'SETUP_REQUIRED', '', { step: 'change_password' });
          },
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.getByRole('status')).toHaveTextContent('closed');
  });
  it('저장 응답을 기다리는 중에도 결과를 확인하고 늦은 응답은 무시한다', async () => {
    const user = userEvent.setup();
    let resolve!: (value: unknown) => void;
    const invalidate = vi.fn();
    render(
      <Form
        config={options({
          invalidate,
          send: () =>
            new Promise((done) => {
              resolve = done;
            }),
          check: async () => ({ status: 'done', resultStatus: 200, result: { version: 2 } }),
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(screen.getByRole('button', { name: '다시 확인' }));
    expect(screen.getByRole('status')).toHaveTextContent('clean');
    await act(async () => resolve({ version: 99 }));
    expect(screen.getByRole('status')).toHaveTextContent('clean');
    expect(invalidate).toHaveBeenCalledTimes(2);
  });
  it('저장 중 확인이 not_done이면 저장되지 않음이고 뒤늦은 REQUEST_CLOSED는 화면을 바꾸지 않는다', async () => {
    const user = userEvent.setup();
    let reject!: (error: unknown) => void;
    const ids: string[] = [];
    render(
      <Form
        config={options({
          send: (attempt) => {
            ids.push(attempt.requestId);
            if (ids.length > 1) return Promise.resolve({ version: 2 });
            return new Promise((_done, fail) => {
              reject = fail;
            });
          },
          check: async () => ({ status: 'not_done' }),
        })}
      />,
    );
    await user.type(screen.getByRole('textbox'), '수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    await user.click(screen.getByRole('button', { name: '다시 확인' }));
    expect(screen.getByRole('status')).toHaveTextContent('failed');
    await act(async () => reject(new ApiError(409, 'REQUEST_CLOSED')));
    expect(screen.getByRole('status')).toHaveTextContent('failed');
    expect(screen.getByRole('textbox')).toHaveValue('기준수정');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });
});
