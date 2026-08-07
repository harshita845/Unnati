importScripts('https://www.gstatic.com/firebasejs/9.22.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/9.22.0/firebase-messaging-compat.js');

const firebaseConfig = {
  apiKey: "REMOVED-OLD-FIREBASE-VALUE",
  authDomain: "old-project-removed.firebaseapp.com",
  projectId: "old-project-removed",
  storageBucket: "old-project-removed.firebasestorage.app",
  messagingSenderId: "000000000000",
  appId: "REMOVED-OLD-FIREBASE-VALUE",
  measurementId: "REMOVED-OLD-FIREBASE-VALUE"
};

firebase.initializeApp(firebaseConfig);

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  console.log('[SW-DEBUG] 📬 REAL-TIME: Background message received:', payload);

  const notificationTitle = payload.notification?.title || 'New Notification';
  const notificationOptions = {
    body: payload.notification?.body || 'You have a new message',
    icon: '/notification-icon.png',
    tag: 'unnati-notification', // Must match App.tsx and Backend
    renotify: true, // Notify again if same tag exists
    data: payload.data
  };

  console.log('[SW-DEBUG] 🔔 Showing notification:', notificationTitle);
  return self.registration.showNotification(notificationTitle, notificationOptions);
});
