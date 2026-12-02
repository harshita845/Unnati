import { useState } from 'react';
import { setReturnCondition } from '../../../services/api/returnService';
import { useToast } from '../../../context/ToastContext';
import { announceReturnRequestsChanged } from '../../../utils/requestEvents';

/**
 * Pickup details on a store's return / replacement request: the customer's photos, who is
 * collecting the item, and the codes the store gives the rider:
 *  - Replacement: a collect code when the rider takes the NEW item from the store
 *  - Both: when the old item comes back, the store checks it (Good / Damaged) and then sees the
 *    handover code that finishes the request
 */
interface Props {
  request: {
    id?: string;
    requestType?: string;
    status?: string;
    description?: string;
    images?: string[];
    handoverCode?: string;
    storePickupCode?: string;
    newItemCollected?: boolean;
    restock?: boolean | null;
    riderName?: string;
    riderPhone?: string;
    rejectionReason?: string;
  };
}

const stageText = (r: Props['request']): string | null => {
  const rep = r.requestType === 'Replacement';
  switch (r.status) {
    case 'Approved':
      return rep
        ? 'Approved — one new unit has been set aside. Waiting for a delivery partner to accept.'
        : 'Approved — waiting for a delivery partner to accept the pickup.';
    case 'Processing':
      if (rep) {
        return r.newItemCollected
          ? 'The delivery partner has the new item and is going to the customer to swap it.'
          : 'A delivery partner is coming to your store to collect the new item.';
      }
      return 'A delivery partner is on the way to collect the item from the customer.';
    case 'Picked Up':
      return rep
        ? 'Swap done. The old item is on its way back to your store.'
        : 'The item has been collected and is on its way to your store.';
    case 'Completed':
      return rep ? 'The old item was returned to your store. Replacement complete.' : 'The item was handed over to your store. This request is complete.';
    default:
      return null;
  }
};

function CodeBox({ code, text }: { code: string; text: string }) {
  return (
    <div className="mt-3 flex items-center gap-3">
      <div className="text-3xl font-extrabold tracking-[0.3em] text-neutral-900 bg-white border-2 border-dashed border-blue-300 rounded-xl px-4 py-2">
        {code}
      </div>
      <p className="text-xs text-neutral-600">{text}</p>
    </div>
  );
}

export default function ReturnPickupPanel({ request }: Props) {
  const { showToast } = useToast();
  const [saving, setSaving] = useState(false);
  const [localCode, setLocalCode] = useState('');
  const images = (request.images || []).filter(Boolean);
  const stage = stageText(request);
  const handoverCode = request.handoverCode || localCode;
  const awaitingCheck = request.status === 'Picked Up' && (request.restock === null || request.restock === undefined) && !localCode;

  const markCondition = async (restock: boolean) => {
    if (!request.id) return;
    setSaving(true);
    try {
      const res = await setReturnCondition(request.id, restock);
      setLocalCode(res.data?.handoverCode || '');
      showToast(res.message || 'Saved', 'success');
      announceReturnRequestsChanged();
    } catch (err: any) {
      showToast(err?.response?.data?.message || err?.message || 'Could not save', 'error');
    } finally {
      setSaving(false);
    }
  };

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
          <div className="text-xs font-bold text-blue-800 uppercase tracking-wider mb-1">
            {request.requestType === 'Replacement' ? 'Replacement' : 'Pickup'}
          </div>
          <p className="text-sm text-neutral-700">{stage}</p>
          {request.riderName && (
            <p className="text-sm text-neutral-700 mt-1">
              Delivery partner: <span className="font-semibold">{request.riderName}</span>
              {request.riderPhone && (
                <> · <a href={`tel:${request.riderPhone}`} className="text-blue-700 font-semibold">{request.riderPhone}</a></>
              )}
            </p>
          )}

          {request.storePickupCode && (
            <CodeBox
              code={request.storePickupCode}
              text="Collect code. Pack the new item; when the delivery partner comes for it, hand it over and tell them this code."
            />
          )}

          {awaitingCheck && (
            <div className="mt-3">
              <p className="text-sm font-semibold text-neutral-800 mb-2">
                When the delivery partner brings the item, check it:
              </p>
              <div className="flex gap-2">
                <button
                  disabled={saving}
                  onClick={() => markCondition(true)}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Good — put back in stock
                </button>
                <button
                  disabled={saving}
                  onClick={() => markCondition(false)}
                  className="flex-1 py-2.5 rounded-xl bg-amber-600 text-white text-xs font-semibold disabled:opacity-50"
                >
                  Damaged — don't restock
                </button>
              </div>
              <p className="text-[11px] text-neutral-500 mt-1">The handover code appears after you choose.</p>
            </div>
          )}

          {request.status === 'Picked Up' && handoverCode && (
            <CodeBox code={handoverCode} text="Handover code. Tell the delivery partner this code to finish." />
          )}
        </div>
      )}
    </div>
  );
}
