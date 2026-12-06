let stylesheetReady: Promise<readonly CSSFontFaceRule[]> | undefined;

function warnFontFallback(reason: string): void {
  // 앱과 Studio에 공통으로 남기는 경고에는 문서나 글꼴 이름을 넣지 않습니다.
  // eslint-disable-next-line no-console
  console.warn(`${reason} 대체 글꼴을 사용합니다.`);
}

async function prepareFontStylesheet(): Promise<readonly CSSFontFaceRule[]> {
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = '/fonts/fonts.css';
  const loaded = new Promise<void>((resolve, reject) => {
    stylesheet.onload = () => resolve();
    stylesheet.onerror = () => reject(new Error('문서 글꼴 목록을 불러오지 못했습니다.'));
  });
  document.head.append(stylesheet);
  try {
    await loaded;
    return Array.from(stylesheet.sheet!.cssRules).filter(
      (rule): rule is CSSFontFaceRule => rule instanceof CSSFontFaceRule,
    );
  } catch (error) {
    stylesheet.remove();
    throw error;
  }
}

/** 업무 화면과 편집기 빌드에서 같은 글꼴을 씁니다. 실패한 글꼴은 브라우저가 대체합니다. */
export async function loadDocumentFonts(families: readonly string[] = []): Promise<void> {
  try {
    const fonts = globalThis.document?.fonts;
    if (!fonts) return;
    stylesheetReady ??= prepareFontStylesheet().catch(() => {
      stylesheetReady = undefined;
      warnFontFallback('문서 글꼴 목록을 불러오지 못했습니다.');
      return [];
    });
    const faces = await stylesheetReady;
    const used = new Set(families.map((family) => family.trim().toLowerCase()));
    // 본문과 체크 규칙이 같은 글꼴 이름과 굵기를 공유합니다.
    const fontsToLoad = new Set(
      faces
        .map(({ style }) => style)
        .filter(({ fontFamily }) => used.has(fontFamily.replace(/^['"]|['"]$/g, '').toLowerCase()))
        .map(({ fontWeight, fontFamily }) => {
          // @font-face의 굵기 범위에서 한 값만 글꼴 문자열에 넣습니다.
          const weight = fontWeight.split(' ', 1)[0];
          return weight + ' 16px ' + fontFamily;
        }),
    );
    const results = await Promise.allSettled(
      Array.from(fontsToLoad, async (font) => {
        await fonts.load(font, '한글 0123 □☐☑');
      }),
    );
    if (results.some(({ status }) => status === 'rejected')) {
      warnFontFallback('일부 문서 글꼴을 불러오지 못했습니다.');
    }
  } catch {
    warnFontFallback('문서 글꼴을 준비하지 못했습니다.');
  }
}
