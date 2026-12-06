import { join } from 'node:path';

import {
  flipFuses,
  FuseState,
  FuseV1Options,
  FuseVersion,
  getCurrentFuseWire,
} from '@electron/fuses';
import { Arch, Platform } from 'electron-builder';
import type { AfterPackContext, CliOptions, Configuration } from 'electron-builder';

import { validateExternalUrl } from '../src/policy.js';

export const windowsOutputDirectory = 'dist/windows';
export const windowsProductName = 'WCCM';

const appliedFuseSettings = [
  [FuseV1Options.RunAsNode, false],
  [FuseV1Options.EnableCookieEncryption, true],
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable, false],
  [FuseV1Options.EnableNodeCliInspectArguments, false],
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation, true],
  [FuseV1Options.OnlyLoadAppFromAsar, true],
] as const;

export const windowsFuseSettings = [
  ...appliedFuseSettings,
  // 로고 화면이 파일 프로토콜로 로드되므로 Electron 기본값을 유지합니다.
  [FuseV1Options.GrantFileProtocolExtraPrivileges, true],
] as const;

async function protectWindowsExecutable({ appOutDir, packager }: AfterPackContext): Promise<void> {
  const executable = join(appOutDir, packager.appInfo.productFilename + '.exe');
  await flipFuses(executable, {
    version: FuseVersion.V1,
    ...Object.fromEntries(appliedFuseSettings),
  });

  await verifyWindowsFuses(executable);
}

export async function verifyWindowsFuses(executable: string): Promise<void> {
  const actualFuses = await getCurrentFuseWire(executable);
  for (const [fuse, enabled] of windowsFuseSettings) {
    const expected = enabled ? FuseState.ENABLE : FuseState.DISABLE;
    if (actualFuses[fuse] !== expected) {
      throw new Error('Windows 설치본의 Electron 퓨즈 적용을 확인하지 못했습니다.');
    }
  }
}

export function windowsConfig(configuredUrl: string | undefined): Configuration {
  const url = validateExternalUrl(configuredUrl);
  if (!url || url !== new URL(url).origin + '/') {
    throw new Error(
      'WCCM_PACKAGED_APP_URL에 경로, 검색값, 프래그먼트 없는 HTTPS 서버 주소를 지정하세요.',
    );
  }

  return {
    appId: 'org.wccm.desktop',
    productName: windowsProductName,
    artifactName: 'wccm-setup-${version}.${ext}',
    directories: { output: windowsOutputDirectory },
    asar: true,
    files: ['dist/src/**', '!dist/src/**/*.map', '!dist/src/stage-splash.js'],
    extraMetadata: { wccmPackagedAppUrl: url },
    npmRebuild: false,
    win: { signExecutable: false },
    nsis: { oneClick: true, perMachine: false, differentialPackage: false },
    afterPack: protectWindowsExecutable,
  };
}

export function windowsBuildOptions(
  projectDir: string,
  configuredUrl: string | undefined,
): CliOptions {
  return {
    projectDir,
    targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
    config: windowsConfig(configuredUrl),
    publish: 'never',
  };
}
