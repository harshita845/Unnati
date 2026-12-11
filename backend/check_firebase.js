const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const admin = require('firebase-admin');

// 1. Check System Time vs Google Server Time
function checkSystemTime() {
  return new Promise((resolve, reject) => {
    console.log('Checking system time synchronization...');
    const req = http.get('http://google.com', (res) => {
      const serverDate = new Date(res.headers.date);
      const localDate = new Date();
      const diff = Math.abs(localDate - serverDate);

      console.log(`Server Time (Google): ${serverDate.toISOString()}`);
      console.log(`Local System Time:    ${localDate.toISOString()}`);
      console.log(`Time Difference:      ${diff} ms (${(diff/1000/60).toFixed(2)} mins)`);

      if (diff > 300000) { // 5 minutes tolerance
        console.error('❌ CRITICAL: System time is out of sync by more than 5 minutes!');
        console.error('   This will cause JWT signature validation failures with Firebase/Google.');
        console.error('   PLEASE CORRECT YOUR SYSTEM CLOCK.');
        resolve(false);
      } else {
        console.log('✅ System time appears synchronized.');
        resolve(true);
      }
    });

    req.on('error', (e) => {
      console.warn('⚠️ Could not check time against google.com:', e.message);
      resolve(true); // Assume ok if we can't check
    });

    req.end();
  });
}

// Same source as the app (backend/.env): FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY,
// or FIREBASE_SERVICE_ACCOUNT (the JSON itself, or base64 of it)
function readServiceAccount() {
  const { FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY } = process.env;
  if (FIREBASE_PROJECT_ID && FIREBASE_CLIENT_EMAIL && FIREBASE_PRIVATE_KEY) {
    return { project_id: FIREBASE_PROJECT_ID, client_email: FIREBASE_CLIENT_EMAIL, private_key: FIREBASE_PRIVATE_KEY };
  }
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) return null;
  return JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8'));
}

// 2. verify Firebase Credential
async function checkFirebase() {
  try {
    const timeSyncOk = await checkSystemTime();

    console.log('\nChecking Firebase Configuration...');
    require('dotenv').config({ path: path.resolve(__dirname, '.env') });
    const json = readServiceAccount();
    if (!json) {
      console.error('❌ Firebase is not set in backend/.env (FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY)');
      process.exit(1);
    }
    console.log('✅ JSON Parse: SUCCESS');
    console.log('Project ID:', json.project_id);
    console.log('Client Email:', json.client_email);

    if (json.private_key) {
      // Fix potential newline issues
      const key = json.private_key.replace(/\\n/g, '\n');
      const start = key.trim().startsWith('-----BEGIN PRIVATE KEY-----');
      const end = key.trim().endsWith('-----END PRIVATE KEY-----');
      console.log('Private Key Format: ' + (start && end ? 'VALID PEM' : 'INVALID'));
      if (!start) console.error('❌ Start check failed');
      if (!end) console.error('❌ End check failed');

      if (!start || !end) {
          process.exit(1);
      }

      // Initialize App
      try {
        if (admin.apps.length === 0) {
          admin.initializeApp({
            credential: admin.credential.cert(json)
          });
        }

        console.log('✅ Firebase App Initialized');

        console.log('Attempting to fetch Access Token (verifies signature)...');
        const token = await admin.app().options.credential.getAccessToken();
        console.log('✅ Access Token fetch success! Credentials are valid.');
        console.log('   Token expires in:', token.expires_in, 'seconds');

      } catch (authError) {
        console.error('❌ credential validation failed:', authError.message);
        console.error('   Common causes:');
        console.error('   1. System time mismatch (See check above)');
        console.error('   2. Revoked Service Account Key');
        console.error('   3. Private Key mismatch with Client Email');
      }

    } else {
      console.error('❌ Private Key: MISSING in JSON');
    }

  } catch (e) {
    console.error('❌ Error:', e.message);
  }
}

checkFirebase();
