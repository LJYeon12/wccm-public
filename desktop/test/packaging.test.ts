import { FuseV1Options } from '@electron/fuses';
import { describe, expect, it } from 'vitest';

import {
  windowsBuildOptions,
  windowsConfig,
  windowsFuseSettings,
} from '../build/windows-config.js';
import {
  hasUnsafePackagedSwitch,
  readPackagedAppUrl,
  unsafeChromiumSwitches,
} from '../src/packaged-launch.js';

const origin = 'https://app.example.test:9443';

describe('Windows 설치본 설정', () => {
  it('빌드 주소와 설치 파일 이름을 고정합니다', () => {
    const config = windowsConfig('https://APP.example.test:9443');
    expect(config.extraMetadata).toEqual({ wccmPackagedAppUrl: origin + '/' });
    expect(config.artifactName).toBe('wccm-setup-${version}.${ext}');
    expect(config.asar).toBe(true);
  });

  it('앱 파일을 묶고 개발 전용 파일을 제외합니다', () => {
    expect(windowsConfig(origin).files).toEqual([
      'dist/src/**',
      '!dist/src/**/*.map',
      '!dist/src/stage-splash.js',
    ]);
  });

  it('현재 사용자용 NSIS 설치 파일을 만들고 서명과 게시를 끕니다', () => {
    const options = windowsBuildOptions('desktop', origin);
    expect(options.config).toMatchObject({
      nsis: { oneClick: true, perMachine: false, differentialPackage: false },
      win: { signExecutable: false },
    });
    expect(options.publish).toBe('never');
  });

  it('Windows 설치 앱에 지정한 퓨즈를 적용합니다', () => {
    expect(windowsFuseSettings).toEqual([
      [FuseV1Options.RunAsNode, false],
      [FuseV1Options.EnableCookieEncryption, true],
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable, false],
      [FuseV1Options.EnableNodeCliInspectArguments, false],
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation, true],
      [FuseV1Options.OnlyLoadAppFromAsar, true],
      [FuseV1Options.GrantFileProtocolExtraPrivileges, true],
    ]);
  });

  it.each([
    undefined,
    '',
    'http://localhost:5173',
    'https:example.test',
    'https://example.test/reset',
    'https://example.test/?token=sample',
    'https://example.test/#sample',
    'https://name:sample@example.test',
  ])('잘못된 서버 주소에서 빌드를 중단합니다 (%s)', (url) => {
    expect(() => windowsConfig(url)).toThrow('WCCM_PACKAGED_APP_URL');
  });
});

describe('설치 앱 패키지 정보', () => {
  it('패키지 JSON에서 빌드에 넣은 주소를 읽습니다', () => {
    expect(readPackagedAppUrl(JSON.stringify({ wccmPackagedAppUrl: origin }))).toBe(origin);
  });

  it.each(['{}', 'null', '[]', '42', '{"wccmPackagedAppUrl":false}'])(
    '주소가 없거나 문자열이 아니면 주소를 반환하지 않습니다 (%s)',
    (metadata) => {
      expect(readPackagedAppUrl(metadata)).toBeUndefined();
    },
  );

  it('깨진 패키지 JSON을 거절합니다', () => {
    expect(() => readPackagedAppUrl('{')).toThrow(SyntaxError);
  });
});

describe('설치 앱의 실행 옵션', () => {
  const expectedSwitches = [
    'remote-debugging-port',
    'remote-debugging-pipe',
    'remote-debugging-address',
    'host-resolver-rules',
    'host-rules',
    'proxy-server',
    'proxy-bypass-list',
    'proxy-pac-url',
    'proxy-auto-detect',
    'no-proxy-server',
    'ignore-certificate-errors',
    'ignore-certificate-errors-spki-list',
    'allow-insecure-localhost',
    'allow-running-insecure-content',
    'disable-web-security',
    'unsafely-treat-insecure-origin-as-secure',
    'no-sandbox',
    'disable-setuid-sandbox',
    'disable-gpu-sandbox',
    'log-net-log',
    'net-log-capture-mode',
    'ssl-key-log-file',
    'remote-allow-origins',
    'js-flags',
  ] as const;

  it('시험 표가 실제 차단 목록 전체와 일치합니다', () => {
    expect(unsafeChromiumSwitches).toEqual(expectedSwitches);
  });

  it.each(expectedSwitches)('설치 앱에서 %s 옵션을 감지합니다', (flag) => {
    expect(hasUnsafePackagedSwitch(true, (switchName) => switchName === flag)).toBe(true);
  });

  it('개발 실행과 일반 설치 앱 실행은 통과합니다', () => {
    expect(hasUnsafePackagedSwitch(false, () => true)).toBe(false);
    const harmlessSwitches = new Set(['user-data-dir', 'lang']);
    expect(hasUnsafePackagedSwitch(true, (switchName) => harmlessSwitches.has(switchName))).toBe(
      false,
    );
  });
});
