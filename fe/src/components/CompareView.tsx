import type { ReactNode } from 'react';

export interface CompareRow {
  label: string;
  mine: ReactNode;
  latest: ReactNode;
}

export function CompareView(
  props: ({ rows: readonly CompareRow[] } | { mine: ReactNode; latest: ReactNode }) & {
    mineLabel?: string;
  },
) {
  if (!('rows' in props)) {
    return (
      <div className="compare-columns">
        <div>
          <b>{props.mineLabel ?? '내 입력'}</b>
          {props.mine}
        </div>
        <div>
          <b>최신 저장값</b>
          {props.latest}
        </div>
      </div>
    );
  }
  const { rows } = props;
  return (
    <div className="table-wrap">
      <table className="table table-compact">
        <caption className="sr-only">내 입력과 최신 저장값</caption>
        <thead>
          <tr>
            <th scope="col">항목</th>
            <th scope="col">{props.mineLabel ?? '내 입력'}</th>
            <th scope="col">최신 저장값</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, mine, latest }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{mine}</td>
              <td>{latest}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
