import { copyFile, cp, mkdir } from 'node:fs/promises';

const designSystem = new URL('../../../fe/src/styles/ds/', import.meta.url);
const output = new URL('./splash/', import.meta.url);

await mkdir(output, { recursive: true });
await cp(new URL('../../src/splash/', import.meta.url), output, { recursive: true });
await cp(new URL('fonts/', designSystem), new URL('fonts/', output), { recursive: true });
for (const file of ['tokens.css', 'components.css']) {
  await copyFile(new URL(file, designSystem), new URL(file, output));
}
