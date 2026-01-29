/**
 * Fix incidents from 2026-01-29:
 * 1. Remove duplicate "Reprise graduelle" incident (keep the most recent one)
 * 2. Convert "panne" (Interruption service) to "perturbation" and mark as resolved
 *    OR create a new perturbation based on "Reprise graduelle"
 *
 * Run: node scripts/fix-duplicate-and-panne-2026-01-29.js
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

// Normalize message for comparison (same logic as format.ts)
function normalizeMessageForDedup(text) {
  if (!text || typeof text !== "string") return text;
  return text
    .replace(/\s*arr[eêè]t\s+pour\s+vous\s+d[eé]sabonner\.?\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

async function run() {
  console.log("🔍 Searching for incidents to fix...\n");

  // Get all active incidents
  const activeSnap = await db
    .collection("incidents")
    .where("isActive", "==", true)
    .orderBy("timestamp", "desc")
    .get();

  console.log(`Found ${activeSnap.size} active incidents\n`);

  // 1. Find duplicate "Reprise graduelle" incidents
  const repriseGraduelle = [];
  activeSnap.docs.forEach((doc) => {
    const data = doc.data();
    const msg = (data.rawMessage || data.description || "").toLowerCase();
    if (msg.includes("reprise graduelle") && msg.includes("deux-montagnes") && msg.includes("cote-de-liesse")) {
      repriseGraduelle.push({ id: doc.id, timestamp: data.timestamp?.toDate(), data });
    }
  });

  if (repriseGraduelle.length > 1) {
    console.log(`📋 Found ${repriseGraduelle.length} duplicate "Reprise graduelle" incidents:`);
    repriseGraduelle.forEach((inc) => {
      console.log(`  - ${inc.id}: ${inc.timestamp?.toISOString()} - ${(inc.data.rawMessage || "").substring(0, 60)}...`);
    });

    // Keep the most recent, delete the older ones
    repriseGraduelle.sort((a, b) => b.timestamp - a.timestamp);
    const toKeep = repriseGraduelle[0];
    const toDelete = repriseGraduelle.slice(1);

    console.log(`\n✅ Keeping: ${toKeep.id} (most recent)`);
    for (const inc of toDelete) {
      console.log(`🗑️  Deleting duplicate: ${inc.id}`);
      await db.collection("incidents").doc(inc.id).delete();
    }
  } else if (repriseGraduelle.length === 1) {
    console.log("✅ Only one 'Reprise graduelle' incident found (no duplicate)\n");
  } else {
    console.log("⚠️  No 'Reprise graduelle' incidents found\n");
  }

  // 2. Find and fix the "panne" (Interruption service) incident
  const panneIncidents = [];
  activeSnap.docs.forEach((doc) => {
    const data = doc.data();
    if (data.type === "panne" && data.isActive) {
      const msg = (data.rawMessage || data.description || "").toLowerCase();
      if (msg.includes("interruption service") && msg.includes("deux-montagnes") && msg.includes("cote-de-liesse")) {
        panneIncidents.push({ id: doc.id, timestamp: data.timestamp?.toDate(), data });
      }
    }
  });

  if (panneIncidents.length > 0) {
    console.log(`📋 Found ${panneIncidents.length} active "panne" incident(s) to convert:`);
    for (const inc of panneIncidents) {
      console.log(`  - ${inc.id}: ${inc.timestamp?.toISOString()}`);
      console.log(`    Message: ${(inc.data.rawMessage || "").substring(0, 80)}...`);

      // Option 1: Mark as resolved and create a perturbation
      // Option 2: Convert directly to perturbation
      // We'll do Option 2: convert to perturbation and mark as resolved (since "Reprise graduelle" happened)
      const now = admin.firestore.Timestamp.now();
      
      await db.collection("incidents").doc(inc.id).update({
        type: "perturbation",
        isActive: false,
        resolvedAt: now,
      });

      console.log(`  ✅ Converted to perturbation and marked as resolved`);
    }
  } else {
    console.log("⚠️  No active 'panne' incidents found to convert\n");
  }

  // 3. Update global status
  console.log("\n🔄 Updating global status...");
  const now = admin.firestore.Timestamp.now();
  const oneHourAgo = admin.firestore.Timestamp.fromDate(new Date(Date.now() - 60 * 60 * 1000));

  const [incidentsSnap, maintenancesSnap, reportsSnap] = await Promise.all([
    db.collection("incidents").where("isActive", "==", true).get(),
    db.collection("maintenances").where("startDate", "<=", now).where("endDate", ">=", now).get(),
    db.collection("userReports").where("timestamp", ">=", oneHourAgo).get(),
  ]);

  const allSections = [];
  let globalStatus = "ok";

  incidentsSnap.docs.forEach((doc) => {
    const data = doc.data();
    if (data.type === "panne") {
      globalStatus = "panne";
    } else if (data.type === "perturbation" && globalStatus !== "panne") {
      globalStatus = "perturbation";
    }
    if (data.affectedSections) {
      allSections.push(...data.affectedSections);
    }
  });

  maintenancesSnap.docs.forEach((doc) => {
    const data = doc.data();
    const sd = data.startDate?.toDate?.() || new Date(0);
    const ed = data.endDate?.toDate?.() || new Date(0);
    if (sd <= new Date() && ed >= new Date()) {
      if (globalStatus === "ok") globalStatus = "maintenance";
      if (data.affectedSections) {
        allSections.push(...data.affectedSections);
      }
    }
  });

  await db.collection("status").doc("current").set(
    {
      globalStatus,
      hasActiveIncident: !incidentsSnap.empty,
      hasActiveMaintenance: maintenancesSnap.docs.some((doc) => {
        const data = doc.data();
        const sd = data.startDate?.toDate?.() || new Date(0);
        const ed = data.endDate?.toDate?.() || new Date(0);
        return sd <= new Date() && ed >= new Date();
      }),
      activeIncidentsCount: incidentsSnap.size,
      activeMaintenancesCount: maintenancesSnap.docs.filter((doc) => {
        const data = doc.data();
        const sd = data.startDate?.toDate?.() || new Date(0);
        const ed = data.endDate?.toDate?.() || new Date(0);
        return sd <= new Date() && ed >= new Date();
      }).length,
      activeUserReports: reportsSnap.size,
      affectedSections: [...new Set(allSections)],
      lastUpdate: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  console.log(`✅ Global status updated: ${globalStatus}`);
  console.log(`   Active incidents: ${incidentsSnap.size}`);
  console.log(`   Active maintenances: ${maintenancesSnap.docs.filter((doc) => {
    const data = doc.data();
    const sd = data.startDate?.toDate?.() || new Date(0);
    const ed = data.endDate?.toDate?.() || new Date(0);
    return sd <= new Date() && ed >= new Date();
  }).length}`);
  console.log("\n✨ Done!");
  process.exit(0);
}

run().catch((e) => {
  console.error("❌ Error:", e);
  process.exit(1);
});
