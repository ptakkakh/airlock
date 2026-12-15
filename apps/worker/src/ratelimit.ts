// Tiny in-memory sliding-window limiter, used to protect the test-cluster faucet (it spends the crank's SOL).

export interface Limit { max: number; windowMs: number }

/** Optional persistence (a hosted worker restarts often; the quota must survive it). */
export interface HitStore { get(key: string): number[]; set(key: string, hits: number[]): void }

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: Limit, private now: () => number = Date.now, private store?: HitStore) {}

  private read(key: string): number[] { return this.store ? this.store.get(key) : (this.hits.get(key) ?? []); }
  private write(key: string, v: number[]) { if (this.store) this.store.set(key, v); else this.hits.set(key, v); }

  /** Records a hit and returns true when it is allowed, false (nothing recorded) when over the limit. */
  take(key: string): boolean {
    const t = this.now();
    const live = this.read(key).filter((x) => t - x < this.limit.windowMs);
    if (live.length >= this.limit.max) { this.write(key, live); return false; }
    live.push(t);
    this.write(key, live);
    if (!this.store && this.hits.size > 5000) for (const [k, v] of this.hits) if (!v.some((x) => t - x < this.limit.windowMs)) this.hits.delete(k);
    return true;
  }

  /** Undo the last hit of a key (a failed faucet call should not use up the quota). */
  refund(key: string): void {
    const v = this.read(key);
    if (v.length) { v.pop(); this.write(key, v); }
  }
}

/** Client address: the socket peer; behind a local reverse proxy (tunnel / Caddy) the last X-Forwarded-For entry. */
export function clientIp(peer: string | undefined, xff: string | undefined | null): string {
  const p = peer ?? "";
  const local = p === "127.0.0.1" || p === "::1" || p === "::ffff:127.0.0.1";
  if (local && xff) {
    const last = xff.split(",").map((s) => s.trim()).filter(Boolean).pop();
    if (last) return last;
  }
  return p || "unknown";
}
