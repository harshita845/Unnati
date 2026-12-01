/**
 * Pickup details on a store's return / replacement request: the customer's photos, who is
 * collecting the item, and the handover code the store gives the rider when the item arrives.
 */
interface Props {
  request: {
    status?: string;
    description?: string;
    images?: string[];
    handoverCode?: string;
    riderName?: string;
    riderPhone?: string;
    rejectionReason?: string;
  };
}

const STAGE_TEXT: Record<string, string> = {
  Approved: 'Approved — waiting for a delivery partner to accept the pickup.',
  Processing: 'A delivery partner is on the way to collect the item from the customer.',
  'Picked Up': 'The item has been collected and is on its way to your store.',
  Completed: 'The item was handed over to your store. This request is complete.',
};

export default function ReturnPickupPanel({ request }: Props) {
  const images = (request.images || []).filter(Boolean);
  const stage = STAGE_TEXT[request.status || ''];
  return (
    <div className="space-y-3">
      {request.description && (
        <div className="p-3 rounded-xl border border-neutral-200 bg-white">
          <div className="text-xs font-bold text-neutral-600 uppercase tracking-wider mb-1">Customer's comment</div>
          <p className="text-sm text-neutral-700">{request.description}</p>
        </div>
      )}

      {images.length > 0 && (
        <div className="p-3 rounded-xl border border-neutral-200 bg-white">
          <div className="text-xs font-bold text-neutral-600 uppercase tracking-wider mb-2">Photos from customer</div>
          <div className="flex gap-2 flex-wrap">
            {images.map((src) => (
              <a key={src} href={src} target="_blank" rel="noreferrer" title="Open full size">
                <img src={src} alt="Customer photo of the item" className="h-20 w-20 object-cover rounded-lg border border-neutral-200 hover:opacity-90" />
              </a>
            ))}
          </div>
        </div>
      )}

      {request.status === 'Rejected' && request.rejectionReason && (
        <div className="p-3 rounded-xl border border-rose-100 bg-rose-50/60 text-sm text-rose-800">
          <span className="font-semibold">Rejected:</span> {request.rejectionReason}
        </div>
      )}

      {stage && (
        <div className="p-3 rounded-xl border border-blue-100 bg-blue-50/60">
          <div className="text-xs font-bold text-blue-800 uppercase tracking-wider mb-1">Pickup</div>
          <p className="text-sm text-neutral-700">{stage}</p>
          {request.riderName && (
            <p className="text-sm text-neutral-700 mt-1">
              Delivery partner: <span className="font-semibold">{request.riderName}</span>
              {request.riderPhone && (
                <> · <a href={`tel:${request.riderPhone}`} className="text-blue-700 font-semibold">{request.riderPhone}</a></>
              )}
            </p>
          )}
          {request.handoverCode && (
            <div className="mt-3 flex items-center gap-3">
              <div className="text-3xl font-extrabold tracking-[0.3em] text-neutral-900 bg-white border-2 border-dashed border-blue-300 rounded-xl px-4 py-2">
                {request.handoverCode}
              </div>
              <p className="text-xs text-neutral-600">
                Handover code. Check the item when the delivery partner brings it, then tell them this code to finish the return.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
