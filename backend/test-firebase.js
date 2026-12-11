const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '.env') });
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

console.log('Current System Time:', new Date().toISOString());
console.log('Current System Time (Locale):', new Date().toLocaleString());

const serviceAccount = readServiceAccount();
if (!serviceAccount) {
    console.error('❌ Firebase is not set in backend/.env (FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY)');
    process.exit(1);
}

// Apply the same fix as in the main app
if (serviceAccount.private_key) {
    serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
}

try {
    admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
    });
    console.log('✅ Firebase initialized');

    admin.app().options.credential.getAccessToken()
        .then(token => {
            console.log('✅ Success! Access token fetched.');
            process.exit(0);
        })
        .catch(err => {
            console.error('❌ Failed to fetch access token:', err);
            process.exit(1);
        });
} catch (error) {
    console.error('❌ Error initializing Firebase:', error);
    process.exit(1);
}
