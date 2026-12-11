/*
 * Unnati push service worker (Firebase project unnati-d7a38).
 *
 * The customer app ("/"), seller app ("/seller"), delivery app ("/delivery") and admin panel
 * ("/admin") share this site, so one browser has one push subscription for all of them. Every push
 * the Unnati backend sends is data-only and says which app and which account it is for:
 *   { app: "unnati", audience: "Customer"|"Seller"|"Delivery"|"Admin", recipientId, title, body, link, ... }
 *
 * A push is shown only when:
 *   - it is from Unnati (data.app === "unnati"), and
 *   - that app's account is the one signed in on this browser (the pages tell this worker who is
 *     signed in; see syncPushSession in src/services/pushNotificationService.ts).
 * If that app is open and visible, the push is handed to the page (in-app toast) instead of a
 * system notification. Clicking a notification opens the right app at the right page.
 */

const SESSION_CACHE = 'unnati-push-session';
const SESSION_URL = '/__unnati_push_session__';

const APP_PREFIX = { Customer: '', Seller: '/seller', Delivery: '/delivery', Admin: '/admin' };
const APP_LABEL = { Customer: 'Unnati', Seller: 'Unnati Seller', Delivery: 'Unnati Delivery', Admin: 'Unnati Admin' };

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const readSession = async () => {
  try {
    const cache = await caches.open(SESSION_CACHE);
    const res = await cache.match(SESSION_URL);
    return res ? await res.json() : null;
  } catch (e) {
    return null;
  }
};

const writeSession = async (accounts) => {
  const cache = await caches.open(SESSION_CACHE);
  await cache.put(SESSION_URL, new Response(JSON.stringify({ accounts, at: Date.now() }), {
    headers: { 'Content-Type': 'application/json' },
  }));
};

// The pages report who is signed in to each app on this browser
self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'unnati-push-session' && msg.accounts && typeof msg.accounts === 'object') {
    event.waitUntil(writeSession(msg.accounts));
  }
});

const appOfPath = (pathname) => {
  if (/^\/seller(\/|$)/.test(pathname)) return 'Seller';
  if (/^\/delivery(\/|$)/.test(pathname)) return 'Delivery';
  if (/^\/admin(\/|$)/.test(pathname)) return 'Admin';
  return 'Customer';
};

const parsePush = (event) => {
  if (!event.data) return null;
  try {
    const payload = event.data.json();
    // FCM web push: { data: {...}, notification?: {...}, from, fcmMessageId }
    return payload && payload.data ? payload.data : null;
  } catch (e) {
    return null;
  }
};

self.addEventListener('push', (event) => {
  const data = parsePush(event);
  // Not an Unnati message (e.g. another project or app): never shown
  if (!data || data.app !== 'unnati' || !APP_PREFIX.hasOwnProperty(data.audience)) return;

  event.waitUntil((async () => {
    const session = await readSession();
    if (session && session.accounts) {
      const signedIn = session.accounts[data.audience];
      // That app is not signed in here, or a different account is: not for this browser
      if (!signedIn || (data.recipientId && String(signedIn) !== String(data.recipientId))) return;
    }

    // The app it is for is open and visible: let the page show it in-app
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.filter((c) => {
      try {
        return appOfPath(new URL(c.url).pathname) === data.audience && c.visibilityState === 'visible';
      } catch (e) {
        return false;
      }
    });
    if (open.length) {
      open.forEach((c) => c.postMessage({ type: 'unnati-push', data }));
      return;
    }

    const label = APP_LABEL[data.audience];
    return self.registration.showNotification(data.title || label, {
      body: data.body || '',
      icon: '/notification-icon.png',
      badge: '/notification-icon.png',
      tag: data.tag || `unnati-${data.audience.toLowerCase()}`,
      renotify: true,
      data: { link: data.link || APP_PREFIX[data.audience] || '/', audience: data.audience },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const info = event.notification.data || {};
  const target = new URL(info.link || '/', self.location.origin).href;
  const audience = info.audience || appOfPath(new URL(target).pathname);

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Reuse a tab of the same app, never a tab of another app
    const tab = windows.find((c) => {
      try {
        return appOfPath(new URL(c.url).pathname) === audience;
      } catch (e) {
        return false;
      }
    });
    if (tab) {
      await tab.focus();
      if ('navigate' in tab && tab.url !== target) {
        try {
          await tab.navigate(target);
        } catch (e) {
          tab.postMessage({ type: 'unnati-push-open', link: info.link });
        }
      }
      return;
    }
    await self.clients.openWindow(target);
  })());
});
