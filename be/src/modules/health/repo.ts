import type { PrismaClient } from '../../plugins/db.js';

export async function checkDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}
