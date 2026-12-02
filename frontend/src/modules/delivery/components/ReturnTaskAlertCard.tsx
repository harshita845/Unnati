import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import type { ReturnTask } from '../../../services/api/delivery/deliveryService';

interface Props {
  task: ReturnTask;
  onAccept: (id: string) => Promise<unknown>;
  onDecline: (id: string) => Promise<unknown>;
  onLater: (id: string) => void;
  onAccepted: () => void;
}

/** Popup for a new return / replacement pickup offered to this rider. */
export default function ReturnTaskAlertCard({ task, onAccept, onDecline, onLater, onAccepted }: Props) {
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      navigator.vibrate?.([200, 100, 200]);
    } catch {
      // not supported
    }
  }, [task.id]);

  const act = async (kind: 'accept' | 'decline') => {
    setBusy(kind);
    setError('');
    try {
      if (kind === 'accept') {
        await onAccept(task.id);
        onAccepted();
      } else {
        await onDecline(task.id);
      }
    } catch (err: any) {
      setError(err?.message || 'Something went wrong');
    } finally {
      setBusy(null);
    }
  };

  const address = [task.address?.address, task.address?.city].filter(Boolean).join(', ');

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[60] bg-black/50 flex items-end sm:items-center justify-center p-4"
    >
      <motion.div
        initial={{ y: 60, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 60, opacity: 0 }}
        className="bg-white w-full max-w-md rounded-2xl p-5 shadow-2xl"
        role="dialog"
        aria-label={`New ${task.requestType.toLowerCase()} pickup`}
      >
        <div className="flex items-center gap-2 mb-3">
          <span className="text-2xl" aria-hidden>↩️</span>
          <div>
            <p className="text-xs font-bold uppercase text-orange-600">New {task.requestType.toLowerCase()} pickup</p>
            <p className="font-semibold text-neutral-900">#{task.orderNumber}</p>
          </div>
        </div>

        <div className="text-sm text-neutral-700 space-y-1.5 mb-4">
          <p><span className="font-semibold">Item:</span> {task.quantity} × {task.productName}</p>
          {task.requestType === 'Replacement' ? (
            <>
              <p><span className="font-semibold">1. Collect new item at:</span> {task.store?.name || 'Store'}{task.store?.address ? `, ${task.store.address}` : ''}</p>
              <p><span className="font-semibold">2. Swap at:</span> {task.customerName}{address ? `, ${address}` : ''}</p>
              <p><span className="font-semibold">3. Return old item to:</span> the same store</p>
            </>
          ) : (
            <>
              <p><span className="font-semibold">Pick up from:</span> {task.customerName}{address ? `, ${address}` : ''}</p>
              <p><span className="font-semibold">Drop at:</span> {task.store?.name || 'Store'}{task.store?.address ? `, ${task.store.address}` : ''}</p>
            </>
          )}
          <p><span className="font-semibold">Reason:</span> {task.reason}</p>
        </div>

        {error && <p className="text-xs text-red-600 mb-2">{error}</p>}

        <div className="flex gap-2">
          <button
            disabled={!!busy}
            onClick={() => act('decline')}
            className="flex-1 py-3 rounded-xl border border-neutral-300 text-neutral-700 font-semibold disabled:opacity-50"
          >
            {busy === 'decline' ? 'Declining…' : 'Decline'}
          </button>
          <button
            disabled={!!busy}
            onClick={() => act('accept')}
            className="flex-1 py-3 rounded-xl bg-neutral-900 text-white font-semibold disabled:opacity-50"
          >
            {busy === 'accept' ? 'Accepting…' : 'Accept'}
          </button>
        </div>
        <button onClick={() => onLater(task.id)} className="w-full mt-2 text-xs text-neutral-500 underline">
          Decide later (it stays in Return Orders)
        </button>
      </motion.div>
    </motion.div>
  );
}
