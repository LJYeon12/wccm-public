// 실제 PostgreSQL을 쓰는 시험의 연결 주소. 흉내 낸 DB로는 락과 교착을 시험할 수 없습니다(BR-TE-08~14).
// 시험은 표를 비울 수 있으므로, 이름이 _test로 끝나는 DB가 아니면 멈춥니다.
export function testDatabaseUrl(): string {
  const url = process.env['TEST_DATABASE_URL'];
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL이 없습니다. be/.env.example을 보고 `npm run db:up`으로 DB를 켜십시오.',
    );
  }
  assertTestDatabase(url);
  return url;
}

export function assertTestDatabase(url: string): void {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) {
    throw new Error('시험 DB 이름은 _test로 끝나야 합니다. 다른 DB를 지우지 않도록 멈춥니다.');
  }
}
