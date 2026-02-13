/**
 * Add the incident that failed on 2026-02-01 due to missing Firestore index.
 * Message: REM: Aucun arret a Cote-de-Liesse toutes directions. Interv services urgence. Reprise indeterminee.
 *
 * Usage:
 * 1. Service account key at ./service-account-key.json (or set FIREBASE_SERVICE_ACCOUNT)
 * 2. Run: node scripts/add-incident-2026-02-01.js
 */

const admin = require("firebase-admin");
const path = require("path");
const fs = require("fs");

// Initialize Firebase Admin (support both key file and env)
function initFirebase() {
  if (admin.apps.length > 0) {
    return admin.firestore();
  }
  const keyPath = path.join(__dirname, "..", "service-account-key.json");
  if (fs.existsSync(keyPath)) {
    const serviceAccount = require(keyPath);
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  } else if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
    admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  } else {
    throw new Error("No credentials: set service-account-key.json or FIREBASE_SERVICE_ACCOUNT");
  }
  return admin.firestore();
}

const db = initFirebase();

// Incident from webhook log 2026-02-01T13:22:41Z (UTC)
const RAW_MESSAGE =
  "REM: Aucun arret a Cote-de-Liesse toutes directions. Interv services urgence. Reprise indeterminee. ARRET pour vous desabonner.";

const INCIDENT_TIME = new Date("2026-02-01T13:22:41.000Z"); // UTC, time of webhook receipt

const incidentData = {
  rawMessage: RAW_MESSAGE,
  type: "perturbation",
  affectedStations: ["cote-de-liesse"],
  affectedSections: ["mont-royal_cote-de-liesse", "cote-de-liesse_montpellier"],
  description:
    "REM: Aucun arret a Cote-de-Liesse toutes directions. Interv services urgence. Reprise indeterminee.",
  timestamp: admin.firestore.Timestamp.fromDate(INCIDENT_TIME),
  resolvedAt: null,
  isActive: true,
  source: "twilio",
};

async function updateGlobalStatus() {
  const now = admin.firestore.Timestamp.now();
  const oneHourAgo = admin.firestore.Timestamp.fromDate(
    new Date(Date.now() - 60 * 60 * 1000)
  );

  const activeIncidents = await db
    .collection("incidents")
    .where("isActive", "==", true)
    .get();

  const activeMaintenances = await db
    .collection("maintenances")
    .where("startDate", "<=", now)
    .where("endDate", ">=", now)
    .get();

  const activeReports = await db
    .collection("userReports")
    .where("timestamp", ">=", oneHourAgo)
    .get();

  let globalStatus = "ok";
  const affectedSections = [];

  activeIncidents.docs.forEach((doc) => {
    const data = doc.data();
    if (data.type === "panne") globalStatus = "panne";
    else if (data.type === "perturbation" && globalStatus !== "panne")
      globalStatus = "perturbation";
    if (data.affectedSections) affectedSections.push(...data.affectedSections);
  });

  if (globalStatus === "ok" && !activeMaintenances.empty) {
    globalStatus = "maintenance";
    activeMaintenances.docs.forEach((doc) => {
      const data = doc.data();
      if (data.affectedSections) affectedSections.push(...data.affectedSections);
    });
  }

  await db
    .collection("status")
    .doc("current")
    .set(
      {
        globalStatus,
        hasActiveIncident: !activeIncidents.empty,
        hasActiveMaintenance: !activeMaintenances.empty,
        activeIncidentsCount: activeIncidents.size,
        activeMaintenancesCount: activeMaintenances.size,
        activeUserReports: activeReports.size,
        affectedSections: [...new Set(affectedSections)],
        lastUpdate: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

  return globalStatus;
}

async function main() {
  try {
    console.log("Adding incident (2026-02-01 13:22:41 UTC)...");
    console.log("Message:", incidentData.rawMessage.substring(0, 80) + "...");
    console.log("Type:", incidentData.type);
    console.log("Timestamp:", INCIDENT_TIME.toISOString());
    console.log("Stations:", incidentData.affectedStations.join(", "));
    console.log("Sections:", incidentData.affectedSections.join(", "));

    const ref = db.collection("incidents").doc();
    await ref.set(incidentData);

    console.log("\nIncident added. ID:", ref.id);

    console.log("\nUpdating global status...");
    const globalStatus = await updateGlobalStatus();
    console.log("Global status:", globalStatus);

    console.log("\nDone.");
    process.exit(0);
  } catch (error) {
    console.error("Error:", error.message);
    process.exit(1);
  }
}

main();
