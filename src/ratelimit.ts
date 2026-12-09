// Client-side rate limiting that follows GGG's X-Rate-Limit-* headers.
// Header format: X-Rate-Limit-Ip: "hits:period:restrictSeconds,..."
//                X-Rate-Limit-Ip-State: "currentHits:period:restrictedRemaining,..."

export interface Rule {
  hits: number;
  periodSec: number;
}

export class RateLimitedError extends Error {
  constructor(public waitMs: number) {
    super(`Rate limited, retry in ${Math.ceil(waitMs / 1000)}s`);
  }
}

export function parseRules(value: string | undefined): Rule[] {
  if (!value) return [];
  return value
    .split(",")
    .map((part) => part.split(":").map(Number))
    .filter((p) => p.length >= 2 && p.every(Number.isFinite))
    .map(([hits, periodSec]) => ({ hits, periodSec }));
}

/** Seconds of restriction currently active according to a "-State" header. */
export function parseRestriction(value: string | undefined): number {
  if (!value) return 0;
  let max = 0;
  for (const part of value.split(",")) {
    const restricted = Number(part.split(":")[2]);
    if (Number.isFinite(restricted)) max = Math.max(max, restricted);
  }
  return max;
}

type Clock = () => number;

export class RateLimiter {
  private rules = new Map<string, Rule[]>();
  private log = new Map<string, number[]>();
  private blockedUntil = new Map<string, number>();
  /** Server-reported hit counts per window length: key -> periodSec -> {count, at}. */
  private serverCount = new Map<string, Map<number, { count: number; at: number }>>();

  constructor(
    private defaults: Record<string, Rule[]>,
    private now: Clock = () => Date.now(),
    /** Waits longer than this throw instead of sleeping, so the UI can say why. */
    private maxSleepMs = 12_000,
  ) {}

  /**
   * Hits used in `rule`'s window: the larger of what we logged ourselves and what the server
   * last reported (plus our own hits since then). Server counts are treated as expiring one
   * full period after we saw them, which is conservative.
   */
  private usage(key: string, rule: Rule, now: number): { used: number; local: number[]; serverFreeAt?: number } {
    const local = (this.log.get(key) ?? []).filter((t) => t > now - rule.periodSec * 1000);
    const s = this.serverCount.get(key)?.get(rule.periodSec);
    if (!s || now >= s.at + rule.periodSec * 1000) return { used: local.length, local };
    const since = local.filter((t) => t > s.at).length;
    const fromServer = s.count + since;
    return fromServer > local.length
      ? { used: fromServer, local, serverFreeAt: s.at + rule.periodSec * 1000 }
      : { used: local.length, local };
  }

  /** How long a request for `key` would have to wait right now, in ms. */
  waitTime(key: string): number {
    const now = this.now();
    let wait = Math.max(0, (this.blockedUntil.get(key) ?? 0) - now);
    for (const rule of this.rules.get(key) ?? this.defaults[key] ?? []) {
      const { used, local, serverFreeAt } = this.usage(key, rule, now);
      // Keep one hit spare: other tools on the same IP share the budget.
      const budget = Math.max(1, rule.hits - 1);
      if (used < budget) continue;
      const freeAt =
        serverFreeAt !== undefined
          ? serverFreeAt
          : local[local.length - budget] + rule.periodSec * 1000;
      wait = Math.max(wait, freeAt - now);
    }
    return wait;
  }

  async acquire(key: string, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {
    let wait = this.waitTime(key);
    while (wait > 0) {
      if (wait > this.maxSleepMs) throw new RateLimitedError(wait);
      await sleep(wait);
      wait = this.waitTime(key);
    }
    const times = this.log.get(key) ?? [];
    const now = this.now();
    times.push(now);
    // Drop entries older than the longest window we know of.
    const longest = this.longestPeriod(key);
    this.log.set(
      key,
      times.filter((t) => t > now - longest * 1000),
    );
  }

  /** Longest window we know of for `key`, so old entries are kept long enough. */
  private longestPeriod(key: string): number {
    return Math.max(60, ...(this.rules.get(key) ?? this.defaults[key] ?? []).map((r) => r.periodSec));
  }

  /**
   * The server tells us how many hits it has counted per window ("current:period:restricted").
   * Remember that per window, so hits we didn't log ourselves (app restarted, a browser on
   * the same IP, ...) still slow us down instead of getting us locked out.
   */
  private syncFromState(key: string, state: string | undefined) {
    if (!state) return;
    const now = this.now();
    const perPeriod = this.serverCount.get(key) ?? new Map<number, { count: number; at: number }>();
    for (const part of state.split(",")) {
      const [count, periodSec] = part.split(":").map(Number);
      if (!Number.isFinite(count) || !Number.isFinite(periodSec)) continue;
      perPeriod.set(periodSec, { count, at: now });
    }
    this.serverCount.set(key, perPeriod);
  }

  /** Hits we can still make for `key` before the tightest window is full (one kept spare). */
  remaining(key: string): number {
    const now = this.now();
    let min = Infinity;
    for (const rule of this.rules.get(key) ?? this.defaults[key] ?? []) {
      const { used } = this.usage(key, rule, now);
      min = Math.min(min, Math.max(0, rule.hits - 1 - used));
    }
    return min;
  }

  update(key: string, headers: Record<string, string>, status: number) {
    const h = (name: string) => headers[name.toLowerCase()];
    const ruleNames = (h("x-rate-limit-rules") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const rules: Rule[] = [];
    let restrictedSec = 0;
    for (const name of ruleNames) {
      rules.push(...parseRules(h(`x-rate-limit-${name}`)));
      const state = h(`x-rate-limit-${name}-state`);
      restrictedSec = Math.max(restrictedSec, parseRestriction(state));
      this.syncFromState(key, state);
    }
    if (rules.length > 0) this.rules.set(key, rules);
    if (status === 429) {
      restrictedSec = Math.max(restrictedSec, Number(h("retry-after")) || 60);
    }
    if (restrictedSec > 0) {
      this.blockedUntil.set(key, this.now() + restrictedSec * 1000);
    }
  }
}
