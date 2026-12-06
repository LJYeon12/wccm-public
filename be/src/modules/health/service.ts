import type { FastifyInstance } from 'fastify';
import { checkDatabase } from './repo.js';

const HEALTH_TIMEOUT_MS = 2_000;

export async function isDatabaseHealthy(app: FastifyInstance): Promise<boolean> {
  if (!app.hasDecorator('prisma')) return false;

  // 쿼리 실행과 풀 연결 대기를 합쳐 2초까지만 기다립니다(API 공통 규칙 14절).
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), HEALTH_TIMEOUT_MS);
  });
  try {
    return await Promise.race([checkDatabase(app.prisma).then(() => true), timeout]);
  } catch {
    // DB 오류 원문을 응답이나 로그에 담지 않습니다.
    return false;
  } finally {
    clearTimeout(timer);
  }
}
