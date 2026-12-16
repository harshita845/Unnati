import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CustomerReturnRequest, getOrderReturnRequests } from "../../../services/api/customerOrderService";
import { useLiveReload } from "../../../utils/liveData";
import { uploadImage } from "../../../services/api/uploadService";

/**
 * Customer side of returns / replacements on the order page: the photo picker used by both
 * request forms, and a live card per request (status steps, who is coming, and the pickup code
 * to give the delivery partner).
 */

const ACTIVE = new Set(["Pending", "Approved", "Processing", "Picked Up"]);
const POLL_MS = 20_000;
export const MAX_REQUEST_PHOTOS = 5;

/** Requests for this order; re-checks every 20s while one is still moving. */
export function useOrderReturnRequests(orderId: string | undefined, enabled: boolean) {
  const [requests, setRequests] = useState<CustomerReturnRequest[]>([]);
  const load = useCallback(async () => {
    if (!orderId) return;
    try {
      setRequests(await getOrderReturnRequests(orderId));
    } catch {
      // keep what we have; next check retries
    }
  }, [orderId]);

  const hasActive = requests.some((r) => ACTIVE.has(r.status));
  useEffect(() => {
    if (!enabled) return;
    void load();
  }, [enabled, load]);

  useEffect(() => {
    if (!enabled || !hasActive) return;
    const timer = setInterval(load, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, hasActive, load]);

  useLiveReload(["returns"], () => enabled && load());

  /** Order items that already have an open (or finished) request can't be requested again */
  const blockedItemIds = useMemo(
    () => new Set(requests.filter((r) => r.status !== "Rejected").map((r) => r.orderItemId)),
    [requests]
  );
  return { requests, reload: load, blockedItemIds };
}

/** Upload the chosen photos; returns their https links. */
export async function uploadRequestPhotos(files: File[]): Promise<string[]> {
  const urls: string[] = [];
  for (const file of files.slice(0, MAX_REQUEST_PHOTOS)) {
    const result = await uploadImage(file, "returns");
    urls.push(result.secureUrl || result.url);
  }
  return urls;
}

export function RequestPhotoPicker({
  files,
  onChange,
  required,
}: {
  files: File[];
  onChange: (files: File[]) => void;
  required?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  return (
    <div className="mb-4">
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Photos of the item {required ? <span className="text-red-600">(required)</span> : <span className="text-gray-400">(optional)</span>}
      </label>
      <p className="text-xs text-gray-500 mb-2">Show the damage or the wrong item. Up to {MAX_REQUEST_PHOTOS} photos.</p>
      <div className="flex flex-wrap gap-2">
        {previews.map((src, i) => (
          <div key={src} className="relative h-16 w-16">
            <img src={src} alt={`Photo ${i + 1}`} className="h-16 w-16 rounded-lg object-cover border" />
            <button
              type="button"
              aria-label="Remove photo"
              onClick={() => onChange(files.filter((_, j) => j !== i))}
              className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-black/70 text-white text-xs leading-5"
            >
              ×
            </button>
          </div>
        ))}
        {files.length < MAX_REQUEST_PHOTOS && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="h-16 w-16 rounded-lg border-2 border-dashed border-gray-300 text-gray-500 text-xs flex flex-col items-center justify-center hover:border-gray-400"
          >
            <span className="text-xl leading-none">📷</span>
            Add
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = Array.from(e.target.files || []).filter((f) => f.type.startsWith("image/"));
          onChange([...files, ...picked].slice(0, MAX_REQUEST_PHOTOS));
          e.target.value = "";
        }}
      />
    </div>
  );
}

const RETURN_STEPS = ["Requested", "Approved", "Picked up", "Done"];
const REPLACEMENT_STEPS = ["Requested", "Approved", "On the way", "Exchanged", "Done"];
const stepsFor = (r: CustomerReturnRequest) => (r.requestType === "Replacement" ? REPLACEMENT_STEPS : RETURN_STEPS);
const stepIndex = (r: CustomerReturnRequest) => {
  if (r.requestType === "Replacement") {
    if (r.status === "Completed") return 4;
    if (r.status === "Picked Up") return 3;
    if (r.newItemCollected) return 2;
    return r.status === "Approved" || r.status === "Processing" ? 1 : 0;
  }
  return r.status === "Completed" ? 3 : r.status === "Picked Up" ? 2 : r.status === "Approved" || r.status === "Processing" ? 1 : 0;
};

function describe(r: CustomerReturnRequest): string {
  const what = r.requestType === "Replacement" ? "replacement" : "return";
  if (r.requestType === "Replacement") {
    switch (r.status) {
      case "Approved":
        return "Approved. A new item has been set aside for you; we're assigning a delivery partner.";
      case "Processing":
        return r.newItemCollected
          ? `${r.rider?.name || "The delivery partner"} has your new item and is on the way. Keep the old one ready.`
          : `${r.rider?.name || "A delivery partner"} is collecting your new item from the store.`;
      case "Picked Up":
        return "Exchanged. You have the new item; the old one is going back to the store.";
      case "Completed":
        return "Replacement complete.";
    }
  }
  switch (r.status) {
    case "Pending":
      return `The store is reviewing your ${what} request.`;
    case "Approved":
      return "Approved. We're assigning a delivery partner to collect the item.";
    case "Processing":
      return r.rider ? `${r.rider.name} is coming to collect the item.` : "A delivery partner is coming to collect the item.";
    case "Picked Up":
      return "The item was collected and is on its way back to the store.";
    case "Completed":
      return r.requestType === "Replacement"
        ? "The store received the item. Your replacement is being sent."
        : `The store received the item.${r.refundAmount ? ` ₹${r.refundAmount} refunded.` : " Your refund has been issued."}`;
    case "Rejected":
      return `Declined${r.rejectionReason ? `: ${r.rejectionReason}` : "."}`;
    default:
      return r.status;
  }
}

export function ReturnRequestCards({ requests }: { requests: CustomerReturnRequest[] }) {
  if (!requests.length) return null;
  return (
    <div className="mt-4 space-y-3">
      {requests.map((r) => {
        const step = stepIndex(r);
        const rejected = r.status === "Rejected";
        return (
          <div key={r.id} className="bg-white rounded-xl border border-[var(--brand-border,#E9E2D3)] p-4">
            <div className="flex justify-between items-start gap-2 mb-2">
              <div>
                <p className="text-xs font-bold uppercase text-gray-500">{r.requestType} request</p>
                <p className="font-semibold text-gray-900 text-sm">{r.quantity} × {r.productName}</p>
              </div>
              <span
                className={`px-2 py-1 rounded text-[11px] font-bold uppercase ${
                  rejected ? "bg-red-100 text-red-700" : r.status === "Completed" ? "bg-green-100 text-green-800" : "bg-yellow-100 text-yellow-800"
                }`}
              >
                {r.status}
              </span>
            </div>

            {!rejected && (
              <div className="flex items-center gap-1 mb-2" aria-label={`Step ${step + 1} of ${stepsFor(r).length}`}>
                {stepsFor(r).map((label, i) => (
                  <div key={label} className="flex-1">
                    <div className={`h-1.5 rounded-full ${i <= step ? "bg-[var(--brand-green,#236B34)]" : "bg-gray-200"}`} />
                    <p className={`text-[10px] mt-1 ${i <= step ? "text-gray-800 font-semibold" : "text-gray-400"}`}>{label}</p>
                  </div>
                ))}
              </div>
            )}

            <p className="text-sm text-gray-700">{describe(r)}</p>

            {r.rider?.phone && (r.status === "Processing" || (r.requestType === "Replacement" && r.status === "Approved")) && (
              <a href={`tel:${r.rider.phone}`} className="inline-block mt-1 text-sm font-semibold text-[var(--brand-green,#236B34)]">
                Call {r.rider.name}
              </a>
            )}

            {r.pickupOtp && (
              <div className="mt-3 flex items-center gap-3 bg-[var(--brand-cream,#FDF9F2)] border border-dashed border-[var(--brand-green,#236B34)] rounded-xl p-3">
                <div className="text-2xl font-extrabold tracking-[0.3em] text-gray-900">{r.pickupOtp}</div>
                <p className="text-xs text-gray-600">
                  {r.requestType === "Replacement"
                    ? "Your code. Give it to the delivery partner only after you've received and checked the new item."
                    : "Pickup code. Give it to the delivery partner only after you hand over the item."}
                </p>
              </div>
            )}

            {r.images?.length > 0 && (
              <div className="flex gap-2 mt-3">
                {r.images.map((src) => (
                  <a key={src} href={src} target="_blank" rel="noreferrer">
                    <img src={src} alt="Your photo of the item" className="h-12 w-12 rounded-lg object-cover border" />
                  </a>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
