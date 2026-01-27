/**
 * Add the incident from 2026-01-27 10:33 UTC (5:33 EST)
 * Message was incorrectly parsed as "reprise" due to "Reprise indeterminee" matching "termine"
 *
 * Run: node scripts/add-incident-2026-01-27.js
 */

const admin = require("firebase-admin");
const path = require("path");

const serviceAccountPath = path.join(__dirname, "..", "service-account-key.json");
try {
  const serviceAccount = require(serviceAccountPath);
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
} catch (e) {
  console.error("Error: service-account-key.json not found");
  process.exit(1);
}

const db = admin.firestore();

// Côte-de-Liesse (order 10) to Bois-Franc (order 13) - only sections between them
const SECTIONS = [
  "cote-de-liesse_montpellier",
  "montpellier_du-ruisseau",
  "du-ruisseau_bois-franc",
];

const incident = {
  rawMessage:
    "REM: Ralentissement service entre Cote-de-Liesse et Bois-Franc toutes directions. Bris equipement. Reprise indeterminee.",
  type: "perturbation",
  affectedStations: ["cote-de-liesse", "bois-franc"],
  affectedSections: SECTIONS,
  description:
    "REM: Ralentissement service entre Cote-de-Liesse et Bois-Franc toutes directions. Bris equipement. Reprise indeterminee.",
  timestamp: admin.firestore.Timestamp.fromDate(new Date("2026-01-27T10:33:55Z")),
  resolvedAt: null,
  isActive: true,
  source: "twilio",
};

async function run() {
  const ref = db.collection("incidents").doc();
  await ref.set(incident);
  console.log("Incident added:", ref.id);

  // Refresh status/current
  const now = admin.firestore.Timestamp.now();
  const oneHourAgo = admin.firestore.Timestamp.fromDate(
    new Date(Date.now() - 60 * 60 * 1000)
  );

  const [incidentsSnap, maintenancesSnap, reportsSnap] = await Promise.all([
    db.collection("incidents").where("isActive", "==", true).get(),
    db
      .collection("maintenances")
      .where("startDate", "<=", now)
      .where("endDate", ">=", now)
      .get(),
    db.collection("userReports").where("timestamp", ">=", oneHourAgo).get(),
  ]);

  const allSections = [];
  let globalStatus = "ok";

  incidentsSnap.docs.forEach((d) => {
    const d_ = d.data();
    if (d_.type === "panne") globalStatus = "panne";
    else if (d_.type === "perturbation" && globalStatus !== "panne")
      globalStatus = "perturbation";
    if (d_.affectedSections) allSections.push(...d_.affectedSections);
  });

  maintenancesSnap.docs.forEach((d) => {
    const d_ = d.data();
    if (
      d_.startDate?.toDate() <= new Date() &&
      d_.endDate?.toDate() >= new Date()
    ) {
      if (globalStatus === "ok") globalStatus = "maintenance";
      if (d_.affectedSections) allSections.push(...d_.affectedSections);
    }
  });

  await db
    .collection("status")
    .doc("current")
    .set(
      {
        globalStatus,
        hasActiveIncident: !incidentsSnap.empty,
        hasActiveMaintenance: maintenancesSnap.docs.some(
          (d) =>
            d.data().startDate?.toDate() <= new Date() &&
            d.data().endDate?.toDate() >= new Date()
        ),
        activeIncidentsCount: incidentsSnap.size,
        activeMaintenancesCount: maintenancesSnap.docs.filter(
          (d) =>
            d.data().startDate?.toDate() <= new Date() &&
            d.data().endDate?.toDate() >= new Date()
        ).length,
        activeUserReports: reportsSnap.size,
        affectedSections: [...new Set(allSections)],
        lastUpdate: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

  console.log("Status updated, globalStatus:", globalStatus);
  process.exit(0);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
