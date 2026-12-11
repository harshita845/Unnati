import type { messaging } from "firebase-admin";
import admin from "./firebaseAdmin";
import Customer from "../models/Customer";
import Seller from "../models/Seller";
import Delivery from "../models/Delivery";
import Admin from "../models/Admin";

/**
 * Push notifications (FCM, Unnati Firebase project) for the four apps.
 *
 * All four apps run on the same site (customer at "/", "/seller", "/delivery", "/admin"), so one
 * browser can be signed in to several of them and has one push token for all. Every push therefore
 * says which app and which account it is for (`audience`, `recipientId`) and carries `app: "unnati"`.
 * The browser's service worker (frontend/public/firebase-messaging-sw.js) shows a push only when
 * it is from Unnati and that account is signed in on that browser, and opens the right app.
 *
 * Web pushes are data-only, so the service worker (not the browser) decides what is shown.
 */

export type Audience = "Customer" | "Seller" | "Delivery" | "Admin";

export const AUDIENCES: Audience[] = ["Customer", "Seller", "Delivery", "Admin"];

const MODELS: Record<Audience, any> = { Customer, Seller, Delivery, Admin };

/** Where each app lives on the site */
const APP_PREFIX: Record<Audience, string> = { Customer: "", Seller: "/seller", Delivery: "/delivery", Admin: "/admin" };

/** A link that opens inside the app the notification is for (never inside another app). */
export const appLink = (audience: Audience, link?: string | null): string => {
  const prefix = APP_PREFIX[audience];
  let l = String(link || "").trim();
  if (!l) return prefix || "/";
  if (/^https?:\/\//i.test(l)) return l;
  if (!l.startsWith("/")) l = `/${l}`;
  if (!prefix) return /^\/(seller|delivery|admin)(\/|$)/.test(l) ? "/" : l;
  if (l === prefix || l.startsWith(`${prefix}/`)) return l;
  return l === "/" ? prefix : `${prefix}${l}`;
};

export interface PushMessage {
  title: string;
  body: string;
  link?: string;
  /** e.g. ORDER_STATUS, NEW_ORDER, NEW_ORDER_OFFER, RETURN_UPDATE */
  type?: string;
  notificationId?: string;
  /** The app already shows this itself when open (offer popup, store alert): no extra in-app toast */
  silentInApp?: boolean;
  imageUrl?: string;
}

type Transport = (message: messaging.MulticastMessage) => Promise<messaging.BatchResponse | null>;
let testTransport: Transport | null = null;

/** Tests capture pushes instead of calling Firebase. */
export const setPushTransport = (t: Transport | null) => {
  testTransport = t;
};

const send: Transport = async (message) => {
  if (testTransport) return testTransport(message);
  if (!admin.apps.length) return null; // Firebase not configured: pushes are off, the rest still works
  return admin.messaging().sendEachForMulticast(message);
};

// Tokens that can never receive again: uninstalled/expired, malformed, or made for another
// Firebase project (e.g. a browser still registered with a previous project's key)
const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/mismatched-credential",
]);

const pruneTokens = async (audience: Audience, tokens: string[]) => {
  if (!tokens.length) return;
  const Model = MODELS[audience];
  await Promise.all([
    Model.updateMany({ fcmToken: { $in: tokens } }, { $unset: { fcmToken: 1 } }),
    Model.updateMany({ fcmTokenMobile: { $in: tokens } }, { $unset: { fcmTokenMobile: 1 } }),
  ]).catch((err: any) => console.error("[PUSH] could not remove dead tokens:", err?.message));
};

const dataFor = (audience: Audience, recipientId: string | null, msg: PushMessage): Record<string, string> => ({
  app: "unnati",
  audience,
  recipientId: recipientId || "",
  title: String(msg.title || ""),
  body: String(msg.body || ""),
  link: appLink(audience, msg.link),
  type: String(msg.type || "Info"),
  notificationId: String(msg.notificationId || ""),
  silentInApp: msg.silentInApp ? "1" : "0",
  tag: `unnati-${audience.toLowerCase()}-${msg.notificationId || msg.type || "info"}`,
});

const sendBatch = async (
  audience: Audience,
  recipientId: string | null,
  tokens: { web: string[]; mobile: string[] },
  msg: PushMessage
) => {
  const data = dataFor(audience, recipientId, msg);
  const results = { sent: 0, failed: 0 };
  const dead: string[] = [];

  const run = async (list: string[], build: (t: string[]) => messaging.MulticastMessage) => {
    for (let i = 0; i < list.length; i += 500) {
      const chunk = list.slice(i, i + 500);
      const res = await send(build(chunk));
      if (!res) continue;
      results.sent += res.successCount;
      results.failed += res.failureCount;
      res.responses.forEach((r, idx) => {
        if (!r.success && r.error && DEAD_TOKEN_CODES.has(r.error.code)) dead.push(chunk[idx]);
        else if (!r.success) console.error(`[PUSH] ${audience} push failed:`, r.error?.code, r.error?.message);
      });
    }
  };

  // Browsers: data only, the Unnati service worker decides whether and where to show it
  await run(tokens.web, (chunk) => ({
    tokens: chunk,
    data,
    webpush: { headers: { Urgency: "high", TTL: "86400" } },
  }));
  // Phone apps: a normal notification the phone shows itself
  await run(tokens.mobile, (chunk) => ({
    tokens: chunk,
    data,
    notification: { title: data.title, body: data.body, ...(msg.imageUrl ? { imageUrl: msg.imageUrl } : {}) },
    android: { priority: "high", notification: { sound: "default", channelId: "default", tag: data.tag } },
    apns: { payload: { aps: { sound: "default" } } },
  }));

  if (dead.length) await pruneTokens(audience, dead);
  return results;
};

const tokensOf = (docs: any[]) => {
  const web = new Set<string>();
  const mobile = new Set<string>();
  for (const d of docs) {
    if (d.fcmToken) web.add(String(d.fcmToken));
    if (d.fcmTokenMobile) mobile.add(String(d.fcmTokenMobile));
  }
  return { web: [...web], mobile: [...mobile] };
};

/** Push to specific accounts of one app. Never throws. */
export const pushToUsers = async (audience: Audience, recipientIds: string[], msg: PushMessage) => {
  const totals = { sent: 0, failed: 0 };
  try {
    const ids = [...new Set(recipientIds.filter(Boolean).map(String))];
    if (!ids.length) return totals;
    const docs: any[] = await MODELS[audience]
      .find({ _id: { $in: ids } })
      .select("fcmToken fcmTokenMobile")
      .lean();
    for (const doc of docs) {
      const tokens = tokensOf([doc]);
      if (!tokens.web.length && !tokens.mobile.length) continue;
      const r = await sendBatch(audience, String(doc._id), tokens, msg);
      totals.sent += r.sent;
      totals.failed += r.failed;
    }
  } catch (err: any) {
    console.error(`[PUSH] pushToUsers(${audience}) failed:`, err?.message);
  }
  return totals;
};

/** Push to every account of one app that has a device registered. Never throws. */
export const pushToAudience = async (audience: Audience, msg: PushMessage) => {
  try {
    const docs: any[] = await MODELS[audience]
      .find({ $or: [{ fcmToken: { $exists: true, $nin: [null, ""] } }, { fcmTokenMobile: { $exists: true, $nin: [null, ""] } }] })
      .select("fcmToken fcmTokenMobile")
      .lean();
    return await sendBatch(audience, null, tokensOf(docs), msg);
  } catch (err: any) {
    console.error(`[PUSH] pushToAudience(${audience}) failed:`, err?.message);
    return { sent: 0, failed: 0 };
  }
};

/** Push straight to given device tokens (admin test tool). Never throws. */
export const pushToTokens = async (audience: Audience, tokens: string[], msg: PushMessage) => {
  try {
    const web = [...new Set(tokens.filter(Boolean).map(String))];
    return await sendBatch(audience, null, { web, mobile: [] }, msg);
  } catch (err: any) {
    console.error(`[PUSH] pushToTokens(${audience}) failed:`, err?.message);
    return { sent: 0, failed: 0 };
  }
};

/** "customer" / "Seller" / ... -> Audience (null when it isn't one of the four apps) */
export const toAudience = (value: unknown): Audience | null => {
  const v = String(value || "").toLowerCase();
  return v === "customer" ? "Customer" : v === "seller" ? "Seller" : v === "delivery" ? "Delivery" : v === "admin" ? "Admin" : null;
};
