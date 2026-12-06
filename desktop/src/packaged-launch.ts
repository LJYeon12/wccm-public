export const unsafeChromiumSwitches = [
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

export function hasUnsafePackagedSwitch(
  isPackaged: boolean,
  hasSwitch: (switchName: string) => boolean,
): boolean {
  return isPackaged && unsafeChromiumSwitches.some(hasSwitch);
}

export function readPackagedAppUrl(packageJson: string): string | undefined {
  const metadata: unknown = JSON.parse(packageJson);
  if (typeof metadata !== 'object' || metadata === null || !('wccmPackagedAppUrl' in metadata)) {
    return undefined;
  }
  const url = metadata.wccmPackagedAppUrl;
  return typeof url === 'string' ? url : undefined;
}
