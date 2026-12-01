import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';

export interface ReturnRequestAlertData {
  returnId: string;
  requestType: 'Return' | 'Replacement';
  message: string;
}

/**
 * "New return / replacement request" card for the store. Unlike a toast it stays on screen (with
 * the alert sound) until the store opens the request or dismisses it, so it can't be missed.
 */
export default function SellerReturnRequestAlert({
  alert,
  remaining,
  onClose,
}: {
  alert: ReturnRequestAlertData | null;
  remaining: number;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!alert) return;
    audioRef.current?.play().catch(() => undefined);
    try {
      navigator.vibrate?.([200, 100, 200]);
    } catch {
      // not supported
    }
  }, [alert?.returnId]);

  const isReplacement = alert?.requestType === 'Replacement';

  return (
    <>
      <audio ref={audioRef} src="/assets/sound/seller_alert.mp3" preload="auto" />
      <AnimatePresence>
        {alert && (
          <motion.div
            key={alert.returnId}
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-3 left-3 right-3 sm:left-auto sm:right-4 sm:w-96 z-[70] bg-white rounded-2xl shadow-2xl border border-amber-200 overflow-hidden"
            role="alertdialog"
            aria-label={isReplacement ? 'New replacement request' : 'New return request'}
          >
            <div className="bg-amber-500 text-white px-4 py-2 flex items-center justify-between">
              <span className="font-bold text-sm">↩️ {isReplacement ? 'New replacement request' : 'New return request'}</span>
              {remaining > 1 && <span className="text-xs font-semibold">+{remaining - 1} more</span>}
            </div>
            <div className="p-4">
              <p className="text-sm text-neutral-800">{alert.message}</p>
              <div className="flex gap-2 mt-3">
                <button onClick={onClose} className="flex-1 py-2 rounded-xl border border-neutral-300 text-neutral-700 text-sm font-semibold">
                  Dismiss
                </button>
                <button
                  onClick={() => {
                    onClose();
                    navigate(isReplacement ? '/seller/replace-requests' : '/seller/return-requests');
                  }}
                  className="flex-1 py-2 rounded-xl bg-neutral-900 text-white text-sm font-semibold"
                >
                  Review request
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
