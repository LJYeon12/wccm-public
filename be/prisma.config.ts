// Prisma 7 설정. 연결 주소는 환경 변수에서만 읽습니다(BR-SE-08).
// migrate dev는 개발 DB에서만, 운영 DB에는 migrate deploy만 씁니다(BR-SY-10).
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env['DATABASE_URL'] ?? '' },
});
