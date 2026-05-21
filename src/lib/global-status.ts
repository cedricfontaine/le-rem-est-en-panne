import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { COLLECTIONS, STATUS_DOC_ID } from "./firebase-admin";
import type { GlobalStatus } from "./types";

/**
 * Recomputes the `status/current` document from Firestore state and returns
 * the new global status. Extracted from the Twilio webhook so it can be
 * reused from any caller (webhook, cron, admin routes, tests).
 */
export async function updateGlobalStatus(db: Firestore): Promise<GlobalStatus> {
  // Get active incidents
  const activeIncidents = await db
    .collection(COLLECTIONS.INCIDENTS)
    .where("isActive", "==", true)
    .get();

  // Get active maintenances
  const now = new Date();
  const activeMaintenances = await db
    .collection(COLLECTIONS.MAINTENANCES)
    .where("startDate", "<=", now)
    .where("endDate", ">=", now)
    .get();

  // Get active user reports (last hour)
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const activeReports = await db
    .collection(COLLECTIONS.USER_REPORTS)
    .where("timestamp", ">=", oneHourAgo)
    .get();

  // Determine global status
  let globalStatus: GlobalStatus = "ok";
  const affectedSections: string[] = [];

  // Collect affected sections from incidents
  activeIncidents.docs.forEach((doc) => {
    const data = doc.data();
    if (data.type === "panne") {
      globalStatus = "panne";
    } else if (data.type === "perturbation" && globalStatus !== "panne") {
      globalStatus = "perturbation";
    }
    if (data.affectedSections) {
      affectedSections.push(...data.affectedSections);
    }
  });

  // Check maintenances if no incidents
  if (globalStatus === "ok" && !activeMaintenances.empty) {
    globalStatus = "maintenance";
    activeMaintenances.docs.forEach((doc) => {
      const data = doc.data();
      if (data.affectedSections) {
        affectedSections.push(...data.affectedSections);
      }
    });
  }

  // Override: many community reports → manyReports
  const USER_REPORTS_MANY_THRESHOLD = 15;
  if (globalStatus === "ok" && activeReports.size >= USER_REPORTS_MANY_THRESHOLD) {
    globalStatus = "manyReports";
  }

  // Update status document
  const statusRef = db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID);
  await statusRef.set(
    {
      globalStatus,
      hasActiveIncident: !activeIncidents.empty,
      hasActiveMaintenance: !activeMaintenances.empty,
      activeIncidentsCount: activeIncidents.size,
      activeMaintenancesCount: activeMaintenances.size,
      activeUserReports: activeReports.size,
      affectedSections: [...new Set(affectedSections)],
      lastUpdate: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return globalStatus;
}
