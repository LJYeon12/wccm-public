// 접근성 자동 검사(FR-TE-15). axe-core를 바로 부릅니다.
// jsdom에는 실제 CSS가 없어 글자 대비는 검사하지 않습니다. 대비는 시안과 캡처 비교로 봅니다(FR-TE-02).
// 한계(검토 R9): 부품 하나를 검사 범위로 주면 페이지 단위 규칙(랜드마크, 페이지 제목)은 돌지 않고,
// axe가 판정하지 못한 항목(incomplete)은 돌려주지 않습니다. 화면 전체 검사는 Playwright 시나리오 시험에서 합니다.
import axe from 'axe-core';

export interface A11yViolation {
  id: string;
  help: string;
  targets: string[];
}

/** 검사에 걸린 것을 짧게 돌려줍니다. 없으면 빈 배열입니다. */
export async function findA11yViolations(container: Element): Promise<A11yViolation[]> {
  const result = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  return result.violations.map((v) => ({
    id: v.id,
    help: v.help,
    targets: v.nodes.map((n) => n.target.join(' ')),
  }));
}
