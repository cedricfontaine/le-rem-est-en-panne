/**
 * Add the 3 upcoming planned interruptions (Feb 25–28, 2026):
 * - Feb 25 21:00 → Feb 26 05:30: Côte-de-Liesse ↔ Deux-Montagnes
 * - Feb 26 21:00 → Feb 27 05:30: Côte-de-Liesse ↔ Deux-Montagnes
 * - Feb 27 21:00 → Feb 28 05:30: Ensemble du réseau
 *
 * Usage:
 * 1. service-account-key.json at project root (or FIREBASE_SERVICE_ACCOUNT)
 * 2. node scripts/add-maintenances-2026-02-25-to-28.js
 *
 * Note: If you already ran add-maintenances-2026-02-15-to-28.js, these three
 * are already in the DB; running this would create duplicates.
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
      "Credentials: service-account-key.json or FIREBASE_SERVICE_ACCOUNT"
    );
  }
  return admin.firestore();
}

const db = initFirebase();
const Timestamp = admin.firestore.Timestamp;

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

const maintenances = [
  {
    start: "2026-02-25T21:00:00-05:00",
    end: "2026-02-26T05:30:00-05:00",
    sections: affectedSectionsCoteDeLiesse,
    stations: affectedStationsCoteDeLiesse,
    title: titleCoteDeLiesse,
    description: descriptionCoteDeLiesse,
  },
  {
    start: "2026-02-26T21:00:00-05:00",
    end: "2026-02-27T05:30:00-05:00",
    sections: affectedSectionsCoteDeLiesse,
    stations: affectedStationsCoteDeLiesse,
    title: titleCoteDeLiesse,
    description: descriptionCoteDeLiesse,
  },
  {
    start: "2026-02-27T21:00:00-05:00",
    end: "2026-02-28T05:30:00-05:00",
    sections: affectedSectionsReseau,
    stations: affectedStationsReseau,
    title: titleReseau,
    description: descriptionReseau,
  },
];

async function run() {
  const now = new Date();
  const batch = db.batch();

  for (const m of maintenances) {
    const startDate = new Date(m.start);
    const endDate = new Date(m.end);
    const ref = db.collection("maintenances").doc();
    batch.set(ref, {
      title: m.title,
      description: m.description,
      affectedSections: m.sections,
      affectedStations: m.stations,
      startDate: Timestamp.fromDate(startDate),
      endDate: Timestamp.fromDate(endDate),
      isActive: false,
      createdAt: Timestamp.fromDate(now),
    });
    console.log(`  ${fmt(startDate)} → ${fmt(endDate)}`);
  }

  await batch.commit();
  console.log(`\n${maintenances.length} maintenances added.`);
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
