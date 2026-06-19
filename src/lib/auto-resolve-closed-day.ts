import type {
  Firestore,
  QueryDocumentSnapshot,
} from "firebase-admin/firestore";

/**
 * Lazy end-of-day auto-resolution for REM incidents.
 *
 * The REM stops service at 01:00 America/Toronto each day. Any incident still
 * flagged active past that closure is stale: if the underlying problem
 * persists, REM will send a brand-new SMS at service start the next morning.
 * Keeping yesterday's incidents active would show a false-positive "en panne"
 * status during the dead hours (01:00–05:00) and until the first morning
 * alert arrives.
 *
 * `autoResolveStaleIncidents` is invoked from the every-minute
 * deferred-notifications cron (see `api/cron/deferred-notifications`), keeping
 * it off the cacheable status read path. It's idempotent and silent (no push
 * notifications — a 1 AM "service resumed" alert would be confusing).
 */

// ── Toronto time helpers ──────────────────────────────────────────────────────

/**
 * Returns the current America/Toronto UTC offset in minutes at the given
 * instant, e.g. -300 for EST, -240 for EDT.
 */
function getTorontoOffsetMinutes(at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Toronto",
    timeZoneName: "longOffset",
  }).formatToParts(at);

  const tzName = parts.find((p) => p.type === "timeZoneName")?.value;
  if (!tzName) return -300; // Default to EST if the engine doesn't support longOffset

  // Handles both "GMT-05:00" and the occasional "GMT-5" variant.
  const match = tzName.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
  if (!match) return -300;

  const sign = match[1] === "+" ? 1 : -1;
  const hours = parseInt(match[2], 10);
  const minutes = match[3] ? parseInt(match[3], 10) : 0;
  return sign * (hours * 60 + minutes);
}

/**
 * Returns the UTC `Date` corresponding to the most recent REM end-of-day
 * closure (01:00 America/Toronto) that is ≤ `now`. DST-aware.
 *
 * Examples (ET):
 *   00:30 Tue → Mon 01:00 ET
 *   02:30 Tue → Tue 01:00 ET
 *   18:00 Tue → Tue 01:00 ET
 */
export function getMostRecentRemClosure(now: Date): Date {
  // Extract current Y/M/D/H in Toronto local time.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const year = parseInt(parts.find((p) => p.type === "year")!.value, 10);
  const month = parseInt(parts.find((p) => p.type === "month")!.value, 10);
  const day = parseInt(parts.find((p) => p.type === "day")!.value, 10);
  const hour = parseInt(parts.find((p) => p.type === "hour")!.value, 10);

  // If local hour < 01, the most recent closure is yesterday's 01:00.
  let targetY = year;
  let targetM = month;
  let targetD = day;
  if (hour < 1) {
    const prev = new Date(Date.UTC(year, month - 1, day));
    prev.setUTCDate(prev.getUTCDate() - 1);
    targetY = prev.getUTCFullYear();
    targetM = prev.getUTCMonth() + 1;
    targetD = prev.getUTCDate();
  }

  // Convert Toronto-local <targetY-M-D 01:00> to UTC. Iterate twice so the
  // offset lookup lands on the correct side of any DST boundary (converges
  // after one correction in practice).
  let candidate = new Date(Date.UTC(targetY, targetM - 1, targetD, 6, 0, 0));
  for (let i = 0; i < 2; i++) {
    const offsetMin = getTorontoOffsetMinutes(candidate);
    // Local 01:00 in UTC = midnight-UTC of target date + (60 minutes - offset).
    // offsetMin is negative for Toronto, so subtracting it adds the absolute
    // offset, e.g. 60 - (-300) = 360 min → 06:00 UTC = 01:00 EST.
    candidate = new Date(
      Date.UTC(targetY, targetM - 1, targetD) + (60 - offsetMin) * 60_000,
    );
  }
  return candidate;
}

// ── Resolution ────────────────────────────────────────────────────────────────

const AUTO_RESOLVE_DEBOUNCE_MS = 30_000;
// Per-Cloud-Run-instance debounce: under burst traffic (e.g. the homepage
// polling every 10s from many tabs), only the first hit in any 30s window
// actually runs the cutoff check and writes to Firestore.
let lastAutoResolveAt = 0;

/**
 * Batch-resolves any incident whose `timestamp` predates the most recent
 * REM closure. Silent (no push notifications). Returns the set of resolved
 * incident IDs so the caller can filter them out of its in-memory active list.
 *
 * The `activeDocs` argument is the already-fetched `isActive == true` query
 * result — passing it in lets the caller reuse a query it has already run.
 */
export async function autoResolveStaleIncidents(
  db: Firestore,
  activeDocs: QueryDocumentSnapshot[],
  now: Date,
): Promise<Set<string>> {
  const resolvedIds = new Set<string>();

  if (activeDocs.length === 0) return resolvedIds;

  const nowMs = now.getTime();
  if (nowMs - lastAutoResolveAt < AUTO_RESOLVE_DEBOUNCE_MS) {
    return resolvedIds;
  }

  const cutoff = getMostRecentRemClosure(now);
  const cutoffMs = cutoff.getTime();

  const staleDocs = activeDocs.filter((doc) => {
    const ts = doc.data().timestamp;
    const tsMs =
      typeof ts?.toMillis === "function"
        ? ts.toMillis()
        : ts instanceof Date
          ? ts.getTime()
          : 0;
    return tsMs > 0 && tsMs < cutoffMs;
  });

  if (staleDocs.length === 0) {
    // Still bump the debounce so we don't retry the filter on every request.
    lastAutoResolveAt = nowMs;
    return resolvedIds;
  }

  const batch = db.batch();
  for (const doc of staleDocs) {
    batch.update(doc.ref, {
      isActive: false,
      resolvedAt: cutoff,
    });
    resolvedIds.add(doc.id);
  }

  await batch.commit();
  lastAutoResolveAt = nowMs;

  console.warn(
    `[auto-resolve] closed ${staleDocs.length} stale incident(s) at REM cutoff ${cutoff.toISOString()}`,
  );

  return resolvedIds;
}
