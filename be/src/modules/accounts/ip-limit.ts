// 접속 주소(IP)별 로그인 실패 제한(인증·권한 설계 4절, 제안).
// 한 IP에서 10분 동안 로그인 실패가 30회를 넘으면 그 IP의 로그인 요청을 15분 막습니다.
// 기록은 서버 메모리에만 둡니다. 서버를 다시 켜면 사라지지만 이름별 잠금은 DB에 있어 유지됩니다.
// 앱 프로세스가 하나라는 전제입니다(BR-ST-08). 프로세스를 여럿 띄우면 DB로 옮겨야 합니다.

const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 30;
const BLOCK_MS = 15 * 60 * 1000;
/** 기록이 한없이 늘지 않도록 이 수를 넘으면 오래된 주소부터 정리합니다. */
const MAX_TRACKED = 10_000;

interface Entry {
  failures: number[];
  blockedUntil: number;
  /** 지금 막힘 동안 들어온 요청 수. 새 막힘이 시작되면 0입니다. */
  blockedHits: number;
}

export class LoginIpLimiter {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  /** 막혀 있으면 남은 초, 아니면 undefined */
  blockedFor(ip: string): number | undefined {
    const e = this.entries.get(ip);
    if (!e) return undefined;
    const left = e.blockedUntil - this.now();
    return left > 0 ? Math.ceil(left / 1000) : undefined;
  }

  /**
   * 막힌 주소의 요청을 세고 몇 번째인지 돌려줍니다. 1이면 이번 막힘의 첫 요청입니다(2026-11-14 사용자 결정,
   * 검토 R5: 막힌 동안은 처음 한 번만 접속기록에 남김). 막히지 않았으면 0입니다.
   */
  noteBlocked(ip: string): number {
    const e = this.entries.get(ip);
    if (!e || e.blockedUntil <= this.now()) return 0;
    e.blockedHits += 1;
    return e.blockedHits;
  }

  recordFailure(ip: string): void {
    const t = this.now();
    const e = this.entries.get(ip) ?? { failures: [], blockedUntil: 0, blockedHits: 0 };
    e.failures = e.failures.filter((at) => at > t - WINDOW_MS);
    e.failures.push(t);
    if (e.failures.length > MAX_FAILURES) {
      e.blockedUntil = t + BLOCK_MS;
      e.blockedHits = 0;
      e.failures = [];
    }
    this.entries.delete(ip);
    this.entries.set(ip, e);
    this.prune(t);
  }

  private prune(t: number): void {
    if (this.entries.size <= MAX_TRACKED) return;
    for (const [ip, e] of this.entries) {
      if (this.entries.size <= MAX_TRACKED) break;
      const active = e.blockedUntil > t || e.failures.some((at) => at > t - WINDOW_MS);
      if (!active) this.entries.delete(ip);
    }
    // 그래도 많으면 막히지 않은 주소 가운데 가장 오래 쓰지 않은 것부터 지웁니다(Map은 넣은 순서를 지킵니다).
    // 막힌 주소를 먼저 지우면 실패를 쏟아부어 막힘을 풀 수 있기 때문입니다.
    for (const [ip, e] of this.entries) {
      if (this.entries.size <= MAX_TRACKED) break;
      if (e.blockedUntil <= t) this.entries.delete(ip);
    }
    for (const ip of this.entries.keys()) {
      if (this.entries.size <= MAX_TRACKED) break;
      this.entries.delete(ip);
    }
  }
}
