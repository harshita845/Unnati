import { useEffect, useRef } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { getReturnRequests } from '../../../services/api/returnService';

/**
 * Backup for the "New return / replacement request" alert. The alert normally arrives over the
 * socket, but if the socket was down when the customer sent the request (backend restart, network
 * drop, sleeping phone) the store never heard about it. This checks every 30 seconds, and when the
 * seller comes back to the tab, for pending requests it hasn't announced yet.
 */

const POLL_MS = 30_000;
/** Only requests this recent are announced; older ones are already in the requests list. */
const MAX_AGE_MS = 24 * 60 * 60_000;
const SEEN_KEY = 'seller_return_request_alerts_seen';
const MAX_SEEN = 300;

const readSeen = (): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

/** Record that this request was announced, so the socket and the check never both announce it. */
export const markReturnRequestAlertSeen = (returnId: string) => {
  if (!returnId) return;
  try {
    const seen = readSeen().filter((id) => id !== String(returnId));
    seen.push(String(returnId));
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-MAX_SEEN)));
  } catch {
    // storage unavailable: worst case an alert can repeat
  }
};

export interface MissedReturnRequest {
  returnId: string;
  requestType: 'Return' | 'Replacement';
  message: string;
}

export const useSellerReturnRequestPolling = (onNewRequest: (request: MissedReturnRequest) => void) => {
  const { user, isAuthenticated } = useAuth();
  const onNewRequestRef = useRef(onNewRequest);
  onNewRequestRef.current = onNewRequest;

  useEffect(() => {
    if (!isAuthenticated || !user || user.userType !== 'Seller') return;
    let cancelled = false;
    let running = false;

    const check = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        const res: any = await getReturnRequests({ status: 'Pending', page: 1, limit: 20 } as any);
        const list: any[] = Array.isArray(res?.data) ? res.data : [];
        const seen = new Set(readSeen());
        const cutoff = Date.now() - MAX_AGE_MS;
        for (const req of list) {
          if (cancelled) return;
          const id = String(req.id || req._id || '');
          if (!id || seen.has(id)) continue;
          markReturnRequestAlertSeen(id);
          // createdAt is exact; older backends only send the day ("12/01/2026")
          const createdAt = new Date(req.createdAt || req.date || NaN).getTime();
          if (!Number.isFinite(createdAt) || createdAt < cutoff) continue;
          const requestType = req.requestType === 'Replacement' ? 'Replacement' : 'Return';
          onNewRequestRef.current({
            returnId: id,
            requestType,
            message: `${req.customerName || 'A customer'} — ${req.quantity || 1} × ${req.productName || req.product || 'item'} (order #${req.orderId}). Reason: ${req.returnReason || 'not given'}`,
          });
        }
      } catch {
        // offline or logged out: try again on the next tick
      } finally {
        running = false;
      }
    };

    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };

    void check();
    const timer = setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [isAuthenticated, user?.id, user?.userType]);
};
