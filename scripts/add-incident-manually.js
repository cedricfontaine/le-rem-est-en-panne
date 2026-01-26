/**
 * Script to manually add an incident to Firestore
 * 
 * Usage:
 * 1. Make sure you have the service account key at ./service-account-key.json
 * 2. Run: node scripts/add-incident-manually.js
 */

const admin = require('firebase-admin');
const path = require('path');

// Initialize Firebase Admin
const serviceAccountPath = path.join(__dirname, '..', 'service-account-key.json');

try {
  const serviceAccount = require(serviceAccountPath);
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
} catch (error) {
  console.error('Error loading service account key:', error.message);
  console.log('\nMake sure service-account-key.json exists in the project root.');
  process.exit(1);
}

const db = admin.firestore();

// Incident data from the message received at 5h41 (10:41 UTC)
const incidentData = {
  rawMessage: "REM: Ralentissement service entre Deux-Montagnes et Cote-de-Liesse toutes directions. Bris equipement. Reprise indeterminee.",
  type: "perturbation", // ralentissement = perturbation
  affectedStations: ["cote-de-liesse", "deux-montagnes"],
  affectedSections: [
    "mont-royal_cote-de-liesse",
    "cote-de-liesse_montpellier",
    "montpellier_du-ruisseau",
    "du-ruisseau_bois-franc",
    "bois-franc_sunnybrooke",
    "sunnybrooke_roxboro-pierrefonds",
    "roxboro-pierrefonds_ile-bigras",
    "ile-bigras_sainte-dorothee",
    "sainte-dorothee_grand-moulin",
    "grand-moulin_deux-montagnes"
  ],
  description: "REM: Ralentissement service entre Deux-Montagnes et Cote-de-Liesse toutes directions. Bris equipement. Reprise indeterminee.",
  timestamp: admin.firestore.Timestamp.fromDate(new Date('2026-01-26T10:41:30Z')), // 5h41 EST = 10:41 UTC
  resolvedAt: null,
  isActive: true, // Set to false if you know it's resolved
  source: "twilio"
};

async function addIncident() {
  try {
    console.log('Adding incident to Firestore...');
    console.log('Message:', incidentData.rawMessage);
    console.log('Type:', incidentData.type);
    console.log('Timestamp:', incidentData.timestamp.toDate().toISOString());
    console.log('Affected stations:', incidentData.affectedStations);
    console.log('Affected sections:', incidentData.affectedSections.length, 'sections');
    
    const incidentRef = db.collection('incidents').doc();
    await incidentRef.set(incidentData);
    
    console.log('\n✅ Incident added successfully!');
    console.log('Document ID:', incidentRef.id);
    
    // Update global status
    console.log('\nUpdating global status...');
    const activeIncidents = await db
      .collection('incidents')
      .where('isActive', '==', true)
      .get();
    
    const activeMaintenances = await db
      .collection('maintenances')
      .where('startDate', '<=', admin.firestore.Timestamp.now())
      .where('endDate', '>=', admin.firestore.Timestamp.now())
      .get();
    
    const oneHourAgo = admin.firestore.Timestamp.fromDate(
      new Date(Date.now() - 60 * 60 * 1000)
    );
    const activeReports = await db
      .collection('userReports')
      .where('timestamp', '>=', oneHourAgo)
      .get();
    
    let globalStatus = 'ok';
    const affectedSections = [];
    
    activeIncidents.docs.forEach((doc) => {
      const data = doc.data();
      if (data.type === 'panne') {
        globalStatus = 'panne';
      } else if (data.type === 'perturbation' && globalStatus !== 'panne') {
        globalStatus = 'perturbation';
      }
      if (data.affectedSections) {
        affectedSections.push(...data.affectedSections);
      }
    });
    
    if (globalStatus === 'ok' && !activeMaintenances.empty) {
      globalStatus = 'maintenance';
      activeMaintenances.docs.forEach((doc) => {
        const data = doc.data();
        if (data.affectedSections) {
          affectedSections.push(...data.affectedSections);
        }
      });
    }
    
    const statusRef = db.collection('status').doc('current');
    await statusRef.set(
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
    
    console.log('✅ Global status updated!');
    console.log('Global status:', globalStatus);
    
    process.exit(0);
  } catch (error) {
    console.error('Error adding incident:', error);
    process.exit(1);
  }
}

addIncident();
