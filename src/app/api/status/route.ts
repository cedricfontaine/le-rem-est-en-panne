import { NextResponse } from "next/server";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import type {
  CurrentStatus,
  Incident,
  Maintenance,
  StatusResponse,
  GlobalStatus,
  ReportsByType,
  UserReportsOverview,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const revalidate = 10; // Cache for 10 seconds

export async function GET() {
  try {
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

    const activeIncidents: Incident[] = activeIncidentsSnap.docs.map((doc) => {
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
      };
    });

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

    const userReportsByType = { panne: 0, retard: 0, autre: 0 };
    let weightedReportsCount = 0;
    const rawReportsCount = reportsSnap.size; // Count without weight for display threshold
    
    // Group reports by station and type for overview
    const reportsByStationAndType: Record<string, Record<string, number>> = {};
    
    reportsSnap.docs.forEach((doc) => {
      const data = doc.data();
      const type = data.type as "panne" | "retard" | "autre";
      const stationId = data.stationId || "general";
      const reportTime = data.timestamp?.toDate() || new Date();
      const ageInMinutes = (now.getTime() - reportTime.getTime()) / (1000 * 60);
      
      // Calculate weight based on age
      // 0-5 min: 100%, 5-15 min: 75%, 15-30 min: 50%, 30-60 min: 25%
      let weight = 0;
      if (ageInMinutes <= 5) {
        weight = 1.0;
      } else if (ageInMinutes <= 15) {
        weight = 0.75;
      } else if (ageInMinutes <= 30) {
        weight = 0.5;
      } else if (ageInMinutes <= 60) {
        weight = 0.25;
      }
      
      weightedReportsCount += weight;
      
      // For type breakdown, also apply weight
      if (type && userReportsByType.hasOwnProperty(type)) {
        userReportsByType[type] += weight;
      }
      
      // Group by station and type (raw count, not weighted)
      if (!reportsByStationAndType[stationId]) {
        reportsByStationAndType[stationId] = { panne: 0, retard: 0, autre: 0 };
      }
      if (type && reportsByStationAndType[stationId].hasOwnProperty(type)) {
        reportsByStationAndType[stationId][type as keyof typeof reportsByStationAndType[string]]++;
      }
    });
    
    // Round the weighted counts
    const userReportsCount = Math.round(weightedReportsCount);
    userReportsByType.panne = Math.round(userReportsByType.panne);
    userReportsByType.retard = Math.round(userReportsByType.retard);
    userReportsByType.autre = Math.round(userReportsByType.autre);

    // Get recent history (last 7 days, resolved incidents)
    // Sort by timestamp only for chronological order
    const historySnap = await db
      .collection(COLLECTIONS.INCIDENTS)
      .where("timestamp", ">=", sevenDaysAgo)
      .where("type", "!=", "reprise")
      .orderBy("timestamp", "desc")
      .limit(50)
      .get();

    const recentHistory: Incident[] = historySnap.docs.map((doc) => {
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
      };
    });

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
    } else if (activeIncidents.some((i) => i.type === "perturbation")) {
      globalStatus = "perturbation";
      // Use the most recent perturbation incident timestamp
      const perturbationIncident = activeIncidents.find((i) => i.type === "perturbation");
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

    status.globalStatus = globalStatus;
    status.lastUpdate = lastSignificantChange;
    status.hasActiveIncident = activeIncidents.length > 0;
    status.hasActiveMaintenance = activeMaintenances.some((m) => m.isActive);
    status.activeIncidentsCount = activeIncidents.length;
    status.activeMaintenancesCount = activeMaintenances.filter(
      (m) => m.isActive
    ).length;
    status.activeUserReports = userReportsCount;

    const response: StatusResponse = {
      status,
      activeIncidents,
      activeMaintenances,
      userReportsCount,
      userReportsRawCount: rawReportsCount, // Raw count for threshold decision
      userReportsByType,
      userReportsOverview: reportsByStationAndType as UserReportsOverview,
      recentHistory,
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
