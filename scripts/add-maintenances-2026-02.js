/**
 * Ajoute les interruptions planifiées Côte-de-Liesse ↔ Deux-Montagnes
 * Du dimanche 1er février 2026 au lundi 9 février 2026 (chaque nuit 21h → 5h30).
 *
 * Usage:
 * 1. service-account-key.json à la racine (ou FIREBASE_SERVICE_ACCOUNT)
 * 2. node scripts/add-maintenances-2026-02.js
 */

const admin = require("firebase-admin");
const path = require("path");
const fs = require("fs");

function initFirebase() {
  if (admin.apps.length > 0) return admin.firestore();
  const keyPath = path.join(__dirname, "..", "service-account-key.json");
  if (fs.existsSync(keyPath)) {
    admin.initializeApp({
      credential: admin.credential.cert(require(keyPath)),
    });
  } else if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    admin.initializeApp({
      credential: admin.credential.cert(
        JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
      ),
    });
  } else {
    throw new Error(
      "Credentials: service-account-key.json ou FIREBASE_SERVICE_ACCOUNT"
    );
  }
  return admin.firestore();
}

const db = initFirebase();
const Timestamp = admin.firestore.Timestamp;

// Sections entre Côte-de-Liesse et Deux-Montagnes (branche nord)
const affectedSections = [
  "cote-de-liesse_montpellier",
  "montpellier_du-ruisseau",
  "du-ruisseau_bois-franc",
  "bois-franc_sunnybrooke",
  "sunnybrooke_roxboro-pierrefonds",
  "roxboro-pierrefonds_ile-bigras",
  "ile-bigras_sainte-dorothee",
  "sainte-dorothee_grand-moulin",
  "grand-moulin_deux-montagnes",
];

const affectedStations = [
  "cote-de-liesse",
  "montpellier",
  "du-ruisseau",
  "bois-franc",
  "sunnybrooke",
  "roxboro-pierrefonds",
  "ile-bigras",
  "sainte-dorothee",
  "grand-moulin",
  "deux-montagnes",
];

// Du dimanche 1 fév 21h au lundi 9 fév 5h30 (8 nuits), heure Montréal (Eastern)
const maintenances = [
  { start: "2026-02-01T21:00:00-05:00", end: "2026-02-02T05:30:00-05:00" },
  { start: "2026-02-02T21:00:00-05:00", end: "2026-02-03T05:30:00-05:00" },
  { start: "2026-02-03T21:00:00-05:00", end: "2026-02-04T05:30:00-05:00" },
  { start: "2026-02-04T21:00:00-05:00", end: "2026-02-05T05:30:00-05:00" },
  { start: "2026-02-05T21:00:00-05:00", end: "2026-02-06T05:30:00-05:00" },
  { start: "2026-02-06T21:00:00-05:00", end: "2026-02-07T05:30:00-05:00" },
  { start: "2026-02-07T21:00:00-05:00", end: "2026-02-08T05:30:00-05:00" },
  { start: "2026-02-08T21:00:00-05:00", end: "2026-02-09T05:30:00-05:00" },
];

const title = {
  fr: "Interruption de service planifiée",
  en: "Planned service interruption",
};

const description = {
  fr: "Interruption de service entre Côte-de-Liesse et Deux-Montagnes dans toutes les directions. Travaux planifiés. Navettes d'autobus disponibles.",
  en: "Service interruption between Côte-de-Liesse and Deux-Montagnes in all directions. Planned work. Bus shuttles available.",
};

async function run() {
  const now = new Date();
  const batch = db.batch();

  for (const m of maintenances) {
    const startDate = new Date(m.start);
    const endDate = new Date(m.end);
    const ref = db.collection("maintenances").doc();

    batch.set(ref, {
      title,
      description,
      affectedSections,
      affectedStations,
      startDate: Timestamp.fromDate(startDate),
      endDate: Timestamp.fromDate(endDate),
      isActive: false,
      createdAt: Timestamp.fromDate(now),
    });

    const fmt = (d) =>
      d.toLocaleDateString("fr-CA", {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    console.log(`  ${fmt(startDate)} → ${fmt(endDate)}`);
  }

  await batch.commit();
  console.log(`\n${maintenances.length} maintenances ajoutées.`);
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
