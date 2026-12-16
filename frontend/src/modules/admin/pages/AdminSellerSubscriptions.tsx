import { useEffect, useMemo, useState } from "react";
import { useLiveReload } from "../../../utils/liveData";
import { useToast } from "../../../context/ToastContext";
import { getCategories, type Category } from "../../../services/api/admin/adminProductService";
import { getSellers } from "../../../services/api/admin/adminSellerService";
import {
  PlanInput,
  SellerSubscription,
  SubscriptionPlan,
  SubscriptionSettings,
  activatePlanForSeller,
  cancelSellerSubscription,
  createPlan,
  dateInputToISO,
  deletePlan,
  extendSellerSubscription,
  formatDateIN,
  formatDuration,
  formatINR,
  getPlans,
  getSellerSubscriptions,
  getSellerPlansBySeller,
  type SellerPlansRow,
  getSubscriptionSettings,
  grantSellerTrial,
  toDateInput,
  updatePlan,
  updateSubscriptionDates,
  updateSubscriptionSettings,
} from "../../../services/api/subscriptionService";
import {
  ALL_SELLER_MODULES,
  ALL_SELLER_MODULE_KEYS,
  SellerModuleDefinition,
} from "../../../constants/sellerModules";

type Tab = "plans" | "sellers" | "subscriptions" | "settings";

const emptyPlan: PlanInput = {
  name: "",
  description: "",
  price: 0,
  durationValue: 1,
  durationUnit: "month",
  headerCategories: [],
  categories: [],
  features: [""],
  limits: { maxProducts: null, commissionPercent: null, featuredStore: false, scanBillEnabled: false, scanBillMonthlyLimit: 100 },
  accessibleModules: ALL_SELLER_MODULE_KEYS,
  isActive: true,
  sortOrder: 0,
};

const inputClass =
  "w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--primary-color)]";
const labelClass = "block text-sm font-medium text-neutral-700 mb-1";
const DAY = 24 * 60 * 60 * 1000;

const statusBadge = (sub: SellerSubscription) => {
  const map: Record<string, string> = {
    Active: "bg-[var(--primary-alpha-20)] text-[var(--primary-darker)]",
    Expired: "bg-amber-100 text-amber-800",
    Cancelled: "bg-red-100 text-red-800",
    PendingPayment: "bg-neutral-100 text-neutral-700",
  };
  // Status worked out from the dates by the server (Active / Expires in N days / grace / Expired ...)
  if (sub.display) {
    const cls: Record<string, string> = {
      Active: map.Active,
      ExpiringSoon: "bg-amber-100 text-amber-800",
      Grace: "bg-orange-100 text-orange-800",
      Expired: "bg-red-100 text-red-800",
      Upcoming: "bg-blue-100 text-blue-800",
      Cancelled: "bg-neutral-100 text-neutral-600",
      PendingPayment: map.PendingPayment,
    };
    return (
      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${cls[sub.display.key] || map.PendingPayment}`}>
        {sub.display.label}
      </span>
    );
  }
  const upcoming = sub.status === "Active" && sub.startDate && new Date(sub.startDate) > new Date();
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${map[sub.status] || map.PendingPayment}`}>
      {upcoming ? "Starts later" : sub.isTrial && sub.status === "Active" ? "Trial" : sub.status}
    </span>
  );
};

const errorMessage = (err: any, fallback: string) => err?.response?.data?.message || err?.message || fallback;

const Modal = ({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center">
    <div className="fixed inset-0 bg-black bg-opacity-50" onClick={onClose} />
    <div className="relative bg-white rounded-lg shadow-xl max-w-md w-full mx-4 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </div>
  </div>
);

export default function AdminSellerSubscriptions() {
  const { showToast } = useToast();
  const [tab, setTab] = useState<Tab>("plans");

  // shared data
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [sellers, setSellers] = useState<any[]>([]);

  // plans
  const [editing, setEditing] = useState<{ id?: string; data: PlanInput } | null>(null);
  const [saving, setSaving] = useState(false);

  // subscriptions
  const [subs, setSubs] = useState<SellerSubscription[]>([]);
  const [stats, setStats] = useState<{ active: number; expired: number; trials: number; revenue: number } | null>(null);
  const [statusFilter, setStatusFilter] = useState("All");
  const [sellerPlans, setSellerPlans] = useState<SellerPlansRow[] | null>(null);
  const [sellerSearch, setSellerSearch] = useState("");
  const [expiringOnly, setExpiringOnly] = useState(false);
  const [activateForm, setActivateForm] = useState<{ sellerId: string; planId: string; reference: string; customDates: boolean; startDate: string; endDate: string } | null>(null);
  const [trialForm, setTrialForm] = useState<{ sellerId: string; headerCategories: string[]; startDate: string; endDate: string } | null>(null);
  const [datesFor, setDatesFor] = useState<{ id: string; label: string; startDate: string; endDate: string } | null>(null);
  const [extendFor, setExtendFor] = useState<{ id: string; days: number } | null>(null);

  // settings
  const [settings, setSettings] = useState<SubscriptionSettings | null>(null);
  // Store-wide rule as currently saved, and what existing sellers get when it's switched on
  const [ruleSaved, setRuleSaved] = useState(false);
  const [ruleExisting, setRuleExisting] = useState<{ mode: "trial" | "buy"; start: string; end: string }>({
    mode: "trial",
    start: toDateInput(new Date()),
    end: toDateInput(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)),
  });
  const [reminderText, setReminderText] = useState("");

  const rootCategories = useMemo(() => categories.filter((c: any) => !c.parentId), [categories]);

  // Main categories grouped by header (Grocery, Electronics, ...), so a plan can be applied to
  // a whole header group in one click instead of checking 20-30 individual categories.
  const categoriesByHeader = useMemo(() => {
    const groups = new Map<string, { headerId: string; headerName: string; cats: any[] }>();
    for (const c of rootCategories as any[]) {
      // The API populates headerCategoryId with { _id, name } even though the declared type is just a string
      const raw = c.headerCategoryId;
      const header = raw && typeof raw === "object" ? raw : null;
      const headerId = header?._id || (typeof raw === "string" ? raw : "") || "none";
      const headerName = header?.name || "Other (no header category)";
      if (!groups.has(headerId)) groups.set(headerId, { headerId, headerName, cats: [] });
      groups.get(headerId)!.cats.push(c);
    }
    return [...groups.values()].sort((a, b) => a.headerName.localeCompare(b.headerName));
  }, [rootCategories]);
  // Subscriptions are chosen by header category only (Winter, Wedding…), each covering all its categories and subcategories
  const headerGroups = useMemo(() => categoriesByHeader.filter((g) => g.headerId !== "none"), [categoriesByHeader]);

  const loadPlans = async () => {
    try {
      const res = await getPlans();
      setPlans(res.data || []);
    } catch (err) {
      showToast(errorMessage(err, "Failed to load plans"), "error");
    }
  };

  const loadSubscriptions = async () => {
    try {
      const res = await getSellerSubscriptions({
        status: expiringOnly ? undefined : statusFilter,
        expiringInDays: expiringOnly ? 7 : undefined,
        limit: 100,
      });
      setSubs(res.data || []);
      setStats(res.stats || null);
    } catch (err) {
      showToast(errorMessage(err, "Failed to load subscriptions"), "error");
    }
  };

  const loadSellerPlans = async () => {
    try {
      const res = await getSellerPlansBySeller();
      setSellerPlans(res.data || []);
    } catch (err) {
      showToast(errorMessage(err, "Failed to load sellers' plans"), "error");
    }
  };

  const loadSettings = async () => {
    try {
      const res = await getSubscriptionSettings();
      setSettings(res.data);
      setRuleSaved(!!res.data?.requirePlanForAllSellers);
      setReminderText((res.data?.reminderDays || []).join(", "));
    } catch (err) {
      showToast(errorMessage(err, "Failed to load settings"), "error");
    }
  };

  useEffect(() => {
    loadPlans();
    loadSettings();
    getCategories().then((res) => setCategories(res.data || [])).catch(() => undefined);
    getSellers().then((res: any) => setSellers(res.data || [])).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (tab === "subscriptions") loadSubscriptions();
    if (tab === "sellers") loadSellerPlans();
  }, [tab, statusFilter, expiringOnly]);

  // Live changes refresh the lists only, never the settings form being typed in
  useLiveReload(["subscriptions", "sellers"], () => {
    void loadPlans();
    if (tab === "subscriptions") void loadSubscriptions();
    if (tab === "sellers") void loadSellerPlans();
  });

  // Group modules by category for the Plan accessibility selector
  const groupedPlanModules = useMemo(() => {
    const groups: Record<string, SellerModuleDefinition[]> = {
      Overview: [],
      "Sales & POS": [],
      "Catalog & Inventory": [],
      Reports: [],
      Finance: [],
      Settings: [],
    };
    ALL_SELLER_MODULES.forEach((mod) => {
      const grp = mod.group || "Settings";
      if (!groups[grp]) groups[grp] = [];
      groups[grp].push(mod);
    });
    return groups;
  }, []);

  // ---------------- Plans ----------------
  const planToInput = (plan: SubscriptionPlan, overrides: Partial<PlanInput> = {}): PlanInput => ({
    name: plan.name,
    description: plan.description || "",
    price: plan.price,
    durationValue: plan.durationValue,
    durationUnit: plan.durationUnit,
    ...(() => {
      // Older plans picked main categories one by one: a header whose every category was picked
      // becomes a whole-group pick (so categories added to it later are covered too)
      const explicit = plan.explicitCategories ?? plan.categories.map((c: any) => String(c._id || c));
      const headers = new Set((plan.headerCategories || []).map((h: any) => String(h._id || h)));
      for (const g of headerGroups) {
        if (g.cats.length && g.cats.every((c: any) => explicit.includes(String(c._id)))) headers.add(g.headerId);
      }
      const coveredByHeaders = new Set(headerGroups.filter((g) => headers.has(g.headerId)).flatMap((g) => g.cats.map((c: any) => String(c._id))));
      return { headerCategories: [...headers], categories: explicit.filter((id) => !coveredByHeaders.has(id)) };
    })(),
    features: plan.features,
    limits: {
      maxProducts: plan.limits?.maxProducts ?? null,
      commissionPercent: plan.limits?.commissionPercent ?? null,
      featuredStore: !!plan.limits?.featuredStore,
      scanBillEnabled: !!plan.limits?.scanBillEnabled,
      scanBillMonthlyLimit: plan.limits?.scanBillMonthlyLimit || 100,
    },
    accessibleModules:
      plan.accessibleModules && plan.accessibleModules.length > 0
        ? plan.accessibleModules
        : ALL_SELLER_MODULE_KEYS,
    isActive: plan.isActive,
    sortOrder: plan.sortOrder || 0,
    ...overrides,
  });

  const openNewPlan = () =>
    setEditing({ data: { ...emptyPlan, features: [""], accessibleModules: ALL_SELLER_MODULE_KEYS } });
  const openEditPlan = (plan: SubscriptionPlan) =>
    setEditing({ id: plan._id, data: planToInput(plan, { features: plan.features.length ? plan.features : [""] }) });

  const setPlanField = (patch: Partial<PlanInput>) =>
    setEditing((prev) => (prev ? { ...prev, data: { ...prev.data, ...patch } } : prev));

  const savePlan = async () => {
    if (!editing) return;
    const modulesWithEssentials = Array.from(
      new Set([...(editing.data.accessibleModules || ALL_SELLER_MODULE_KEYS), "dashboard", "subscriptions"])
    );
    const data = {
      ...editing.data,
      accessibleModules: modulesWithEssentials,
      features: editing.data.features.map((f) => f.trim()).filter(Boolean),
    };
    if (!data.name.trim()) return showToast("Plan name is required", "error");
    if (!data.headerCategories.length && !data.categories.length) return showToast("Select at least one category", "error");
    setSaving(true);
    try {
      if (editing.id) await updatePlan(editing.id, data);
      else await createPlan(data);
      showToast(editing.id ? "Plan updated" : "Plan created", "success");
      setEditing(null);
      loadPlans();
    } catch (err) {
      showToast(errorMessage(err, "Failed to save plan"), "error");
    } finally {
      setSaving(false);
    }
  };

  const removePlan = async (plan: SubscriptionPlan) => {
    if (!window.confirm(`Delete plan "${plan.name}"? Plans that sellers have bought are deactivated instead.`)) return;
    try {
      const res = await deletePlan(plan._id);
      showToast(res.message || "Done", "success");
      loadPlans();
    } catch (err) {
      showToast(errorMessage(err, "Failed to delete plan"), "error");
    }
  };

  const togglePlanActive = async (plan: SubscriptionPlan) => {
    try {
      await updatePlan(plan._id, planToInput(plan, { isActive: !plan.isActive }));
      loadPlans();
    } catch (err) {
      showToast(errorMessage(err, "Failed to update plan"), "error");
    }
  };

  // ---------------- Subscriptions ----------------
  const openActivate = () =>
    setActivateForm({ sellerId: "", planId: "", reference: "", customDates: false, startDate: toDateInput(new Date()), endDate: toDateInput(new Date(Date.now() + 30 * DAY)) });

  const submitActivate = async () => {
    if (!activateForm?.sellerId || !activateForm.planId) return showToast("Choose a seller and a plan", "error");
    try {
      await activatePlanForSeller({
        sellerId: activateForm.sellerId,
        planId: activateForm.planId,
        reference: activateForm.reference,
        ...(activateForm.customDates
          ? { startDate: dateInputToISO(activateForm.startDate, "start"), endDate: dateInputToISO(activateForm.endDate, "end") }
          : {}),
      });
      showToast("Plan activated for seller", "success");
      setActivateForm(null);
      loadSubscriptions();
    } catch (err) {
      showToast(errorMessage(err, "Failed to activate plan"), "error");
    }
  };

  const openTrial = () =>
    setTrialForm({ sellerId: "", headerCategories: [], startDate: toDateInput(new Date()), endDate: toDateInput(new Date(Date.now() + (settings?.trialDays || 30) * DAY)) });

  const submitTrial = async () => {
    if (!trialForm?.sellerId || !trialForm.headerCategories.length) return showToast("Choose a seller and at least one category", "error");
    try {
      await grantSellerTrial({
        sellerId: trialForm.sellerId,
        headerCategories: trialForm.headerCategories,
        startDate: dateInputToISO(trialForm.startDate, "start"),
        endDate: dateInputToISO(trialForm.endDate, "end"),
      });
      showToast("Free trial granted", "success");
      setTrialForm(null);
      loadSubscriptions();
    } catch (err) {
      showToast(errorMessage(err, "Failed to grant trial"), "error");
    }
  };

  const submitDates = async () => {
    if (!datesFor) return;
    try {
      await updateSubscriptionDates(datesFor.id, {
        startDate: dateInputToISO(datesFor.startDate, "start"),
        endDate: dateInputToISO(datesFor.endDate, "end"),
      });
      showToast("Dates updated", "success");
      setDatesFor(null);
      loadSubscriptions();
    } catch (err) {
      showToast(errorMessage(err, "Failed to update dates"), "error");
    }
  };

  const submitExtend = async () => {
    if (!extendFor) return;
    try {
      await extendSellerSubscription(extendFor.id, Number(extendFor.days));
      showToast("Subscription extended", "success");
      setExtendFor(null);
      loadSubscriptions();
    } catch (err) {
      showToast(errorMessage(err, "Failed to extend"), "error");
    }
  };

  const cancelSub = async (sub: SellerSubscription) => {
    const reason = window.prompt(`Cancel "${sub.planSnapshot.name}" for ${sub.seller?.storeName || "this seller"}? Enter a reason (optional):`);
    if (reason === null) return;
    try {
      await cancelSellerSubscription(sub._id, reason || undefined);
      showToast("Subscription cancelled", "success");
      loadSubscriptions();
    } catch (err) {
      showToast(errorMessage(err, "Failed to cancel"), "error");
    }
  };

  // ---------------- Settings ----------------
  const saveSettings = async () => {
    if (!settings) return;
    const reminderDays = reminderText
      .split(",")
      .map((v) => Number(v.trim()))
      .filter((v) => Number.isFinite(v) && v > 0);
    const turningOn = !!settings.requirePlanForAllSellers && !ruleSaved;
    const turningOff = !settings.requirePlanForAllSellers && ruleSaved;
    if (turningOn && ruleExisting.mode === "buy" && !window.confirm("Every seller without a plan will be hidden from customers right now until they buy one. Continue?")) return;
    if (turningOff && !window.confirm("Turn off the plan requirement? Every store goes live again, with or without a plan.")) return;
    try {
      const res = await updateSubscriptionSettings({
        ...settings,
        reminderDays,
        ...(turningOn
          ? {
              existingSellers:
                ruleExisting.mode === "trial"
                  ? { mode: "trial" as const, trialStartDate: dateInputToISO(ruleExisting.start, "start")!, trialEndDate: dateInputToISO(ruleExisting.end, "end")! }
                  : { mode: "buy" as const },
            }
          : {}),
      });
      setSettings(res.data);
      setRuleSaved(!!res.data?.requirePlanForAllSellers);
      setReminderText((res.data?.reminderDays || []).join(", "));
      showToast(res.message || "Settings saved", "success");
    } catch (err) {
      showToast(errorMessage(err, "Failed to save settings"), "error");
    }
  };

  const tabButton = (id: Tab, label: string) => (
    <button
      key={id}
      onClick={() => setTab(id)}
      className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
        tab === id ? "bg-[var(--primary-dark)] text-white" : "bg-white text-neutral-700 border border-neutral-200 hover:bg-neutral-50"
      }`}>
      {label}
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-lg shadow-sm border border-neutral-200 p-5">
        <h1 className="text-2xl font-bold text-neutral-900">Seller Subscriptions</h1>
        <p className="text-sm text-neutral-500 mt-1">
          Create plans sellers buy to sell in subscription categories. Every category a plan includes needs a subscription for all
          sellers: sellers already selling there get the free trial from Settings, then their products there are hidden until they pay.
          Grace period and bill type can be set per category in Category settings.
        </p>
        <div className="flex flex-wrap gap-2 mt-4">
          {tabButton("plans", "Plans")}
          {tabButton("sellers", "Sellers & their plans")}
          {tabButton("subscriptions", "All subscriptions")}
          {tabButton("settings", "Settings")}
        </div>
      </div>

      {/* ===================== PLANS ===================== */}
      {tab === "plans" && (
        <div className="bg-white rounded-lg shadow-sm border border-neutral-200 overflow-hidden">
          <div className="bg-[var(--primary-dark)] text-white px-5 py-3 flex items-center justify-between">
            <h2 className="font-semibold">Plans</h2>
            <button onClick={openNewPlan} className="px-3 py-1.5 bg-white text-[var(--primary-dark)] rounded-lg text-sm font-semibold">
              + Create Plan
            </button>
          </div>
          {plans.length === 0 ? (
            <p className="p-6 text-sm text-neutral-500">No plans yet. Create your first plan (e.g. Grocery Monthly, Grocery Yearly).</p>
          ) : (
            <div className="grid gap-4 p-5 md:grid-cols-2 xl:grid-cols-3">
              {plans.map((plan) => (
                <div key={plan._id} className={`border rounded-xl p-4 ${plan.isActive ? "border-neutral-200" : "border-dashed border-neutral-300 opacity-70"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-neutral-900">{plan.name}</h3>
                      <p className="text-xl font-bold text-[var(--primary-dark)] mt-1">
                        {formatINR(plan.price)}
                        <span className="text-sm font-medium text-neutral-500"> / {formatDuration(plan.durationValue, plan.durationUnit)}</span>
                      </p>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium ${plan.isActive ? "bg-[var(--primary-alpha-20)] text-[var(--primary-darker)]" : "bg-neutral-100 text-neutral-600"}`}>
                      {plan.isActive ? "Active" : "Inactive"}
                    </span>
                  </div>
                  {plan.description && <p className="text-sm text-neutral-600 mt-2">{plan.description}</p>}
                  {/* Header categories only (Winter, Wedding…): a plan covers each one with all its categories and subcategories */}
                  <p className="text-xs text-neutral-500 mt-3">Covers</p>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {(() => {
                      const names = new Map<string, string>();
                      (plan.headerCategories || []).forEach((h: any) => names.set(String(h._id), h.name));
                      // Older plans picked single categories; access is per header group, so show that group
                      plan.categories.forEach((c: any) => {
                        const h = c?.headerCategoryId;
                        if (h?._id && h?.name) names.set(String(h._id), h.name);
                      });
                      return names.size ? (
                        [...names.entries()].map(([id, name]) => (
                          <span key={id} className="px-2 py-0.5 rounded-full text-xs font-semibold bg-[var(--primary-alpha-20)] text-[var(--primary-darker)]">
                            All of {name}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-neutral-400">No category</span>
                      );
                    })()}
                  </div>
                  <ul className="mt-3 space-y-1 text-sm text-neutral-700">
                    {plan.limits?.maxProducts ? <li>• Up to {plan.limits.maxProducts} products</li> : <li>• Unlimited products</li>}
                    {plan.limits?.commissionPercent != null && <li>• {plan.limits.commissionPercent}% commission</li>}
                    {plan.limits?.featuredStore && <li>• Featured store</li>}
                    {plan.limits?.scanBillEnabled && <li>• Scan Bill ({plan.limits.scanBillMonthlyLimit || 100} scans/month)</li>}
                    {plan.features.map((f, i) => <li key={i}>• {f}</li>)}
                  </ul>
                  <div className="mt-3 flex items-center justify-between text-xs text-neutral-600 bg-neutral-50 px-2.5 py-1.5 rounded-lg border border-neutral-200">
                    <span className="font-medium text-neutral-700">Seller Accessibility</span>
                    <span className="font-semibold text-[var(--primary-dark)]">
                      {plan.accessibleModules?.length ?? ALL_SELLER_MODULE_KEYS.length} / {ALL_SELLER_MODULE_KEYS.length} Modules
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 mt-2">Active subscribers: {plan.activeSubscribers || 0}</p>
                  <div className="flex gap-2 mt-3">
                    <button onClick={() => openEditPlan(plan)} className="px-3 py-1.5 text-sm rounded-lg border border-neutral-300 hover:bg-neutral-50">Edit</button>
                    <button onClick={() => togglePlanActive(plan)} className="px-3 py-1.5 text-sm rounded-lg border border-neutral-300 hover:bg-neutral-50">
                      {plan.isActive ? "Deactivate" : "Activate"}
                    </button>
                    <button onClick={() => removePlan(plan)} className="px-3 py-1.5 text-sm rounded-lg border border-red-200 text-red-600 hover:bg-red-50">Delete</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ===================== SELLERS & PLANS ===================== */}
      {tab === "sellers" && (
        <div className="bg-white rounded-lg shadow-sm border border-neutral-200 overflow-hidden">
          <div className="px-5 py-3 border-b border-neutral-200 flex flex-wrap items-center gap-3">
            <p className="text-sm text-neutral-600 flex-1 min-w-[240px]">
              Every seller with the plans they have right now and days left to renew — the same list each seller sees under
              Subscriptions → My plans. Free trials started together show as one entry.
            </p>
            <input
              value={sellerSearch}
              onChange={(e) => setSellerSearch(e.target.value)}
              placeholder="Search store, name or mobile"
              className="px-3 py-2 border border-neutral-300 rounded-lg text-sm w-64"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-neutral-50 text-xs uppercase text-neutral-500">
                <tr>
                  {["Seller", "Plans right now", "Categories", "Valid until", "Days left"].map((h) => (
                    <th key={h} className="px-4 py-3 text-left font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {sellerPlans === null && <tr><td colSpan={5} className="px-4 py-6 text-center text-neutral-500">Loading…</td></tr>}
                {(sellerPlans || [])
                  .filter((r) => {
                    const q = sellerSearch.trim().toLowerCase();
                    return !q || [r.storeName, r.sellerName, r.mobile, r.city].some((v) => String(v || "").toLowerCase().includes(q));
                  })
                  .map((r) => {
                    const seller = (
                      <td className="px-4 py-3 align-top" rowSpan={Math.max(1, r.plans.length)}>
                        <p className="font-medium text-neutral-900">{r.storeName || "—"}</p>
                        <p className="text-xs text-neutral-500">{[r.sellerName, r.mobile, r.city].filter(Boolean).join(" · ")}</p>
                        <p className="text-xs text-neutral-500">
                          {r.status}
                          {r.joinedAt ? ` · joined ${formatDateIN(r.joinedAt)}` : ""}
                        </p>
                      </td>
                    );
                    if (!r.plans.length) {
                      return (
                        <tr key={r._id} className="hover:bg-neutral-50">
                          {seller}
                          <td className="px-4 py-3 text-neutral-500" colSpan={4}>
                            {r.isAdminStore
                              ? "Your own store — no plan needed"
                              : r.pendingPlanName
                              ? `Picked "${r.pendingPlanName}" at signup — not paid yet`
                              : "No active plan"}
                          </td>
                        </tr>
                      );
                    }
                    return r.plans.map((p, i) => (
                      <tr key={`${r._id}-${p.key}`} className="hover:bg-neutral-50">
                        {i === 0 && seller}
                        <td className="px-4 py-3">
                          <p className="font-medium text-neutral-900">{p.planName}</p>
                          <p className="text-xs text-neutral-500">
                            {p.isTrial ? "Free trial" : `${formatINR(p.payment?.totalAmount || 0)}${p.payment?.method ? ` · ${p.payment.method}` : ""}`}
                          </p>
                        </td>
                        <td className="px-4 py-3 text-xs">{p.groups.join(", ")}</td>
                        <td className="px-4 py-3 text-xs whitespace-nowrap">{formatDateIN(p.startDate)} – {formatDateIN(p.endDate)}</td>
                        <td className="px-4 py-3">{statusBadge({ display: p.display } as any)}</td>
                      </tr>
                    ));
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================== SUBSCRIPTIONS ===================== */}
      {tab === "subscriptions" && (
        <div className="space-y-4">
          {stats && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: "Active", value: stats.active },
                { label: "On free trial", value: stats.trials },
                { label: "Expired", value: stats.expired },
                { label: "Revenue", value: formatINR(stats.revenue) },
              ].map((s) => (
                <div key={s.label} className="bg-white rounded-lg border border-neutral-200 p-4">
                  <p className="text-xs text-neutral-500">{s.label}</p>
                  <p className="text-xl font-bold text-neutral-900 mt-1">{s.value}</p>
                </div>
              ))}
            </div>
          )}
          <div className="bg-white rounded-lg shadow-sm border border-neutral-200 overflow-hidden">
            <div className="px-5 py-3 border-b border-neutral-200 flex flex-wrap items-center gap-3">
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} disabled={expiringOnly} className="px-3 py-2 border border-neutral-300 rounded-lg text-sm">
                {["All", "Active", "Expired", "Cancelled"].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <label className="flex items-center gap-2 text-sm text-neutral-700">
                <input type="checkbox" checked={expiringOnly} onChange={(e) => setExpiringOnly(e.target.checked)} />
                Expiring in 7 days
              </label>
              <div className="ml-auto flex flex-wrap gap-2">
                <button onClick={openTrial} className="px-3 py-2 border border-[var(--primary-dark)] text-[var(--primary-dark)] rounded-lg text-sm font-semibold">
                  Grant free trial
                </button>
                <button onClick={openActivate} className="px-3 py-2 bg-[var(--primary-dark)] text-white rounded-lg text-sm font-semibold">
                  Activate plan for seller
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-neutral-50 text-xs uppercase text-neutral-500">
                  <tr>
                    {["Seller", "Plan", "Categories", "Period", "Status", "Payment", "Actions"].map((h) => (
                      <th key={h} className="px-4 py-3 text-left font-medium">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {subs.length === 0 && (
                    <tr><td colSpan={7} className="px-4 py-6 text-center text-neutral-500">No subscriptions found</td></tr>
                  )}
                  {subs.map((sub) => (
                    <tr key={sub._id} className="hover:bg-neutral-50">
                      <td className="px-4 py-3">
                        <p className="font-medium text-neutral-900">{sub.seller?.storeName || "—"}</p>
                        <p className="text-xs text-neutral-500">{sub.seller?.city}</p>
                      </td>
                      <td className="px-4 py-3">{sub.planSnapshot.name}</td>
                      <td className="px-4 py-3 text-xs">{sub.categories.map((c) => c.name).join(", ")}</td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap">{formatDateIN(sub.startDate)} – {formatDateIN(sub.endDate)}</td>
                      <td className="px-4 py-3">{statusBadge(sub)}</td>
                      <td className="px-4 py-3 text-xs">
                        <p>{sub.payment.method || "—"} {sub.payment.totalAmount ? `· ${formatINR(sub.payment.totalAmount)}` : ""}</p>
                        {sub.invoiceNumber && <p className="text-neutral-500">{sub.billType === "receipt" ? "Receipt" : "Invoice"} {sub.invoiceNumber}</p>}
                        {sub.payment.reference && <p className="text-neutral-500">Ref: {sub.payment.reference}</p>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {["Active", "Expired"].includes(sub.status) && (
                          <>
                            <button
                              onClick={() => setDatesFor({ id: sub._id, label: `${sub.seller?.storeName || ""} · ${sub.planSnapshot.name}`, startDate: toDateInput(sub.startDate), endDate: toDateInput(sub.endDate) })}
                              className="text-[var(--primary-color)] hover:underline mr-3">Edit dates</button>
                            <button onClick={() => setExtendFor({ id: sub._id, days: 30 })} className="text-[var(--primary-color)] hover:underline mr-3">Extend</button>
                            <button onClick={() => cancelSub(sub)} className="text-red-600 hover:underline">Cancel</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================== SETTINGS ===================== */}
      {tab === "settings" && settings && (
        <div className="bg-white rounded-lg shadow-sm border border-neutral-200 p-5 space-y-5 max-w-3xl">
          {/* Store-wide rule: no plan, no selling */}
          <div className={`rounded-xl border-2 p-4 space-y-3 ${settings.requirePlanForAllSellers ? "border-[var(--primary-color)] bg-[var(--primary-alpha-10)]" : "border-neutral-200"}`}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-bold text-neutral-900">Every seller needs an active plan</p>
                <p className="text-xs text-neutral-600 mt-1">
                  When on: new sellers must choose a plan while signing up and can't be approved until it's paid. A seller without an active plan
                  (after the grace period) has their store hidden from customers and only sees Dashboard + Subscriptions. What each seller can use in
                  their panel comes from the modules ticked on their plan.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={!!settings.requirePlanForAllSellers}
                onClick={() => setSettings({ ...settings, requirePlanForAllSellers: !settings.requirePlanForAllSellers })}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full transition-colors ${settings.requirePlanForAllSellers ? "bg-[var(--primary-color)]" : "bg-neutral-300"}`}>
                <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${settings.requirePlanForAllSellers ? "translate-x-5" : ""}`} />
              </button>
            </div>
            {settings.requirePlanForAllSellers && !ruleSaved && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2">
                <p className="text-xs font-semibold text-amber-900">Existing sellers who don't have a plan yet:</p>
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" checked={ruleExisting.mode === "trial"} onChange={() => setRuleExisting({ ...ruleExisting, mode: "trial" })} />
                  Give them a free trial
                </label>
                {ruleExisting.mode === "trial" && (
                  <div className="grid grid-cols-2 gap-2 pl-6">
                    <div>
                      <label className="block text-xs text-neutral-600 mb-1">Start date</label>
                      <input type="date" className={inputClass} value={ruleExisting.start} onChange={(e) => setRuleExisting({ ...ruleExisting, start: e.target.value })} />
                    </div>
                    <div>
                      <label className="block text-xs text-neutral-600 mb-1">End date</label>
                      <input type="date" className={inputClass} value={ruleExisting.end} onChange={(e) => setRuleExisting({ ...ruleExisting, end: e.target.value })} />
                    </div>
                  </div>
                )}
                <label className="flex items-center gap-2 text-sm">
                  <input type="radio" checked={ruleExisting.mode === "buy"} onChange={() => setRuleExisting({ ...ruleExisting, mode: "buy" })} />
                  They must buy a plan now (their store is hidden until they do)
                </label>
                <p className="text-xs text-neutral-500">Click "Save settings" below to apply.</p>
              </div>
            )}
          </div>

          <p className="text-sm text-neutral-500">
            Grace period and bill type below are defaults. Each category can have its own in Category settings.
          </p>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className={labelClass}>Default grace period after expiry (days)</label>
              <input type="number" min={0} className={inputClass} value={settings.graceDays}
                onChange={(e) => setSettings({ ...settings, graceDays: Number(e.target.value) })} />
              <p className="text-xs text-neutral-500 mt-1">Products stay visible this many days after a plan ends. 0 = hide immediately.</p>
            </div>
            <div>
              <label className={labelClass}>Default free-trial length (days)</label>
              <input type="number" min={0} className={inputClass} value={settings.trialDays}
                onChange={(e) => setSettings({ ...settings, trialDays: Number(e.target.value) })} />
              <p className="text-xs text-neutral-500 mt-1">Pre-fills the trial end date. You can pick exact start and end dates each time.</p>
            </div>
            <div>
              <label className={labelClass}>Reminder days before expiry</label>
              <input className={inputClass} value={reminderText} onChange={(e) => setReminderText(e.target.value)} placeholder="7, 3, 1" />
            </div>
            <div>
              <label className={labelClass}>GST on subscription (%)</label>
              <input type="number" min={0} max={100} className={inputClass} value={settings.gstPercent}
                onChange={(e) => setSettings({ ...settings, gstPercent: Number(e.target.value) })} />
              <p className="text-xs text-neutral-500 mt-1">Charged only for categories that bill with a GST invoice.</p>
            </div>
          </div>
          <div>
            <p className={labelClass}>Payment methods</p>
            <div className="flex flex-wrap gap-5 text-sm">
              {([
                ["online", "Online (UPI / Card)"],
                ["manual", "Manual activation by admin (cash / bank)"],
                ["wallet", "Seller wallet balance"],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center gap-2">
                  <input type="checkbox" checked={settings.paymentMethods[key]}
                    onChange={(e) => setSettings({ ...settings, paymentMethods: { ...settings.paymentMethods, [key]: e.target.checked } })} />
                  {label}
                </label>
              ))}
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <p className={labelClass}>Default bill type</p>
              <div className="flex gap-5 text-sm">
                <label className="flex items-center gap-2">
                  <input type="radio" checked={settings.invoiceEnabled} onChange={() => setSettings({ ...settings, invoiceEnabled: true })} />
                  GST invoice
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" checked={!settings.invoiceEnabled} onChange={() => setSettings({ ...settings, invoiceEnabled: false })} />
                  Payment receipt
                </label>
              </div>
            </div>
            <div>
              <label className={labelClass}>Invoice / receipt number prefix</label>
              <input className={inputClass} value={settings.invoicePrefix} onChange={(e) => setSettings({ ...settings, invoicePrefix: e.target.value })} />
            </div>
          </div>
          <button onClick={saveSettings} className="px-4 py-2 bg-[var(--primary-dark)] text-white rounded-lg text-sm font-semibold">Save settings</button>
        </div>
      )}

      {/* ===================== PLAN MODAL ===================== */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="fixed inset-0 bg-black bg-opacity-50" onClick={() => !saving && setEditing(null)} />
          <div className="relative bg-white rounded-xl shadow-2xl max-w-3xl w-full mx-4 max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-200 flex justify-between items-center bg-white shrink-0">
              <div>
                <h2 className="text-lg font-bold text-neutral-900">{editing.id ? "Edit Plan" : "Create Plan"}</h2>
                <p className="text-xs text-neutral-500">Configure plan pricing, category access, limits, and seller module permissions.</p>
              </div>
              <button onClick={() => setEditing(null)} className="text-neutral-400 hover:text-neutral-600 text-lg font-bold" disabled={saving}>✕</button>
            </div>
            <div className="px-6 py-5 space-y-5 overflow-y-auto flex-1">
              <div>
                <label className={labelClass}>Plan name *</label>
                <input className={inputClass} value={editing.data.name} onChange={(e) => setPlanField({ name: e.target.value })} placeholder="e.g. Grocery Monthly" />
              </div>
              <div>
                <label className={labelClass}>Description</label>
                <input className={inputClass} value={editing.data.description} onChange={(e) => setPlanField({ description: e.target.value })} />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className={labelClass}>Price (₹, before GST) *</label>
                  <input type="number" min={0} className={inputClass} value={editing.data.price} onChange={(e) => setPlanField({ price: Number(e.target.value) })} />
                </div>
                <div>
                  <label className={labelClass}>Duration *</label>
                  <input type="number" min={1} className={inputClass} value={editing.data.durationValue} onChange={(e) => setPlanField({ durationValue: Number(e.target.value) })} />
                </div>
                <div>
                  <label className={labelClass}>Unit</label>
                  <select className={inputClass} value={editing.data.durationUnit} onChange={(e) => setPlanField({ durationUnit: e.target.value as any })}>
                    <option value="day">Days</option>
                    <option value="month">Months</option>
                    <option value="year">Years</option>
                  </select>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className={labelClass}>Categories this plan covers *</label>
                  <label className="flex items-center gap-1.5 text-xs text-neutral-600 font-medium">
                    <input
                      type="checkbox"
                      checked={headerGroups.length > 0 && headerGroups.every((g) => editing.data.headerCategories.includes(g.headerId))}
                      onChange={(e) => setPlanField({ headerCategories: e.target.checked ? headerGroups.map((g) => g.headerId) : [] })}
                    />
                    Select all
                  </label>
                </div>
                <div className="grid sm:grid-cols-2 gap-2 border border-neutral-200 rounded-lg p-2 max-h-72 overflow-y-auto">
                  {headerGroups.map((group) => {
                    const on = editing.data.headerCategories.includes(group.headerId);
                    const required = group.cats.filter((c: any) => c.subscriptionEnabled).length;
                    return (
                      <label
                        key={group.headerId}
                        className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors ${
                          on ? "border-[var(--primary-color)] bg-[var(--primary-alpha-10)]" : "border-neutral-200 hover:bg-neutral-50"
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={on}
                          onChange={(e) =>
                            setPlanField({
                              headerCategories: e.target.checked
                                ? [...new Set([...editing.data.headerCategories, group.headerId])]
                                : editing.data.headerCategories.filter((id) => id !== group.headerId),
                            })
                          }
                        />
                        <span>
                          <span className="block text-sm font-semibold text-neutral-800">{group.headerName}</span>
                          <span className="block text-xs text-neutral-500">
                            All {group.cats.length} categor{group.cats.length === 1 ? "y" : "ies"} and their subcategories
                            {required > 0 && ` · ${required} need a plan`}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                  {headerGroups.length === 0 && <p className="text-sm text-neutral-500 p-2">No categories yet. Add header categories and categories first.</p>}
                </div>
                {(() => {
                  // Older plans picked single categories. Access works per header group, so name the group
                  const legacy = editing.data.categories;
                  if (!legacy.length) return null;
                  const groupNames = [
                    ...new Set(
                      legacy.map((id) => {
                        const c: any = (rootCategories as any[]).find((x) => String(x._id) === id);
                        return c?.headerCategoryId?.name || "Removed category";
                      })
                    ),
                  ];
                  return (
                    <div className="mt-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800 flex items-start justify-between gap-3">
                      <span>
                        This plan was set up before categories were chosen as whole groups. It also covers: {groupNames.join(", ")}.
                        Tick those groups above to keep them, then remove the old selection.
                      </span>
                      <button type="button" className="shrink-0 font-semibold underline" onClick={() => setPlanField({ categories: [] })}>
                        Remove old selection
                      </button>
                    </div>
                  );
                })()}
                <p className="text-xs text-neutral-500 mt-1">
                  Ticking a group covers every category and subcategory in it, including ones you add later. Sellers only actually need a
                  plan for categories marked "required" (turned on in Category settings); GST is added only for categories that bill with a
                  GST invoice.
                </p>
              </div>

              <div className="border border-neutral-200 rounded-lg p-3 space-y-3">
                <p className="text-sm font-medium text-neutral-700">Limits (enforced by the app)</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelClass}>Max products</label>
                    <input type="number" min={1} className={inputClass} placeholder="Unlimited"
                      value={editing.data.limits.maxProducts ?? ""}
                      onChange={(e) => setPlanField({ limits: { ...editing.data.limits, maxProducts: e.target.value === "" ? null : Number(e.target.value) } })} />
                  </div>
                  <div>
                    <label className={labelClass}>Commission %</label>
                    <input type="number" min={0} max={100} className={inputClass} placeholder="Seller's normal rate"
                      value={editing.data.limits.commissionPercent ?? ""}
                      onChange={(e) => setPlanField({ limits: { ...editing.data.limits, commissionPercent: e.target.value === "" ? null : Number(e.target.value) } })} />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={editing.data.limits.featuredStore}
                    onChange={(e) => setPlanField({ limits: { ...editing.data.limits, featuredStore: e.target.checked } })} />
                  Featured store (shown first in Shop by Store)
                </label>
                <div className="border-t border-neutral-200 pt-3 space-y-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={!!editing.data.limits.scanBillEnabled}
                      onChange={(e) => setPlanField({ limits: { ...editing.data.limits, scanBillEnabled: e.target.checked, scanBillMonthlyLimit: editing.data.limits.scanBillMonthlyLimit || 100 } })} />
                    Scan Bill in the seller panel (premium)
                  </label>
                  {editing.data.limits.scanBillEnabled && (
                    <div className="max-w-[220px]">
                      <label className={labelClass}>Scans per month, per store</label>
                      <input type="number" min={1} step={1} className={inputClass}
                        value={editing.data.limits.scanBillMonthlyLimit ?? ""}
                        onChange={(e) => setPlanField({ limits: { ...editing.data.limits, scanBillMonthlyLimit: e.target.value === "" ? undefined : Number(e.target.value) } })} />
                    </div>
                  )}
                  <p className="text-xs text-neutral-500">
                    Sellers on this plan get POS → Scan Bill for their own products and suppliers. Each scan is a paid AI read, so the
                    allowance resets every month. Applies to sellers who already bought this plan too.
                  </p>
                </div>
              </div>

              {/* ================= SELLER ACCESSIBILITY (MODULE PERMISSIONS FOR THIS PLAN) ================= */}
              <div className="border-2 border-[var(--primary-color)]/30 rounded-xl p-4 bg-[var(--primary-alpha-10)]/15 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-neutral-200">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <label className="text-sm font-bold text-neutral-900 flex items-center gap-1.5">
                        <span className="w-5 h-5 rounded-md bg-[var(--primary-dark)] text-white flex items-center justify-center text-xs">🔒</span>
                        Seller Accessibility (Modules unlocked by this Plan)
                      </label>
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-[var(--primary-alpha-20)] text-[var(--primary-darker)]">
                        {(editing.data.accessibleModules || ALL_SELLER_MODULE_KEYS).length} / {ALL_SELLER_MODULES.length} Selected
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Sellers subscribed to this plan will be granted access to the checked modules in the Seller App.
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPlanField({ accessibleModules: ALL_SELLER_MODULE_KEYS })}
                      className="text-xs font-bold text-[var(--primary-dark)] hover:underline px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 shadow-xs"
                    >
                      Select All ({ALL_SELLER_MODULES.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlanField({ accessibleModules: ["dashboard", "subscriptions"] })}
                      className="text-xs font-bold text-neutral-600 hover:underline px-2.5 py-1.5 rounded-lg bg-white border border-neutral-200 shadow-xs"
                    >
                      Deselect Optional
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-72 overflow-y-auto pr-1">
                  {Object.entries(groupedPlanModules).map(([groupName, groupMods]) => {
                    const currentSelected = editing.data.accessibleModules || ALL_SELLER_MODULE_KEYS;
                    const allGroupSelected = groupMods.every((m) => currentSelected.includes(m.key));

                    return (
                      <div key={groupName} className="bg-white rounded-lg border border-neutral-200 p-3 shadow-xs">
                        <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-neutral-100">
                          <span className="text-xs font-bold uppercase tracking-wider text-neutral-600">{groupName}</span>
                          <button
                            type="button"
                            onClick={() => {
                              if (allGroupSelected) {
                                setPlanField({
                                  accessibleModules: Array.from(
                                    new Set([
                                      ...currentSelected.filter((k) => !groupMods.some((m) => m.key === k)),
                                      "dashboard",
                                      "subscriptions",
                                    ])
                                  ),
                                });
                              } else {
                                const keysToAdd = groupMods.map((m) => m.key);
                                setPlanField({
                                  accessibleModules: Array.from(new Set([...currentSelected, ...keysToAdd])),
                                });
                              }
                            }}
                            className="text-[11px] font-semibold text-[var(--primary-color)] hover:underline"
                          >
                            {allGroupSelected ? "Deselect" : "Select Group"}
                          </button>
                        </div>

                        <div className="space-y-1.5">
                          {groupMods.map((mod) => {
                            const isEssential = mod.isEssential || mod.key === "dashboard" || mod.key === "subscriptions";
                            const isChecked = isEssential || currentSelected.includes(mod.key);
                            return (
                              <label
                                key={mod.key}
                                className={`flex items-center gap-2 p-1.5 rounded-md border text-xs transition-all select-none ${
                                  isEssential
                                    ? "bg-emerald-50 border-emerald-400 text-neutral-900 font-semibold cursor-default"
                                    : isChecked
                                    ? "bg-emerald-50/70 border-emerald-400 text-neutral-900 font-medium shadow-xs cursor-pointer"
                                    : "bg-white border-neutral-200 text-neutral-500 hover:bg-neutral-50 opacity-70 cursor-pointer"
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  disabled={isEssential}
                                  onChange={(e) => {
                                    if (isEssential) return;
                                    const next = e.target.checked
                                      ? [...currentSelected, mod.key]
                                      : currentSelected.filter((k) => k !== mod.key);
                                    setPlanField({ accessibleModules: next });
                                  }}
                                  className="h-3.5 w-3.5 rounded border-neutral-300 text-[var(--primary-color)] focus:ring-[var(--primary-color)] disabled:opacity-60 cursor-pointer"
                                />
                                <span className="flex-1 truncate font-semibold" title={mod.description}>
                                  {mod.label}
                                </span>
                                {isEssential ? (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-200/80 text-emerald-900 font-bold">
                                    Essential
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-neutral-400 font-mono hidden sm:inline">{mod.key}</span>
                                )}
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className={labelClass}>Features shown to sellers</label>
                {editing.data.features.map((feature, i) => (
                  <div key={i} className="flex gap-2 mb-2">
                    <input className={inputClass} value={feature} placeholder="e.g. Priority support"
                      onChange={(e) => setPlanField({ features: editing.data.features.map((f, j) => (j === i ? e.target.value : f)) })} />
                    <button type="button" className="px-3 border border-neutral-300 rounded-lg text-neutral-500"
                      onClick={() => setPlanField({ features: editing.data.features.filter((_, j) => j !== i) })}>✕</button>
                  </div>
                ))}
                <button type="button" onClick={() => setPlanField({ features: [...editing.data.features, ""] })} className="text-sm text-[var(--primary-color)] font-medium">
                  + Add feature
                </button>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={editing.data.isActive} onChange={(e) => setPlanField({ isActive: e.target.checked })} />
                Active (sellers can buy this plan)
              </label>
            </div>
            <div className="px-6 py-4 border-t border-neutral-200 flex justify-end gap-3 bg-neutral-50 shrink-0">
              <button onClick={() => setEditing(null)} disabled={saving} className="px-4 py-2 text-sm border border-neutral-300 rounded-lg bg-white font-medium hover:bg-neutral-50">Cancel</button>
              <button onClick={savePlan} disabled={saving} className="px-5 py-2 text-sm bg-[var(--primary-dark)] hover:bg-[var(--primary-darker)] text-white rounded-lg font-semibold shadow-sm disabled:opacity-50">
                {saving ? "Saving..." : editing.id ? "Update Plan" : "Create Plan"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== ACTIVATE MODAL ===================== */}
      {activateForm && (
        <Modal title="Activate plan for seller" onClose={() => setActivateForm(null)}>
          <p className="text-sm text-neutral-500">For sellers who paid by cash or bank transfer.</p>
          <div>
            <label className={labelClass}>Seller</label>
            <select className={inputClass} value={activateForm.sellerId} onChange={(e) => setActivateForm({ ...activateForm, sellerId: e.target.value })}>
              <option value="">Select seller</option>
              {sellers.map((s: any) => <option key={s._id} value={s._id}>{s.storeName} {s.city ? `(${s.city})` : ""}</option>)}
            </select>
          </div>
          <div>
            <label className={labelClass}>Plan</label>
            <select className={inputClass} value={activateForm.planId} onChange={(e) => setActivateForm({ ...activateForm, planId: e.target.value })}>
              <option value="">Select plan</option>
              {plans.filter((p) => p.isActive).map((p) => (
                <option key={p._id} value={p._id}>{p.name} · {formatINR(p.price)} / {formatDuration(p.durationValue, p.durationUnit)}</option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={activateForm.customDates} onChange={(e) => setActivateForm({ ...activateForm, customDates: e.target.checked })} />
            Choose custom start and end dates (otherwise the plan's duration from today)
          </label>
          {activateForm.customDates && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelClass}>Start date</label>
                <input type="date" className={inputClass} value={activateForm.startDate} onChange={(e) => setActivateForm({ ...activateForm, startDate: e.target.value })} />
              </div>
              <div>
                <label className={labelClass}>End date</label>
                <input type="date" className={inputClass} value={activateForm.endDate} onChange={(e) => setActivateForm({ ...activateForm, endDate: e.target.value })} />
              </div>
            </div>
          )}
          <div>
            <label className={labelClass}>Payment reference</label>
            <input className={inputClass} value={activateForm.reference} placeholder="Receipt / UTR number"
              onChange={(e) => setActivateForm({ ...activateForm, reference: e.target.value })} />
          </div>
          <div className="flex justify-end gap-3">
            <button onClick={() => setActivateForm(null)} className="px-4 py-2 text-sm border border-neutral-300 rounded-lg">Cancel</button>
            <button onClick={submitActivate} className="px-4 py-2 text-sm bg-[var(--primary-dark)] text-white rounded-lg font-semibold">Activate</button>
          </div>
        </Modal>
      )}

      {/* ===================== TRIAL MODAL ===================== */}
      {trialForm && (
        <Modal title="Grant free trial" onClose={() => setTrialForm(null)}>
          <div>
            <label className={labelClass}>Seller</label>
            <select className={inputClass} value={trialForm.sellerId} onChange={(e) => setTrialForm({ ...trialForm, sellerId: e.target.value })}>
              <option value="">Select seller</option>
              {sellers.map((s: any) => <option key={s._id} value={s._id}>{s.storeName} {s.city ? `(${s.city})` : ""}</option>)}
            </select>
          </div>
          <div>
            <label className={labelClass}>Categories</label>
            {headerGroups.length === 0 ? (
              <p className="text-xs text-neutral-500">No categories yet.</p>
            ) : (
              <>
                {/* Whole header categories only: each covers all its categories and subcategories */}
                <div className="max-h-48 overflow-y-auto border border-neutral-200 rounded-lg p-2 space-y-1">
                  {headerGroups.map((group) => {
                    const needsPlan = group.cats.some((c: any) => c.subscriptionEnabled);
                    return (
                      <label key={group.headerId} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={trialForm.headerCategories.includes(group.headerId)}
                          onChange={(e) =>
                            setTrialForm({
                              ...trialForm,
                              headerCategories: e.target.checked
                                ? [...trialForm.headerCategories, group.headerId]
                                : trialForm.headerCategories.filter((id) => id !== group.headerId),
                            })
                          }
                        />
                        <span className="font-medium">{group.headerName}</span>
                        {needsPlan && <span className="text-[11px] text-amber-700">needs a plan</span>}
                      </label>
                    );
                  })}
                </div>
                <p className="text-xs text-neutral-500 mt-1">The trial covers everything in each ticked category, including its subcategories.</p>
              </>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Start date</label>
              <input type="date" className={inputClass} value={trialForm.startDate} onChange={(e) => setTrialForm({ ...trialForm, startDate: e.target.value })} />
            </div>
            <div>
              <label className={labelClass}>End date</label>
              <input type="date" className={inputClass} value={trialForm.endDate} onChange={(e) => setTrialForm({ ...trialForm, endDate: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <button onClick={() => setTrialForm(null)} className="px-4 py-2 text-sm border border-neutral-300 rounded-lg">Cancel</button>
            <button onClick={submitTrial} className="px-4 py-2 text-sm bg-[var(--primary-dark)] text-white rounded-lg font-semibold">Grant trial</button>
          </div>
        </Modal>
      )}

      {/* ===================== EDIT DATES MODAL ===================== */}
      {datesFor && (
        <Modal title="Edit subscription dates" onClose={() => setDatesFor(null)}>
          <p className="text-sm text-neutral-500">{datesFor.label}</p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelClass}>Start date</label>
              <input type="date" className={inputClass} value={datesFor.startDate} onChange={(e) => setDatesFor({ ...datesFor, startDate: e.target.value })} />
            </div>
            <div>
              <label className={labelClass}>End date</label>
              <input type="date" className={inputClass} value={datesFor.endDate} onChange={(e) => setDatesFor({ ...datesFor, endDate: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-3">
            <button onClick={() => setDatesFor(null)} className="px-4 py-2 text-sm border border-neutral-300 rounded-lg">Cancel</button>
            <button onClick={submitDates} className="px-4 py-2 text-sm bg-[var(--primary-dark)] text-white rounded-lg font-semibold">Save dates</button>
          </div>
        </Modal>
      )}

      {/* ===================== EXTEND MODAL ===================== */}
      {extendFor && (
        <Modal title="Extend subscription" onClose={() => setExtendFor(null)}>
          <div>
            <label className={labelClass}>Extra days</label>
            <input type="number" min={1} className={inputClass} value={extendFor.days} onChange={(e) => setExtendFor({ ...extendFor, days: Number(e.target.value) })} />
          </div>
          <div className="flex justify-end gap-3">
            <button onClick={() => setExtendFor(null)} className="px-4 py-2 text-sm border border-neutral-300 rounded-lg">Cancel</button>
            <button onClick={submitExtend} className="px-4 py-2 text-sm bg-[var(--primary-dark)] text-white rounded-lg font-semibold">Extend</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
