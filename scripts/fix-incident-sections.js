/**
 * Script to fix the sections for an existing incident
 * Updates the incident to use the correct sections between stations
 * 
 * Usage:
 * 1. Make sure you have the service account key at ./service-account-key.json
 * 2. Run: node scripts/fix-incident-sections.js
 */

const admin = require('firebase-admin');
const path = require('path');
const stationsData = require('../data/rem-stations.json');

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

// Helper function to get sections between two stations
function getSectionsBetweenStations(station1Id, station2Id) {
  const stations = stationsData.stations;
  const sections = stationsData.sections;
  
  const station1 = stations.find(s => s.id === station1Id);
  const station2 = stations.find(s => s.id === station2Id);
  
  if (!station1 || !station2) {
    return [];
  }
  
  const minOrder = Math.min(station1.order, station2.order);
  const maxOrder = Math.max(station1.order, station2.order);
  
  const sectionsBetween = [];
  
  for (const section of sections) {
    const fromStation = stations.find(s => s.id === section.fromStation);
    const toStation = stations.find(s => s.id === section.toStation);
    
    if (!fromStation || !toStation) continue;
    
    const fromOrder = fromStation.order;
    const toOrder = toStation.order;
    
    const fromInRange = fromOrder >= minOrder && fromOrder <= maxOrder;
    const toInRange = toOrder >= minOrder && toOrder <= maxOrder;
    const fromAtBoundary = fromOrder === minOrder || fromOrder === maxOrder;
    const toAtBoundary = toOrder === minOrder || toOrder === maxOrder;
    
    if (
      (fromInRange && toInRange) ||
      (fromAtBoundary && toInRange) ||
      (toAtBoundary && fromInRange) ||
      (fromAtBoundary && toAtBoundary)
    ) {
      sectionsBetween.push(section.id);
    }
  }
  
  return sectionsBetween;
}

async function fixIncidentSections() {
  try {
    console.log('Searching for incident with message about Deux-Montagnes and Cote-de-Liesse...\n');
    
    // Find the incident
    const incidentsSnap = await db
      .collection('incidents')
      .where('rawMessage', '>=', 'REM: Ralentissement')
      .where('rawMessage', '<=', 'REM: Ralentissement\uf8ff')
      .get();
    
    let foundIncident = null;
    
    for (const doc of incidentsSnap.docs) {
      const data = doc.data();
      if (data.rawMessage && data.rawMessage.includes('Deux-Montagnes') && data.rawMessage.includes('Cote-de-Liesse')) {
        foundIncident = { id: doc.id, ...data };
        break;
      }
    }
    
    if (!foundIncident) {
      console.log('❌ Incident not found. Make sure the incident exists in Firestore.');
      process.exit(1);
    }
    
    console.log('Found incident:');
    console.log('  ID:', foundIncident.id);
    console.log('  Message:', foundIncident.rawMessage);
    console.log('  Current affected stations:', foundIncident.affectedStations);
    console.log('  Current affected sections:', foundIncident.affectedSections);
    console.log('\n');
    
    // Get the correct sections
    const station1Id = 'deux-montagnes';
    const station2Id = 'cote-de-liesse';
    
    const correctSections = getSectionsBetweenStations(station1Id, station2Id);
    
    console.log('Correct sections between Deux-Montagnes and Côte-de-Liesse:');
    console.log('  Count:', correctSections.length);
    console.log('  Sections:', correctSections);
    console.log('\n');
    
    // Update the incident
    await db.collection('incidents').doc(foundIncident.id).update({
      affectedSections: correctSections,
    });
    
    console.log('✅ Incident updated successfully!');
    console.log('Updated sections:', correctSections.length, 'sections');
    
    // Also update global status to reflect the change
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
    
    // Collect all affected sections from active incidents
    const allAffectedSections = [];
    activeIncidents.docs.forEach((doc) => {
      const data = doc.data();
      if (data.affectedSections) {
        allAffectedSections.push(...data.affectedSections);
      }
    });
    
    activeMaintenances.docs.forEach((doc) => {
      const data = doc.data();
      if (data.affectedSections) {
        allAffectedSections.push(...data.affectedSections);
      }
    });
    
    const statusRef = db.collection('status').doc('current');
    await statusRef.set(
      {
        affectedSections: [...new Set(allAffectedSections)],
        lastUpdate: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    
    console.log('✅ Global status updated!');
    
    process.exit(0);
  } catch (error) {
    console.error('Error fixing incident:', error);
    process.exit(1);
  }
}

fixIncidentSections();
