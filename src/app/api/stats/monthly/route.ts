import { NextRequest, NextResponse } from "next/server";
import { FieldPath } from "firebase-admin/firestore";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { getClientIP } from "@/lib/request";
import { createRateLimiter } from "@/lib/rate-limit";
import type {
  Incident,
  MonthlyStatsMonth,
  MonthlyStatsResponse,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const isRateLimited = createRateLimiter(60 * 1000, 60);

/** Hourly community report count above which an hour counts as a community
 * alert — same threshold as the homepage's 7-day history display. */
const COMMUNITY_REPORTS_HOURLY_THRESHOLD = 3;

const torontoDateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Toronto",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Toronto calendar parts for a given instant. */
function torontoParts(date: Date): { year: number; month: number; day: number } {
  const parts = torontoDateFormat.formatToParts(date);
  const value = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  return { year: value("year"), month: value("month"), day: value("day") };
}

function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function dayKey(year: number, month: number, day: number): string {
  return `${monthKey(year, month)}-${String(day).padStart(2, "0")}`;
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
    const current = torontoParts(now);
    const currentIdx = current.year * 12 + (current.month - 1);

    // Widest window: the last 12 months including the current one.
    const widestStartIdx = currentIdx - 11;
    const widestStartYear = Math.floor(widestStartIdx / 12);
    const widestStartMonth = (widestStartIdx % 12) + 1;

    // Over-fetch by a day to cover the timezone offset at the bucket boundary;
    // bucketing below drops anything outside the windows.
    const since = new Date(
      Date.UTC(widestStartYear, widestStartMonth - 1, 1) - 24 * 60 * 60 * 1000
    );

    const [snap, reportsByHourSnap, earliestSnap] = await Promise.all([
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
      months.push({
        key: monthKey(year, month),
        year,
        month,
        daysInPeriod: idx === currentIdx ? current.day : daysInMonth,
        daysWithIncidents: 0,
        total: 0,
        byType: { panne: 0, perturbation: 0, deviation: 0, maintenance: 0 },
        downtimeMinutes: 0,
        inferredDisruptions: 0,
      });
    }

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

    const monthByKey = new Map(months.map((m) => [m.key, m]));
    const officialDaysByMonth = new Map<string, Set<number>>();
    const officialDayKeys = new Set<string>();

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
          bucket.downtimeMinutes += Math.max(
            0,
            (end.getTime() - incident.timestamp.getTime()) / 60000
          );
        }
      }
    }

    // Inferred down periods: hours where community reports exceed the same
    // threshold as the homepage's history display, on days with no official
    // incident. One inferred disruption per day max, plus 60 min of downtime
    // per such hour. Kept separate from the official figures so the client
    // can toggle them.
    const inferredDaysByMonth = new Map<string, Set<number>>();
    const inferredMinutesByMonth = new Map<string, number>();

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
      inferredMinutesByMonth.set(
        bucket.key,
        (inferredMinutesByMonth.get(bucket.key) ?? 0) + 60
      );
    }

    for (const bucket of months) {
      bucket.daysWithIncidents = officialDaysByMonth.get(bucket.key)?.size ?? 0;
      bucket.inferredDisruptions = inferredDaysByMonth.get(bucket.key)?.size ?? 0;
      bucket.downtimeMinutes = Math.round(bucket.downtimeMinutes);
    }

    const totalDays = months.reduce((sum, m) => sum + m.daysInPeriod, 0);
    const daysWithIncidents = months.reduce(
      (sum, m) => sum + m.daysWithIncidents,
      0
    );

    const response: MonthlyStatsResponse = {
      months,
      totals: {
        incidents: months.reduce(
          (sum, m) =>
            sum + m.byType.panne + m.byType.perturbation + m.byType.deviation,
          0
        ),
        inferredDisruptions: months.reduce(
          (sum, m) => sum + m.inferredDisruptions,
          0
        ),
        downtimeMinutes: months.reduce((sum, m) => sum + m.downtimeMinutes, 0),
        inferredDowntimeMinutes: months.reduce(
          (sum, m) => sum + (inferredMinutesByMonth.get(m.key) ?? 0),
          0
        ),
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

    return NextResponse.json(response, {
      headers: {
        "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
      },
    });
  } catch (error) {
    console.error("Monthly stats API error:", error);
    return NextResponse.json(
      { error: "Failed to fetch monthly stats" },
      { status: 500 }
    );
  }
}
