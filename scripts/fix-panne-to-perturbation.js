/**
 * Fix incidents wrongly classified as "panne" (e.g. "Ralentissement" + "ARRET pour vous desabonner")
 * by setting type to "perturbation" and refreshing status/current.
 *
 * Run: node scripts/fix-panne-to-perturbation.js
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

async function run() {
  const snap = await db
    .collection("incidents")
    .where("isActive", "==", true)
    .where("type", "==", "panne")
    .get();

  const toFix = snap.docs.filter((d) => {
    const msg = (d.data().rawMessage || d.data().description || "").toLowerCase();
    return msg.includes("ralentissement");
  });

  if (toFix.length === 0) {
    console.log("Aucun incident actif 'panne' avec 'Ralentissement' trouvé.");
    process.exit(0);
    return;
  }

  console.log("Incidents à corriger (panne → perturbation):", toFix.length);
  for (const d of toFix) {
    const data = d.data();
    console.log("  -", d.id, (data.rawMessage || "").slice(0, 80) + "...");
    await d.ref.update({ type: "perturbation" });
  }
  console.log("Mis à jour.");

  // Refresh status/current
  const now = admin.firestore.Timestamp.now();
  const oneHourAgo = admin.firestore.Timestamp.fromDate(
    new Date(Date.now() - 60 * 60 * 1000)
  );

  const [incidentsSnap, maintenancesSnap, reportsSnap] = await Promise.all([
    db.collection("incidents").where("isActive", "==", true).get(),
    db.collection("maintenances").where("startDate", "<=", now).where("endDate", ">=", now).get(),
    db.collection("userReports").where("timestamp", ">=", oneHourAgo).get(),
  ]);

  const allSections = [];
  let globalStatus = "ok";

  incidentsSnap.docs.forEach((d) => {
    const x = d.data();
    if (x.type === "panne") globalStatus = "panne";
    else if (x.type === "perturbation" && globalStatus !== "panne") globalStatus = "perturbation";
    if (x.affectedSections) allSections.push(...x.affectedSections);
  });

  maintenancesSnap.docs.forEach((d) => {
    const x = d.data();
    const sd = x.startDate?.toDate?.() || new Date(0);
    const ed = x.endDate?.toDate?.() || new Date(0);
    if (sd <= new Date() && ed >= new Date()) {
      if (globalStatus === "ok") globalStatus = "maintenance";
      if (x.affectedSections) allSections.push(...x.affectedSections);
    }
  });

  await db.collection("status").doc("current").set(
    {
      globalStatus,
      hasActiveIncident: !incidentsSnap.empty,
      hasActiveMaintenance: maintenancesSnap.docs.some((d) => {
        const x = d.data();
        const sd = x.startDate?.toDate?.() || new Date(0);
        const ed = x.endDate?.toDate?.() || new Date(0);
        return sd <= new Date() && ed >= new Date();
      }),
      activeIncidentsCount: incidentsSnap.size,
      activeMaintenancesCount: maintenancesSnap.docs.filter((d) => {
        const x = d.data();
        const sd = x.startDate?.toDate?.() || new Date(0);
        const ed = x.endDate?.toDate?.() || new Date(0);
        return sd <= new Date() && ed >= new Date();
      }).length,
      activeUserReports: reportsSnap.size,
      affectedSections: [...new Set(allSections)],
      lastUpdate: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  console.log("Status rafraîchi. globalStatus:", globalStatus);
  process.exit(0);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
