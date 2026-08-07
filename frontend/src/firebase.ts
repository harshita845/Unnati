import { initializeApp } from "firebase/app";
import { getMessaging, getToken, onMessage } from "firebase/messaging";

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "REMOVED-OLD-FIREBASE-VALUE",
  authDomain: "Ecommerceapp-57a53.firebaseapp.com",
  projectId: "Ecommerceapp-57a53",
  storageBucket: "Ecommerceapp-57a53.firebasestorage.app",
  messagingSenderId: "000000000000",
  appId: "REMOVED-OLD-FIREBASE-VALUE",
  measurementId: "REMOVED-OLD-FIREBASE-VALUE"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const messaging = getMessaging(app);
console.log('[FCM-DEBUG] Firebase Messaging Initialized');

export { messaging, getToken, onMessage };
