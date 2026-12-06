// 서버의 경로 스키마에서 OpenAPI 명세를 뽑아 shared에 씁니다. DB 없이 돌립니다.
// 다음에 `npm run api:types --workspace shared`가 TypeScript 타입을 만듭니다.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';

const target = fileURLToPath(new URL('../../shared/src/api/openapi.json', import.meta.url));
const app = await buildApp({ env: { LOG_LEVEL: 'error', TRUST_PROXY: '' } });
await app.ready();
await writeFile(target, `${JSON.stringify(app.swagger(), null, 2)}\n`, 'utf8');
await app.close();
