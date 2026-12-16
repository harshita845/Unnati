import AppSettings from "../models/AppSettings";
import PaymentMethod from "../models/PaymentMethod";

/**
 * Credentials the admin can edit from the panel (SMS Gateway, Payment methods).
 *
 * Values saved in the admin panel win; anything left blank there falls back to the
 * server's .env. They are kept in memory so the hot paths (sending an OTP, creating a
 * Razorpay order, checking a signature) stay synchronous; the cache is refreshed on
 * startup, after every admin save, and once a minute.
 */

type Saved = {
  sms: { enabled: boolean; apiKey: string; senderId: string; dltTemplateId: string; username: string };
  razorpay: { keyId: string; keySecret: string };
};

const empty = (): Saved => ({
  sms: { enabled: false, apiKey: "", senderId: "", dltTemplateId: "", username: "" },
  razorpay: { keyId: "", keySecret: "" },
});

let saved: Saved = empty();
let timer: NodeJS.Timeout | null = null;

const s = (v: unknown) => String(v ?? "").trim();

export const RAZORPAY_FILTER = { $or: [{ provider: /razorpay/i }, { name: /razorpay/i }] };

export async function refreshRuntimeCredentials(): Promise<void> {
  try {
    const [settings, rzp]: any[] = await Promise.all([
      AppSettings.findOne().select("smsGateway").lean(),
      PaymentMethod.findOne(RAZORPAY_FILTER).select("+apiKey +secretKey isActive").lean(),
    ]);
    const g = settings?.smsGateway || {};
    saved = {
      sms: {
        enabled: !!g.enabled,
        apiKey: s(g.apiKey),
        senderId: s(g.senderId),
        dltTemplateId: s(g.dltTemplateId),
        username: s(g.username),
      },
      razorpay: rzp ? { keyId: s(rzp.apiKey), keySecret: s(rzp.secretKey) } : { keyId: "", keySecret: "" },
    };
  } catch (err: any) {
    // Keep the last good values; .env still covers anything missing.
    console.error("Could not refresh admin credentials:", err?.message || err);
  }
}

export function startRuntimeCredentialsRefresh(): void {
  void refreshRuntimeCredentials();
  if (!timer) {
    timer = setInterval(() => void refreshRuntimeCredentials(), 60_000);
    timer.unref?.();
  }
}

/** SMS India Hub credentials: the admin panel's values when the gateway is Active there, else .env. */
export function getSmsCredentials() {
  const db = saved.sms.enabled ? saved.sms : empty().sms;
  return {
    apiKey: db.apiKey || s(process.env.SMS_INDIA_HUB_API_KEY),
    senderId: db.senderId || s(process.env.SMS_INDIA_HUB_SENDER_ID),
    dltTemplateId: db.dltTemplateId || s(process.env.SMS_INDIA_HUB_DLT_TEMPLATE_ID),
    username: db.username || s(process.env.SMS_INDIA_HUB_USERNAME),
  };
}

/** Razorpay keys: the Payment methods page's values when both are filled in, else .env. */
export function getRazorpayCredentials() {
  const db = saved.razorpay;
  if (db.keyId && db.keySecret) return { keyId: db.keyId, keySecret: db.keySecret };
  return { keyId: s(process.env.RAZORPAY_KEY_ID), keySecret: s(process.env.RAZORPAY_KEY_SECRET) };
}

/** Show only the last 4 characters of a secret, e.g. "••••••••x9Qa". */
export function maskSecret(v: unknown): string {
  const str = s(v);
  if (!str) return "";
  return "•".repeat(8) + str.slice(-4);
}

/** True when the admin sent back the masked value unchanged (so the stored secret must be kept). */
export function isMasked(v: unknown): boolean {
  return s(v).includes("•");
}
