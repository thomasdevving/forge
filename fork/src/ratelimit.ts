/**
 * Sliding-window rate limits for the demo control routes (faucet, mirror, market onboarding).
 *
 * The control service sits behind Vercel, Railway's edge and the gateway, so the socket address is
 * always the gateway's and every visitor would share one limit. Requests are keyed by the client the
 * first proxy saw (the left-most X-Forwarded-For entry). That entry is client-controlled when someone
 * calls the backend directly, so each limiter also has a global cap as a backstop: spoofing can only
 * buy more fork-only test funds, never more than the global cap allows.
 */
type Headers = Record<string, string | string[] | undefined>;

export function clientKey(headers: Headers, socketIp: string): string {
  const xff = headers["x-forwarded-for"];
  const first = (Array.isArray(xff) ? xff[0] : xff)?.split(",")[0]?.trim();
  return first || socketIp;
}

export class RateLimit {
  private readonly hits = new Map<string, number[]>();
  private global: number[] = [];

  constructor(
    private readonly perKey: number,
    private readonly globalCap: number,
    private readonly windowMs = 3_600_000,
  ) {}

  /** Why the request is refused, or null if it may proceed. Records nothing. */
  check(key: string, now = Date.now()): "client" | "global" | null {
    const since = now - this.windowMs;
    this.global = this.global.filter((t) => t > since);
    if (this.global.length >= this.globalCap) return "global";
    const mine = (this.hits.get(key) ?? []).filter((t) => t > since);
    if (mine.length) this.hits.set(key, mine);
    else this.hits.delete(key);
    return mine.length >= this.perKey ? "client" : null;
  }

  /** Count a request that was actually served (call after it succeeds). */
  record(key: string, now = Date.now()): void {
    this.global.push(now);
    this.hits.set(key, [...(this.hits.get(key) ?? []), now]);
    if (this.hits.size > 10_000) this.evict(now);
  }

  private evict(now: number) {
    const since = now - this.windowMs;
    for (const [k, v] of this.hits) if (!v.some((t) => t > since)) this.hits.delete(k);
  }
}
