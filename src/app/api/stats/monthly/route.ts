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

    // Build the 12 month buckets ending with the current (Toronto) month.
    const months: MonthlyStatsMonth[] = [];
    for (let i = 11; i >= 0; i--) {
      const monthIndex = current.year * 12 + (current.month - 1) - i;
      const year = Math.floor(monthIndex / 12);
      const month = (monthIndex % 12) + 1;
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      months.push({
        key: `${year}-${String(month).padStart(2, "0")}`,
        year,
        month,
        daysInPeriod: i === 0 ? current.day : daysInMonth,
        daysWithIncidents: 0,
        total: 0,
        byType: { panne: 0, perturbation: 0, deviation: 0, maintenance: 0 },
        downtimeMinutes: 0,
        communityReports: 0,
      });
    }
    const first = months[0];

    // Over-fetch by a day to cover the timezone offset at the bucket boundary;
    // bucketing below drops anything outside the 12 windows.
    const since = new Date(
      Date.UTC(first.year, first.month - 1, 1) - 24 * 60 * 60 * 1000
    );

    const [snap, reportsByHourSnap] = await Promise.all([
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
    ]);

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
    const daysWithByMonth = new Map<string, Set<number>>();

    for (const incident of byChain.values()) {
      const { year, month, day } = torontoParts(incident.timestamp);
      const bucket = monthByKey.get(
        `${year}-${String(month).padStart(2, "0")}`
      );
      if (!bucket || !CHART_TYPES.includes(incident.type)) continue;

      const type = incident.type as keyof MonthlyStatsMonth["byType"];
      bucket.byType[type]++;
      bucket.total++;

      if (SERVICE_TYPES.includes(incident.type)) {
        if (!daysWithByMonth.has(bucket.key)) {
          daysWithByMonth.set(bucket.key, new Set());
        }
        daysWithByMonth.get(bucket.key)!.add(day);

        const end = incident.resolvedAt ?? (incident.isActive ? now : null);
        if (end) {
          bucket.downtimeMinutes += Math.max(
            0,
            (end.getTime() - incident.timestamp.getTime()) / 60000
          );
        }
      }
    }

    for (const doc of reportsByHourSnap.docs) {
      const hour = new Date(doc.id);
      if (isNaN(hour.getTime())) continue;
      const { year, month } = torontoParts(hour);
      const bucket = monthByKey.get(
        `${year}-${String(month).padStart(2, "0")}`
      );
      if (bucket) {
        bucket.communityReports += (doc.data().count as number) || 0;
      }
    }

    for (const bucket of months) {
      bucket.daysWithIncidents = daysWithByMonth.get(bucket.key)?.size ?? 0;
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
        downtimeMinutes: months.reduce((sum, m) => sum + m.downtimeMinutes, 0),
        daysWithoutIncident: totalDays - daysWithIncidents,
        totalDays,
        reliabilityPct:
          totalDays > 0
            ? Math.round(
                ((totalDays - daysWithIncidents) / totalDays) * 1000
              ) / 10
            : 100,
        communityReports: months.reduce((sum, m) => sum + m.communityReports, 0),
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
