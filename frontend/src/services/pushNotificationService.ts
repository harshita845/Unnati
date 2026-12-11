import { messaging, getToken } from '../firebase';
import axios from 'axios';
import { getApiBaseURL } from './api/config';

// Web Push certificate (public key) of the Unnati Firebase project (unnati-d7a38)
const VAPID_KEY =
  import.meta.env.VITE_FIREBASE_VAPID_KEY ||
  "BDl2i99W_y_ZsX81kjH_uyLPU3LPqKjtIDf3MT-R6CqIk-jCCbD-cBab1GVbPFbL5kZenNFIBO8mnH3PdT4yLgM";

// Unnati's push service worker. Its own scope (not "/"), so it never takes over the app's pages.
const SW_URL = '/firebase-messaging-sw.js';
const SW_SCOPE = '/firebase-cloud-messaging-push-scope';

export type PushAudience = 'Customer' | 'Seller' | 'Delivery' | 'Admin';

const MODULE_TOKEN_KEYS: Record<PushAudience, string> = {
  Customer: 'user_authToken',
  Seller: 'seller_authToken',
  Delivery: 'delivery_authToken',
  Admin: 'admin_authToken',
};

const jwtUserId = (token: string | null): string | null => {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    if (json.exp && json.exp * 1000 < Date.now()) return null;
    return json.userId ? String(json.userId) : null;
  } catch {
    return null;
  }
};

/** Which account is signed in to each app on this browser (from the saved logins). */
export const signedInAccounts = (): Partial<Record<PushAudience, string>> => {
  const accounts: Partial<Record<PushAudience, string>> = {};
  (Object.keys(MODULE_TOKEN_KEYS) as PushAudience[]).forEach((audience) => {
    const id = jwtUserId(localStorage.getItem(MODULE_TOKEN_KEYS[audience]));
    if (id) accounts[audience] = id;
  });
  return accounts;
};

/** The app the current page belongs to. */
export const currentAudience = (pathname = window.location.pathname): PushAudience => {
  if (/^\/seller(\/|$)/.test(pathname)) return 'Seller';
  if (/^\/delivery(\/|$)/.test(pathname)) return 'Delivery';
  if (/^\/admin(\/|$)/.test(pathname)) return 'Admin';
  return 'Customer';
};

const getPushRegistration = async (): Promise<ServiceWorkerRegistration | null> => {
  if (!('serviceWorker' in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration(SW_SCOPE);
  if (existing && existing.scope.endsWith(SW_SCOPE)) return existing;
  return navigator.serviceWorker.register(SW_URL, { scope: SW_SCOPE });
};

/**
 * Older builds registered the push worker for the whole site ("/"). Remove that one, so only the
 * Unnati push worker (own scope) receives pushes and nothing else intercepts the app.
 */
const removeOldSiteWideWorker = async () => {
  if (!('serviceWorker' in navigator)) return;
  const registrations = await navigator.serviceWorker.getRegistrations();
  for (const registration of registrations) {
    const worker = registration.active || registration.waiting || registration.installing;
    if (!worker?.scriptURL.includes('firebase-messaging-sw.js')) continue;
    if (registration.scope.endsWith(SW_SCOPE)) continue;
    const sub = await registration.pushManager.getSubscription().catch(() => null);
    await sub?.unsubscribe().catch(() => undefined);
    await registration.unregister().catch(() => undefined);
  }
};

/**
 * Tell the push worker who is signed in to each app here, so it shows a push only to the app and
 * account it is for. Call on load, after login and after logout.
 */
export const syncPushSession = async () => {
  try {
    if (!('serviceWorker' in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    if (!registration || !registration.scope.endsWith(SW_SCOPE)) return;
    const worker = registration.active || registration.waiting || registration.installing;
    worker?.postMessage({ type: 'unnati-push-session', accounts: signedInAccounts() });
  } catch (err) {
    console.warn('[FCM] Could not update the push session:', err);
  }
};

let currentFcmToken: string | null = null;

/** Logging out of an app: this browser stops getting that account's pushes. */
export const removePushTokenForLogout = async (authToken: string | null) => {
  await syncPushSession();
  if (!authToken) return;
  try {
    const API_URL = getApiBaseURL();
    await axios.post(
      `${API_URL}/notification/remove-token`,
      { token: currentFcmToken || undefined, platform: 'web' },
      { headers: { Authorization: `Bearer ${authToken}` } }
    );
  } catch (err: any) {
    console.warn('[FCM] Could not remove the push token on logout:', err?.response?.data?.message || err?.message);
  }
};

const vapidKeyBytes = (key: string): Uint8Array => {
  const base64 = (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
};

/**
 * A browser that allowed notifications under an earlier Firebase project still holds a push
 * subscription made with that project's key. The Firebase SDK reuses any existing subscription
 * as it is, so this project's messages would never reach that browser. Drop such a subscription
 * so getToken() makes a fresh one with the current key.
 */
const dropPushSubscriptionsFromOtherKeys = async () => {
  if (!('serviceWorker' in navigator)) return;
  const expected = vapidKeyBytes(VAPID_KEY);
  const registrations = await navigator.serviceWorker.getRegistrations();
  for (const registration of registrations) {
    const worker = registration.active || registration.waiting || registration.installing;
    if (!worker?.scriptURL.includes('firebase-messaging-sw.js')) continue;
    const subscription = await registration.pushManager.getSubscription();
    const key = subscription?.options?.applicationServerKey;
    if (!subscription || !key) continue;
    const current = new Uint8Array(key);
    const sameKey = current.length === expected.length && current.every((byte, i) => byte === expected[i]);
    if (!sameKey) {
      console.log('[FCM-DEBUG] ♻️ Removing a push subscription made with an old key:', registration.scope);
      await subscription.unsubscribe();
    }
  }
};

let isFcmDisabledInSession = typeof window !== 'undefined' && sessionStorage.getItem('fcm_disabled') === 'true';

export const requestNotificationPermission = async (userType: 'customer' | 'delivery' | 'seller' | 'admin', authToken?: string) => {
  if (isFcmDisabledInSession) {
    return null;
  }

  console.log(`[FCM-DEBUG] 🚀 STEP 1: requestNotificationPermission started for ${userType}`);

  if (!('Notification' in window)) {
    console.error('[FCM-DEBUG] ❌ Browser does not support notifications');
    return null;
  }

  try {
    console.log('[FCM-DEBUG] 🔔 STEP 2: Requesting browser permission...');
    const permission = await Notification.requestPermission();
    console.log(`[FCM-DEBUG] 📋 STEP 3: Permission status: ${permission}`);

    if (permission === 'granted') {
      console.log('[FCM-DEBUG] ✨ STEP 4: Permission GRANTED. Checking for Service Worker...');

      await removeOldSiteWideWorker().catch(() => undefined);
      const registration = await getPushRegistration();
      if (!registration) {
        console.warn('[FCM-DEBUG] Service workers are not supported in this browser');
        return null;
      }

      await dropPushSubscriptionsFromOtherKeys().catch((err) =>
        console.warn('[FCM-DEBUG] Could not check for old push subscriptions:', err)
      );

      console.log('[FCM-DEBUG] 🔑 STEP 6: Fetching token from Firebase...');
      const token = await getToken(messaging, { vapidKey: VAPID_KEY, serviceWorkerRegistration: registration });
      await navigator.serviceWorker.ready.catch(() => undefined);
      currentFcmToken = token || null;
      await syncPushSession();

      if (token) {
        console.log('[FCM-DEBUG] ✅ STEP 7: FCM Token generated successfully:', token);
        await saveTokenToBackend(token, userType, authToken);
        return token;
      } else {
        console.warn('[FCM-DEBUG] ⚠️ STEP 7: No FCM token received from Firebase. Check VAPID key or network.');
      }
    } else {
      console.warn('[FCM-DEBUG] ❌ STEP 3: Notification permission DENIED by user.');
    }
  } catch (error: any) {
    if (
      error?.code === 'installations/request-failed' ||
      error?.message?.includes('PERMISSION_DENIED') ||
      error?.message?.includes('403')
    ) {
      isFcmDisabledInSession = true;
      try {
        sessionStorage.setItem('fcm_disabled', 'true');
      } catch (e) {}
      console.warn(
        '[FCM-DEBUG] ⚠️ FCM Push Notifications restricted by Firebase project settings. Disabled FCM requests for this session.'
      );
    } else {
      console.error('[FCM-DEBUG] 🔥 Error in requestNotificationPermission:', error);
    }
    return null;
  }
};

const saveTokenToBackend = async (token: string, userType: string, authTokenOverride?: string) => {
  console.log(`[FCM-DEBUG] 📤 STEP 7: Preparing to save token to backend for ${userType}...`);
  try {
    const API_URL = getApiBaseURL();

    // Auth Token detection logic
    const authToken = authTokenOverride ||
                      localStorage.getItem('token') ||
                      localStorage.getItem('user_authToken') ||
                      localStorage.getItem('seller_authToken') ||
                      localStorage.getItem('delivery_authToken') ||
                      localStorage.getItem('admin_authToken');

    if (!authToken) {
      console.error('[FCM-DEBUG] ❌ STEP 8: FAILED - Auth token not found in override or localStorage. Backend will reject this.');
      return;
    }

    const payload = {
      token,
      platform: 'web',
      userType
    };

    console.log('[FCM-DEBUG] 📡 STEP 9: Sending POST request to:', `${API_URL}/notification/save-token`, 'with payload:', payload);
    const response = await axios.post(`${API_URL}/notification/save-token`, payload, {
      headers: {
        Authorization: `Bearer ${authToken}`
      }
    });

    if (response.data.success) {
      console.log('[FCM-DEBUG] 🎉 STEP 10: SUCCESS! FCM token is now in Database.');
    } else {
      console.error('[FCM-DEBUG] ❌ STEP 10: Backend returned success:false:', response.data.message);
    }
  } catch (error: any) {
    console.error('[FCM-DEBUG] ❌ STEP 10: API ERROR:', error.response?.data || error.message);
  }
};

export interface UnnatiPushData {
  app: 'unnati';
  audience: PushAudience;
  recipientId?: string;
  title: string;
  body: string;
  link?: string;
  type?: string;
  notificationId?: string;
  silentInApp?: '0' | '1';
}

/**
 * Pushes for the app open on this page (the push worker hands them over instead of showing a
 * system notification), and notification clicks that should open a page in this tab.
 */
export const onPushForThisApp = (
  onPush: (data: UnnatiPushData) => void,
  onOpenLink?: (link: string) => void
) => {
  if (!('serviceWorker' in navigator)) return () => undefined;
  const handler = (event: MessageEvent) => {
    const msg = event.data || {};
    if (msg.type === 'unnati-push' && msg.data?.app === 'unnati' && msg.data.audience === currentAudience()) {
      onPush(msg.data as UnnatiPushData);
    } else if (msg.type === 'unnati-push-open' && typeof msg.link === 'string' && onOpenLink) {
      onOpenLink(msg.link);
    }
  };
  navigator.serviceWorker.addEventListener('message', handler);
  return () => navigator.serviceWorker.removeEventListener('message', handler);
};
