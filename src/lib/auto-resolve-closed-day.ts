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
 *
 * It also closes incidents that announced a "Reprise prévue: HHhMM" once that
 * time has passed (+ 30 min grace) with no explicit resolution message,
 * backdating `resolvedAt` to the announced time so planned maintenances don't
 * stretch until the 1 AM cutoff in the history/stats.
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

/**
 * Converts a Toronto-local wall-clock date/time to the corresponding UTC
 * `Date`, DST-aware (offset is iterated twice like `getMostRecentRemClosure`).
 */
function torontoLocalDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  let candidate = new Date(
    Date.UTC(year, month - 1, day, hour + 4, minute),
  );
  for (let i = 0; i < 2; i++) {
    const offsetMin = getTorontoOffsetMinutes(candidate);
    candidate = new Date(
      Date.UTC(year, month - 1, day, hour, minute) - offsetMin * 60_000,
    );
  }
  return candidate;
}

/** Parses a "07h30"-style resumption time into minutes-of-day. */
function parseResumptionMinutes(value: unknown): number | null {
  const m = typeof value === "string" ? value.match(/(\d{1,2})h(\d{2})/) : null;
  if (!m) return null;
  const hour = parseInt(m[1], 10);
  const minute = parseInt(m[2], 10);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

// How long to wait past the announced "Reprise prévue: HHhMM" before giving
// up on an explicit resolution message and closing the incident anyway.
// Unplanned incidents (panne, perturbation) get a grace period in case the
// announced time slides; planned maintenance ends when scheduled, so it gets
// none.
const RESUMPTION_GRACE_MS = 30 * 60 * 1000;
const MAINTENANCE_RESUMPTION_GRACE_MS = 0;

/**
 * When an incident announced a "Reprise prévue: HHhMM" that has passed (plus
 * `graceMs`) with no resolution message received, returns the UTC instant of
 * that announced resumption — the `resolvedAt` to backdate to. Otherwise
 * returns null (resolution not due yet, or no valid resumptionTime).
 *
 * The announced time is taken on the current Toronto-local date; when it lands
 * before the incident start (e.g. a 22:00 outage announcing resumption at
 * 05:30) it rolls to the next day.
 */
export function announcedResumptionDue(
  resumptionTime: unknown,
  incidentTsMs: number,
  now: Date,
  graceMs: number = RESUMPTION_GRACE_MS,
): Date | null {
  const resumptionMin = parseResumptionMinutes(resumptionTime);
  if (resumptionMin == null || incidentTsMs <= 0) return null;

  const localParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const localYear = parseInt(localParts.find((p) => p.type === "year")!.value, 10);
  const localMonth = parseInt(localParts.find((p) => p.type === "month")!.value, 10);
  const localDay = parseInt(localParts.find((p) => p.type === "day")!.value, 10);

  const hh = Math.floor(resumptionMin / 60);
  const mi = resumptionMin % 60;
  let resumptionUtc = torontoLocalDateTimeToUtc(localYear, localMonth, localDay, hh, mi);
  if (resumptionUtc.getTime() < incidentTsMs) {
    const nextDay = new Date(Date.UTC(localYear, localMonth - 1, localDay));
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    resumptionUtc = torontoLocalDateTimeToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      hh,
      mi,
    );
  }

  if (now.getTime() < resumptionUtc.getTime() + graceMs) return null;
  return resumptionUtc;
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

  const docTimestampMs = (doc: QueryDocumentSnapshot): number => {
    const ts = doc.data().timestamp;
    return typeof ts?.toMillis === "function"
      ? ts.toMillis()
      : ts instanceof Date
        ? ts.getTime()
        : 0;
  };

  // Resolve each doc at the most accurate instant we have: the announced
  // resumption time when it has passed (+ grace), otherwise the REM cutoff.
  const docsToResolve: { doc: QueryDocumentSnapshot; resolvedAt: Date; reason: string }[] = [];

  for (const doc of activeDocs) {
    const tsMs = docTimestampMs(doc);
    const type = doc.data().type;

    const graceMs =
      type === "maintenance" ? MAINTENANCE_RESUMPTION_GRACE_MS : RESUMPTION_GRACE_MS;
    const resumptionUtc = announcedResumptionDue(doc.data().resumptionTime, tsMs, now, graceMs);
    if (resumptionUtc) {
      docsToResolve.push({ doc, resolvedAt: resumptionUtc, reason: "announced resumption" });
      continue;
    }

    if (tsMs > 0 && tsMs < cutoffMs) {
      docsToResolve.push({ doc, resolvedAt: cutoff, reason: "REM cutoff" });
    }
  }

  if (docsToResolve.length === 0) {
    // Still bump the debounce so we don't retry the filter on every request.
    lastAutoResolveAt = nowMs;
    return resolvedIds;
  }

  const batch = db.batch();
  for (const { doc, resolvedAt } of docsToResolve) {
    batch.update(doc.ref, {
      isActive: false,
      resolvedAt,
    });
    resolvedIds.add(doc.id);
  }

  await batch.commit();
  lastAutoResolveAt = nowMs;

  console.warn(
    `[auto-resolve] closed ${docsToResolve.length} stale incident(s): ` +
      docsToResolve.map(({ doc, resolvedAt, reason }) => `${doc.id} @ ${resolvedAt.toISOString()} (${reason})`).join(", "),
  );

  return resolvedIds;
}
