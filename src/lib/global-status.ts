import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { COLLECTIONS, STATUS_DOC_ID } from "./firebase-admin";
import type { GlobalStatus } from "./types";
import { USER_REPORTS_MANY_THRESHOLD } from "./constants";

/**
 * Recomputes the `status/current` document from Firestore state and returns
 * the new global status. Extracted from the Twilio webhook so it can be
 * reused from any caller (webhook, cron, admin routes, tests).
 */
export async function updateGlobalStatus(db: Firestore): Promise<GlobalStatus> {
  const now = new Date();
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const [activeIncidents, activeMaintenances, activeReportsCount] = await Promise.all([
    db.collection(COLLECTIONS.INCIDENTS).where("isActive", "==", true).get(),
    db
      .collection(COLLECTIONS.MAINTENANCES)
      .where("startDate", "<=", now)
      .where("endDate", ">=", now)
      .get(),
    db.collection(COLLECTIONS.USER_REPORTS).where("timestamp", ">=", oneHourAgo).count().get(),
  ]);

  // Determine global status
  let globalStatus: GlobalStatus = "ok";
  const affectedSections: string[] = [];

  // Collect affected sections from incidents
  activeIncidents.docs.forEach((doc) => {
    const data = doc.data();
    if (data.type === "panne") {
      globalStatus = "panne";
    } else if (
      (data.type === "perturbation" || data.type === "deviation") &&
      globalStatus !== "panne"
    ) {
      globalStatus = "perturbation";
    } else if (data.type === "maintenance" && globalStatus === "ok") {
      globalStatus = "maintenance";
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

  const reportsSize = activeReportsCount.data().count;

  // Override: many community reports → manyReports
  if (globalStatus === "ok" && reportsSize >= USER_REPORTS_MANY_THRESHOLD) {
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
      activeUserReports: reportsSize,
      affectedSections: [...new Set(affectedSections)],
      lastUpdate: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return globalStatus;
}
