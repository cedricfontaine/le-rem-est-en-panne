/**
 * Script pour ajouter les maintenances planifiées à Firestore
 * 
 * Usage:
 * 1. Assure-toi d'avoir le fichier service-account-key.json dans le dossier racine
 * 2. Run: node scripts/add-maintenances.js
 */

const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const fs = require('fs');
const path = require('path');

// Load service account
const serviceAccountPath = path.join(__dirname, '..', 'service-account-key.json');
if (!fs.existsSync(serviceAccountPath)) {
  console.error('❌ Fichier service-account-key.json non trouvé!');
  console.error('   Place le fichier dans le dossier racine du projet.');
  process.exit(1);
}

const serviceAccount = require(serviceAccountPath);

// Initialize Firebase
initializeApp({
  credential: cert(serviceAccount)
});

const db = getFirestore();

// Sections affectées: Côte-de-Liesse jusqu'à Deux-Montagnes (les deux antennes)
const affectedSections = [
  // Antenne Aéroport (ouest)
  'cote-de-liesse_montpellier',
  'montpellier_du-ruisseau',
  // Antenne Deux-Montagnes
  'mont-royal_bois-franc',
  'bois-franc_sunnybrooke',
  'sunnybrooke_roxboro-pierrefonds',
  'roxboro-pierrefonds_ile-bigras',
  'ile-bigras_sainte-dorothee',
  'sainte-dorothee_grand-moulin',
  'grand-moulin_deux-montagnes'
];

const affectedStations = [
  'cote-de-liesse',
  'montpellier', 
  'du-ruisseau',
  'bois-franc',
  'sunnybrooke',
  'roxboro-pierrefonds',
  'ile-bigras',
  'sainte-dorothee',
  'grand-moulin',
  'deux-montagnes'
];

// Maintenances planifiées
const maintenances = [
  {
    startDate: new Date('2026-01-24T21:00:00-05:00'),
    endDate: new Date('2026-01-25T05:30:00-05:00'),
  },
  {
    startDate: new Date('2026-01-25T21:00:00-05:00'),
    endDate: new Date('2026-01-26T05:30:00-05:00'),
  },
  {
    startDate: new Date('2026-01-26T21:00:00-05:00'),
    endDate: new Date('2026-01-27T05:30:00-05:00'),
  },
  {
    startDate: new Date('2026-01-27T21:00:00-05:00'),
    endDate: new Date('2026-01-28T05:30:00-05:00'),
  },
  {
    startDate: new Date('2026-01-28T21:00:00-05:00'),
    endDate: new Date('2026-01-29T05:30:00-05:00'),
  },
  {
    startDate: new Date('2026-01-29T21:00:00-05:00'),
    endDate: new Date('2026-01-30T05:30:00-05:00'),
  },
  {
    startDate: new Date('2026-01-30T21:00:00-05:00'),
    endDate: new Date('2026-01-31T05:30:00-05:00'),
  },
  {
    startDate: new Date('2026-01-31T21:00:00-05:00'),
    endDate: new Date('2026-02-01T05:30:00-05:00'),
  },
];

async function addMaintenances() {
  console.log('🚀 Ajout des maintenances planifiées...\n');

  const batch = db.batch();
  const now = new Date();

  for (const maintenance of maintenances) {
    const docRef = db.collection('maintenances').doc();
    
    const data = {
      title: {
        fr: 'Travaux planifiés - Interruption de service',
        en: 'Planned work - Service interruption'
      },
      description: {
        fr: 'Interruption de service entre Côte-de-Liesse et Deux-Montagnes dans toutes les directions. Navettes d\'autobus disponibles.',
        en: 'Service interruption between Côte-de-Liesse and Deux-Montagnes in all directions. Bus shuttles available.'
      },
      affectedSections,
      affectedStations,
      startDate: Timestamp.fromDate(maintenance.startDate),
      endDate: Timestamp.fromDate(maintenance.endDate),
      isActive: false,
      createdAt: Timestamp.fromDate(now)
    };

    batch.set(docRef, data);

    const formatDate = (d) => d.toLocaleDateString('fr-CA', { 
      weekday: 'short', 
      month: 'short', 
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    console.log(`  ✓ ${formatDate(maintenance.startDate)} → ${formatDate(maintenance.endDate)}`);
  }

  await batch.commit();
  
  console.log(`\n✅ ${maintenances.length} maintenances ajoutées avec succès!`);
}

addMaintenances()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('❌ Erreur:', error);
    process.exit(1);
  });
