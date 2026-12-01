import { useEffect, useRef } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { getOrderById, getOrders } from '../../../services/api/orderService';
import type { SellerNotification } from './useSellerSocket';

/**
 * Backup for the "New order" popup. The popup normally arrives over the socket, but the socket can
 * be down (backend restarting, network drop, sleeping phone, or hosting without websockets), and any
 * order placed in that gap would never pop up. This checks for new orders every 20 seconds and
 * whenever the seller comes back to the tab, and raises the popup for any it hasn't shown yet.
 */

const POLL_MS = 20_000;
/** Only orders this recent pop up; older waiting orders are already visible in the order list. */
const MAX_AGE_MS = 30 * 60_000;
const SEEN_KEY = 'seller_new_order_popups_seen';
const MAX_SEEN = 300;

const readSeen = (): string[] => {
  try {
    const parsed = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
};

export const hasSeenNewOrderPopup = (orderId: string) => readSeen().includes(String(orderId));

/** Record that this order's popup was shown, so neither the socket nor the poll shows it twice. */
export const markNewOrderPopupSeen = (orderId: string) => {
  try {
    const seen = readSeen().filter((id) => id !== String(orderId));
    seen.push(String(orderId));
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-MAX_SEEN)));
  } catch {
    // storage unavailable: worst case a popup can repeat
  }
};

const toNotification = (detail: any): SellerNotification => {
  const addr = detail.deliveryAddress || {};
  const items = Array.isArray(detail.items) ? detail.items : [];
  return {
    type: 'NEW_ORDER',
    orderId: String(detail.id),
    orderNumber: detail.orderNumber,
    status: detail.status,
    paymentStatus: detail.paymentStatus,
    customer: {
      name: detail.customerName || addr.name || 'Customer',
      email: detail.customerEmail || '',
      phone: detail.customerPhone || addr.phone || '',
      address: { address: addr.address || '', city: addr.city || '', state: addr.state, pincode: addr.pincode || '' },
    },
    items: items.map((it: any) => ({
      productName: it.product,
      quantity: Number(it.qty) || 0,
      price: Number(it.price) || 0,
      total: Number(it.subtotal) || 0,
      variation: it.unit || undefined,
    })),
    totalAmount: items.reduce((sum: number, it: any) => sum + (Number(it.subtotal) || 0), 0) || Number(detail.grandTotal) || 0,
    timestamp: new Date(),
  };
};

export const useSellerNewOrderPolling = (onNewOrder: (notification: SellerNotification) => void) => {
  const { user, isAuthenticated } = useAuth();
  const onNewOrderRef = useRef(onNewOrder);
  onNewOrderRef.current = onNewOrder;

  useEffect(() => {
    if (!isAuthenticated || !user || user.userType !== 'Seller') return;
    let cancelled = false;
    let running = false;

    const check = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        const res = await getOrders({ status: 'Received', limit: 10, sortBy: 'createdAt', sortOrder: 'desc' });
        const orders = Array.isArray(res?.data) ? res.data : [];
        const cutoff = Date.now() - MAX_AGE_MS;
        for (const order of orders) {
          if (cancelled) return;
          const id = String(order.id);
          if (hasSeenNewOrderPopup(id)) continue;
          const createdAt = order.createdAt ? new Date(order.createdAt).getTime() : NaN;
          if (!Number.isFinite(createdAt) || createdAt < cutoff) continue;

          const detail: any = (await getOrderById(id))?.data;
          if (!detail || cancelled) continue;
          // Already accepted by this store (other stores may still be pending): nothing to alert
          if (detail.sellerProgress?.acceptedAt) {
            markNewOrderPopupSeen(id);
            continue;
          }
          markNewOrderPopupSeen(id);
          onNewOrderRef.current(toNotification(detail));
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
