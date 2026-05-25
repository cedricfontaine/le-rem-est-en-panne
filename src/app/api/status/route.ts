import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { autoResolveStaleIncidents } from "@/lib/auto-resolve-closed-day";
import { updateGlobalStatus } from "@/lib/global-status";
import type {
  CurrentStatus,
  Incident,
  Maintenance,
  StatusResponse,
  GlobalStatus,
  UserReportsOverview,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const revalidate = 10; // Cache for 10 seconds

// Rate limiting: by IP for anonymous (e.g. web), by API key for apps
const statusRateLimitByIP = new Map<string, number[]>();
const statusRateLimitByKey = new Map<string, number[]>();
const STATUS_RATE_WINDOW_MS = 60 * 1000; // 1 minute
const MAX_REQUESTS_PER_IP = 120; // ~2/sec, enough for aggressive polling
const MAX_REQUESTS_PER_KEY = 200; // per key (e.g. iOS app) per minute

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value).digest("hex").substring(0, 16);
}

function getClientIP(request: NextRequest): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) return forwardedFor.split(",")[0].trim();
  const realIP = request.headers.get("x-real-ip");
  if (realIP) return realIP;
  return "unknown";
}

function getStatusAPIKey(request: NextRequest): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim() || null;
  const header = request.headers.get("x-status-api-key");
  if (header) return header.trim() || null;
  return null;
}

function isStatusRateLimited(identifier: string, byKey: boolean): boolean {
  const map = byKey ? statusRateLimitByKey : statusRateLimitByIP;
  const limit = byKey ? MAX_REQUESTS_PER_KEY : MAX_REQUESTS_PER_IP;
  const now = Date.now();
  const times = map.get(identifier) ?? [];
  const recent = times.filter((t) => now - t < STATUS_RATE_WINDOW_MS);
  if (recent.length >= limit) return true;
  recent.push(now);
  map.set(identifier, recent);
  return false;
}

export async function GET(request: NextRequest) {
  try {
    const apiKey = getStatusAPIKey(request);
    const expectedKey = process.env.STATUS_API_KEY?.trim() || null;
    const hasValidKey = !!expectedKey && !!apiKey && apiKey === expectedKey;

    const identifier = hasValidKey ? hashIdentifier(apiKey) : hashIdentifier(getClientIP(request));
    if (isStatusRateLimited(identifier, hasValidKey)) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429 }
      );
    }

    const db = getDb();
    const now = new Date();
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    // Get current status
    const statusDoc = await db
      .collection(COLLECTIONS.STATUS)
      .doc(STATUS_DOC_ID)
      .get();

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

    // Get active incidents
    const activeIncidentsSnap = await db
      .collection(COLLECTIONS.INCIDENTS)
      .where("isActive", "==", true)
      .orderBy("timestamp", "desc")
      .get();

    // Lazily close out any incident left active past the last REM end-of-day
    // (01:00 ET). If the problem persists, REM sends a fresh SMS at service
    // start; yesterday's alert would otherwise linger as a false positive.
    const autoResolvedIds = await autoResolveStaleIncidents(
      db,
      activeIncidentsSnap.docs,
      now,
    );

    const activeIncidents: Incident[] = activeIncidentsSnap.docs
      .filter((doc) => !autoResolvedIds.has(doc.id))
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

    // Keep status/current in sync for non-/api/status consumers (admin, SDK)
    // when we actually resolved something.
    if (autoResolvedIds.size > 0) {
      await updateGlobalStatus(db);
    }

    // Get active maintenances (current or upcoming)
    const maintenancesSnap = await db
      .collection(COLLECTIONS.MAINTENANCES)
      .where("endDate", ">=", now)
      .orderBy("endDate", "asc")
      .orderBy("startDate", "asc")
      .get();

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

    // Get user reports count (last hour) with breakdown by type
    // Apply time decay: more recent reports have more weight
    const reportsSnap = await db
      .collection(COLLECTIONS.USER_REPORTS)
      .where("timestamp", ">=", oneHourAgo)
      .get();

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

    // User reports in last 7 days: group by hour, keep hours with >3 reports (chronological by panne date)
    const reportsLast7DaysSnap = await db
      .collection(COLLECTIONS.USER_REPORTS)
      .where("timestamp", ">=", sevenDaysAgo)
      .get();

    const countByHour = new Map<string, number>();
    const minByHour = new Map<string, Date>();
    const maxByHour = new Map<string, Date>();
    reportsLast7DaysSnap.docs.forEach((doc) => {
      const ts = doc.data().timestamp?.toDate?.();
      if (!ts) return;
      const hourStart = new Date(ts);
      hourStart.setUTCMinutes(0, 0, 0);
      const key = hourStart.toISOString();
      countByHour.set(key, (countByHour.get(key) ?? 0) + 1);
      const existingMin = minByHour.get(key);
      if (!existingMin || ts.getTime() < existingMin.getTime()) minByHour.set(key, ts);
      const existingMax = maxByHour.get(key);
      if (!existingMax || ts.getTime() > existingMax.getTime()) maxByHour.set(key, ts);
    });
    const reportsByHour = Array.from(countByHour.entries())
      .filter(([, count]) => count > 3)
      .map(([hour, count]) => ({
        hour,
        count,
        firstAt: minByHour.get(hour)?.toISOString(),
        lastAt: maxByHour.get(hour)?.toISOString(),
      }))
      .sort((a, b) => a.hour.localeCompare(b.hour));

    // Get recent history (last 7 days); filter out "reprise" in memory to avoid composite index
    const historySnap = await db
      .collection(COLLECTIONS.INCIDENTS)
      .where("timestamp", ">=", sevenDaysAgo)
      .orderBy("timestamp", "desc")
      .limit(80)
      .get();

    const recentHistory: Incident[] = historySnap.docs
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
      })
      .filter((i) => i.type !== "reprise")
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

    // Override: many community reports (≥15 in last hour) → show intermediate "manyReports" (Maybe)
    const USER_REPORTS_MANY_THRESHOLD = 15;
    if (globalStatus === "ok" && rawReportsCount >= USER_REPORTS_MANY_THRESHOLD) {
      globalStatus = "manyReports";
      lastSignificantChange = now;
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
    return NextResponse.json(
      { error: "Failed to fetch status" },
      { status: 500 }
    );
  }
}
