import { initializeApp } from "firebase/app";
import { getMessaging, getToken } from "firebase/messaging";

// Unnati web app's Firebase configuration (project unnati-d7a38).
// Keep in step with public/firebase-messaging-sw.js, which can't import this file.
const env = import.meta.env;
const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || "AIzaSyB5o8K4XdVw-I5DT3YRWsNZ40EkPnHyKWQ",
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || "unnati-d7a38.firebaseapp.com",
  projectId: env.VITE_FIREBASE_PROJECT_ID || "unnati-d7a38",
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || "unnati-d7a38.firebasestorage.app",
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || "683067189579",
  appId: env.VITE_FIREBASE_APP_ID || "1:683067189579:web:1bf1f71eeb12d05969a0ce",
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || "G-G9SJLV1W0D",
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const messaging = getMessaging(app);

export { messaging, getToken };
