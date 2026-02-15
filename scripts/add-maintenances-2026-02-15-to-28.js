/**
 * Ajoute les interruptions planifiées du 15 au 28 février 2026.
 * - 13 nuits : Côte-de-Liesse ↔ Deux-Montagnes (15 fév 21h → 28 fév 5h30, chaque nuit 21h → 5h30).
 * - 1 nuit : Ensemble du réseau (27 fév 21h → 28 fév 5h30).
 *
 * Usage:
 * 1. service-account-key.json à la racine (ou FIREBASE_SERVICE_ACCOUNT)
 * 2. node scripts/add-maintenances-2026-02-15-to-28.js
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

// Côte-de-Liesse ↔ Deux-Montagnes (branche nord)
const affectedSectionsCoteDeLiesse = [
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

const affectedStationsCoteDeLiesse = [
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

// Ensemble du réseau (toutes sections)
const affectedSectionsReseau = [
  "brossard_du-quartier",
  "du-quartier_panama",
  "panama_ile-des-soeurs",
  "ile-des-soeurs_gare-centrale",
  "gare-centrale_mcgill",
  "mcgill_edouard-montpetit",
  "edouard-montpetit_canora",
  "canora_mont-royal",
  "mont-royal_cote-de-liesse",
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

const affectedStationsReseau = [
  "brossard",
  "du-quartier",
  "panama",
  "ile-des-soeurs",
  "gare-centrale",
  "mcgill",
  "edouard-montpetit",
  "canora",
  "mont-royal",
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

// Heure Montréal (Eastern) : -05:00 en février 2026
const maintenancesCoteDeLiesse = [
  { start: "2026-02-15T21:00:00-05:00", end: "2026-02-16T05:30:00-05:00" },
  { start: "2026-02-16T21:00:00-05:00", end: "2026-02-17T05:30:00-05:00" },
  { start: "2026-02-17T21:00:00-05:00", end: "2026-02-18T05:30:00-05:00" },
  { start: "2026-02-18T21:00:00-05:00", end: "2026-02-19T05:30:00-05:00" },
  { start: "2026-02-19T21:00:00-05:00", end: "2026-02-20T05:30:00-05:00" },
  { start: "2026-02-20T21:00:00-05:00", end: "2026-02-21T05:30:00-05:00" },
  { start: "2026-02-21T21:00:00-05:00", end: "2026-02-22T05:30:00-05:00" },
  { start: "2026-02-22T21:00:00-05:00", end: "2026-02-23T05:30:00-05:00" },
  { start: "2026-02-23T21:00:00-05:00", end: "2026-02-24T05:30:00-05:00" },
  { start: "2026-02-24T21:00:00-05:00", end: "2026-02-25T05:30:00-05:00" },
  { start: "2026-02-25T21:00:00-05:00", end: "2026-02-26T05:30:00-05:00" },
  { start: "2026-02-26T21:00:00-05:00", end: "2026-02-27T05:30:00-05:00" },
  { start: "2026-02-27T21:00:00-05:00", end: "2026-02-28T05:30:00-05:00" },
];

const maintenanceReseau = {
  start: "2026-02-27T21:00:00-05:00",
  end: "2026-02-28T05:30:00-05:00",
};

const titleCoteDeLiesse = {
  fr: "Interruption de service planifiée",
  en: "Planned service interruption",
};

const descriptionCoteDeLiesse = {
  fr: "Interruption de service entre Côte-de-Liesse et Deux-Montagnes dans toutes les directions. Travaux planifiés. Navettes d'autobus disponibles.",
  en: "Service interruption between Côte-de-Liesse and Deux-Montagnes in all directions. Planned work. Bus shuttles available.",
};

const titleReseau = {
  fr: "Interruption de service planifiée",
  en: "Planned service interruption",
};

const descriptionReseau = {
  fr: "Interruption de service sur l'ensemble du réseau. Travaux planifiés. Navettes d'autobus disponibles.",
  en: "Service interruption on the entire network. Planned work. Bus shuttles available.",
};

function fmt(d) {
  return d.toLocaleDateString("fr-CA", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function run() {
  const now = new Date();
  const batch = db.batch();

  for (const m of maintenancesCoteDeLiesse) {
    const startDate = new Date(m.start);
    const endDate = new Date(m.end);
    const ref = db.collection("maintenances").doc();
    batch.set(ref, {
      title: titleCoteDeLiesse,
      description: descriptionCoteDeLiesse,
      affectedSections: affectedSectionsCoteDeLiesse,
      affectedStations: affectedStationsCoteDeLiesse,
      startDate: Timestamp.fromDate(startDate),
      endDate: Timestamp.fromDate(endDate),
      isActive: false,
      createdAt: Timestamp.fromDate(now),
    });
    console.log(`  Côte-de-Liesse ↔ Deux-Montagnes: ${fmt(startDate)} → ${fmt(endDate)}`);
  }

  const startReseau = new Date(maintenanceReseau.start);
  const endReseau = new Date(maintenanceReseau.end);
  const refReseau = db.collection("maintenances").doc();
  batch.set(refReseau, {
    title: titleReseau,
    description: descriptionReseau,
    affectedSections: affectedSectionsReseau,
    affectedStations: affectedStationsReseau,
    startDate: Timestamp.fromDate(startReseau),
    endDate: Timestamp.fromDate(endReseau),
    isActive: false,
    createdAt: Timestamp.fromDate(now),
  });
  console.log(`  Ensemble du réseau: ${fmt(startReseau)} → ${fmt(endReseau)}`);

  await batch.commit();
  console.log(`\n${maintenancesCoteDeLiesse.length + 1} maintenances ajoutées.`);
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
