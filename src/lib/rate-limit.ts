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
