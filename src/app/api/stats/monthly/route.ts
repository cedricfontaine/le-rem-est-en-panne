import { NextRequest, NextResponse } from "next/server";
import { FieldPath, Firestore } from "firebase-admin/firestore";
import {
  getDb,
  COLLECTIONS,
  CURRENT_DAY_STATS_DOC_ID,
} from "@/lib/firebase-admin";
import { getClientIP } from "@/lib/request";
import { createRateLimiter } from "@/lib/rate-limit";
import { classifyIncidentCause } from "@/lib/incident-cause";
import type {
  CauseBreakdown,
  Incident,
  IncidentCause,
  MonthlyStatsMonth,
  MonthlyStatsResponse,
  StatsRange,
  StatsSlot,
  TopOutage,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const isRateLimited = createRateLimiter(60 * 1000, 60);

/** How long the current day's aggregate is reused before being recomputed.
 * Past days are finalized once and stored permanently — they don't change. */
const CURRENT_DAY_CACHE_TTL_MS = 60 * 60 * 1000;

const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
};

/** Hourly community report count above which an hour counts as a community
 * alert — same threshold as the homepage's 7-day history display. */
const COMMUNITY_REPORTS_HOURLY_THRESHOLD = 3;

/** Bump when the day-aggregate computation changes; stored docs with an older
 * version are recomputed once instead of being treated as final. */
const DAY_STATS_SCHEMA_VERSION = 6;

/** Daily service window in Toronto local time: first departures ~5:30 a.m.,
 * last departures ~12:30-1:20 a.m. (https://rem.info/en/travelling/hours-of-service). */
const SERVICE_START_HOUR = 5.5;
const SERVICE_HOURS_PER_DAY = 19.5;
const SERVICE_MINUTES_PER_DAY = Math.round(SERVICE_HOURS_PER_DAY * 60);
/** Weekday rush hours (Toronto local). */
const PEAK_WINDOWS: readonly [number, number][] = [
  [6.5, 9.5],
  [15.5, 18.5],
];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Types that reflect unplanned service trouble (used for the reliability metric). */
const SERVICE_TYPES: readonly string[] = ["panne", "perturbation", "deviation"];
/** Types shown in the chart (maintenance included, but excluded from reliability). */
const CHART_TYPES: readonly string[] = [...SERVICE_TYPES, "maintenance"];

const torontoDateTimeFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** Toronto calendar parts for a given instant (hour is 0-23). */
function torontoParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const parts = torontoDateTimeFormat.formatToParts(date);
  const value = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour") % 24, // some environments yield 24 for midnight
    minute: value("minute"),
  };
}

function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function dayKey(year: number, month: number, day: number): string {
  return `${monthKey(year, month)}-${String(day).padStart(2, "0")}`;
}

/** Day key N days before a given day key (yyyy-mm-dd strings sort lexicographically). */
function shiftDayKey(key: string, deltaDays: number): string {
  const [y, m, d] = key.split("-").map(Number);
  const t = torontoMidnightUtc(y, m, d) + deltaDays * DAY_MS;
  const p = torontoParts(new Date(t));
  return dayKey(p.year, p.month, p.day);
}

function nextDayKey(key: string): string {
  return shiftDayKey(key, 1);
}

/** UTC timestamp (ms) of Toronto midnight for a given Toronto calendar date. */
function torontoMidnightUtc(year: number, month: number, day: number): number {
  // Toronto is UTC-4 (EDT) or UTC-5 (EST); pick the candidate that maps back
  // to 00:00 local on the requested date.
  for (const offsetHours of [4, 5]) {
    const t = Date.UTC(year, month - 1, day, offsetHours);
    const p = torontoParts(new Date(t));
    if (p.year === year && p.month === month && p.day === day && p.hour === 0) {
      return t;
    }
  }
  return Date.UTC(year, month - 1, day, 5);
}

/** Whether an instant falls in a weekday rush-hour window (Toronto local). */
function isPeakInstant(date: Date): boolean {
  const p = torontoParts(date);
  const midnight = torontoMidnightUtc(p.year, p.month, p.day);
  // Weekday of the Toronto civil date (noon UTC stays on the same civil day).
  const weekday = new Date(midnight + 12 * HOUR_MS).getUTCDay();
  if (weekday < 1 || weekday > 5) return false;
  const h = p.hour + p.minute / 60;
  return PEAK_WINDOWS.some(([start, end]) => h >= start && h < end);
}

/**
 * Walk the Toronto calendar days spanned by [start, end] and report, per day,
 * the overlap (in minutes) with the daily service window and with rush hours.
 * Iteration is bounded to guard against pathological intervals.
 */
function accumulateServiceOverlap(
  start: Date,
  end: Date,
  add: (_dayKey: string, _serviceMinutes: number, _peakMinutes: number) => void
): void {
  const endMs = Math.min(end.getTime(), Date.now());
  if (endMs <= start.getTime()) return;

  let p = torontoParts(start);
  for (let i = 0; i < 62; i++) {
    const midnight = torontoMidnightUtc(p.year, p.month, p.day);
    if (midnight >= endMs) break;

    const serviceStart = midnight + SERVICE_START_HOUR * HOUR_MS;
    const serviceEnd =
      midnight + (SERVICE_START_HOUR + SERVICE_HOURS_PER_DAY) * HOUR_MS;
    const from = Math.max(start.getTime(), serviceStart);
    const to = Math.min(endMs, serviceEnd);

    if (to > from) {
      let peakMs = 0;
      const weekday = new Date(midnight + 12 * HOUR_MS).getUTCDay();
      if (weekday >= 1 && weekday <= 5) {
        for (const [peakStart, peakEnd] of PEAK_WINDOWS) {
          const a = Math.max(from, midnight + peakStart * HOUR_MS);
          const b = Math.min(to, midnight + peakEnd * HOUR_MS);
          if (b > a) peakMs += b - a;
        }
      }
      add(dayKey(p.year, p.month, p.day), (to - from) / 60000, peakMs / 60000);
    }

    if (serviceEnd >= endMs) break;
    p = torontoParts(new Date(midnight + 26 * HOUR_MS));
  }
}

function emptyCauseBreakdown(): CauseBreakdown {
  return {
    signalisation: 0,
    portes: 0,
    meteo: 0,
    alimentation: 0,
    materiel_roulant: 0,
    equipement: 0,
    technique: 0,
    externe: 0,
    autre: 0,
  };
}

function emptyTypeBreakdown(): MonthlyStatsMonth["byType"] {
  return { panne: 0, perturbation: 0, deviation: 0, maintenance: 0 };
}

/** Per-day aggregate as stored in the statsDays collection (doc id = day key).
 * Peak variants classify incidents by whether their duration OVERLAPS a
 * rush-hour window (wherever they started), and only the overlapping minutes
 * count as peak downtime, so the slot filter can split every metric. */
interface DayStats {
  dayKey: string;
  monthKey: string;
  serviceMinutes: number;
  maintenanceMinutes: number;
  /** Service-affecting incidents (deduplicated chains). */
  incidents: number;
  /** All chains by type, maintenance included. */
  byType: MonthlyStatsMonth["byType"];
  /** Service-affecting incidents by reported cause. */
  byCause: CauseBreakdown;
  /** Official downtime, clamped to service hours. */
  downtimeMinutes: number;
  /** Official downtime minutes falling within rush-hour windows (impact metric). */
  peakOverlapMinutes: number;
  hasIncident: number;
  mttrTotalMinutes: number;
  mttrSampleSize: number;
  inferred: number;
  inferredDowntimeMinutes: number;
  // Peak-overlap classified variants (peakDowntimeMinutes holds only the
  // minutes actually falling inside rush-hour windows)
  peakIncidents: number;
  peakByType: MonthlyStatsMonth["byType"];
  peakByCause: CauseBreakdown;
  peakDowntimeMinutes: number;
  peakHasIncident: number;
  peakMttrTotalMinutes: number;
  peakMttrSampleSize: number;
  peakInferred: number;
  peakInferredDowntimeMinutes: number;
}

function emptyDay(key: string): DayStats {
  return {
    dayKey: key,
    monthKey: key.slice(0, 7),
    serviceMinutes: SERVICE_MINUTES_PER_DAY,
    maintenanceMinutes: 0,
    incidents: 0,
    byType: emptyTypeBreakdown(),
    byCause: emptyCauseBreakdown(),
    downtimeMinutes: 0,
    peakOverlapMinutes: 0,
    hasIncident: 0,
    mttrTotalMinutes: 0,
    mttrSampleSize: 0,
    inferred: 0,
    inferredDowntimeMinutes: 0,
    peakIncidents: 0,
    peakByType: emptyTypeBreakdown(),
    peakByCause: emptyCauseBreakdown(),
    peakDowntimeMinutes: 0,
    peakHasIncident: 0,
    peakMttrTotalMinutes: 0,
    peakMttrSampleSize: 0,
    peakInferred: 0,
    peakInferredDowntimeMinutes: 0,
  };
}

/** Compute the day aggregates for the day-key range [fromDayKey, toDayKey]. */
async function computeDays(
  db: Firestore,
  now: Date,
  fromDayKey: string,
  toDayKey: string
): Promise<DayStats[]> {
  const [fromY, fromM, fromD] = fromDayKey.split("-").map(Number);
  // Over-fetch by a day to cover the timezone offset at the bucket boundary;
  // bucketing below drops anything outside the windows.
  const since = new Date(torontoMidnightUtc(fromY, fromM, fromD) - DAY_MS);

  const [snap, reportsByHourSnap, maintenancesSnap] = await Promise.all([
    db
      .collection(COLLECTIONS.INCIDENTS)
      .where("timestamp", ">=", since)
      .orderBy("timestamp", "desc")
      .get(),
    // Community reports are kept only as a per-hour aggregate (userReports
    // docs expire after 1h); doc ids are ISO hour strings.
    db
      .collection(COLLECTIONS.REPORTS_BY_HOUR)
      .where(FieldPath.documentId(), ">=", since.toISOString())
      .get(),
    // Planned maintenances overlapping the window (excluded from the
    // availability denominator).
    db.collection(COLLECTIONS.MAINTENANCES).where("endDate", ">=", since).get(),
  ]);

  const days: DayStats[] = [];
  for (let key = fromDayKey; key <= toDayKey; key = nextDayKey(key)) {
    days.push(emptyDay(key));
  }
  const dayByKey = new Map(days.map((d) => [d.dayKey, d]));

  // Skip recovery notices, then deduplicate successive updates of the same
  // incident chain: keep the latest event (type, day bucket, like the
  // public history) plus the chain's first alert, so durations are measured
  // from the first alert to the resolution — not from the last update.
  // The cause comes from the latest member that names one: a recovery-period
  // tail ("Reprise graduelle…") would otherwise mask it as "autre".
  const byChain = new Map<
    string,
    { latest: Incident; start: Date; cause: IncidentCause | null }
  >();
  for (const doc of snap.docs) {
    const data = doc.data();
    if (data.type === "reprise" || data.type === "reprise_graduelle") continue;
    const incident: Incident = {
      id: doc.id,
      rawMessage: data.rawMessage,
      type: data.type,
      affectedSections: data.affectedSections || [],
      affectedStations: data.affectedStations || [],
      description: data.description,
      timestamp: data.timestamp?.toDate() || new Date(),
      resolvedAt: data.resolvedAt?.toDate() || null,
      isActive: data.isActive,
      source: data.source,
      chainId: data.chainId ?? doc.id,
    };
    // Docs arrive latest-first, so the first non-"autre" cause seen is the
    // latest member that names one.
    const memberCause = SERVICE_TYPES.includes(incident.type)
      ? classifyIncidentCause(incident.rawMessage || incident.description || "")
      : null;
    const existing = byChain.get(incident.chainId!);
    if (!existing) {
      byChain.set(incident.chainId!, {
        latest: incident,
        start: incident.timestamp,
        cause: memberCause !== "autre" ? memberCause : null,
      });
    } else {
      if (incident.timestamp > existing.latest.timestamp) {
        existing.latest = incident;
      }
      if (incident.timestamp < existing.start) {
        existing.start = incident.timestamp;
      }
      if (existing.cause === null && memberCause !== "autre") {
        existing.cause = memberCause;
      }
    }
  }

  const officialDayKeys = new Set<string>();

  for (const { latest: incident, start, cause: chainCause } of byChain.values()) {
    const p = torontoParts(incident.timestamp);
    const key = dayKey(p.year, p.month, p.day);
    const bucket = dayByKey.get(key);
    if (!bucket || !CHART_TYPES.includes(incident.type)) continue;

    const type = incident.type as keyof MonthlyStatsMonth["byType"];
    const end = incident.resolvedAt ?? (incident.isActive ? now : null);

    // Peak classification: the chain counts toward rush hours when its
    // duration (first alert → resolution) overlaps a peak window, wherever it
    // started, and only the overlapping minutes count as peak downtime. When
    // the end is unknown, fall back to the start-time convention.
    let peakOverlapTotal = 0;
    if (end) {
      accumulateServiceOverlap(start, end, (k, svc, overlap) => {
        peakOverlapTotal += overlap;
        if (!SERVICE_TYPES.includes(incident.type)) return;
        const b = dayByKey.get(k);
        if (!b) return;
        b.downtimeMinutes += svc;
        b.peakOverlapMinutes += overlap;
        b.peakDowntimeMinutes += overlap;
      });
    }
    const peak = end ? peakOverlapTotal > 0 : isPeakInstant(start);

    bucket.byType[type]++;
    if (peak) bucket.peakByType[type]++;

    if (SERVICE_TYPES.includes(incident.type)) {
      const cause = chainCause ?? "autre";
      bucket.incidents++;
      bucket.byCause[cause]++;
      bucket.hasIncident = 1;
      officialDayKeys.add(key);
      if (peak) {
        bucket.peakIncidents++;
        bucket.peakByCause[cause]++;
        bucket.peakHasIncident = 1;
      }

      if (incident.resolvedAt) {
        const rawMinutes =
          (incident.resolvedAt.getTime() - start.getTime()) / 60000;
        if (rawMinutes > 0) {
          bucket.mttrTotalMinutes += rawMinutes;
          bucket.mttrSampleSize++;
          if (peak) {
            bucket.peakMttrTotalMinutes += rawMinutes;
            bucket.peakMttrSampleSize++;
          }
        }
      }
    }
  }

  // Planned maintenances: exclude their overlap with service hours from the
  // availability denominator.
  for (const doc of maintenancesSnap.docs) {
    const data = doc.data();
    const start = data.startDate?.toDate() as Date | undefined;
    const end = data.endDate?.toDate() as Date | undefined;
    if (!start || !end) continue;
    accumulateServiceOverlap(start, end, (k, svc) => {
      const b = dayByKey.get(k);
      if (b) b.maintenanceMinutes += svc;
    });
  }

  // Inferred down periods: hours where community reports exceed the same
  // threshold as the homepage's history display, on days with no official
  // incident. Contiguous hours are grouped into bursts; a burst's duration is
  // measured from the first to the last report (older docs lack firstAt and
  // fall back to the hour start). One inferred disruption per day max.
  const hoursByDay = new Map<
    string,
    { hourStart: Date; start: Date; end: Date }[]
  >();

  for (const doc of reportsByHourSnap.docs) {
    const count = (doc.data().count as number) || 0;
    if (count <= COMMUNITY_REPORTS_HOURLY_THRESHOLD) continue;

    const hourStart = new Date(doc.id);
    if (isNaN(hourStart.getTime())) continue;
    const p = torontoParts(hourStart);
    const key = dayKey(p.year, p.month, p.day);
    if (!dayByKey.has(key)) continue;

    // Already covered by an official incident that day — don't double count.
    if (officialDayKeys.has(key)) continue;

    const data = doc.data();
    const start = (data.firstAt?.toDate?.() as Date | undefined) ?? hourStart;
    const end =
      (data.lastAt?.toDate?.() as Date | undefined) ??
      new Date(hourStart.getTime() + HOUR_MS);
    if (!hoursByDay.has(key)) hoursByDay.set(key, []);
    hoursByDay.get(key)!.push({ hourStart, start, end });
  }

  for (const [key, hours] of hoursByDay) {
    const bucket = dayByKey.get(key)!;
    hours.sort((a, b) => a.hourStart.getTime() - b.hourStart.getTime());

    let burstStart = hours[0].start;
    let burstEnd = hours[0].end;
    let prevHourStart = hours[0].hourStart;

    const flushBurst = () => {
      const minutes = Math.max(
        0,
        (burstEnd.getTime() - burstStart.getTime()) / 60000
      );
      bucket.inferred = 1;
      bucket.inferredDowntimeMinutes += minutes;
      // Peak variant: the burst counts toward rush hours when it overlaps a
      // peak window (same convention as incidents); only the overlapping
      // minutes are counted.
      let peakMinutes = 0;
      accumulateServiceOverlap(burstStart, burstEnd, (_k, _svc, overlap) => {
        peakMinutes += overlap;
      });
      if (peakMinutes > 0) {
        bucket.peakInferred = 1;
        bucket.peakInferredDowntimeMinutes += peakMinutes;
      }
    };

    for (let i = 1; i < hours.length; i++) {
      const h = hours[i];
      if (h.hourStart.getTime() - prevHourStart.getTime() > HOUR_MS) {
        flushBurst();
        burstStart = h.start;
        burstEnd = h.end;
      } else {
        burstStart = new Date(
          Math.min(burstStart.getTime(), h.start.getTime())
        );
        burstEnd = new Date(Math.max(burstEnd.getTime(), h.end.getTime()));
      }
      prevHourStart = h.hourStart;
    }
    flushBurst();
  }

  for (const bucket of days) {
    bucket.downtimeMinutes = Math.round(bucket.downtimeMinutes);
    bucket.peakOverlapMinutes = Math.round(bucket.peakOverlapMinutes);
    bucket.peakDowntimeMinutes = Math.round(bucket.peakDowntimeMinutes);
    bucket.maintenanceMinutes = Math.round(bucket.maintenanceMinutes);
    bucket.inferredDowntimeMinutes = Math.round(bucket.inferredDowntimeMinutes);
    bucket.peakInferredDowntimeMinutes = Math.round(
      bucket.peakInferredDowntimeMinutes
    );
    bucket.mttrTotalMinutes = Math.round(bucket.mttrTotalMinutes * 10) / 10;
    bucket.peakMttrTotalMinutes =
      Math.round(bucket.peakMttrTotalMinutes * 10) / 10;
  }

  return days;
}

/** Metrics for one day under the given slot filter. */
function pickDay(d: DayStats, slot: StatsSlot) {
  if (slot === "peak") {
    return {
      incidents: d.peakIncidents,
      byType: d.peakByType,
      byCause: d.peakByCause,
      downtimeMinutes: d.peakDowntimeMinutes,
      hasIncident: d.peakHasIncident,
      mttrTotalMinutes: d.peakMttrTotalMinutes,
      mttrSampleSize: d.peakMttrSampleSize,
      inferred: d.peakInferred,
      inferredDowntimeMinutes: d.peakInferredDowntimeMinutes,
    };
  }
  if (slot === "offpeak") {
    const sub = (
      a: MonthlyStatsMonth["byType"],
      b: MonthlyStatsMonth["byType"]
    ): MonthlyStatsMonth["byType"] => ({
      panne: a.panne - b.panne,
      perturbation: a.perturbation - b.perturbation,
      deviation: a.deviation - b.deviation,
      maintenance: a.maintenance - b.maintenance,
    });
    const subCause = (a: CauseBreakdown, b: CauseBreakdown): CauseBreakdown => {
      const out = emptyCauseBreakdown();
      for (const k of Object.keys(out) as IncidentCause[]) out[k] = a[k] - b[k];
      return out;
    };
    return {
      incidents: d.incidents - d.peakIncidents,
      byType: sub(d.byType, d.peakByType),
      byCause: subCause(d.byCause, d.peakByCause),
      downtimeMinutes: d.downtimeMinutes - d.peakDowntimeMinutes,
      hasIncident: d.incidents - d.peakIncidents > 0 ? 1 : 0,
      mttrTotalMinutes: d.mttrTotalMinutes - d.peakMttrTotalMinutes,
      mttrSampleSize: d.mttrSampleSize - d.peakMttrSampleSize,
      inferred: d.inferred - d.peakInferred > 0 ? 1 : 0,
      inferredDowntimeMinutes:
        d.inferredDowntimeMinutes - d.peakInferredDowntimeMinutes,
    };
  }
  return {
    incidents: d.incidents,
    byType: d.byType,
    byCause: d.byCause,
    downtimeMinutes: d.downtimeMinutes,
    hasIncident: d.hasIncident,
    mttrTotalMinutes: d.mttrTotalMinutes,
    mttrSampleSize: d.mttrSampleSize,
    inferred: d.inferred,
    inferredDowntimeMinutes: d.inferredDowntimeMinutes,
  };
}

const VALID_RANGES: readonly StatsRange[] = ["30", "90", "365"];
const VALID_SLOTS: readonly StatsSlot[] = ["all", "peak", "offpeak"];
const RANGE_DAYS: Record<StatsRange, number> = { "30": 30, "90": 90, "365": 365 };

/** The 5 longest service-affecting chains since fromDayKey, measured from the
 * first alert to the resolution (needs incident-level data; day aggregates
 * only keep sums). The slot filter classifies chains by whether their
 * duration overlaps a rush-hour window, like the rest of the page. Each
 * outage carries its full timeline: every chain update plus the recovery
 * notices linked by resolvedByIncidentId. */
async function computeTopOutages(
  db: Firestore,
  now: Date,
  fromDayKey: string,
  slot: StatsSlot
): Promise<TopOutage[]> {
  const [y, m, d] = fromDayKey.split("-").map(Number);
  const since = new Date(torontoMidnightUtc(y, m, d) - DAY_MS);
  const snap = await db
    .collection(COLLECTIONS.INCIDENTS)
    .where("timestamp", ">=", since)
    .orderBy("timestamp", "desc")
    .get();

  interface ChainEvent {
    at: Date;
    type: string;
    text: string;
  }
  interface Notice extends ChainEvent {
    sections: string[];
    networkWide: boolean;
  }
  interface Chain {
    start: Date;
    latestTs: Date;
    type: string;
    /** Latest member cause that isn't "autre" (docs arrive latest-first). */
    cause: IncidentCause | null;
    description: string;
    affectedStations: string[];
    resolvedAt: Date | null;
    active: boolean;
    events: ChainEvent[];
    /** Union of member sections, for matching recovery notices. */
    sections: Set<string>;
    networkWide: boolean;
  }
  // Recovery notices (reprise / reprise_graduelle) live outside the chains and
  // historical docs rarely carry resolvedByIncidentId, so they are matched to
  // chains by time window + scope below.
  const notices: Notice[] = [];
  const chains = new Map<string, Chain>();
  for (const doc of snap.docs) {
    const data = doc.data();
    const ts = data.timestamp?.toDate?.() as Date | undefined;
    if (!ts) continue;
    const raw = (data.rawMessage as string) || "";
    const desc = (data.description as string) || "";
    const stations = (data.affectedStations as string[]) || [];
    if (data.type === "reprise" || data.type === "reprise_graduelle") {
      notices.push({
        at: ts,
        type: data.type,
        text: desc || raw,
        sections: (data.affectedSections as string[]) || [],
        networkWide: stations.length === 0,
      });
      continue;
    }
    // Skips maintenance notices; updates of a chain are merged below.
    if (!SERVICE_TYPES.includes(data.type)) continue;
    const id = (data.chainId as string | undefined) ?? doc.id;
    const chain: Chain = chains.get(id) ?? {
      start: ts,
      latestTs: ts,
      type: data.type,
      cause: null,
      description: desc || raw,
      affectedStations: stations,
      resolvedAt: null,
      active: false,
      events: [],
      sections: new Set<string>(),
      networkWide: false,
    };
    // Cause: keep the latest member text that names one (docs arrive
    // latest-first); a recovery-period tail would otherwise mask it.
    if (chain.cause === null) {
      const c = classifyIncidentCause(raw || desc);
      if (c !== "autre") chain.cause = c;
    }
    chain.events.push({ at: ts, type: data.type, text: desc || raw });
    for (const s of (data.affectedSections as string[]) || []) {
      chain.sections.add(s);
    }
    if (stations.length === 0) chain.networkWide = true;
    if (ts < chain.start) chain.start = ts;
    if (ts >= chain.latestTs) {
      // The latest update carries the final type, text and status.
      chain.latestTs = ts;
      chain.type = data.type;
      chain.description = desc || raw;
      chain.affectedStations = (data.affectedStations as string[]) || [];
      chain.active = !!data.isActive;
    }
    const resolved = data.resolvedAt?.toDate?.() as Date | undefined;
    if (resolved && (!chain.resolvedAt || resolved > chain.resolvedAt)) {
      chain.resolvedAt = resolved;
    }
    chains.set(id, chain);
  }

  const outages: TopOutage[] = [];
  for (const [chainId, chain] of chains) {
    const p = torontoParts(chain.start);
    const startDayKey = dayKey(p.year, p.month, p.day);
    if (startDayKey < fromDayKey) continue;
    const rawEnd = chain.resolvedAt ?? (chain.active ? now : null);
    // Attach recovery notices: same scope, timestamped between the first
    // alert and shortly after the resolution (or now when still active).
    const graceEndMs = (rawEnd ?? now).getTime() + 15 * 60000;
    const chainNotices = notices.filter((n) => {
      const t = n.at.getTime();
      if (t < chain.start.getTime() || t > graceEndMs) return false;
      const shared = n.sections.some((s) => chain.sections.has(s));
      return shared || n.networkWide || chain.networkWide;
    });
    // A matching "service normal" notice is a more reliable end signal than
    // a straggler member's resolvedAt: members whose sections don't overlap
    // the reprise (e.g. network-wide alerts with no parsed scope) escape the
    // resolution cascade and stay "active" until the end-of-service sweep,
    // inflating the chain to 01:00. Cap the end at the latest matching
    // notice — or use it as the end when no member was ever resolved.
    const noticeEnd = chainNotices.length
      ? new Date(Math.max(...chainNotices.map((n) => n.at.getTime())))
      : null;
    const end =
      noticeEnd && (!rawEnd || noticeEnd < rawEnd) ? noticeEnd : rawEnd;
    if (!end) continue; // no end known — duration unknowable
    // Slot filter: the chain counts toward a slot when its duration overlaps
    // that slot's windows, wherever it started.
    let peakOverlapMinutes = 0;
    accumulateServiceOverlap(chain.start, end, (_k, _svc, overlap) => {
      peakOverlapMinutes += overlap;
    });
    if (slot === "peak" && peakOverlapMinutes === 0) continue;
    if (slot === "offpeak" && peakOverlapMinutes > 0) continue;
    const durationMinutes = (end.getTime() - chain.start.getTime()) / 60000;
    if (durationMinutes <= 0) continue;
    const events = [...chain.events, ...chainNotices]
      .sort((a, b) => a.at.getTime() - b.at.getTime())
      .map((e) => ({
        at: e.at.toISOString(),
        type: e.type as TopOutage["type"],
        text: e.text,
      }));
    outages.push({
      chainId,
      start: chain.start.toISOString(),
      durationMinutes: Math.round(durationMinutes),
      type: chain.type as TopOutage["type"],
      cause: chain.cause ?? "autre",
      description: chain.description,
      affectedStations: chain.affectedStations,
      ongoing: !chain.resolvedAt && !noticeEnd,
      events,
    });
  }
  return outages
    .sort((a, b) => b.durationMinutes - a.durationMinutes)
    .slice(0, 5);
}

export async function GET(request: NextRequest) {
  try {
    if (isRateLimited(getClientIP(request))) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429 }
      );
    }

    const params = request.nextUrl.searchParams;
    const rangeParam = params.get("range") as StatsRange | null;
    const slotParam = params.get("slot") as StatsSlot | null;
    const requestedRange = VALID_RANGES.includes(rangeParam!)
      ? rangeParam!
      : null;
    let range: StatsRange = requestedRange ?? "365";
    const slot: StatsSlot = VALID_SLOTS.includes(slotParam!) ? slotParam! : "all";

    const db = getDb();
    const now = new Date();
    const today = torontoParts(now);
    const todayKey = dayKey(today.year, today.month, today.day);
    const yesterdayKey = shiftDayKey(todayKey, -1);

    // Data only exists since the service started tracking.
    const earliestSnap = await db
      .collection(COLLECTIONS.INCIDENTS)
      .orderBy("timestamp", "asc")
      .limit(1)
      .get();
    const earliest = earliestSnap.docs[0]?.data().timestamp?.toDate() as
      | Date
      | undefined;
    // First day with data (unclamped); used to know which ranges are covered.
    let earliestDayKey = shiftDayKey(todayKey, -364);
    if (earliest) {
      const p = torontoParts(earliest);
      earliestDayKey = dayKey(p.year, p.month, p.day);
    }
    const dataStartKey = [earliestDayKey, shiftDayKey(todayKey, -364)].sort()[1];

    // Without an explicit range, pick the widest one fully covered by data so
    // the default view matches an enabled filter on the client.
    if (!requestedRange) {
      const covers = (r: StatsRange) =>
        earliestDayKey <= shiftDayKey(todayKey, -(RANGE_DAYS[r] - 1));
      range = covers("365") ? "365" : covers("90") ? "90" : "30";
    }

    const rangeStartKey = [
      dataStartKey,
      shiftDayKey(todayKey, -(RANGE_DAYS[range] - 1)),
    ].sort()[1];

    // Past days are finalized: read the stored aggregates and backfill any
    // that are missing (first call, or right after midnight).
    const dayByKey = new Map<string, DayStats>();
    try {
      const storedSnap = await db
        .collection(COLLECTIONS.STATS_DAYS)
        .where(FieldPath.documentId(), ">=", rangeStartKey)
        .get();
      for (const doc of storedSnap.docs) {
        // finalizedAt is storage metadata, not part of the aggregate.
        const data = doc.data();
        delete data.finalizedAt;
        dayByKey.set(doc.id, data as DayStats);
      }
    } catch (cacheError) {
      console.warn("Daily stats: stored days read failed:", cacheError);
    }

    const staleKeys = new Set<string>();
    for (let key = rangeStartKey; key <= yesterdayKey; key = nextDayKey(key)) {
      const stored = dayByKey.get(key) as
        | (DayStats & { v?: number })
        | undefined;
      if (!stored || stored.v !== DAY_STATS_SCHEMA_VERSION) staleKeys.add(key);
    }

    if (staleKeys.size > 0) {
      const firstStale = [...staleKeys].sort()[0];
      const computed = await computeDays(db, now, firstStale, yesterdayKey);
      for (const day of computed) {
        if (dayByKey.has(day.dayKey) && !staleKeys.has(day.dayKey)) {
          continue; // already final at the current schema version
        }
        dayByKey.set(day.dayKey, day);
        try {
          await db
            .collection(COLLECTIONS.STATS_DAYS)
            .doc(day.dayKey)
            .set({ ...day, finalizedAt: now, v: DAY_STATS_SCHEMA_VERSION });
        } catch (cacheError) {
          console.warn(`Daily stats: failed to store ${day.dayKey}:`, cacheError);
        }
      }
    }

    // Current day: still changing, so reuse a short-lived cached aggregate.
    const currentCacheRef = db
      .collection(COLLECTIONS.STATS)
      .doc(CURRENT_DAY_STATS_DOC_ID);
    let currentDay: DayStats | null = null;
    try {
      const cached = await currentCacheRef.get();
      const computedAt = cached.data()?.computedAt?.toDate?.() as
        | Date
        | undefined;
      const day = cached.data()?.day as DayStats | undefined;
      if (
        computedAt &&
        day?.dayKey === todayKey &&
        now.getTime() - computedAt.getTime() < CURRENT_DAY_CACHE_TTL_MS
      ) {
        currentDay = day;
      }
    } catch (cacheError) {
      console.warn("Daily stats: current day cache read failed:", cacheError);
    }

    if (!currentDay) {
      [currentDay] = await computeDays(db, now, todayKey, todayKey);
      try {
        await currentCacheRef.set({ computedAt: now, day: currentDay });
      } catch (cacheError) {
        console.warn("Daily stats: current day cache write failed:", cacheError);
      }
    }
    dayByKey.set(todayKey, currentDay);

    // Assemble: stored days in range + current day, slot filter applied.
    const days = [...dayByKey.values()]
      .filter((d) => d.dayKey >= rangeStartKey && d.dayKey <= todayKey)
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey));

    const byCause = emptyCauseBreakdown();
    const monthAcc = new Map<string, MonthlyStatsMonth>();
    let incidents = 0;
    let inferredDisruptions = 0;
    let downtimeMinutes = 0;
    let inferredDowntimeMinutes = 0;
    let peakDowntimeMinutes = 0;
    let serviceMinutes = 0;
    let maintenanceMinutes = 0;
    let daysWithIncidents = 0;
    let mttrTotalMinutes = 0;
    let mttrSampleSize = 0;

    for (const day of days) {
      const p = pickDay(day, slot);

      incidents += p.incidents;
      inferredDisruptions += p.inferred;
      downtimeMinutes += p.downtimeMinutes;
      inferredDowntimeMinutes += p.inferredDowntimeMinutes;
      peakDowntimeMinutes += day.peakOverlapMinutes;
      serviceMinutes += day.serviceMinutes;
      maintenanceMinutes += day.maintenanceMinutes;
      daysWithIncidents += p.hasIncident;
      mttrTotalMinutes += p.mttrTotalMinutes;
      mttrSampleSize += p.mttrSampleSize;
      for (const k of Object.keys(byCause) as IncidentCause[]) {
        byCause[k] += p.byCause[k];
      }

      let month = monthAcc.get(day.monthKey);
      if (!month) {
        const [y, m] = day.monthKey.split("-").map(Number);
        month = {
          key: day.monthKey,
          year: y,
          month: m,
          daysInPeriod: 0,
          daysWithIncidents: 0,
          total: 0,
          byType: emptyTypeBreakdown(),
          downtimeMinutes: 0,
          peakDowntimeMinutes: 0,
          serviceMinutes: 0,
          maintenanceMinutes: 0,
          inferredDisruptions: 0,
          inferredDowntimeMinutes: 0,
        };
        monthAcc.set(day.monthKey, month);
      }
      month.daysInPeriod++;
      month.daysWithIncidents += p.hasIncident;
      month.total +=
        p.byType.panne + p.byType.perturbation + p.byType.deviation + p.byType.maintenance;
      month.byType.panne += p.byType.panne;
      month.byType.perturbation += p.byType.perturbation;
      month.byType.deviation += p.byType.deviation;
      month.byType.maintenance += p.byType.maintenance;
      month.downtimeMinutes += p.downtimeMinutes;
      month.peakDowntimeMinutes += day.peakOverlapMinutes;
      month.serviceMinutes += day.serviceMinutes;
      month.maintenanceMinutes += day.maintenanceMinutes;
      month.inferredDisruptions += p.inferred;
      month.inferredDowntimeMinutes += p.inferredDowntimeMinutes;
    }

    const months = [...monthAcc.values()].sort((a, b) =>
      a.key.localeCompare(b.key)
    );
    const totalDays = days.length;
    const availableMinutes = Math.max(1, serviceMinutes - maintenanceMinutes);
    const topOutages = await computeTopOutages(db, now, rangeStartKey, slot);

    const response: MonthlyStatsResponse = {
      months,
      totals: {
        incidents,
        inferredDisruptions,
        downtimeMinutes,
        inferredDowntimeMinutes,
        peakDowntimeMinutes,
        serviceMinutes,
        maintenanceMinutes,
        availabilityPct:
          Math.round((1 - downtimeMinutes / availableMinutes) * 10000) / 100,
        mttrMinutes:
          mttrSampleSize > 0
            ? Math.round((mttrTotalMinutes / mttrSampleSize) * 10) / 10
            : null,
        mttrSampleSize,
        daysWithoutIncident: totalDays - daysWithIncidents,
        totalDays,
        reliabilityPct:
          totalDays > 0
            ? Math.round(
                ((totalDays - daysWithIncidents) / totalDays) * 1000
              ) / 10
            : 100,
      },
      byCause,
      topOutages,
      range,
      slot,
      dataStart: earliestDayKey,
    };

    return NextResponse.json(response, {
      headers: CACHE_HEADERS,
    });
  } catch (error) {
    console.error("Monthly stats API error:", error);
    return NextResponse.json(
      { error: "Failed to fetch monthly stats" },
      { status: 500 }
    );
  }
}
