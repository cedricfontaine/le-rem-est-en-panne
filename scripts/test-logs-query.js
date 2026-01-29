/**
 * Script de test pour vérifier la structure des logs Cloud Run
 * 
 * Usage:
 * 1. Assure-toi d'avoir le fichier service-account-key.json dans le dossier racine
 * 2. Run: node scripts/test-logs-query.js
 */

const { Logging } = require('@google-cloud/logging');
const fs = require('fs');
const path = require('path');

// Load service account
const serviceAccountPath = path.join(__dirname, '..', 'service-account-key.json');
if (!fs.existsSync(serviceAccountPath)) {
  console.error('❌ Fichier service-account-key.json non trouvé!');
  process.exit(1);
}

const serviceAccount = require(serviceAccountPath);
const logging = new Logging({
  projectId: serviceAccount.project_id,
  credentials: serviceAccount,
});

async function testLogsQuery() {
  try {
    const serviceName = 'rem-app';
    const region = 'us-central1';
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const oneHourAgoStr = oneHourAgo.toISOString();

    // Simple filter - just get any GET requests
    const filter = `
      resource.type="cloud_run_revision"
      AND resource.labels.service_name="${serviceName}"
      AND resource.labels.location="${region}"
      AND httpRequest.requestMethod="GET"
      AND timestamp>="${oneHourAgoStr}"
    `.replace(/\s+/g, ' ').trim();

    console.log('🔍 Query filter:', filter);
    console.log('');

    const [entries] = await logging.getEntries({
      filter,
      pageSize: 10, // Just get a few for testing
      orderBy: 'timestamp desc',
    });

    console.log(`📊 Found ${entries.length} log entries\n`);

    if (entries.length === 0) {
      console.log('⚠️  No logs found. Possible reasons:');
      console.log('   - No traffic in the last hour');
      console.log('   - Service name or region incorrect');
      console.log('   - Logs not yet available (can take a few minutes)');
      console.log('   - IAM permissions issue');
      return;
    }

    // Show structure of first entry
    console.log('📝 Sample log entry structure:');
    console.log('================================');
    const firstEntry = entries[0];
    
    console.log('\n1. Entry metadata:');
    console.log('   - timestamp:', firstEntry.metadata.timestamp);
    console.log('   - severity:', firstEntry.metadata.severity);
    console.log('   - resource:', JSON.stringify(firstEntry.metadata.resource, null, 2));

    console.log('\n2. httpRequest (if exists):');
    if (firstEntry.metadata.httpRequest) {
      console.log('   - requestMethod:', firstEntry.metadata.httpRequest.requestMethod);
      console.log('   - requestUrl:', firstEntry.metadata.httpRequest.requestUrl);
      console.log('   - remoteIp:', firstEntry.metadata.httpRequest.remoteIp);
      console.log('   - status:', firstEntry.metadata.httpRequest.status);
    } else {
      console.log('   ⚠️  No httpRequest in metadata');
    }

    console.log('\n3. Data structure:');
    console.log('   - data type:', typeof firstEntry.data);
    if (firstEntry.data) {
      console.log('   - data keys:', Object.keys(firstEntry.data));
      if (firstEntry.data.httpRequest) {
        console.log('   - data.httpRequest:', JSON.stringify(firstEntry.data.httpRequest, null, 2));
      }
    }

    console.log('\n4. All IPs found in entries:');
    const ips = new Set();
    entries.forEach((entry, idx) => {
      const ip = entry.metadata?.httpRequest?.remoteIp || 
                 entry.data?.httpRequest?.remoteIp ||
                 entry.metadata?.httpRequest?.remoteIp;
      if (ip) {
        ips.add(ip);
        console.log(`   Entry ${idx + 1}: ${ip}`);
      } else {
        console.log(`   Entry ${idx + 1}: ⚠️  No IP found`);
      }
    });

    console.log(`\n✅ Unique IPs: ${ips.size}`);

  } catch (error) {
    console.error('❌ Error:', error.message);
    console.error('Stack:', error.stack);
  }
}

testLogsQuery();
