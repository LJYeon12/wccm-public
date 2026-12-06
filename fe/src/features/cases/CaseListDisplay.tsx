export function caseListName(item: { name: string; createdDate: string }) {
  return item.name || `이름 없는 사건 · ${item.createdDate}`;
}

export function casePageText({
  page,
  pageSize,
  total,
}: {
  page: number;
  pageSize: number;
  total: number;
}) {
  const start = (page - 1) * pageSize + 1;
  return `${start}–${Math.min(page * pageSize, total)} / ${total}건 · ${page} / ${Math.ceil(total / pageSize)}쪽`;
}

export function CaseStatus({ completed }: { completed: boolean }) {
  return (
    <span className={completed ? 'status status-done' : 'status status-progress'}>
      {completed ? '완료' : '진행 중'}
    </span>
  );
}
