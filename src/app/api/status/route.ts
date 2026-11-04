import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { FieldPath } from "firebase-admin/firestore";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { getClientIP } from "@/lib/request";
import { createRateLimiter, createConcurrencyLimiter, createIpBlocklist } from "@/lib/rate-limit";
import { withTimeout, UpstreamTimeoutError } from "@/lib/with-timeout";
import { computeSectionSeverity } from "@/lib/section-severity";
import { USER_REPORTS_MANY_THRESHOLD } from "@/lib/constants";
import type {
  CurrentStatus,
  Incident,
  Maintenance,
  StatusResponse,
  GlobalStatus,
  UserReportsOverview,
} from "@/lib/types";

export const dynamic = "force-dynamic";

const isRateLimitedByIP = createRateLimiter(60 * 1000, 120);
const isRateLimitedByKey = createRateLimiter(60 * 1000, 200);
// Sustained-traffic quotas: the minute windows above are burst limits; these
// cap the average so a poller can't hold 120/min (or 200/min) indefinitely.
const isHourLimitedByIP = createRateLimiter(60 * 60 * 1000, 600);
const isHourLimitedByKey = createRateLimiter(60 * 60 * 1000, 1200);
// Stalled requests pin their instance for the platform timeout, so bound how
// many simultaneous requests one caller may hold open on this instance.
const statusConcurrency = createConcurrencyLimiter(5);
const isBlockedIp = createIpBlocklist(process.env.BLOCKED_IPS);

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value).digest("hex").substring(0, 16);
}

function getStatusAPIKey(request: NextRequest): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim() || null;
  const header = request.headers.get("x-status-api-key");
  if (header) return header.trim() || null;
  return null;
}

export async function GET(request: NextRequest) {
  const clientIp = getClientIP(request);
  if (isBlockedIp(clientIp)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const apiKey = getStatusAPIKey(request);
  const expectedKey = process.env.STATUS_API_KEY?.trim() || null;
  const hasValidKey = !!expectedKey && !!apiKey && apiKey === expectedKey;

  const identifier = hasValidKey ? hashIdentifier(apiKey) : hashIdentifier(clientIp);
  const limited = hasValidKey
    ? isRateLimitedByKey(identifier) || isHourLimitedByKey(identifier)
    : isRateLimitedByIP(identifier) || isHourLimitedByIP(identifier);
  if (limited) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429 }
    );
  }

  if (!statusConcurrency.tryAcquire(identifier)) {
    return NextResponse.json(
      { error: "Too many concurrent requests" },
      { status: 429, headers: { "Retry-After": "5" } }
    );
  }

  try {
    return await handleStatusGet(request);
  } finally {
    statusConcurrency.release(identifier);
  }
}

async function handleStatusGet(request: NextRequest): Promise<NextResponse> {
  try {
    const db = getDb();
    const now = new Date();
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    // Fire all independent Firestore reads in parallel, bounded so a stalled
    // Firestore connection can't pin the instance until the platform timeout.
    const [
      statusDoc,
      activeIncidentsSnap,
      maintenancesSnap,
      reportsSnap,
      reportsByHourSnap,
      historySnap,
    ] = await withTimeout(
      Promise.all([
      db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID).get(),
      db
        .collection(COLLECTIONS.INCIDENTS)
        .where("isActive", "==", true)
        .orderBy("timestamp", "desc")
        .get(),
      db
        .collection(COLLECTIONS.MAINTENANCES)
        .where("endDate", ">=", now)
        .orderBy("endDate", "asc")
        .orderBy("startDate", "asc")
        .get(),
      db.collection(COLLECTIONS.USER_REPORTS).where("timestamp", ">=", oneHourAgo).get(),
      db.collection(COLLECTIONS.REPORTS_BY_HOUR).where(FieldPath.documentId(), ">=", sevenDaysAgo.toISOString()).get(),
      db
        .collection(COLLECTIONS.INCIDENTS)
        .where("timestamp", ">=", sevenDaysAgo)
        .orderBy("timestamp", "desc")
        .limit(80)
        .get(),
      ]),
      10_000,
      "status Firestore reads"
    );

    let status: CurrentStatus;

    if (statusDoc.exists) {
      const data = statusDoc.data()!;
      status = {
        globalStatus: data.globalStatus || "ok",
        hasActiveIncident: data.hasActiveIncident || false,
        hasActiveMaintenance: data.hasActiveMaintenance || false,
        activeIncidentsCount: data.activeIncidentsCount || 0,
        activeMaintenancesCount: data.activeMaintenancesCount || 0,
        activeUserReports: data.activeUserReports || 0,
        affectedSections: data.affectedSections || [],
        lastUpdate: data.lastUpdate?.toDate() || new Date(),
      };
    } else {
      // Default status if document doesn't exist
      status = {
        globalStatus: "ok",
        hasActiveIncident: false,
        hasActiveMaintenance: false,
        activeIncidentsCount: 0,
        activeMaintenancesCount: 0,
        activeUserReports: 0,
        affectedSections: [],
        lastUpdate: new Date(),
      };
    }

    const activeIncidents: Incident[] = activeIncidentsSnap.docs
      .map((doc) => {
        const data = doc.data();
        return {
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
          resumptionTime: data.resumptionTime ?? null,
        };
      });

    const activeMaintenances: Maintenance[] = maintenancesSnap.docs.map(
      (doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          title: data.title,
          description: data.description,
          affectedSections: data.affectedSections || [],
          affectedStations: data.affectedStations || [],
          startDate: data.startDate?.toDate() || new Date(),
          endDate: data.endDate?.toDate() || new Date(),
          isActive:
            data.startDate?.toDate() <= now && data.endDate?.toDate() >= now,
          createdAt: data.createdAt?.toDate() || new Date(),
        };
      }
    );

    const userReportsByType = { panne: 0, retard: 0, autre: 0, portes: 0 }; // Raw count by type (for display)
    const rawReportsCount = reportsSnap.size; // Count without weight for display threshold

    // Group reports by station and type for overview
    const reportsByStationAndType: Record<string, Record<string, number>> = {};

    let socialReportsCount = 0;

    reportsSnap.docs.forEach((doc) => {
      const data = doc.data();
      const type = data.type as "panne" | "retard" | "autre" | "portes";
      const stationId = data.stationId || "general";

      if (data.source === "facebook" || data.source === "agora") {
        socialReportsCount++;
      }

      // Count by type (raw count, not weighted)
      if (type && userReportsByType.hasOwnProperty(type)) {
        userReportsByType[type as keyof typeof userReportsByType]++;
      }

      // Group by station and type (raw count, not weighted)
      if (!reportsByStationAndType[stationId]) {
        reportsByStationAndType[stationId] = { panne: 0, retard: 0, autre: 0, portes: 0 };
      }
      if (type && reportsByStationAndType[stationId].hasOwnProperty(type)) {
        reportsByStationAndType[stationId][type as keyof typeof reportsByStationAndType[string]]++;
      }
    });

    // User reports in last 7 days: read from pre-aggregated reportsByHour collection,
    // keep hours with >3 reports, sorted chronologically.
    const reportsByHour = reportsByHourSnap.docs
      .filter((doc) => {
        const count = doc.data().count as number;
        return count > 3;
      })
      .map((doc) => {
        const data = doc.data();
        return {
          hour: doc.id,
          count: data.count as number,
          lastAt: data.lastAt?.toDate?.()?.toISOString(),
        };
      })
      .sort((a, b) => a.hour.localeCompare(b.hour));

    // chainId is always set below (legacy docs fall back to their own id).
    const historyIncidents: (Incident & { chainId: string })[] = historySnap.docs
      .map((doc) => {
        const data = doc.data();
        return {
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
          resumptionTime: data.resumptionTime ?? null,
        };
      });

    // Group every event by chain so each collapsed history row can expose when
    // the disruption really started (startedAt) and its full event timeline
    // (chainEvents, including the reprise events filtered out of the rows).
    const eventsByChain = new Map<string, Incident[]>();
    for (const incident of historyIncidents) {
      const bucket = eventsByChain.get(incident.chainId) ?? [];
      bucket.push(incident);
      eventsByChain.set(incident.chainId, bucket);
    }

    const recentHistory: Incident[] = historyIncidents
      .filter((i) => i.type !== "reprise")
      // Deduplicate successive updates to the same incident chain: keep only the
      // latest event per chain. Without this, an SMS update and its scrape/SMS
      // predecessor both appear in the public history.
      .reduce((acc, incident) => {
        const existing = acc.get(incident.chainId);
        if (!existing || incident.timestamp > existing.timestamp) {
          acc.set(incident.chainId, incident);
        }
        return acc;
      }, new Map<string, Incident & { chainId: string }>())
      .values()
      .toArray()
      .map((incident) => {
        const members = (eventsByChain.get(incident.chainId) ?? [incident])
          .slice()
          .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
        // Display the chain's initial event (the disruption start), not the
        // closing/update event the row was deduplicated on. resolvedAt and
        // isActive still come from the latest member above.
        const first = members.find((m) => m.type !== "reprise") ?? members[0];
        return {
          ...incident,
          type: first.type,
          description: first.description,
          rawMessage: first.rawMessage,
          affectedSections: first.affectedSections,
          affectedStations: first.affectedStations,
          timestamp: first.timestamp,
          startedAt: members[0].timestamp,
          chainEvents: members.map((m) => ({
            id: m.id,
            timestamp: m.timestamp,
            type: m.type,
            description: m.description,
          })),
        };
      })
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
      .slice(0, 50);

    // Recalculate global status based on current data
    let globalStatus: GlobalStatus = "ok";
    let lastSignificantChange: Date = now;

    if (activeIncidents.some((i) => i.type === "panne")) {
      globalStatus = "panne";
      // Use the most recent panne incident timestamp
      const panneIncident = activeIncidents.find((i) => i.type === "panne");
      if (panneIncident) {
        lastSignificantChange = panneIncident.timestamp;
      }
    } else if (activeIncidents.some((i) => i.type === "perturbation" || i.type === "deviation")) {
      globalStatus = "perturbation";
      // Use the most recent perturbation/deviation incident timestamp
      const perturbationIncident = activeIncidents.find((i) => i.type === "perturbation" || i.type === "deviation");
      if (perturbationIncident) {
        lastSignificantChange = perturbationIncident.timestamp;
      }
    } else if (activeMaintenances.some((m) => m.isActive)) {
      globalStatus = "maintenance";
      // Use the maintenance start time
      const activeMaintenance = activeMaintenances.find((m) => m.isActive);
      if (activeMaintenance) {
        lastSignificantChange = activeMaintenance.startDate;
      }
    } else if (rawReportsCount >= USER_REPORTS_MANY_THRESHOLD) {
      globalStatus = "manyReports";
      // Use the most recent report timestamp as the change anchor
      const firstReport = reportsSnap.docs[0];
      if (firstReport) {
        lastSignificantChange = firstReport.data().timestamp?.toDate() ?? now;
      }
    } else {
      // Status is OK - find when it became OK
      // Check if there's a recent resolved incident
      const lastResolved = recentHistory.find((i) => !i.isActive && i.resolvedAt);
      if (lastResolved && lastResolved.resolvedAt) {
        lastSignificantChange = lastResolved.resolvedAt;
      } else {
        // Check if there was a maintenance that just ended
        const justEndedMaintenance = maintenancesSnap.docs
          .map((doc) => doc.data())
          .find((m) => {
            const endDate = m.endDate?.toDate();
            return endDate && endDate < now && (now.getTime() - endDate.getTime()) < 24 * 60 * 60 * 1000;
          });
        if (justEndedMaintenance) {
          lastSignificantChange = justEndedMaintenance.endDate.toDate();
        }
      }
    }

    status.globalStatus = globalStatus;
    status.lastUpdate = lastSignificantChange;
    status.hasActiveIncident = activeIncidents.length > 0;
    status.hasActiveMaintenance = activeMaintenances.some((m) => m.isActive);
    status.activeIncidentsCount = activeIncidents.length;
    status.activeMaintenancesCount = activeMaintenances.filter(
      (m) => m.isActive
    ).length;
    status.activeUserReports = rawReportsCount; // Use raw count for status

    // Recompute affectedSections from active incidents/maintenances so we never show stale sections when status is "ok"
    const recomputedSections: string[] = [];
    activeIncidents.forEach((i) => {
      if (i.affectedSections?.length) recomputedSections.push(...i.affectedSections);
    });
    activeMaintenances
      .filter((m) => m.isActive)
      .forEach((m) => {
        if (m.affectedSections?.length) recomputedSections.push(...m.affectedSections);
      });
    status.affectedSections = [...new Set(recomputedSections)];

    // Worst severity per section, so the UI can tell an interruption from a
    // slowdown when several branches are affected differently.
    status.sectionSeverity = computeSectionSeverity([
      ...activeIncidents.map((i) => ({
        affectedSections: i.affectedSections || [],
        type: i.type,
      })),
      ...activeMaintenances
        .filter((m) => m.isActive)
        .map((m) => ({
          affectedSections: m.affectedSections || [],
          type: "maintenance" as const,
        })),
    ]);

    const response: StatusResponse = {
      status,
      activeIncidents,
      activeMaintenances,
      userReportsCount: rawReportsCount, // Use raw count for display
      userReportsRawCount: rawReportsCount, // Raw count for threshold decision
      userReportsByType, // Raw count by type
      userReportsOverview: reportsByStationAndType as UserReportsOverview,
      socialReportsCount, // Reports with source=facebook in last hour
      recentHistory,
      reportsByHour: reportsByHour.length > 0 ? reportsByHour : undefined,
    };

    return NextResponse.json(response, {
      headers: {
        "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30",
      },
    });
  } catch (error) {
    console.error("Status API error:", error);
    if (error instanceof UpstreamTimeoutError) {
      return NextResponse.json(
        { error: "Service temporarily unavailable" },
        { status: 503, headers: { "Retry-After": "5" } }
      );
    }
    return NextResponse.json(
      { error: "Failed to fetch status" },
      { status: 500 }
    );
  }
}
