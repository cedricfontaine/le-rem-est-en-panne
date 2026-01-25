/**
 * Script to update maintenance section IDs in Firestore
 * 
 * Usage:
 * 1. Make sure you have the service account key at ./service-account-key.json
 * 2. Run: node scripts/update-maintenances.js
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

// Correct section IDs for "Côte-de-Liesse to Deux-Montagnes" maintenance
const COTE_DE_LIESSE_TO_DEUX_MONTAGNES_SECTIONS = [
  'mont-royal_cote-de-liesse',
  'cote-de-liesse_montpellier',
  'montpellier_du-ruisseau',
  'du-ruisseau_bois-franc',
  'bois-franc_sunnybrooke',
  'sunnybrooke_roxboro-pierrefonds',
  'roxboro-pierrefonds_ile-bigras',
  'ile-bigras_sainte-dorothee',
  'sainte-dorothee_grand-moulin',
  'grand-moulin_deux-montagnes',
];

async function updateMaintenances() {
  try {
    console.log('Fetching maintenances...\n');
    
    const maintenancesSnap = await db.collection('maintenances').get();
    
    if (maintenancesSnap.empty) {
      console.log('No maintenances found in database.');
      return;
    }

    console.log(`Found ${maintenancesSnap.size} maintenance(s):\n`);

    for (const doc of maintenancesSnap.docs) {
      const data = doc.data();
      const title = data.title?.fr || data.title?.en || 'Unknown';
      const description = data.description?.fr || data.description?.en || '';
      
      console.log(`ID: ${doc.id}`);
      console.log(`Title: ${title}`);
      console.log(`Description: ${description.substring(0, 100)}...`);
      console.log(`Current sections: ${data.affectedSections?.join(', ') || 'none'}`);
      
      // Check if this is a Côte-de-Liesse to Deux-Montagnes maintenance
      const isCoteLiesseToDeuxMontagnes = 
        description.toLowerCase().includes('côte-de-liesse') ||
        description.toLowerCase().includes('cote-de-liesse') ||
        description.toLowerCase().includes('deux-montagnes');
      
      if (isCoteLiesseToDeuxMontagnes) {
        console.log('\n→ Updating to correct sections...');
        
        await doc.ref.update({
          affectedSections: COTE_DE_LIESSE_TO_DEUX_MONTAGNES_SECTIONS,
        });
        
        console.log('✓ Updated successfully!');
      } else {
        console.log('\n→ Skipping (not a Côte-de-Liesse to Deux-Montagnes maintenance)');
      }
      
      console.log('\n---\n');
    }

    console.log('Done!');
  } catch (error) {
    console.error('Error updating maintenances:', error);
  } finally {
    process.exit(0);
  }
}

updateMaintenances();
