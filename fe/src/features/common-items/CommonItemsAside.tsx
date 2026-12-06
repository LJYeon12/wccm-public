export function CommonItemsAside({ name, children }: { name: string; children?: React.ReactNode }) {
  return (
    <aside className="split-side">
      {children}
      <section className="section section-pad" aria-labelledby="common-items-date">
        <h2 id="common-items-date">기본 날짜 항목</h2>
        <dl className="kv kv-compact">
          <dt>이름</dt>
          <dd>{name}</dd>
          <dt>형식</dt>
          <dd>[YYYY] 년 [MM]월 [DD]일</dd>
          <dt>삭제</dt>
          <dd>할 수 없음</dd>
        </dl>
        <p className="field-help">
          직원 화면에서는 오늘 날짜로 채워지고, 고칠 수는 있지만 비울 수는 없습니다. 문서의
          등록·작성 날짜 칸의 연, 월, 일에 연결합니다. 프로그램이 기록하는 실제 등록 시각과는
          다릅니다.
        </p>
      </section>
      <section className="section section-pad" aria-labelledby="common-items-application">
        <h2 id="common-items-application">적용 방식</h2>
        <p className="field-help">
          저장 뒤 새로 시작하는 문서 작성부터 적용합니다. 값은 직원이 문서마다 입력하며, 100자까지
          글자로 저장합니다.
        </p>
      </section>
    </aside>
  );
}
