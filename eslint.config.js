// 린트 규칙. 규칙 번호는 .agents/skills/backend-rules(BR-)와 .agents/skills/frontend-rules(FR-)를 봅니다.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const rawSqlSelector =
  'MemberExpression[property.name=/^\\$(queryRaw|executeRaw|queryRawUnsafe|executeRawUnsafe)$/]';

// ---------- fe/ 조건 ----------
const feSyntax = [
  // FR-SE-06: 환자 이름이나 병명이 코드로 실행되지 않게 HTML 문자열을 끼워 넣지 않습니다(M2).
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'HTML 문자열을 끼워 넣지 않습니다(FR-SE-06, M2).',
  },
  {
    selector: 'MemberExpression[property.name=/^(innerHTML|outerHTML)$/]',
    message: 'HTML 문자열을 끼워 넣지 않습니다(FR-SE-06, M2).',
  },
  {
    selector:
      "CallExpression[callee.property.name='insertAdjacentHTML'], CallExpression[callee.object.name='document'][callee.property.name=/^(write|writeln)$/], CallExpression[callee.object.property.name='document'][callee.property.name=/^(write|writeln)$/]",
    message: 'HTML 문자열을 끼워 넣지 않습니다(FR-SE-06, M2).',
  },
  {
    selector: "JSXAttribute[name.name='srcDoc']",
    message: 'HTML 문자열을 끼워 넣지 않습니다(FR-SE-06, M2).',
  },
  // FR-UI-14: 누르는 것은 button, 이동은 a입니다.
  {
    selector:
      "JSXOpeningElement[name.name=/^(div|span|li|td|tr)$/] > JSXAttribute[name.name='onClick']",
    message: '누르는 것은 button, 이동은 a로 만듭니다(FR-UI-14).',
  },
  // FR-UI-12: 양수 tabIndex를 쓰지 않습니다. 초점을 옮기는 tabIndex={-1}(I-4)은 허용합니다(검토 R1).
  {
    selector:
      "JSXAttribute[name.name='tabIndex'] > JSXExpressionContainer > Literal[value>0], JSXAttribute[name.name='tabIndex'] > Literal[value>0], JSXAttribute[name.name='tabIndex'] > Literal[value=/^[1-9]/]",
    message: '양수 tabIndex를 쓰지 않습니다(FR-UI-12).',
  },
  // FR-UI-15: HTML 입력 칸의 maxlength는 이모지를 두 글자로 세고 넘는 값을 잘라 버립니다. 글자 수는 countChars로 셉니다.
  // 부품의 prop 이름은 막지 않습니다(검토 R7).
  {
    selector:
      "JSXOpeningElement[name.name=/^(input|textarea)$/] > JSXAttribute[name.name='maxLength']",
    message: 'maxLength 대신 countChars로 세고 저장할 때 막습니다(FR-UI-15).',
  },
  // FR-SE-02, FR-SE-10: 화면 코드는 쿠키를 읽거나 쓰지 않습니다(검토 R5).
  {
    selector: "MemberExpression[object.name='document'][property.name='cookie']",
    message: '화면 코드는 쿠키를 다루지 않습니다(FR-SE-02, FR-SE-10).',
  },
];
// FR-SE-02: 브라우저 저장소에 환자 자료를 넣지 않습니다. 화면 설정(S-45 배율 등)만 예외로, 그 줄에 이유를 적고 끕니다.
// 시험은 저장소가 비었는지 확인해야 하므로(FR-TE-14) 시험 폴더에는 걸지 않습니다.
const feStorageSyntax = {
  selector:
    'MemberExpression[object.name=/^(localStorage|sessionStorage|indexedDB|caches)$/], MemberExpression[property.name=/^(localStorage|sessionStorage|indexedDB|caches)$/]',
  message: '브라우저 저장소에 환자 자료를 넣지 않습니다(FR-SE-02). 화면 설정만 예외입니다.',
};
const feShellSyntax = {
  selector: "MemberExpression[property.name='wccmShell']",
  message: '껍데기 기능은 fe/src/shell의 함수로만 씁니다(FR-ST-06).',
};
// FR-ST-04: window.fetch, globalThis.fetch, sendBeacon도 막습니다(검토 R4).
const feNetworkSyntax = {
  selector: 'MemberExpression[property.name=/^(fetch|sendBeacon)$/]',
  message: '요청은 fe/src/api의 요청 함수로만 보냅니다(FR-ST-04).',
};
const feNetworkGlobals = ['fetch', 'XMLHttpRequest', 'EventSource', 'WebSocket'].map((name) => ({
  name,
  message: '요청은 fe/src/api의 요청 함수로만 보냅니다(FR-ST-04).',
}));
// FR-ST-05: 정적 import와 동적 import() 둘 다 막습니다(검토 R3). 패키지 이름만 막고 내부 파일 이름은 막지 않습니다(검토 R7).
const feRhwpImport = {
  group: ['@rhwp/*', 'rhwp', 'rhwp/*'],
  message: 'rhwp는 fe/src/editor의 함수로만 씁니다(FR-ST-05).',
};
const feRhwpDynamicSyntax = {
  selector: 'ImportExpression[source.value=/^(@rhwp\\/|rhwp(\\/|$))/]',
  message: 'rhwp는 fe/src/editor의 함수로만 씁니다(FR-ST-05).',
};
// FR-SE-03: TanStack Query 캐시를 디스크에 저장하는 기능을 쓰지 않습니다(검토 R5).
const fePersistImport = {
  group: ['@tanstack/*persist*'],
  message: 'TanStack Query 캐시는 메모리에만 둡니다(FR-SE-03).',
};
// FR-ST-01: 비밀번호 정하기 진입은 업무 앱 코드를 싣지 않습니다(검토 R8).
const feResetImport = {
  group: [
    '**/src/app/**',
    '**/src/pages/**',
    '**/src/features/**',
    '**/src/app',
    '**/src/pages',
    '**/src/features',
  ],
  message: '/reset 진입은 업무 앱 코드를 가져오지 않습니다(FR-ST-01).',
};

export default tseslint.config(
  {
    // 코드 폴더만 검사합니다. 문서, 기록, 스킬, 생성 파일은 제외합니다.
    ignores: [
      '.dev/**',
      '.lanes/**',
      '.impeccable/**',
      '.claude/**',
      '.agents/**',
      'docs/**',
      'tests/**',
      '**/node_modules/**',
      '**/dist/**',
      'fe/public/editor/**',
      '**/coverage/**',
      '**/generated/**',
      'shared/src/api/schema.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // BR-SY-01: any 금지. 바깥 값은 unknown으로 받고 스키마로 좁힙니다.
      '@typescript-eslint/no-explicit-any': 'error',
      // BR-SE-06: console.log 금지. 서버는 Pino 로거만 씁니다.
      'no-console': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['eslint.config.js', '**/*.config.{js,ts}'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: globals.node,
    },
  },
  // ---------- be/ ----------
  {
    files: ['be/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      // BR-ST-03: 직접 SQL은 저장소 파일(repo.ts)과 lib/locks에서만 씁니다.
      'no-restricted-syntax': [
        'error',
        {
          selector: rawSqlSelector,
          message: '직접 SQL은 repo.ts와 lib/locks에서만 씁니다(BR-ST-03).',
        },
      ],
    },
  },
  {
    // 시험 파일은 동시성 시험과 연결 설정 확인에 직접 SQL을 씁니다(BR-TE-08~14).
    files: ['be/src/modules/**/repo.ts', 'be/src/lib/locks/**/*.ts', 'be/test/**/*.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    // BR-ST-01: 라우트는 Prisma를 직접 부르지 않습니다. 가져오기와 app.prisma 둘 다 막습니다.
    files: ['be/src/modules/**/routes.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: rawSqlSelector,
          message: '직접 SQL은 repo.ts와 lib/locks에서만 씁니다(BR-ST-03).',
        },
        {
          selector: "MemberExpression[property.name='prisma']",
          message: '라우트는 서비스만 부릅니다(BR-ST-01).',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@prisma/*', '**/generated/prisma/**', '**/repo', '**/repo.js'],
              message: '라우트는 서비스만 부릅니다(BR-ST-01).',
            },
          ],
        },
      ],
    },
  },
  // ---------- desktop/ ----------
  {
    files: ['desktop/**/*.{ts,cts}'],
    languageOptions: { globals: globals.node },
  },
  // ---------- fe/ ----------
  // 규칙 번호는 .agents/skills/frontend-rules를 봅니다. 같은 규칙을 폴더마다 다시 묶으므로 조건을 상수로 둡니다.
  {
    files: ['fe/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-syntax': [
        'error',
        ...feSyntax,
        feStorageSyntax,
        feShellSyntax,
        feNetworkSyntax,
        feRhwpDynamicSyntax,
      ],
      // FR-ST-04: 화면 코드는 요청 함수(fe/src/api)만 씁니다.
      'no-restricted-globals': ['error', ...feNetworkGlobals],
      // FR-ST-05: 화면 코드는 rhwp를 fe/src/editor로만 씁니다. FR-SE-03: 캐시를 디스크에 두지 않습니다.
      'no-restricted-imports': ['error', { patterns: [feRhwpImport, fePersistImport] }],
    },
  },
  {
    // FR-ST-06: 껍데기 기능은 shell 폴더만 읽습니다.
    files: ['fe/src/shell/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...feSyntax,
        feStorageSyntax,
        feNetworkSyntax,
        feRhwpDynamicSyntax,
      ],
    },
  },
  {
    // FR-ST-04: 요청은 api 폴더만 보냅니다.
    files: ['fe/src/api/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...feSyntax,
        feStorageSyntax,
        feShellSyntax,
        feRhwpDynamicSyntax,
      ],
      'no-restricted-globals': 'off',
    },
  },
  {
    // FR-ST-05: rhwp는 editor 폴더만 씁니다.
    files: ['fe/src/editor/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...feSyntax,
        feStorageSyntax,
        feShellSyntax,
        feNetworkSyntax,
      ],
      'no-restricted-imports': ['error', { patterns: [fePersistImport] }],
    },
  },
  {
    // FR-ST-01: 비밀번호 정하기 진입은 업무 앱 코드를 싣지 않습니다.
    files: ['fe/reset/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [feRhwpImport, fePersistImport, feResetImport] },
      ],
    },
  },
  {
    // 시험은 서버 흉내를 확인하고, 껍데기 흉내를 넣고, 저장소가 비었는지 확인합니다(FR-TE-14).
    files: ['fe/test/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', ...feSyntax],
      'no-restricted-globals': 'off',
      'no-restricted-imports': ['error', { patterns: [fePersistImport] }],
    },
  },
);
