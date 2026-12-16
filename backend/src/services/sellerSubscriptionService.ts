import mongoose from "mongoose";
import type { Server as SocketIOServer } from "socket.io";
import Category from "../models/Category";
import HeaderCategory from "../models/HeaderCategory";
import Product from "../models/Product";
import Seller from "../models/Seller";
import Notification from "../models/Notification";
import WalletTransaction from "../models/WalletTransaction";
import SubscriptionPlan from "../models/SubscriptionPlan";
import SellerSubscription, { ISellerSubscription } from "../models/SellerSubscription";
import SubscriptionSettings, { ISubscriptionSettings } from "../models/SubscriptionSettings";
import { ALL_SELLER_MODULE_KEYS, ESSENTIAL_SELLER_MODULE_KEYS } from "../constants/sellerModules";
import { createRazorpayOrder, isValidRazorpaySignature, getRazorpayKeyId } from "./paymentGatewayService";

const DAY_MS = 24 * 60 * 60 * 1000;

export class SubscriptionError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
  }
}

// Socket.IO instance for live seller notifications (set from server.ts)
let io: SocketIOServer | null = null;
export const setSubscriptionSocket = (server: SocketIOServer) => {
  io = server;
};

export const getSubscriptionSettings = () => SubscriptionSettings.getSettings();

const idStr = (value: unknown) => String((value as any)?._id || value || "");
const toId = (value: unknown) => new mongoose.Types.ObjectId(idStr(value));
const round2 = (n: number) => Math.round(n * 100) / 100;
const fmtDate = (d?: Date | null) => (d ? d.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" }) : "");

/** End date for a plan duration starting at `start` (calendar months/years). */
export const computeEndDate = (start: Date, value: number, unit: string): Date => {
  const end = new Date(start);
  if (unit === "year") end.setFullYear(end.getFullYear() + value);
  else if (unit === "month") end.setMonth(end.getMonth() + value);
  else end.setTime(end.getTime() + value * DAY_MS);
  return end;
};

/** Validate a custom start/end pair chosen by Super Admin. */
export const parseDateRange = (start: unknown, end: unknown) => {
  const startDate = new Date(String(start || ""));
  const endDate = new Date(String(end || ""));
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw new SubscriptionError(400, "Choose a valid start date and end date");
  }
  if (endDate <= startDate) throw new SubscriptionError(400, "End date must be after the start date");
  if (endDate <= new Date()) throw new SubscriptionError(400, "End date must be in the future");
  return { startDate, endDate };
};

const notifySeller = async (
  sellerId: unknown,
  title: string,
  message: string,
  type: "Info" | "Success" | "Warning" | "Payment" = "Info",
  priority: "Low" | "Medium" | "High" | "Urgent" = "Medium"
) => {
  try {
    await Notification.create({
      recipientType: "Seller",
      recipientId: toId(sellerId),
      title,
      message,
      type,
      priority,
      link: "/seller/subscriptions",
      actionLabel: "View subscription",
    });
    io?.to(`seller-${idStr(sellerId)}`).emit("seller-notification", {
      type: "SUBSCRIPTION",
      title,
      message,
      link: "/seller/subscriptions",
    });
  } catch (error) {
    console.error("Subscription notification failed:", error);
  }
};

// ----------------------------------------------------------------------------
// Category rules (Super Admin decides per MAIN category only — a subcategory
// always follows the main category it sits under, never its own setting)
// ----------------------------------------------------------------------------

/** Walk up `parentId` to the top-level (main) category. Subscriptions are only ever set there. */
const resolveMainCategoryId = async (categoryId: unknown): Promise<string | null> => {
  let id = idStr(categoryId);
  if (!id || !mongoose.isValidObjectId(id)) return null;
  for (let hops = 0; hops < 10; hops++) {
    const cat: any = await Category.findById(id).select("parentId").lean();
    if (!cat) return null;
    if (!cat.parentId) return id;
    id = idStr(cat.parentId);
  }
  return id; // defensive cap against a corrupted/cyclic parent chain
};

/** A main category plus every subcategory nested under it, for matching products against it. */
export const expandCategoryWithDescendants = async (mainCategoryIds: unknown[]): Promise<mongoose.Types.ObjectId[]> => {
  const roots = [...new Set(mainCategoryIds.map(idStr).filter((id) => mongoose.isValidObjectId(id)))];
  if (!roots.length) return [];
  const all: any[] = await Category.find({}).select("_id parentId").lean();
  const childrenOf = new Map<string, string[]>();
  for (const c of all) {
    if (!c.parentId) continue;
    const p = String(c.parentId);
    if (!childrenOf.has(p)) childrenOf.set(p, []);
    childrenOf.get(p)!.push(String(c._id));
  }
  const result = new Set<string>(roots);
  const queue = [...roots];
  while (queue.length) {
    const id = queue.shift()!;
    for (const child of childrenOf.get(id) || []) {
      if (!result.has(child)) {
        result.add(child);
        queue.push(child);
      }
    }
  }
  return [...result].map((id) => new mongoose.Types.ObjectId(id));
};

/** Main (top-level) categories filed under these header categories, e.g. everything in "Beauty". */
export const mainCategoriesUnderHeaders = async (headerIds: unknown[]): Promise<mongoose.Types.ObjectId[]> => {
  const ids = [...new Set((headerIds || []).map(idStr).filter((id) => mongoose.isValidObjectId(id)))];
  if (!ids.length) return [];
  const mains: any[] = await Category.find({ parentId: null, headerCategoryId: { $in: ids } }).select("_id").lean();
  return mains.map((c) => c._id);
};

/**
 * Every main category a plan or subscription covers: its whole header categories (looked up now,
 * so categories added to a header later are included) plus any individually picked main categories.
 * Subcategories always follow their main category.
 */
export const resolveCoveredCategoryIds = async (source: { categories?: unknown[]; headerCategories?: unknown[] }) => {
  const fromHeaders = await mainCategoriesUnderHeaders(source.headerCategories || []);
  const all = [...(source.categories || []).map(idStr), ...fromHeaders.map(idStr)].filter((id) => mongoose.isValidObjectId(id));
  return [...new Set(all)].map((id) => new mongoose.Types.ObjectId(id));
};

/** Plans as sent to sellers/admins: `categories` = everything covered, `headerCategories` = whole groups. */
export const withCoveredCategories = async (plans: any[], categoryFields: string) => {
  const covered = await Promise.all(plans.map((p) => resolveCoveredCategoryIds(p)));
  const allIds = [...new Set(covered.flat().map(idStr))];
  const cats: any[] = await Category.find({ _id: { $in: allIds } })
    .select(`${categoryFields} headerCategoryId`)
    .populate("headerCategoryId", "name")
    .lean();
  const catById = new Map(cats.map((c: any) => [idStr(c._id), c]));

  const explicitHeaderIds = plans.flatMap((p) => (p.headerCategories || []).map(idStr));
  const categoryHeaderIds = cats.map((c) => idStr(c.headerCategoryId?._id || c.headerCategoryId)).filter(Boolean);
  const allHeaderIds = [...new Set([...explicitHeaderIds, ...categoryHeaderIds])];

  const headers: any[] = allHeaderIds.length
    ? await HeaderCategory.find({ _id: { $in: allHeaderIds } }).select("name").lean()
    : [];
  const headerById = new Map(headers.map((h: any) => [idStr(h._id), h]));

  return plans.map((p, i) => {
    const coveredCats = covered[i].map((id) => catById.get(idStr(id))).filter(Boolean);
    const planHeaderIds = new Set<string>((p.headerCategories || []).map(idStr));
    for (const c of coveredCats) {
      const hid = idStr(c.headerCategoryId?._id || c.headerCategoryId);
      if (hid) planHeaderIds.add(hid);
    }

    const populatedHeaders = [...planHeaderIds]
      .map((hid) => headerById.get(hid))
      .filter(Boolean)
      .map((h: any) => ({ _id: idStr(h._id), name: h.name }));

    return {
      ...p,
      explicitCategories: (p.categories || []).map(idStr),
      headerCategories: populatedHeaders,
      categories: coveredCats,
    };
  });
};

// ----------------------------------------------------------------------------
// Plans decide which categories need a subscription
// ----------------------------------------------------------------------------

type PlanCoverage = { headerIds: Set<string>; mainIds: Set<string>; plansByHeader: Map<string, string[]> };
let coverageCache: { at: number; value: PlanCoverage } | null = null;
export const invalidatePlanCoverage = () => {
  coverageCache = null;
};

/**
 * What the active plans cover. A category group (header category) that any active plan covers,
 * as a whole or through one of its categories, needs a subscription — so creating a plan is enough
 * to make its categories "subscription required" everywhere (seller app, admin, customer app).
 */
export const getPlanCoverage = async (): Promise<PlanCoverage> => {
  if (coverageCache && Date.now() - coverageCache.at < 30 * 1000) return coverageCache.value;
  const plans: any[] = await SubscriptionPlan.find({ isActive: true }).select("name categories headerCategories").lean();
  const perPlan = await Promise.all(plans.map((p) => resolveCoveredCategoryIds(p)));
  const mainIds = new Set<string>(perPlan.flat().map(idStr));
  const mains: any[] = mainIds.size ? await Category.find({ _id: { $in: [...mainIds] } }).select("headerCategoryId").lean() : [];
  const headerOf = new Map(mains.map((c: any) => [idStr(c._id), c.headerCategoryId ? idStr(c.headerCategoryId) : ""]));
  const headerIds = new Set<string>();
  const plansByHeader = new Map<string, string[]>();
  plans.forEach((p, i) => {
    const hs = new Set<string>((p.headerCategories || []).map(idStr));
    perPlan[i].forEach((id) => {
      const h = headerOf.get(idStr(id));
      if (h) hs.add(h);
    });
    hs.forEach((h) => {
      headerIds.add(h);
      plansByHeader.set(h, [...(plansByHeader.get(h) || []), p.name]);
    });
  });
  const value = { headerIds, mainIds, plansByHeader };
  coverageCache = { at: Date.now(), value };
  return value;
};

/**
 * Whether the category needs a plan, its grace period and its bill type (category value or
 * global default). If the category belongs to a HeaderCategory (Main Category), the requirement
 * applies to the entire HeaderCategory including all of its categories and subcategories.
 */
export const getCategoryRules = async (categoryId: unknown, settings?: ISubscriptionSettings) => {
  const s = settings || (await getSubscriptionSettings());
  const defaults = {
    required: false,
    graceDays: s.graceDays,
    billType: (s.invoiceEnabled ? "gst" : "receipt") as "gst" | "receipt",
    mainCategoryId: null as string | null,
    headerCategoryId: null as string | null,
  };

  const catIdStr = idStr(categoryId);
  if (!catIdStr || !mongoose.isValidObjectId(catIdStr)) return defaults;

  // Check if categoryId is directly a HeaderCategory ID
  const headerDoc: any = await HeaderCategory.findById(catIdStr).select("_id name").lean();
  let headerCategoryId: string | null = null;
  let mainCategoryId: string | null = null;

  if (headerDoc) {
    headerCategoryId = catIdStr;
  } else {
    mainCategoryId = await resolveMainCategoryId(categoryId);
    if (!mainCategoryId) return defaults;
    const cat: any = await Category.findById(mainCategoryId)
      .select("subscriptionEnabled subscriptionGraceDays subscriptionBillType headerCategoryId")
      .lean();
    if (!cat) return defaults;
    headerCategoryId = cat.headerCategoryId ? idStr(cat.headerCategoryId) : null;
  }

  // If this category belongs to a HeaderCategory, subscription requirement applies to the WHOLE header category
  if (headerCategoryId) {
    const catsUnderHeader: any[] = await Category.find({ headerCategoryId })
      .select("subscriptionEnabled subscriptionGraceDays subscriptionBillType")
      .lean();
    const hasEnabled = catsUnderHeader.some((c) => c.subscriptionEnabled);
    const customGrace = catsUnderHeader.find((c) => typeof c.subscriptionGraceDays === "number")?.subscriptionGraceDays;
    const customBillType = catsUnderHeader.some((c) => c.subscriptionBillType === "gst")
      ? "gst"
      : catsUnderHeader.find((c) => c.subscriptionBillType)?.subscriptionBillType;

    const coverage = await getPlanCoverage();
    return {
      required: !!s.requirePlanForAllSellers || hasEnabled || coverage.headerIds.has(headerCategoryId),
      graceDays: typeof customGrace === "number" ? customGrace : s.graceDays,
      billType: (customBillType || (s.invoiceEnabled ? "gst" : "receipt")) as "gst" | "receipt",
      mainCategoryId,
      headerCategoryId,
    };
  }

  const category: any = await Category.findById(mainCategoryId)
    .select("subscriptionEnabled subscriptionGraceDays subscriptionBillType headerCategoryId")
    .lean();
  if (!category) return defaults;
  const coverage = await getPlanCoverage();
  return {
    required: !!s.requirePlanForAllSellers || !!category.subscriptionEnabled || coverage.mainIds.has(idStr(mainCategoryId)),
    graceDays: typeof category.subscriptionGraceDays === "number" ? category.subscriptionGraceDays : s.graceDays,
    billType: (category.subscriptionBillType || (s.invoiceEnabled ? "gst" : "receipt")) as "gst" | "receipt",
    mainCategoryId,
    headerCategoryId: null,
  };
};

/** A plan / subscription covering several categories bills with GST if any of them uses GST invoices. */
const billTypeFor = async (categoryIds: unknown[], settings: ISubscriptionSettings) => {
  for (const id of categoryIds) {
    if ((await getCategoryRules(id, settings)).billType === "gst") return "gst" as const;
  }
  return "receipt" as const;
};

// ----------------------------------------------------------------------------
// Access checks
// ----------------------------------------------------------------------------

/**
 * Does the seller currently have access to sell in this category?
 * Access = an active (or expired but still within this category's grace period) subscription that covers it.
 */
/** Unnati's own store (products added from the admin panel): run by Super Admin, never needs a plan */
const adminStoreCache = new Map<string, { at: number; value: boolean }>();
const isAdminStore = async (sellerId: unknown): Promise<boolean> => {
  const key = idStr(sellerId);
  const hit = adminStoreCache.get(key);
  if (hit && Date.now() - hit.at < 30 * 1000) return hit.value;
  const seller: any = mongoose.isValidObjectId(key) ? await Seller.findById(key).select("category").lean() : null;
  const value = seller?.category === "Admin";
  adminStoreCache.set(key, { at: Date.now(), value });
  return value;
};

export const getCategoryAccess = async (sellerId: unknown, categoryId: unknown) => {
  const rules = await getCategoryRules(categoryId);
  if (!rules.required) return { required: false, allowed: true as const, graceDays: rules.graceDays };
  // Same as the store-wide rule: the admin's own store doesn't need a plan for plan-only categories
  if (await isAdminStore(sellerId)) return { required: false, allowed: true as const, graceDays: rules.graceDays };

  const now = new Date();
  const matchCatIds: mongoose.Types.ObjectId[] = [];
  if (rules.mainCategoryId && mongoose.isValidObjectId(rules.mainCategoryId)) {
    matchCatIds.push(new mongoose.Types.ObjectId(rules.mainCategoryId));
  }
  if (rules.headerCategoryId) {
    const catsUnderHeader: any[] = await Category.find({ headerCategoryId: rules.headerCategoryId }).select("_id").lean();
    for (const c of catsUnderHeader) {
      matchCatIds.push(c._id);
    }
  }

  const subscription = await SellerSubscription.findOne({
    seller: toId(sellerId),
    status: { $in: ["Active", "Expired"] },
    startDate: { $lte: now },
    endDate: { $gt: new Date(now.getTime() - rules.graceDays * DAY_MS) },
    // Plans cover main categories, whole header categories, or any category under the header
    $or: [
      ...(matchCatIds.length ? [{ categories: { $in: matchCatIds } }] : []),
      ...(rules.headerCategoryId ? [{ headerCategories: toId(rules.headerCategoryId) }] : []),
    ],
  }).sort({ endDate: -1 });

  if (!subscription) return { required: true, allowed: false as const, graceDays: rules.graceDays };
  const inGrace = !!subscription.endDate && subscription.endDate <= now;
  return { required: true, allowed: true as const, subscription, inGrace, graceDays: rules.graceDays };
};

/**
 * Called before a seller adds a product to (or moves a product into) a category.
 * Throws when the category needs a plan the seller doesn't have, or the plan's product limit is reached.
 */
export const assertSellerCanListProduct = async (sellerId: unknown, categoryId: unknown, excludeProductId?: unknown) => {
  if ((await getSellerPlanAccess(sellerId)).locked) {
    throw new SubscriptionError(403, "Your store needs an active subscription plan before you can add products. Go to Subscriptions to activate one.");
  }
  const access = await getCategoryAccess(sellerId, categoryId);
  if (!access.required) return;
  if (!access.allowed) {
    // Name the category: "this category" alone sent a seller hunting through their plan when the
    // real problem was a different category than the one they meant (see the bulk import)
    let which = "This category";
    try {
      const cat: any = mongoose.isValidObjectId(String(categoryId))
        ? await Category.findById(String(categoryId)).select("name headerCategoryId").lean()
        : null;
      if (cat?.name) {
        const header: any = cat.headerCategoryId ? await HeaderCategory.findById(cat.headerCategoryId).select("name").lean() : null;
        which = `The category "${cat.name}"${header?.name ? ` (${header.name})` : ""}`;
      }
    } catch {
      /* the plain message below is still correct */
    }
    throw new SubscriptionError(403, `${which} needs an active subscription plan. Go to Subscriptions to buy or renew a plan that includes it.`);
  }
  const maxProducts = access.subscription?.planSnapshot?.limits?.maxProducts;
  if (maxProducts) {
    const matchIds = await expandCategoryWithDescendants(await resolveCoveredCategoryIds(access.subscription!));
    const count = await Product.countDocuments({
      seller: toId(sellerId),
      category: { $in: matchIds },
      ...(excludeProductId ? { _id: { $ne: toId(excludeProductId) } } : {}),
    });
    if (count >= maxProducts) {
      throw new SubscriptionError(
        403,
        `Your plan "${access.subscription!.planSnapshot.name}" allows up to ${maxProducts} products in these categories. Upgrade your plan to add more.`
      );
    }
  }
};

/** Commission % from the seller's active plan for this category, or null to use the seller's normal rate. */
export const getCommissionOverride = async (sellerId: unknown, categoryId: unknown): Promise<number | null> => {
  const access = await getCategoryAccess(sellerId, categoryId);
  const value = access.allowed && access.required ? access.subscription?.planSnapshot?.limits?.commissionPercent : null;
  return typeof value === "number" ? value : null;
};

/** Sellers with an active plan that includes "featured store". */
export const getFeaturedSellerIds = async (): Promise<string[]> => {
  const now = new Date();
  const ids = await SellerSubscription.distinct("seller", {
    status: "Active",
    startDate: { $lte: now },
    endDate: { $gt: now },
    "planSnapshot.limits.featuredStore": true,
  });
  return ids.map((id: any) => String(id));
};

// ----------------------------------------------------------------------------
// Store-wide rule: every seller needs an active plan (Super Admin switch)
// ----------------------------------------------------------------------------

const ESSENTIAL_MODULES: string[] = [...ESSENTIAL_SELLER_MODULE_KEYS];

export interface SellerPlanAccess {
  /** The store-wide rule is on (and this isn't the admin's own store) */
  required: boolean;
  /** An active plan or trial right now, or one still inside the grace period */
  hasPlan: boolean;
  inGrace: boolean;
  /** required && !hasPlan: store hidden from customers, panel limited to Dashboard + Subscriptions */
  locked: boolean;
  /** Seller-panel modules the seller may use — exactly what their plan(s) include */
  modules: string[];
  endDate: Date | null;
}

const accessCache = new Map<string, { at: number; value: SellerPlanAccess }>();
const ACCESS_CACHE_MS = 30 * 1000;
export const clearSellerPlanAccessCache = (sellerId?: unknown) =>
  sellerId === undefined ? accessCache.clear() : accessCache.delete(idStr(sellerId));

/**
 * What the seller's plan gives them. Access comes from the plan only (set when Super Admin
 * creates or edits it). With the store-wide rule on, no plan = Dashboard + Subscriptions only.
 */
export const getSellerPlanAccess = async (sellerId: unknown, opts: { fresh?: boolean } = {}): Promise<SellerPlanAccess> => {
  const key = idStr(sellerId);
  const cached = accessCache.get(key);
  if (!opts.fresh && cached && Date.now() - cached.at < ACCESS_CACHE_MS) return cached.value;

  const settings = await getSubscriptionSettings();
  const now = new Date();
  const graceDays = settings.graceDays || 0;
  const valid = mongoose.isValidObjectId(key);
  const [seller, subs]: [any, any[]] = valid
    ? await Promise.all([
        Seller.findById(key).select("category").lean(),
        SellerSubscription.find({
          seller: toId(key),
          status: { $in: ["Active", "Expired"] },
          startDate: { $lte: now },
          endDate: { $gt: new Date(now.getTime() - graceDays * DAY_MS) },
        })
          .select("planSnapshot endDate")
          .lean(),
      ])
    : [null, []];

  // The admin's own store is run by Super Admin and never needs a plan
  const required = !!settings.requirePlanForAllSellers && seller?.category !== "Admin";
  const hasPlan = subs.length > 0;
  const endDate = hasPlan ? new Date(Math.max(...subs.map((sub) => new Date(sub.endDate).getTime()))) : null;

  let modules: string[];
  if (!required) {
    // Rule off: plans don't restrict the panel
    modules = [...ALL_SELLER_MODULE_KEYS];
  } else if (hasPlan) {
    const allowed = new Set<string>(ESSENTIAL_MODULES);
    for (const sub of subs) {
      const planModules = sub.planSnapshot?.accessibleModules;
      // Plans saved before modules existed unlock everything
      (Array.isArray(planModules) && planModules.length ? planModules : ALL_SELLER_MODULE_KEYS).forEach((k: string) => allowed.add(k));
    }
    modules = ALL_SELLER_MODULE_KEYS.filter((k) => allowed.has(k));
  } else {
    modules = [...ESSENTIAL_MODULES];
  }

  const value: SellerPlanAccess = {
    required,
    hasPlan,
    inGrace: hasPlan && !!endDate && endDate <= now,
    locked: required && !hasPlan,
    modules,
    endDate,
  };
  accessCache.set(key, { at: Date.now(), value });
  return value;
};

/** Is a product hidden from customers? Store locked, or its category needs a plan the seller lacks. */
export const isProductHiddenForSeller = async (sellerId: unknown, categoryId: unknown) => {
  if ((await getSellerPlanAccess(sellerId)).locked) return true;
  return !(await getCategoryAccess(sellerId, categoryId)).allowed;
};

/** Recompute the seller's store lock flag. */
export const refreshSellerLock = async (sellerId: unknown) => {
  const access = await getSellerPlanAccess(sellerId, { fresh: true });
  const res = await Seller.updateOne({ _id: toId(sellerId), subscriptionLocked: { $ne: access.locked } }, { $set: { subscriptionLocked: access.locked } });
  return { access, changed: res.modifiedCount > 0 };
};

/** Recompute everything a seller's plans control: the store lock and every product's visibility. */
export const syncSellerVisibility = async (sellerId: unknown) => {
  const { access } = await refreshSellerLock(sellerId);
  const sid = toId(sellerId);
  if (access.locked) {
    await Product.updateMany({ seller: sid, subscriptionHidden: { $ne: true } }, { $set: { subscriptionHidden: true } });
    return access;
  }
  const categoryIds: any[] = await Product.distinct("category", { seller: sid });
  const hiddenCategories: any[] = [];
  for (const categoryId of categoryIds) {
    if (!(await getCategoryAccess(sid, categoryId)).allowed) hiddenCategories.push(categoryId);
  }
  await Product.updateMany({ seller: sid, category: { $in: hiddenCategories } }, { $set: { subscriptionHidden: true } });
  await Product.updateMany({ seller: sid, category: { $nin: hiddenCategories }, subscriptionHidden: true }, { $set: { subscriptionHidden: false } });
  return access;
};

// ----------------------------------------------------------------------------
// Visibility of seller products when access lapses / returns
// ----------------------------------------------------------------------------

/** Hide or show the seller's products in these (main) categories, and their subcategories, according to current access. */
export const syncSellerCategoryVisibility = async (sellerId: unknown, categoryIds: unknown[]) => {
  // A locked store stays hidden whatever its categories allow
  const { locked } = await getSellerPlanAccess(sellerId);
  for (const categoryId of categoryIds) {
    const access = await getCategoryAccess(sellerId, categoryId);
    const matchIds = await expandCategoryWithDescendants([categoryId]);
    await Product.updateMany(
      { seller: toId(sellerId), category: { $in: matchIds.length ? matchIds : [toId(categoryId)] } },
      { $set: { subscriptionHidden: locked || !access.allowed } }
    );
  }
};

const createTrial = async (
  sellerId: unknown,
  categoryIds: unknown[],
  startDate: Date,
  endDate: Date,
  activatedBy: { type: "Admin" | "System"; id?: unknown },
  /** Whole header categories: the trial covers everything under them, including categories added later */
  headerCategoryIds: unknown[] = []
) => {
  const days = Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / DAY_MS));
  return SellerSubscription.create({
    seller: toId(sellerId),
    plan: null,
    planSnapshot: {
      name: "Free Trial",
      price: 0,
      durationValue: days,
      durationUnit: "day",
      features: [],
      limits: { featuredStore: false },
      accessibleModules: ALL_SELLER_MODULE_KEYS,
    },
    categories: categoryIds.map(toId),
    headerCategories: headerCategoryIds.map(toId),
    isTrial: true,
    status: "Active",
    startDate,
    endDate,
    billType: "receipt",
    payment: { method: "Trial", baseAmount: 0, gstPercent: 0, gstAmount: 0, totalAmount: 0, paidAt: new Date() },
    activatedBy: { type: activatedBy.type, id: activatedBy.id ? toId(activatedBy.id) : undefined },
  });
};

/**
 * Category "subscription required" switched on or off.
 * On, Super Admin chooses what existing sellers get:
 *   - trial: { startDate, endDate } -> free trial for those dates
 *   - trial: null                   -> no trial: they must buy a plan now (products hidden until they do)
 *   - (not given)                   -> free trial of the default trial days from today
 * Off: all products in the category become visible again.
 */
export const onCategorySubscriptionChanged = async (
  categoryId: unknown,
  enabled: boolean,
  options?: { trial?: { startDate: Date; endDate: Date } | null; adminId?: unknown }
) => {
  const catId = toId(categoryId);
  const matchIds = await expandCategoryWithDescendants([catId]);
  if (!enabled) {
    const lockedSellers = await Seller.distinct("_id", { subscriptionLocked: true });
    await Product.updateMany(
      { category: { $in: matchIds }, subscriptionHidden: true, seller: { $nin: lockedSellers } },
      { $set: { subscriptionHidden: false } }
    );
    return { trialsGranted: 0, sellersAffected: 0 };
  }

  const settings = await getSubscriptionSettings();
  let trial: { startDate: Date; endDate: Date } | null = null;
  if (options?.trial) trial = options.trial;
  else if (options?.trial === undefined && settings.trialDays > 0) {
    const now = new Date();
    trial = { startDate: now, endDate: computeEndDate(now, settings.trialDays, "day") };
  }

  const sellerIds: any[] = await Product.distinct("seller", { category: { $in: matchIds } });
  const category: any = await Category.findById(catId).select("name").lean();
  let trialsGranted = 0;

  for (const sellerId of sellerIds) {
    const access = await getCategoryAccess(sellerId, catId);
    if (!access.allowed && trial) {
      await createTrial(sellerId, [catId], trial.startDate, trial.endDate, { type: options?.adminId ? "Admin" : "System", id: options?.adminId });
      trialsGranted++;
      await notifySeller(
        sellerId,
        "Free trial started",
        `"${category?.name}" now needs a subscription. You have a free trial from ${fmtDate(trial.startDate)} to ${fmtDate(trial.endDate)}. Buy a plan before it ends to keep selling there.`,
        "Info",
        "High"
      );
    } else if (!access.allowed) {
      await notifySeller(
        sellerId,
        "Subscription required",
        `"${category?.name}" now needs a subscription plan. Your products there are hidden from customers until you buy one.`,
        "Warning",
        "Urgent"
      );
    }
    await syncSellerCategoryVisibility(sellerId, [catId]);
  }
  return { trialsGranted, sellersAffected: sellerIds.length };
};

export interface HeaderSubscriptionRule {
  subscriptionEnabled: boolean;
  /** Days products stay visible after a plan expires; null = store default */
  subscriptionGraceDays: number | null;
  /** Bill for subscription payments; null = store default */
  subscriptionBillType: "gst" | "receipt" | null;
}

/**
 * A header category's subscription rule (e.g. "Winter"). It is stored on every main category under
 * the header (they always share it), so all access checks keep reading the main category.
 */
export const getHeaderSubscriptionRule = async (headerId: unknown): Promise<HeaderSubscriptionRule & { categoryCount: number }> => {
  const mains: any[] = mongoose.isValidObjectId(idStr(headerId))
    ? await Category.find({ headerCategoryId: toId(headerId), parentId: null })
        .select("subscriptionEnabled subscriptionGraceDays subscriptionBillType")
        .lean()
    : [];
  return {
    subscriptionEnabled: mains.some((c) => c.subscriptionEnabled),
    subscriptionGraceDays: mains.find((c) => typeof c.subscriptionGraceDays === "number")?.subscriptionGraceDays ?? null,
    subscriptionBillType: mains.find((c) => c.subscriptionBillType)?.subscriptionBillType ?? null,
    categoryCount: mains.length,
  };
};

/**
 * Super Admin set the subscription rule on a whole header category: it applies to every category
 * and subcategory under it. Switched on, each seller selling there without a plan gets ONE free
 * trial for the whole group (or must buy a plan) and one notification. Switched off, or the grace
 * period changed: product visibility is re-checked with the real rules (a plan covering the
 * group still counts).
 */
export const setHeaderSubscriptionRule = async (
  headerId: unknown,
  rule: HeaderSubscriptionRule,
  options?: { trial?: { startDate: Date; endDate: Date } | null; adminId?: unknown }
) => {
  if (!mongoose.isValidObjectId(idStr(headerId))) throw new SubscriptionError(404, "Category not found");
  const header: any = await HeaderCategory.findById(idStr(headerId)).select("name").lean();
  if (!header) throw new SubscriptionError(404, "Category not found");

  const before = await getHeaderSubscriptionRule(header._id);
  const mainIds = (await mainCategoriesUnderHeaders([header._id])).map((id) => toId(id));
  if (!mainIds.length) throw new SubscriptionError(400, `"${header.name}" has no categories yet. Add a category to it first.`);

  // Subcategories never carry a rule of their own: they follow their main category
  await Category.updateMany(
    { _id: { $in: mainIds } },
    {
      $set: {
        subscriptionEnabled: rule.subscriptionEnabled,
        subscriptionGraceDays: rule.subscriptionGraceDays,
        subscriptionBillType: rule.subscriptionBillType,
        allowedPlans: [],
      },
    }
  );

  const enabledChanged = before.subscriptionEnabled !== rule.subscriptionEnabled;
  const graceChanged = before.subscriptionGraceDays !== rule.subscriptionGraceDays;
  if (!enabledChanged && !graceChanged) return { trialsGranted: 0, sellersAffected: 0 };

  const matchIds = await expandCategoryWithDescendants(mainIds);
  const sellerIds: any[] = await Product.distinct("seller", { category: { $in: matchIds } });

  if (!(enabledChanged && rule.subscriptionEnabled)) {
    // Off, or only the grace period changed: show / hide products by the current rules
    for (const sellerId of sellerIds) await syncSellerCategoryVisibility(sellerId, mainIds);
    return { trialsGranted: 0, sellersAffected: enabledChanged ? 0 : sellerIds.length };
  }

  const settings = await getSubscriptionSettings();
  let trial: { startDate: Date; endDate: Date } | null = null;
  if (options?.trial) trial = options.trial;
  else if (options?.trial === undefined && settings.trialDays > 0) {
    const now = new Date();
    trial = { startDate: now, endDate: computeEndDate(now, settings.trialDays, "day") };
  }

  let trialsGranted = 0;
  for (const sellerId of sellerIds) {
    // Access is per header group, so checking one of its categories checks the whole group
    const access = await getCategoryAccess(sellerId, mainIds[0]);
    if (!access.allowed && trial) {
      await createTrial(sellerId, mainIds, trial.startDate, trial.endDate, { type: options?.adminId ? "Admin" : "System", id: options?.adminId }, [header._id]);
      trialsGranted++;
      await notifySeller(
        sellerId,
        "Free trial started",
        `"${header.name}" now needs a subscription. You have a free trial from ${fmtDate(trial.startDate)} to ${fmtDate(trial.endDate)}. Buy a plan before it ends to keep selling there.`,
        "Info",
        "High"
      );
    } else if (!access.allowed) {
      await notifySeller(
        sellerId,
        "Subscription required",
        `"${header.name}" now needs a subscription plan. Your products there are hidden from customers until you buy one.`,
        "Warning",
        "Urgent"
      );
    }
    await syncSellerCategoryVisibility(sellerId, mainIds);
  }
  return { trialsGranted, sellersAffected: sellerIds.length };
};

/**
 * Apply plan changes to existing sellers. Categories that newly need a plan because a plan now
 * covers them are treated exactly like a category whose "Subscription required" switch was turned
 * on: sellers already selling there get the free trial from Subscription Settings (if any) and a
 * notification, otherwise their products there are hidden until they buy a plan. Categories no
 * plan covers any more show the products again. Runs after a plan is saved / deleted and on the
 * subscription job, so the first run after this change brings current data in line.
 */
export const reconcilePlanCoverage = async (adminId?: unknown) => {
  invalidatePlanCoverage();
  const settings = await getSubscriptionSettings();
  const coverage = await getPlanCoverage();
  const required = new Set<string>([
    ...(await mainCategoriesUnderHeaders([...coverage.headerIds])).map(idStr),
    ...coverage.mainIds,
  ]);
  // Categories that already need a plan through their own switch (or their group's) are handled by that switch
  const switched: any[] = await Category.find({ subscriptionEnabled: true }).select("_id headerCategoryId").lean();
  const switchedHeaders = switched.map((c) => (c.headerCategoryId ? idStr(c.headerCategoryId) : "")).filter(Boolean);
  const alreadyRequired = new Set<string>([...switched.map((c) => idStr(c._id)), ...(await mainCategoriesUnderHeaders(switchedHeaders)).map(idStr)]);

  const before = new Set<string>((settings.planRequiredCategoryIds || []).map(idStr));
  const added = [...required].filter((id) => !before.has(id) && !alreadyRequired.has(id));
  const removed = [...before].filter((id) => !required.has(id) && !alreadyRequired.has(id));
  let trialsGranted = 0;
  if (!settings.requirePlanForAllSellers) {
    for (const id of added) trialsGranted += (await onCategorySubscriptionChanged(id, true, { adminId })).trialsGranted;
    for (const id of removed) await onCategorySubscriptionChanged(id, false);
  }
  await SubscriptionSettings.updateOne({ _id: settings._id }, { $set: { planRequiredCategoryIds: [...required].map(toId) } });
  return { nowRequired: added.length, noLongerRequired: removed.length, trialsGranted };
};

/**
 * Run the expiry / reminder job if it hasn't run for a while (the hosting has no always-on timer,
 * so it also runs when subscription screens open and on the daily schedule). One run at a time.
 */
export const ensureSubscriptionJobFresh = async (maxAgeMs = 15 * 60 * 1000) => {
  const settings = await getSubscriptionSettings();
  const claimed = await SubscriptionSettings.findOneAndUpdate(
    { _id: settings._id, $or: [{ lastJobRunAt: null }, { lastJobRunAt: { $exists: false } }, { lastJobRunAt: { $lt: new Date(Date.now() - maxAgeMs) } }] },
    { $set: { lastJobRunAt: new Date() } }
  );
  if (!claimed) return null;
  try {
    return await runSubscriptionJob();
  } catch (error) {
    console.error("Subscription job failed:", error);
    return null;
  }
};

/** Status to show for one subscription, worked out from its dates (not only the stored status). */
export const subscriptionDisplayStatus = (
  sub: { status: string; startDate?: Date | string | null; endDate?: Date | string | null; isTrial?: boolean },
  settings: { graceDays?: number; reminderDays?: number[] },
  now = new Date()
): { key: "PendingPayment" | "Cancelled" | "Upcoming" | "Active" | "ExpiringSoon" | "Grace" | "Expired"; label: string; daysLeft: number | null } => {
  const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  if (sub.status === "PendingPayment") return { key: "PendingPayment", label: "Payment pending", daysLeft: null };
  if (sub.status === "Cancelled") return { key: "Cancelled", label: "Cancelled", daysLeft: null };
  const start = sub.startDate ? new Date(sub.startDate) : null;
  const end = sub.endDate ? new Date(sub.endDate) : null;
  const trial = sub.isTrial ? "Free trial · " : "";
  if (start && start > now) {
    const d = Math.ceil((start.getTime() - now.getTime()) / DAY_MS);
    return { key: "Upcoming", label: `Starts in ${days(d)}`, daysLeft: d };
  }
  if (end && end > now) {
    const d = Math.ceil((end.getTime() - now.getTime()) / DAY_MS);
    const soon = d <= Math.max(0, ...(settings.reminderDays?.length ? settings.reminderDays : [7]));
    return soon
      ? { key: "ExpiringSoon", label: `${trial}Expires in ${days(d)}`, daysLeft: d }
      : { key: "Active", label: `${trial}Active · ${days(d)} left`, daysLeft: d };
  }
  if (end) {
    const graceEnd = end.getTime() + (settings.graceDays || 0) * DAY_MS;
    if (graceEnd > now.getTime()) {
      const d = Math.ceil((graceEnd - now.getTime()) / DAY_MS);
      return { key: "Grace", label: `Expired · renew within ${days(d)}`, daysLeft: d };
    }
    return { key: "Expired", label: "Expired", daysLeft: 0 };
  }
  return { key: sub.status === "Expired" ? "Expired" : "Active", label: sub.status, daysLeft: null };
};

/** Super Admin gives a seller a free trial for chosen categories and dates. */
/**
 * Free trial chosen by header category (Winter, Wedding…): it covers every category and subcategory
 * under each header. `categoryIds` (main categories) is still accepted from older clients.
 */
export const adminGrantTrial = async (
  adminId: unknown,
  sellerId: unknown,
  categoryIds: unknown[],
  start: unknown,
  end: unknown,
  headerCategoryIds: unknown[] = []
) => {
  if (!mongoose.isValidObjectId(idStr(sellerId)) || !(await Seller.exists({ _id: idStr(sellerId) }))) {
    throw new SubscriptionError(404, "Seller not found");
  }
  const validIds = (list: unknown) => [...new Set((Array.isArray(list) ? list : []).map(idStr).filter((c) => mongoose.isValidObjectId(c)))];
  const headerIds = validIds(headerCategoryIds);
  const mainIds = validIds(categoryIds);
  if (!headerIds.length && !mainIds.length) throw new SubscriptionError(400, "Select at least one category");
  if (headerIds.length && (await HeaderCategory.countDocuments({ _id: { $in: headerIds } })) !== headerIds.length) {
    throw new SubscriptionError(400, "One of the selected categories no longer exists");
  }
  // Main categories only — never a subcategory on its own (a subcategory always follows its main category)
  if (mainIds.length && (await Category.countDocuments({ _id: { $in: mainIds }, parentId: null })) !== mainIds.length) {
    throw new SubscriptionError(400, "A trial can only be granted for whole categories, not subcategories");
  }
  // Store the header's current main categories too, so every check that looks at categories sees them
  const underHeaders = headerIds.length ? await mainCategoriesUnderHeaders(headerIds) : [];
  const allMainIds = [...new Set([...mainIds, ...underHeaders.map(idStr)])];
  const { startDate, endDate } = parseDateRange(start, end);
  const trial = await createTrial(sellerId, allMainIds, startDate, endDate, { type: "Admin", id: adminId }, headerIds);
  await syncSellerVisibility(sellerId);
  await notifySeller(sellerId, "Free trial granted", `You have a free trial from ${fmtDate(startDate)} to ${fmtDate(endDate)}.`, "Success");
  return trial;
};

/**
 * Super Admin switched "every seller needs a plan" on or off.
 * On, existing sellers without a plan get either:
 *   - trial: { startDate, endDate } -> a free trial for those dates (covers every subscription category too)
 *   - trial: null                   -> nothing: their store is hidden until they buy a plan
 * Off: every store is unlocked again (category rules still apply).
 */
export const onStoreWidePlanRuleChanged = async (
  enabled: boolean,
  options: { trial?: { startDate: Date; endDate: Date } | null; adminId?: unknown } = {}
) => {
  clearSellerPlanAccessCache();
  const sellers: any[] = await Seller.find({}).select("_id category").lean();
  let trialsGranted = 0;
  let mustBuy = 0;

  if (enabled) {
    const subscriptionCategories = (await Category.find({ subscriptionEnabled: true, parentId: null }).select("_id").lean()).map((c: any) => c._id);
    for (const seller of sellers) {
      if (seller.category === "Admin") continue;
      const access = await getSellerPlanAccess(seller._id, { fresh: true });
      if (access.hasPlan) continue;
      if (options.trial) {
        await createTrial(seller._id, subscriptionCategories, options.trial.startDate, options.trial.endDate, {
          type: options.adminId ? "Admin" : "System",
          id: options.adminId,
        });
        trialsGranted++;
        await notifySeller(
          seller._id,
          "Free trial started",
          `Every store now needs a subscription plan. You have a free trial from ${fmtDate(options.trial.startDate)} to ${fmtDate(options.trial.endDate)}. Choose a plan before it ends to keep your store live.`,
          "Info",
          "High"
        );
      } else {
        mustBuy++;
        await notifySeller(
          seller._id,
          "Subscription required",
          "Every store now needs a subscription plan. Your store is hidden from customers until you buy one.",
          "Warning",
          "Urgent"
        );
      }
    }
  }

  clearSellerPlanAccessCache();
  for (const seller of sellers) await syncSellerVisibility(seller._id);
  return { trialsGranted, mustBuy, sellers: sellers.length };
};

/** Active plans as shown to someone signing up as a seller (before they have an account). */
export const getPublicPlans = async () => {
  const settings = await getSubscriptionSettings();
  const rawPlans: any[] = await SubscriptionPlan.find({ isActive: true }).sort({ sortOrder: 1, price: 1 }).lean();
  const plans = await withCoveredCategories(rawPlans, "name");
  const result = [];
  for (const plan of plans) {
    const billType = await billTypeFor(plan.categories, settings);
    const gstPercent = billType === "gst" ? settings.gstPercent || 0 : 0;
    result.push({
      _id: plan._id,
      name: plan.name,
      description: plan.description,
      price: plan.price,
      gstPercent,
      totalPrice: round2(plan.price * (1 + gstPercent / 100)),
      durationValue: plan.durationValue,
      durationUnit: plan.durationUnit,
      features: plan.features || [],
      limits: plan.limits,
      accessibleModules: Array.isArray(plan.accessibleModules) && plan.accessibleModules.length ? plan.accessibleModules : ALL_SELLER_MODULE_KEYS,
      categories: (plan.categories || []).map((c: any) => ({ _id: c._id, name: c.name, headerCategory: c.headerCategoryId?.name || null })),
      headerCategories: plan.headerCategories.map((h: any) => ({ _id: h._id, name: h.name })),
    });
  }
  return { required: !!settings.requirePlanForAllSellers, plans: result };
};

// ----------------------------------------------------------------------------
// Buying / activating
// ----------------------------------------------------------------------------

const buildPendingSubscription = async (sellerId: unknown, planId: unknown) => {
  if (!mongoose.isValidObjectId(idStr(planId))) throw new SubscriptionError(400, "Invalid plan");
  const plan = await SubscriptionPlan.findOne({ _id: idStr(planId), isActive: true });
  if (!plan) throw new SubscriptionError(404, "This plan is not available");
  if (!mongoose.isValidObjectId(idStr(sellerId))) throw new SubscriptionError(404, "Seller not found");
  const seller = await Seller.findById(idStr(sellerId)).select("_id");
  if (!seller) throw new SubscriptionError(404, "Seller not found");

  const settings = await getSubscriptionSettings();
  const coveredCategories = await resolveCoveredCategoryIds(plan);
  if (!coveredCategories.length) throw new SubscriptionError(400, "This plan has no categories yet. Contact support.");
  const billType = await billTypeFor(coveredCategories, settings);
  const baseAmount = round2(plan.price);
  // GST is charged only when the categories bill with a GST invoice
  const gstPercent = billType === "gst" ? settings.gstPercent || 0 : 0;
  const gstAmount = round2((baseAmount * gstPercent) / 100);

  return {
    plan,
    settings,
    doc: new SellerSubscription({
      seller: seller._id,
      plan: plan._id,
      planSnapshot: {
        name: plan.name,
        price: plan.price,
        durationValue: plan.durationValue,
        durationUnit: plan.durationUnit,
        features: plan.features,
        limits: {
          maxProducts: plan.limits?.maxProducts ?? null,
          commissionPercent: plan.limits?.commissionPercent ?? null,
          featuredStore: !!plan.limits?.featuredStore,
        },
        accessibleModules: plan.accessibleModules || ALL_SELLER_MODULE_KEYS,
      },
      categories: coveredCategories,
      headerCategories: plan.headerCategories || [],
      status: "PendingPayment",
      billType,
      payment: { baseAmount, gstPercent, gstAmount, totalAmount: round2(baseAmount + gstAmount) },
    }),
  };
};

/**
 * Mark a pending subscription as paid and start it. A renewal bought before the current period
 * ends starts when that period ends, so no paid days are lost. Super Admin can set custom dates.
 */
const activateSubscription = async (
  subscription: ISellerSubscription,
  payment: { method: "Online" | "Manual" | "Wallet"; paymentId?: string; reference?: string },
  activatedBy: { type: "Seller" | "Admin"; id?: unknown },
  customDates?: { startDate: Date; endDate: Date }
) => {
  const settings = await getSubscriptionSettings();
  const now = new Date();
  const latest = await SellerSubscription.findOne({
    seller: subscription.seller,
    status: { $in: ["Active", "Expired"] },
    $or: [{ categories: { $all: subscription.categories } }, ...(subscription.plan ? [{ plan: subscription.plan }] : [])],
    endDate: { $gt: now },
    _id: { $ne: subscription._id },
  }).sort({ endDate: -1 });

  const start = customDates?.startDate || (latest?.endDate && latest.endDate > now ? latest.endDate : now);
  const end = customDates?.endDate || computeEndDate(start, subscription.planSnapshot.durationValue, subscription.planSnapshot.durationUnit);

  let invoiceNumber: string | undefined;
  if (subscription.payment.totalAmount > 0) {
    const counter = await SubscriptionSettings.findOneAndUpdate({ _id: settings._id }, { $inc: { invoiceCounter: 1 } }, { new: true });
    invoiceNumber = `${settings.invoicePrefix || "SUB"}-${now.getFullYear()}-${String(counter!.invoiceCounter).padStart(5, "0")}`;
  }

  const updated = await SellerSubscription.findOneAndUpdate(
    { _id: subscription._id, status: "PendingPayment" },
    {
      $set: {
        status: "Active",
        startDate: start,
        endDate: end,
        renewedFrom: latest?._id || null,
        "payment.method": payment.method,
        "payment.paymentId": payment.paymentId,
        "payment.reference": payment.reference,
        "payment.paidAt": now,
        invoiceNumber,
        activatedBy: { type: activatedBy.type, id: activatedBy.id ? toId(activatedBy.id) : undefined },
      },
    },
    { new: true }
  );
  if (!updated) throw new SubscriptionError(409, "This subscription was already processed");

  await syncSellerVisibility(updated.seller);
  await notifySeller(
    updated.seller,
    latest ? "Subscription renewed" : "Subscription active",
    `Your plan "${updated.planSnapshot.name}" is active from ${fmtDate(updated.startDate)} until ${fmtDate(updated.endDate)}.`,
    "Success"
  );
  return updated;
};

/** Seller starts buying a plan. Online -> Razorpay order to complete in the app; Wallet -> paid at once. */
export const startSellerPurchase = async (sellerId: unknown, planId: unknown, method: "Online" | "Wallet") => {
  const { doc, settings } = await buildPendingSubscription(sellerId, planId);

  if (method === "Wallet") {
    if (!settings.paymentMethods.wallet) throw new SubscriptionError(400, "Wallet payment is not enabled");
    const amount = doc.payment.totalAmount;
    const debited = await Seller.findOneAndUpdate({ _id: doc.seller, balance: { $gte: amount } }, { $inc: { balance: -amount } }, { new: true });
    if (!debited) throw new SubscriptionError(400, "Not enough wallet balance for this plan");
    await doc.save();
    await WalletTransaction.create({
      sellerId: doc.seller,
      amount,
      type: "Debit",
      description: `Subscription: ${doc.planSnapshot.name}`,
      reference: `SUB-${doc._id}`,
      status: "Completed",
    });
    return { subscription: await activateSubscription(doc, { method: "Wallet", reference: `SUB-${doc._id}` }, { type: "Seller", id: sellerId }) };
  }

  if (!settings.paymentMethods.online) throw new SubscriptionError(400, "Online payment is not enabled");
  await doc.save();
  if (doc.payment.totalAmount <= 0) {
    // Free plan: nothing to pay
    return { subscription: await activateSubscription(doc, { method: "Online", reference: "FREE" }, { type: "Seller", id: sellerId }) };
  }
  try {
    const order = await createRazorpayOrder(doc.payment.totalAmount, `sub_${doc._id}`, String(doc._id));
    doc.payment.gatewayOrderId = order.id;
    await doc.save();
    return { subscription: doc, razorpay: { key: getRazorpayKeyId(), orderId: order.id, amount: doc.payment.totalAmount } };
  } catch (error: any) {
    await SellerSubscription.updateOne({ _id: doc._id }, { $set: { status: "Cancelled", cancelReason: "Payment gateway error", cancelledAt: new Date() } });
    console.error("Subscription payment start failed:", error?.response?.data || error?.message);
    throw new SubscriptionError(502, "Could not start the payment. Please try again.");
  }
};

/** Verify the Razorpay payment for a pending subscription and activate it. */
export const verifySellerPurchase = async (sellerId: unknown, subscriptionId: unknown, razorpayOrderId: string, paymentId: string, signature: string) => {
  if (!mongoose.isValidObjectId(idStr(subscriptionId))) throw new SubscriptionError(400, "Invalid subscription");
  const subscription = await SellerSubscription.findOne({ _id: idStr(subscriptionId), seller: idStr(sellerId) });
  if (!subscription) throw new SubscriptionError(404, "Subscription not found");
  if (subscription.status === "Active") return subscription;
  if (subscription.status !== "PendingPayment") throw new SubscriptionError(400, "This payment is no longer pending");
  if (
    !subscription.payment.gatewayOrderId ||
    razorpayOrderId !== subscription.payment.gatewayOrderId ||
    !isValidRazorpaySignature(subscription.payment.gatewayOrderId, paymentId, signature)
  ) {
    throw new SubscriptionError(400, "Payment could not be verified. If money was deducted it will be refunded.");
  }
  return activateSubscription(subscription, { method: "Online", paymentId }, { type: "Seller", id: sellerId });
};

/** Super Admin activates a plan for a seller who paid by cash / bank transfer, optionally with custom dates. */
export const adminActivatePlan = async (
  adminId: unknown,
  sellerId: unknown,
  planId: unknown,
  reference?: string,
  dates?: { startDate?: unknown; endDate?: unknown }
) => {
  const customDates = dates?.startDate || dates?.endDate ? parseDateRange(dates.startDate, dates.endDate) : undefined;
  const { doc, settings } = await buildPendingSubscription(sellerId, planId);
  if (!settings.paymentMethods.manual) throw new SubscriptionError(400, "Manual activation is turned off in subscription settings");
  await doc.save();
  return activateSubscription(doc, { method: "Manual", reference: reference || "Manual" }, { type: "Admin", id: adminId }, customDates);
};

/** Super Admin changes the start / end date of a seller's subscription. */
export const adminUpdateDates = async (subscriptionId: unknown, start: unknown, end: unknown) => {
  if (!mongoose.isValidObjectId(idStr(subscriptionId))) throw new SubscriptionError(400, "Invalid subscription");
  const { startDate, endDate } = parseDateRange(start, end);
  const subscription = await SellerSubscription.findById(idStr(subscriptionId));
  if (!subscription || !["Active", "Expired"].includes(subscription.status)) {
    throw new SubscriptionError(404, "Active or expired subscription not found");
  }
  subscription.startDate = startDate;
  subscription.endDate = endDate;
  subscription.status = "Active";
  subscription.remindersSent = [];
  subscription.productsHiddenAt = undefined;
  subscription.expiredNotifiedAt = undefined;
  await subscription.save();
  await syncSellerVisibility(subscription.seller);
  await notifySeller(subscription.seller, "Subscription dates updated", `Your plan "${subscription.planSnapshot.name}" now runs from ${fmtDate(startDate)} to ${fmtDate(endDate)}.`, "Info");
  return subscription;
};

export const adminExtendSubscription = async (subscriptionId: unknown, days: number) => {
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new SubscriptionError(400, "Days must be between 1 and 3650");
  const subscription = await SellerSubscription.findById(idStr(subscriptionId));
  if (!subscription || !subscription.endDate || !["Active", "Expired"].includes(subscription.status)) {
    throw new SubscriptionError(404, "Active or expired subscription not found");
  }
  const base = subscription.endDate > new Date() ? subscription.endDate : new Date();
  subscription.endDate = new Date(base.getTime() + days * DAY_MS);
  subscription.status = "Active";
  subscription.remindersSent = [];
  subscription.productsHiddenAt = undefined;
  subscription.expiredNotifiedAt = undefined;
  await subscription.save();
  await syncSellerVisibility(subscription.seller);
  await notifySeller(subscription.seller, "Subscription extended", `Your plan "${subscription.planSnapshot.name}" was extended by ${days} days.`, "Success");
  return subscription;
};

export const adminCancelSubscription = async (subscriptionId: unknown, reason?: string) => {
  if (!mongoose.isValidObjectId(idStr(subscriptionId))) throw new SubscriptionError(400, "Invalid subscription");
  const subscription = await SellerSubscription.findOneAndUpdate(
    { _id: idStr(subscriptionId), status: { $in: ["Active", "Expired", "PendingPayment"] } },
    { $set: { status: "Cancelled", cancelledAt: new Date(), cancelReason: reason || "Cancelled by admin" } },
    { new: true }
  );
  if (!subscription) throw new SubscriptionError(404, "Subscription not found or already cancelled");
  await syncSellerVisibility(subscription.seller);
  await notifySeller(subscription.seller, "Subscription cancelled", `Your plan "${subscription.planSnapshot.name}" was cancelled. ${reason || ""}`.trim(), "Warning", "High");
  return subscription;
};

// ----------------------------------------------------------------------------
// Background job: reminders, expiry, hiding after each category's grace period
// ----------------------------------------------------------------------------

export const runSubscriptionJob = async (now = new Date()) => {
  const settings = await getSubscriptionSettings();
  await SubscriptionSettings.updateOne({ _id: settings._id }, { $set: { lastJobRunAt: now } });
  // 0. Plans saved since the last run: bring categories they cover in line for existing sellers
  try {
    await reconcilePlanCoverage();
  } catch (error) {
    console.error("Applying plan coverage failed:", error);
  }
  const reminderDays = [...(settings.reminderDays || [])].filter((d) => d > 0).sort((a, b) => b - a);
  const stats = { reminders: 0, expired: 0, hidden: 0, pendingCleared: 0 };
  // Stores locked before this run, so every store that becomes locked during it is told (whichever step locks it)
  const lockedBefore = new Set((await Seller.distinct("_id", { subscriptionLocked: true })).map((id: any) => String(id)));

  // 1. Reminders before expiry
  if (reminderDays.length) {
    const upcoming = await SellerSubscription.find({
      status: "Active",
      startDate: { $lte: now },
      endDate: { $gt: now, $lte: new Date(now.getTime() + reminderDays[0] * DAY_MS) },
    });
    for (const sub of upcoming) {
      const daysLeft = Math.ceil((sub.endDate!.getTime() - now.getTime()) / DAY_MS);
      const due = reminderDays.filter((d) => daysLeft <= d && !sub.remindersSent.includes(d));
      if (!due.length) continue;
      // Skip if a renewal has already been bought for these categories
      const renewed = await SellerSubscription.exists({
        seller: sub.seller,
        status: "Active",
        $or: [{ categories: { $all: sub.categories } }, ...(sub.plan ? [{ plan: sub.plan }] : [])],
        startDate: { $gte: sub.endDate },
      });
      sub.remindersSent.push(...due);
      await sub.save();
      if (renewed) continue;
      await notifySeller(
        sub.seller,
        "Subscription expiring soon",
        `Your plan "${sub.planSnapshot.name}" expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}. Renew now to keep selling without interruption.`,
        "Warning",
        "High"
      );
      stats.reminders++;
    }
  }

  // 2. Expire periods that have ended
  const ended = await SellerSubscription.find({ status: "Active", endDate: { $lte: now } });
  for (const sub of ended) {
    sub.status = "Expired";
    sub.expiredNotifiedAt = now;
    await sub.save();
    stats.expired++;
    const access = await Promise.all(sub.categories.map((c) => getCategoryAccess(sub.seller, c)));
    if (access.every((a) => a.allowed && a.subscription && String(a.subscription._id) !== String(sub._id))) continue; // renewed
    const grace = Math.min(...access.map((a) => a.graceDays ?? settings.graceDays));
    await notifySeller(
      sub.seller,
      "Subscription expired",
      grace > 0
        ? `Your plan "${sub.planSnapshot.name}" has expired. Renew within ${grace} day${grace === 1 ? "" : "s"}, or your products in these categories will be hidden from customers.`
        : `Your plan "${sub.planSnapshot.name}" has expired and your products in these categories are hidden from customers. Renew to show them again.`,
      "Warning",
      "Urgent"
    );
  }

  // 3. Grace over (per category): hide products unless another plan covers the category
  const lapsed = await SellerSubscription.find({ status: "Expired", productsHiddenAt: { $exists: false } });
  for (const sub of lapsed) {
    await syncSellerVisibility(sub.seller);
    const graces = await Promise.all(sub.categories.map(async (c) => (await getCategoryRules(c, settings)).graceDays));
    const maxGrace = graces.length ? Math.max(...graces) : settings.graceDays;
    if (sub.endDate && sub.endDate.getTime() + maxGrace * DAY_MS <= now.getTime()) {
      sub.productsHiddenAt = now;
      await sub.save();
      stats.hidden++;
    }
  }

  // 4. Trials / custom-dated plans whose start date has arrived: make products visible
  const starting = await SellerSubscription.find({
    status: "Active",
    startDate: { $lte: now, $gt: new Date(now.getTime() - 2 * 60 * 60 * 1000) },
  });
  for (const sub of starting) await syncSellerVisibility(sub.seller);

  // 5. Store-wide rule: lock stores whose last plan has lapsed (after the grace period), unlock renewed ones
  if (settings.requirePlanForAllSellers) {
    const sellers: any[] = await Seller.find({ category: { $ne: "Admin" } }).select("_id").lean();
    for (const seller of sellers) {
      const { access, changed } = await refreshSellerLock(seller._id);
      if (changed) await syncSellerVisibility(seller._id);
      if (access.locked && !lockedBefore.has(String(seller._id))) {
        await notifySeller(
          seller._id,
          "Store hidden: no active plan",
          "Your subscription has ended, so your store is hidden from customers and most of your panel is locked. Buy a plan to go live again.",
          "Warning",
          "Urgent"
        );
        stats.hidden++;
      }
    }
  }

  // 6. Abandoned online payments (older than 1 day) are cleared
  const cleared = await SellerSubscription.updateMany(
    { status: "PendingPayment", createdAt: { $lte: new Date(now.getTime() - DAY_MS) } },
    { $set: { status: "Cancelled", cancelledAt: now, cancelReason: "Payment not completed" } }
  );
  stats.pendingCleared = cleared.modifiedCount;
  return stats;
};

// ----------------------------------------------------------------------------
// Seller overview
// ----------------------------------------------------------------------------

/** Populate options so a subscription's categories carry their group (header) name and grace days. */
const SUB_CATEGORY_POPULATE = {
  path: "categories",
  select: "name headerCategoryId subscriptionGraceDays",
  populate: { path: "headerCategoryId", select: "name" },
};

/** Grace days for one subscription: the category's own setting if it has one, else the store default. */
const subscriptionGraceDays = (sub: any, settings: { graceDays?: number }) => {
  const custom = (sub.categories || []).find((c: any) => typeof c?.subscriptionGraceDays === "number")?.subscriptionGraceDays;
  return typeof custom === "number" ? custom : settings.graceDays || 0;
};

/** Category group names a subscription covers ("Winter", "Fashion") — the names sellers see on their cards. */
export const subscriptionGroupNames = (sub: any): string[] => {
  const names = new Set<string>();
  (sub.headerCategories || []).forEach((h: any) => h?.name && names.add(h.name));
  (sub.categories || []).forEach((c: any) => {
    const name = c?.headerCategoryId?.name || c?.name;
    if (name) names.add(name);
  });
  return [...names];
};

/** One subscription as every screen shows it: group names, status and days left from the same rules. */
export const describeSubscription = (sub: any, settings: ISubscriptionSettings | any, now = new Date()) => {
  const graceDays = subscriptionGraceDays(sub, settings);
  return {
    groups: subscriptionGroupNames(sub),
    graceDays,
    display: subscriptionDisplayStatus(sub, { ...settings, graceDays }, now),
  };
};

/**
 * Plans each seller has right now (active, starting later, or expired but still in grace).
 * Free trials started together (one per category group) are shown as one entry. The seller app
 * and the admin panel both read this, so they always show the same plans and days left.
 */
export const getCurrentPlansBySeller = async (sellerIds?: unknown[]) => {
  const settings = await getSubscriptionSettings();
  const now = new Date();
  const query: any = {
    status: { $in: ["Active", "Expired"] },
    endDate: { $gt: new Date(now.getTime() - 90 * DAY_MS) },
  };
  if (sellerIds) query.seller = { $in: sellerIds.map(toId) };
  const subs: any[] = await SellerSubscription.find(query)
    .populate(SUB_CATEGORY_POPULATE)
    .populate("headerCategories", "name")
    .sort({ endDate: 1 })
    .lean();

  const bySeller = new Map<string, any[]>();
  for (const sub of subs) {
    const { groups, graceDays, display } = describeSubscription(sub, settings, now);
    if (!["Active", "ExpiringSoon", "Grace", "Upcoming"].includes(display.key)) continue;
    const sellerId = idStr(sub.seller);
    const list = bySeller.get(sellerId) || [];
    const day = (d: Date) => new Date(d).toISOString().slice(0, 10);
    const key = `${sub.isTrial ? "trial" : idStr(sub.plan) || sub.planSnapshot?.name}|${day(sub.startDate)}|${day(sub.endDate)}`;
    const same = list.find((p) => p.key === key);
    if (same) {
      groups.forEach((g) => !same.groups.includes(g) && same.groups.push(g));
      same.subscriptionIds.push(idStr(sub._id));
    } else {
      list.push({
        key,
        subscriptionIds: [idStr(sub._id)],
        planId: sub.plan ? idStr(sub.plan) : null,
        planName: sub.planSnapshot?.name || "Plan",
        isTrial: !!sub.isTrial,
        price: sub.planSnapshot?.price || 0,
        durationValue: sub.planSnapshot?.durationValue,
        durationUnit: sub.planSnapshot?.durationUnit,
        features: sub.planSnapshot?.features || [],
        limits: sub.planSnapshot?.limits || {},
        accessibleModules: sub.planSnapshot?.accessibleModules || [],
        groups,
        startDate: sub.startDate,
        endDate: sub.endDate,
        graceDays,
        display,
        payment: sub.payment
          ? { method: sub.payment.method, totalAmount: sub.payment.totalAmount || 0, paidAt: sub.payment.paidAt, paymentId: sub.payment.paymentId, reference: sub.payment.reference }
          : null,
        invoiceNumber: sub.invoiceNumber || null,
        billType: sub.billType,
      });
    }
    bySeller.set(sellerId, list);
  }
  for (const list of bySeller.values()) list.forEach((p) => p.groups.sort());
  return bySeller;
};

const daysBetween = (from: Date, to: Date) => Math.ceil((to.getTime() - from.getTime()) / DAY_MS);

export const getSellerSubscriptionOverview = async (sellerId: unknown) => {
  // Expiry / reminders / plan changes are up to date before showing anything
  await ensureSubscriptionJobFresh();
  const settings = await getSubscriptionSettings();
  const coverage = await getPlanCoverage();
  const now = new Date();
  const sid = toId(sellerId);
  // The admin's own store sells everywhere without a plan (same rule as selling and visibility)
  const ownStore = await isAdminStore(sid);

  const [plans, rawHistory, headerCategoryDocs, sellerCategoryIds, sellerDoc] = await Promise.all([
    SubscriptionPlan.find({ isActive: true })
      .sort({ sortOrder: 1, price: 1 })
      .lean()
      .then((p: any[]) => withCoveredCategories(p, "name")),
    SellerSubscription.find({ seller: sid, status: { $ne: "PendingPayment" } })
      .populate(SUB_CATEGORY_POPULATE)
      .populate("headerCategories", "name")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
    HeaderCategory.find({ status: "Published" })
      .sort({ order: 1, createdAt: -1 })
      .lean(),
    Product.distinct("category", { seller: sid }),
    Seller.findById(sid).select("categories category selectedPlan").lean(),
  ]);

  // Main Categories: Show ONLY Main Categories (HeaderCategory) to seller
  // Exclude internal navigation-only headers like 'all' / 'home'
  const mainHeaders = (headerCategoryDocs as any[]).filter(
    (h) => h.slug !== "all" && h.name?.toLowerCase() !== "all" && h.relatedCategory !== "home"
  );

  // Map each product category ID to its HeaderCategory ID and count products
  const productCountByHeader = new Map<string, number>();
  for (const catId of sellerCategoryIds) {
    if (!catId) continue;
    const catDoc: any = await Category.findById(catId).select("headerCategoryId parentId").lean();
    if (!catDoc) continue;
    let hid = catDoc.headerCategoryId ? idStr(catDoc.headerCategoryId) : null;
    if (!hid && catDoc.parentId) {
      const parentMainId = await resolveMainCategoryId(catDoc.parentId);
      if (parentMainId) {
        const parentDoc: any = await Category.findById(parentMainId).select("headerCategoryId").lean();
        hid = parentDoc?.headerCategoryId ? idStr(parentDoc.headerCategoryId) : null;
      }
    }
    if (hid) {
      const count = await Product.countDocuments({ seller: sid, category: catId });
      productCountByHeader.set(hid, (productCountByHeader.get(hid) || 0) + count);
    }
  }

  // Seller onboarding categories
  const sellerSelectedCats = new Set<string>(
    [
      ...((sellerDoc as any)?.categories || []),
      (sellerDoc as any)?.category,
    ]
      .filter(Boolean)
      .map((s: string) => String(s).trim().toLowerCase())
  );

  // History rolled up to category group names, status from the same rules as the admin panel
  const history = (rawHistory as any[]).map((sub) => {
    const { groups, display } = describeSubscription(sub, settings, now);
    return {
      ...sub,
      categories: groups.length ? groups.map((name) => ({ name, _id: name })) : sub.categories,
      display,
    };
  });
  const currentPlans = (await getCurrentPlansBySeller([sid])).get(idStr(sid)) || [];

  const categories = [];

  for (const header of mainHeaders) {
    const hid = idStr(header._id);
    const headerNameLower = header.name.toLowerCase();

    // Find all categories under this header
    const catsUnderHeader: any[] = await Category.find({ headerCategoryId: header._id })
      .select("_id name subscriptionEnabled subscriptionGraceDays subscriptionBillType")
      .lean();
    const catIdsUnderHeader = catsUnderHeader.map((c) => c._id);

    // Needs a plan: store-wide rule, the category's own switch, or any active plan covers this group
    const isRequired =
      !ownStore &&
      (!!settings.requirePlanForAllSellers || catsUnderHeader.some((c) => c.subscriptionEnabled) || coverage.headerIds.has(hid));
    const customGrace = catsUnderHeader.find((c) => typeof c.subscriptionGraceDays === "number")?.subscriptionGraceDays;
    const graceDays = typeof customGrace === "number" ? customGrace : settings.graceDays;

    const productCount = productCountByHeader.get(hid) || 0;
    const sellsHere = productCount > 0 || sellerSelectedCats.has(headerNameLower) || sellerSelectedCats.has(hid);

    // Look for active / in-grace subscription covering this HeaderCategory
    const sub = await SellerSubscription.findOne({
      seller: sid,
      status: { $in: ["Active", "Expired"] },
      startDate: { $lte: now },
      endDate: { $gt: new Date(now.getTime() - graceDays * DAY_MS) },
      $or: [
        { headerCategories: header._id },
        { categories: { $in: catIdsUnderHeader } },
      ],
    }).sort({ endDate: -1 }).lean();

    let state: "Active" | "ExpiringSoon" | "Grace" | "Expired" | "NotSubscribed" | "Upcoming" | "NotRequired" = "NotSubscribed";
    let daysLeft: number | null = null;

    if (!isRequired) {
      state = "NotRequired";
    } else if (sub?.endDate) {
      daysLeft = daysBetween(now, sub.endDate);
      if (sub.endDate <= now) {
        state = "Grace";
        daysLeft = daysBetween(now, new Date(sub.endDate.getTime() + graceDays * DAY_MS));
      } else {
        state = daysLeft <= Math.max(0, ...(settings.reminderDays || [7])) ? "ExpiringSoon" : "Active";
      }
    } else {
      const upcoming = await SellerSubscription.findOne({
        seller: sid,
        status: "Active",
        startDate: { $gt: now },
        $or: [
          { headerCategories: header._id },
          { categories: { $in: catIdsUnderHeader } },
        ],
      }).sort({ startDate: 1 }).lean();

      if (upcoming) {
        state = "Upcoming";
        daysLeft = daysBetween(now, (upcoming as any).startDate);
      } else {
        const hadSub = (rawHistory as any[]).some((h) =>
          (h.headerCategories || []).some((hc: any) => idStr(hc._id || hc) === hid) ||
          (h.categories || []).some((c: any) => catIdsUnderHeader.some((cid) => idStr(cid) === idStr(c._id || c)))
        );
        state = hadSub ? "Expired" : "NotSubscribed";
      }
    }

    let usage: { products: number; maxProducts: number | null } | null = null;
    if (sub) {
      usage = {
        products: productCount,
        maxProducts: (sub as any).planSnapshot?.limits?.maxProducts ?? null,
      };
    } else if (productCount > 0) {
      usage = {
        products: productCount,
        maxProducts: null,
      };
    }

    categories.push({
      categoryId: hid,
      name: header.name,
      sellsHere,
      required: isRequired,
      state,
      daysLeft,
      graceDays,
      endDate: sub?.endDate ? sub.endDate.toISOString() : null,
      planName: (sub as any)?.planSnapshot?.name || null,
      isTrial: !!(sub as any)?.isTrial,
      usage,
      /** Plans that include this category group */
      plansAvailable: coverage.plansByHeader.get(hid) || [],
    });
  }

  // Price shown to sellers: GST only for plans whose categories bill with a GST invoice
  const plansWithBilling = [];
  for (const plan of plans as any[]) {
    const billType = await billTypeFor(plan.categories, settings);
    const gstPercent = billType === "gst" ? settings.gstPercent || 0 : 0;
    plansWithBilling.push({ ...plan, billType, gstPercent, totalPrice: round2(plan.price * (1 + gstPercent / 100)) });
  }

  const planAccess = await getSellerPlanAccess(sid, { fresh: true });

  return {
    settings: {
      graceDays: settings.graceDays,
      paymentMethods: settings.paymentMethods,
      gstPercent: settings.gstPercent,
      invoiceEnabled: settings.invoiceEnabled,
      invoicePrefix: settings.invoicePrefix,
      requirePlanForAllSellers: !!settings.requirePlanForAllSellers,
    },
    planAccess,
    isAdminStore: ownStore,
    selectedPlanId: (sellerDoc as any)?.selectedPlan ? String((sellerDoc as any).selectedPlan) : null,
    categories,
    currentPlans,
    plans: plansWithBilling,
    history,
  };
};
