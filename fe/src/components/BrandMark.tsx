// 로고: 한결 v04 심벌을 벡터로 옮긴 임시 로고(2026-11-08 결정 5). 글자색을 따르므로 어두운 상단 메뉴에서는 흰색입니다.
// 꾸밈 그림이라 보조 기술에서 숨기고, 옆의 "한결" 글자가 이름을 맡습니다.
export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 178 168" aria-hidden="true" focusable="false">
      <path d="M0 0H135V39H38V125H0Z" />
      <path d="M139 44H178V168H43V130H139Z" />
    </svg>
  );
}
