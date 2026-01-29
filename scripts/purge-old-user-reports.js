/**
 * Purge old user reports from Firestore
 * Deletes reports older than 24 hours (or where expiresAt < now)
 *
 * Run: node scripts/purge-old-user-reports.js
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

async function purgeOldReports() {
  try {
    const now = admin.firestore.Timestamp.now();
    const twentyFourHoursAgo = admin.firestore.Timestamp.fromDate(
      new Date(Date.now() - 24 * 60 * 60 * 1000)
    );

    console.log("🔍 Searching for reports older than 24 hours...\n");

    // Find reports older than 24 hours OR where expiresAt < now
    const oldReports = await db
      .collection("userReports")
      .where("timestamp", "<", twentyFourHoursAgo)
      .get();

    if (oldReports.empty) {
      console.log("✅ No old reports to purge.");
      process.exit(0);
      return;
    }

    console.log(`📋 Found ${oldReports.size} old reports to delete:\n`);

    // Delete in batches (Firestore limit: 500 per batch)
    let batch = db.batch();
    let count = 0;
    let deleted = 0;

    for (const doc of oldReports.docs) {
      const data = doc.data();
      const timestamp = data.timestamp?.toDate() || new Date();
      const ageHours = (Date.now() - timestamp.getTime()) / (1000 * 60 * 60);
      
      console.log(`  - ${doc.id}: ${ageHours.toFixed(1)}h old (${timestamp.toISOString()})`);
      
      batch.delete(doc.ref);
      count++;
      deleted++;

      // Firestore batch limit is 500
      if (count >= 500) {
        console.log(`\n  Committing batch of ${count} deletions...`);
        await batch.commit();
        batch = db.batch(); // Create new batch
        count = 0;
      }
    }

    // Commit remaining deletions
    if (count > 0) {
      console.log(`\n  Committing final batch of ${count} deletions...`);
      await batch.commit();
    }

    console.log(`\n✅ Purged ${deleted} old reports.`);
    process.exit(0);
  } catch (error) {
    console.error("❌ Error purging reports:", error);
    process.exit(1);
  }
}

purgeOldReports();
