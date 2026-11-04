export function createRateLimiter(windowMs: number, max: number) {
  const map = new Map<string, number[]>();
  return function isRateLimited(key: string): boolean {
    const now = Date.now();
    if (map.size > 10_000) {
      const cutoff = now - windowMs;
      for (const [k, v] of map) {
        if (v.every((t) => t < cutoff)) map.delete(k);
      }
    }
    const hits = (map.get(key) ?? []).filter((t) => now - t < windowMs);
    if (hits.length >= max) return true;
    hits.push(now);
    map.set(key, hits);
    return false;
  };
}

/**
 * Bounds how many requests a single caller may hold open at once on this
 * instance. A stalled request pins its Cloud Run instance for the whole
 * platform timeout, so a client holding many concurrent connections can pin
 * many instances — this caps that exposure per key.
 */
export function createConcurrencyLimiter(maxInFlight: number) {
  const inFlight = new Map<string, number>();
  return {
    tryAcquire(key: string): boolean {
      const current = inFlight.get(key) ?? 0;
      if (current >= maxInFlight) return false;
      inFlight.set(key, current + 1);
      return true;
    },
    release(key: string): void {
      const current = inFlight.get(key);
      if (current === undefined) return;
      if (current <= 1) inFlight.delete(key);
      else inFlight.set(key, current - 1);
    },
  };
}

/** Exact-match IP blocklist from a comma-separated env var (BLOCKED_IPS). */
export function createIpBlocklist(
  csv: string | undefined | null
): (ip: string) => boolean {
  const blocked = new Set(
    (csv ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
  );
  return (ip: string) => blocked.has(ip);
}
