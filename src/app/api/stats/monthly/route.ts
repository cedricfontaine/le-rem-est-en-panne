import { NextRequest, NextResponse } from "next/server";
import { FieldPath } from "firebase-admin/firestore";
import {
  getDb,
  COLLECTIONS,
  MONTHLY_STATS_DOC_ID,
} from "@/lib/firebase-admin";
import { getClientIP } from "@/lib/request";
import { createRateLimiter } from "@/lib/rate-limit";
import type {
  Incident,
  MonthlyStatsMonth,
  MonthlyStatsResponse,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const isRateLimited = createRateLimiter(60 * 1000, 60);

/** How long the stored aggregate is reused before being recomputed. */
const STATS_CACHE_TTL_MS = 60 * 60 * 1000;

const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
};

/** Hourly community report count above which an hour counts as a community
 * alert — same threshold as the homepage's 7-day history display. */
const COMMUNITY_REPORTS_HOURLY_THRESHOLD = 3;

/** Daily service window in Toronto local time: 05:00 to 01:00 the next day (20 h). */
const SERVICE_START_HOUR = 5;
const SERVICE_HOURS_PER_DAY = 20;
/** Weekday rush hours (Toronto local). */
const PEAK_WINDOWS: readonly [number, number][] = [
  [6.5, 9.5],
  [15.5, 18.5],
];

const HOUR_MS = 60 * 60 * 1000;

const torontoDateTimeFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hour12: false,
});

/** Toronto calendar parts for a given instant (hour is 0-23). */
function torontoParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
} {
  const parts = torontoDateTimeFormat.formatToParts(date);
  const value = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  const hour = value("hour") % 24; // some environments yield 24 for midnight
  return { year: value("year"), month: value("month"), day: value("day"), hour };
}

function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function dayKey(year: number, month: number, day: number): string {
  return `${monthKey(year, month)}-${String(day).padStart(2, "0")}`;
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

/**
 * Walk the Toronto calendar days spanned by [start, end] and report, per month,
 * the overlap (in minutes) with the daily service window and with rush hours.
 * Iteration is bounded to guard against pathological intervals.
 */
function accumulateServiceOverlap(
  start: Date,
  end: Date,
  add: (_key: string, _serviceMinutes: number, _peakMinutes: number) => void
): void {
  const endMs = Math.min(end.getTime(), Date.now());
  if (endMs <= start.getTime()) return;

  let p = torontoParts(start);
  for (let i = 0; i < 62; i++) {
    const midnight = torontoMidnightUtc(p.year, p.month, p.day);
    if (midnight >= endMs) break;

    const serviceStart = midnight + SERVICE_START_HOUR * HOUR_MS;
    const serviceEnd = midnight + (SERVICE_START_HOUR + SERVICE_HOURS_PER_DAY) * HOUR_MS;
    const from = Math.max(start.getTime(), serviceStart);
    const to = Math.min(endMs, serviceEnd);

    if (to > from) {
      let peakMs = 0;
      // Weekday of the Toronto civil date (noon UTC stays on the same civil day).
      const weekday = new Date(midnight + 12 * HOUR_MS).getUTCDay();
      if (weekday >= 1 && weekday <= 5) {
        for (const [peakStart, peakEnd] of PEAK_WINDOWS) {
          const a = Math.max(from, midnight + peakStart * HOUR_MS);
          const b = Math.min(to, midnight + peakEnd * HOUR_MS);
          if (b > a) peakMs += b - a;
        }
      }
      add(monthKey(p.year, p.month), (to - from) / 60000, peakMs / 60000);
    }

    if (serviceEnd >= endMs) break;
    p = torontoParts(new Date(midnight + 26 * HOUR_MS));
  }
}

/** Types that reflect unplanned service trouble (used for the reliability metric). */
const SERVICE_TYPES: readonly string[] = ["panne", "perturbation", "deviation"];
/** Types shown in the chart (maintenance included, but excluded from reliability). */
const CHART_TYPES: readonly string[] = [...SERVICE_TYPES, "maintenance"];

export async function GET(request: NextRequest) {
  try {
    if (isRateLimited(getClientIP(request))) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429 }
      );
    }

    const db = getDb();
    const now = new Date();

    // Cache-aside: the aggregate is stored in Firestore (stats/monthly) and
    // recomputed at most once per STATS_CACHE_TTL_MS; a hit costs one doc read
    // instead of scanning three collections.
    const cacheRef = db
      .collection(COLLECTIONS.STATS)
      .doc(MONTHLY_STATS_DOC_ID);
    try {
      const cached = await cacheRef.get();
      const computedAt = cached.data()?.computedAt?.toDate?.() as
        | Date
        | undefined;
      if (
        computedAt &&
        now.getTime() - computedAt.getTime() < STATS_CACHE_TTL_MS
      ) {
        return NextResponse.json(cached.data()!.payload, {
          headers: CACHE_HEADERS,
        });
      }
    } catch (cacheError) {
      console.warn("Monthly stats cache read failed:", cacheError);
    }

    const current = torontoParts(now);
    const currentIdx = current.year * 12 + (current.month - 1);

    // Widest window: the last 12 months including the current one.
    const widestStartIdx = currentIdx - 11;
    const widestStartYear = Math.floor(widestStartIdx / 12);
    const widestStartMonth = (widestStartIdx % 12) + 1;

    // Over-fetch by a day to cover the timezone offset at the bucket boundary;
    // bucketing below drops anything outside the windows.
    const since = new Date(
      Date.UTC(widestStartYear, widestStartMonth - 1, 1) - 24 * HOUR_MS
    );

    const [snap, reportsByHourSnap, maintenancesSnap, earliestSnap] =
      await Promise.all([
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
        db
          .collection(COLLECTIONS.MAINTENANCES)
          .where("endDate", ">=", since)
          .get(),
        // Data only exists since the service started tracking; the displayed
        // window is the shorter of 12 months and the months since the first record.
        db
          .collection(COLLECTIONS.INCIDENTS)
          .orderBy("timestamp", "asc")
          .limit(1)
          .get(),
      ]);

    let startIdx = widestStartIdx;
    const earliest = earliestSnap.docs[0]?.data().timestamp?.toDate() as
      | Date
      | undefined;
    if (earliest) {
      const p = torontoParts(earliest);
      startIdx = Math.max(startIdx, p.year * 12 + (p.month - 1));
    }

    // Build the month buckets from the window start to the current (Toronto) month.
    const months: MonthlyStatsMonth[] = [];
    for (let idx = startIdx; idx <= currentIdx; idx++) {
      const year = Math.floor(idx / 12);
      const month = (idx % 12) + 1;
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const daysInPeriod = idx === currentIdx ? current.day : daysInMonth;
      months.push({
        key: monthKey(year, month),
        year,
        month,
        daysInPeriod,
        daysWithIncidents: 0,
        total: 0,
        byType: { panne: 0, perturbation: 0, deviation: 0, maintenance: 0 },
        downtimeMinutes: 0,
        peakDowntimeMinutes: 0,
        serviceMinutes: daysInPeriod * SERVICE_HOURS_PER_DAY * 60,
        maintenanceMinutes: 0,
        inferredDisruptions: 0,
        inferredDowntimeMinutes: 0,
      });
    }
    const monthByKey = new Map(months.map((m) => [m.key, m]));

    // Skip recovery notices, then deduplicate successive updates of the same
    // incident chain (keep the latest event), like the public history does.
    const byChain = new Map<string, Incident>();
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
      const existing = byChain.get(incident.chainId!);
      if (!existing || incident.timestamp > existing.timestamp) {
        byChain.set(incident.chainId!, incident);
      }
    }

    const officialDaysByMonth = new Map<string, Set<number>>();
    const officialDayKeys = new Set<string>();
    let mttrTotalMinutes = 0;
    let mttrSampleSize = 0;

    for (const incident of byChain.values()) {
      const { year, month, day } = torontoParts(incident.timestamp);
      const bucket = monthByKey.get(monthKey(year, month));
      if (!bucket || !CHART_TYPES.includes(incident.type)) continue;

      const type = incident.type as keyof MonthlyStatsMonth["byType"];
      bucket.byType[type]++;
      bucket.total++;

      if (SERVICE_TYPES.includes(incident.type)) {
        if (!officialDaysByMonth.has(bucket.key)) {
          officialDaysByMonth.set(bucket.key, new Set());
        }
        officialDaysByMonth.get(bucket.key)!.add(day);
        officialDayKeys.add(dayKey(year, month, day));

        const end = incident.resolvedAt ?? (incident.isActive ? now : null);
        if (end) {
          accumulateServiceOverlap(incident.timestamp, end, (key, svc, peak) => {
            const b = monthByKey.get(key);
            if (!b) return;
            b.downtimeMinutes += svc;
            b.peakDowntimeMinutes += peak;
          });
        }
        if (incident.resolvedAt) {
          const rawMinutes =
            (incident.resolvedAt.getTime() - incident.timestamp.getTime()) / 60000;
          if (rawMinutes > 0) {
            mttrTotalMinutes += rawMinutes;
            mttrSampleSize++;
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
      accumulateServiceOverlap(start, end, (key, svc) => {
        const b = monthByKey.get(key);
        if (b) b.maintenanceMinutes += svc;
      });
    }

    // Inferred down periods: hours where community reports exceed the same
    // threshold as the homepage's history display, on days with no official
    // incident. One inferred disruption per day max, plus 60 min of downtime
    // per such hour. Kept separate from the official figures so the client
    // can toggle them.
    const inferredDaysByMonth = new Map<string, Set<number>>();

    for (const doc of reportsByHourSnap.docs) {
      const count = (doc.data().count as number) || 0;
      if (count <= COMMUNITY_REPORTS_HOURLY_THRESHOLD) continue;

      const hour = new Date(doc.id);
      if (isNaN(hour.getTime())) continue;
      const { year, month, day } = torontoParts(hour);
      const bucket = monthByKey.get(monthKey(year, month));
      if (!bucket) continue;

      // Already covered by an official incident that day — don't double count.
      if (officialDayKeys.has(dayKey(year, month, day))) continue;

      if (!inferredDaysByMonth.has(bucket.key)) {
        inferredDaysByMonth.set(bucket.key, new Set());
      }
      inferredDaysByMonth.get(bucket.key)!.add(day);
      bucket.inferredDowntimeMinutes += 60;
    }

    for (const bucket of months) {
      bucket.daysWithIncidents = officialDaysByMonth.get(bucket.key)?.size ?? 0;
      bucket.inferredDisruptions = inferredDaysByMonth.get(bucket.key)?.size ?? 0;
      bucket.downtimeMinutes = Math.round(bucket.downtimeMinutes);
      bucket.peakDowntimeMinutes = Math.round(bucket.peakDowntimeMinutes);
      bucket.maintenanceMinutes = Math.round(bucket.maintenanceMinutes);
    }

    const sum = (field: keyof MonthlyStatsMonth) =>
      months.reduce((acc, m) => acc + (m[field] as number), 0);

    const totalDays = sum("daysInPeriod");
    const daysWithIncidents = sum("daysWithIncidents");
    const downtimeMinutes = sum("downtimeMinutes");
    const serviceMinutes = sum("serviceMinutes");
    const maintenanceMinutes = sum("maintenanceMinutes");
    const availableMinutes = Math.max(1, serviceMinutes - maintenanceMinutes);

    const response: MonthlyStatsResponse = {
      months,
      totals: {
        incidents: months.reduce(
          (acc, m) =>
            acc + m.byType.panne + m.byType.perturbation + m.byType.deviation,
          0
        ),
        inferredDisruptions: sum("inferredDisruptions"),
        downtimeMinutes,
        inferredDowntimeMinutes: sum("inferredDowntimeMinutes"),
        peakDowntimeMinutes: sum("peakDowntimeMinutes"),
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
    };

    try {
      await cacheRef.set({ computedAt: now, payload: response });
    } catch (cacheError) {
      console.warn("Monthly stats cache write failed:", cacheError);
    }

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
