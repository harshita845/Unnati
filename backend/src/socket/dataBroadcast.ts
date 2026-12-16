import type { Schema } from "mongoose";
import type { getSocketIO } from "./socketService";
import { isInsideRead } from "./liveContext";
import { broadcastContentChange } from "./contentBroadcast";

/**
 * Live refresh for the things people work on (orders, returns, riders, payouts...), the companion of
 * contentBroadcast, which covers what the shop displays.
 *
 * The models announce their own changes, so a write from any app reaches every app and a new
 * controller cannot forget to. Only the topic name is sent ("orders"), never the record: each open
 * screen then reloads through its own API call, which returns only what that login may see.
 */
export type DataTopic =
  | "orders"
  | "returns"
  | "sellers"
  | "riders"
  | "customers"
  | "wallet"
  | "ledger"
  | "stock"
  | "subscriptions"
  | "catalog"
  | "staff"
  | "support"
  | "pages";

type Audience = "admin" | "seller" | "delivery";
type ContentType = Parameters<typeof broadcastContentChange>[0];

interface Options {
  to: Audience[];
  /** Path holding the customer this record belongs to ("_id" = the record is the customer) */
  customer?: string;
  /** Changes touching only these fields are not worth a refresh (GPS position, push tokens...) */
  ignore?: string[];
  /** Also refresh what shoppers see, when one of these fields changed */
  content?: { types: ContentType[]; fields: string[] };
}

const ALWAYS_IGNORED = ["updatedAt", "createdAt", "__v", "fcmToken", "fcmTokenMobile", "password"];
const WINDOW_MS = 300;
/** Hooks run before a transaction commits: announcing then would make screens reload the old data */
const IN_TRANSACTION_MS = 1500;
const MAX_OWNERS = 200;

const getIO = (): ReturnType<typeof getSocketIO> => {
  try {
    // Resolved on first use: socketService loads models (see contentBroadcast)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require("./socketService") as typeof import("./socketService")).getSocketIO();
  } catch {
    return null;
  }
};

const pending = new Map<DataTopic, { audience: Set<Audience>; timer: NodeJS.Timeout }>();

const announceToPanels = (topic: DataTopic, to: Audience[], delay: number) => {
  const waiting = pending.get(topic);
  if (waiting && delay <= WINDOW_MS) {
    to.forEach((a) => waiting.audience.add(a));
    return;
  }
  if (waiting) clearTimeout(waiting.timer);
  const audience = new Set<Audience>([...(waiting?.audience || []), ...to]);
  const timer = setTimeout(() => {
    pending.delete(topic);
    const rooms = [...audience].map((a) => `${a}-notifications`);
    getIO()?.to(rooms).emit("data-changed", { topics: [topic] });
  }, delay);
  timer.unref?.();
  pending.set(topic, { audience, timer });
};

const announceToCustomers = (model: any, ids: unknown[], path: string, topic: DataTopic, delay: number) => {
  if (!ids.length || ids.length > MAX_OWNERS) return;
  const timer = setTimeout(async () => {
    try {
      const io = getIO();
      if (!io) return;
      const owners =
        path === "_id" ? ids : (await model.find({ _id: { $in: ids } }).select(path).lean()).map((d: any) => d?.[path]);
      for (const owner of new Set(owners.filter(Boolean).map(String))) {
        io.to(`customer-${owner}`).emit("data-changed", { topics: [topic] });
      }
    } catch (error) {
      console.error(`Could not announce ${topic} to the customer:`, (error as Error).message);
    }
  }, delay);
  timer.unref?.();
};

/** Top-level fields an update touches: { $set: { "a.b": 1 }, c: 2 } -> ["a", "c"] */
const updatedFields = (update: any): string[] | null => {
  if (!update || Array.isArray(update)) return null; // pipeline update: assume anything changed
  const keys: string[] = [];
  for (const [key, value] of Object.entries(update)) {
    if (key === "$setOnInsert") continue;
    if (key.startsWith("$")) keys.push(...Object.keys((value as object) || {}));
    else keys.push(key);
  }
  return keys.map((k) => k.split(".")[0]);
};

const idsFrom = (filter: any): unknown[] => {
  const id = filter?._id;
  if (!id) return [];
  if (Array.isArray(id.$in)) return id.$in;
  return typeof id === "string" || id._bsontype ? [id] : [];
};

export const announceDataOn = (schema: Schema, topic: DataTopic, options: Options) => {
  const ignored = new Set([...ALWAYS_IGNORED, ...(options.ignore || [])]);

  // fields: null = unknown / everything
  const announce = (model: any, ids: unknown[], fields: string[] | null, session: any) => {
    try {
      if (isInsideRead()) return;
      if (fields && !fields.some((f) => !ignored.has(f))) return;
      const delay = session?.inTransaction?.() ? IN_TRANSACTION_MS : WINDOW_MS;
      if (options.to.length) announceToPanels(topic, options.to, delay);
      if (options.customer) announceToCustomers(model, ids, options.customer, topic, delay);
      const { content } = options;
      if (content && (!fields || fields.some((f) => content.fields.includes(f)))) {
        content.types.forEach((type) => broadcastContentChange(type, delay));
      }
    } catch (error) {
      // A failed announcement must never fail the write that triggered it
      console.error(`Could not announce ${topic} change:`, (error as Error).message);
    }
  };

  // What changed is only known before saving
  schema.pre("save", function () {
    this.$locals.liveFields = this.isNew ? null : this.modifiedPaths().map((p: string) => p.split(".")[0]);
  });
  schema.post("save", function (this: any) {
    const fields = this.$locals.liveFields as string[] | null;
    if (fields && fields.length === 0) return; // saved without changes
    announce(this.constructor, [this._id], fields, this.$session());
  });
  schema.post("insertMany", function (this: any, docs: any) {
    const ids = (Array.isArray(docs) ? docs : [docs]).map((d: any) => d?._id).filter(Boolean);
    announce(this, ids, null, null);
  });
  for (const hook of ["findOneAndUpdate", "findOneAndReplace", "updateOne", "updateMany", "replaceOne"]) {
    schema.post(hook as any, function (this: any, result: any) {
      if (result && result.matchedCount === 0 && !result.upsertedCount) return;
      // findOneAnd* found nothing to change (an upsert also returns null, but did save)
      if (!result && !this.getOptions()?.upsert) return;
      const ids = result?._id ? [result._id] : idsFrom(this.getFilter());
      const fields = hook.toLowerCase().includes("replace") ? null : updatedFields(this.getUpdate());
      announce(this.model, ids, fields, this.getOptions()?.session);
    });
  }
  for (const hook of ["findOneAndDelete", "deleteOne", "deleteMany"]) {
    schema.post(hook as any, function (this: any) {
      announce(this.model, [], null, this.getOptions?.()?.session);
    });
  }
};
