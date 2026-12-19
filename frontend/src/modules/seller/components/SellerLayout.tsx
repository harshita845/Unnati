import { ReactNode, useState, useCallback, useEffect } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { ShieldAlert, ArrowLeft, LayoutDashboard, Package, ShoppingBag, Receipt, Menu } from 'lucide-react';
import SellerHeader from './SellerHeader';
import SubscriptionBanner from './SubscriptionBanner';
import StockTransferBanner, { SELLER_STOCK_TRANSFER_EVENT } from './StockTransferBanner';
import SellerSidebar, { usePendingRequestCounts } from './SellerSidebar';
import { useSellerSocket, SellerNotification } from '../hooks/useSellerSocket';
import SellerNotificationAlert from './SellerNotificationAlert';
import SellerReturnRequestAlert, { ReturnRequestAlertData } from './SellerReturnRequestAlert';
import { markNewOrderPopupSeen, useSellerNewOrderPolling } from '../hooks/useSellerNewOrderPolling';
import { useToast } from '../../../context/ToastContext';
import { useAuth } from '../../../context/AuthContext';
import { markReturnRequestAlertSeen, MissedReturnRequest, useSellerReturnRequestPolling } from '../hooks/useSellerReturnRequestPolling';
import { announceReturnRequestsChanged } from '../../../utils/requestEvents';
import { broadcastSellerOrderUpdate } from '../hooks/useSellerOrderUpdates';
import { getStaffSession, normalizeStaffMember, setStaffSession, setStoredStaffList } from '../../../utils/staffSession';
import { getStaff as apiGetStaff } from '../../../services/api/admin/adminStaffService';
import { getSellerProfile } from '../../../services/api/auth/sellerAuthService';
import { getModuleUserData, setModuleUserData } from '../../../utils/moduleAuth';
import { isSellerPathAllowed, SELLER_ACCESSIBILITY_UPDATED_EVENT, SELLER_PLAN_CHANGED_EVENT } from '../../../constants/sellerModules';
import { useLiveTick } from '../../../utils/liveData';

interface SellerLayoutProps {
  children: ReactNode;
}

export default function SellerLayout({ children }: SellerLayoutProps) {
  const location = useLocation();
  const [isSidebarOpen, setIsSidebarOpen] = useState(window.innerWidth >= 1024);
  // New-order popups wait in line, so two orders arriving together each get their own popup
  const { showToast } = useToast();
  const [notificationQueue, setNotificationQueue] = useState<SellerNotification[]>([]);
  const activeNotification = notificationQueue[0] || null;
  const showNewOrderPopup = useCallback((notification: SellerNotification) => {
    const id = String(notification.orderId);
    markNewOrderPopupSeen(id);
    setNotificationQueue((queue) => (queue.some((n) => String(n.orderId) === id) ? queue : [...queue, notification]));
  }, []);
  // New return / replacement requests wait in their own line, shown as a card until dismissed
  const [returnAlerts, setReturnAlerts] = useState<ReturnRequestAlertData[]>([]);
  const showReturnAlert = useCallback((alert: ReturnRequestAlertData) => {
    setReturnAlerts((q) => (q.some((a) => a.returnId === alert.returnId) ? q : [...q, alert]));
    announceReturnRequestsChanged();
  }, []);
  const pendingRequests = usePendingRequestCounts()['/seller/requests'] || 0;
  const [, setStaffSyncTick] = useState(0);
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [accessibilityTick, setAccessibilityTick] = useState(0);

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 1024) {
        setIsSidebarOpen(false);
      } else {
        setIsSidebarOpen(true);
      }
    };

    // Set initial state correctly
    handleResize();

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleNotificationReceived = useCallback((notification: SellerNotification) => {
    // Stock sent to (or cancelled for) this store: the waiting-transfer banner and list refresh
    if (notification.type === 'STOCK_TRANSFER' || notification.type === 'STOCK_TRANSFER_CANCELLED') {
      window.dispatchEvent(new CustomEvent(SELLER_STOCK_TRANSFER_EVENT, { detail: notification.type === 'STOCK_TRANSFER' ? 'arrived' : 'cancelled' }));
      return;
    }
    // A customer asked to return / replace one of this store's items
    if (notification.type === 'RETURN_REQUEST') {
      const returnId = String((notification as any).returnId || notification.orderId || Date.now());
      markReturnRequestAlertSeen(returnId);
      showReturnAlert({
        returnId,
        requestType: notification.requestType === 'Replacement' ? 'Replacement' : 'Return',
        message: notification.message || `Order #${notification.orderNumber}`,
      });
      return;
    }
    // A pickup moved on (rider accepted / item picked up / handed over): refresh the request pages,
    // and when the item is on its way, tell the store its handover code
    if ((notification.type as string) === 'RETURN_UPDATED') {
      if (notification.message) showToast(notification.message, 'info');
      announceReturnRequestsChanged();
      return;
    }
    // Every change refreshes open order pages; only a new order needs the store's attention
    broadcastSellerOrderUpdate(notification);
    if (notification.type === 'NEW_ORDER') showNewOrderPopup(notification);
  }, [showNewOrderPopup, showToast, showReturnAlert]);

  useSellerSocket(handleNotificationReceived);
  // Backup: catches new orders the socket missed (it was reconnecting, or sockets are off)
  useSellerNewOrderPolling(useCallback((notification: SellerNotification) => {
    broadcastSellerOrderUpdate(notification);
    showNewOrderPopup(notification);
  }, [showNewOrderPopup]));
  // Backup: return / replacement requests the socket missed
  useSellerReturnRequestPolling(useCallback((request: MissedReturnRequest) => {
    showReturnAlert(request);
  }, [showReturnAlert]));

  // The admin approved the store or changed its plan, or the owner changed a staff role
  const accessTick = useLiveTick(['sellers', 'subscriptions', 'staff'], { minIntervalMs: 10000 });

  useEffect(() => {
    let isMounted = true;

    const syncStaffPermissions = async () => {
      const activeSession = getStaffSession('seller');
      if (!activeSession) return;

      try {
        const response = await apiGetStaff();
        if (!response.success || !Array.isArray(response.data)) return;

        const mapped = response.data.map((item: any) =>
          normalizeStaffMember({
            id: item._id || item.id,
            name: item.name,
            phone: item.phone,
            role: item.role,
            commission: item.commission ?? 0,
            permissions: item.permissions,
          })
        );

        setStoredStaffList('seller', mapped);

        const matched = mapped.find(
          (member) => member.id === activeSession.id || member.phone === activeSession.phone
        );
        if (!matched) {
          // Removed from Manage Staff: sign this browser out completely, so it doesn't fall back to the owner's login
          if (isMounted) {
            logout();
            navigate('/seller/staff-login', { replace: true });
          }
          return;
        }

        setStaffSession('seller', matched);
        if (isMounted) {
          setStaffSyncTick((tick) => tick + 1);
        }
      } catch {
        // keep current session if sync request fails
      }
    };

    const syncSellerAccessibility = async () => {
      try {
        const response = await getSellerProfile();
        if (response.success && response.data) {
          const current = getModuleUserData('seller') || {};
          const updated = {
            ...current,
            ...response.data,
            accessibleModules: response.data.accessibleModules,
          };
          setModuleUserData(updated, 'seller');
          if (isMounted) {
            setAccessibilityTick((t) => t + 1);
            window.dispatchEvent(new CustomEvent(SELLER_ACCESSIBILITY_UPDATED_EVENT, { detail: response.data.accessibleModules }));
          }
        }
      } catch {
        // silent catch if network issue
      }
    };

    syncStaffPermissions();
    syncSellerAccessibility();
    // A plan was just bought / renewed: re-read what it unlocks
    window.addEventListener(SELLER_PLAN_CHANGED_EVENT, syncSellerAccessibility);

    return () => {
      isMounted = false;
      window.removeEventListener(SELLER_PLAN_CHANGED_EVENT, syncSellerAccessibility);
    };
  }, [accessTick]);

  const user = getModuleUserData('seller');
  const accessibleModules = Array.isArray(user?.accessibleModules) ? user.accessibleModules : null;
  const isCurrentRouteAllowed = isSellerPathAllowed(location.pathname, location.search, accessibleModules);

  const toggleSidebar = () => {
    setIsSidebarOpen(!isSidebarOpen);
  };

  const closeNotification = () => {
    setNotificationQueue((queue) => queue.slice(1));
  };

  return (
    <div className="flex h-screen overflow-hidden bg-[#F5F7F4] premium-theme">
      {/* Real-time Notification Alert */}
      <SellerNotificationAlert
        notification={activeNotification}
        onClose={closeNotification}
      />
      {/* Return / replacement request (waits while a new-order popup is open) */}
      <SellerReturnRequestAlert
        alert={activeNotification ? null : returnAlerts[0] || null}
        remaining={returnAlerts.length}
        onClose={() => setReturnAlerts((q) => q.slice(1))}
      />

      {/* Overlay for mobile */}
      {isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black bg-opacity-50 z-40 lg:hidden"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* Sidebar - Fixed */}
      <div
        className={`fixed left-0 top-0 h-screen z-50 transition-transform duration-300 ease-in-out w-72 ${
          isSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <SellerSidebar onClose={() => setIsSidebarOpen(false)} />
      </div>

      {/* Main Content */}
      <div
        className={`flex-1 flex flex-col transition-all duration-300 w-full min-w-0 ${
          isSidebarOpen ? 'lg:pl-72' : ''
        }`}
      >
        {/* Header */}
        <SellerHeader onMenuClick={toggleSidebar} isSidebarOpen={isSidebarOpen} />

        {/* Page Content */}
        <main className="flex-1 overflow-y-auto p-3 sm:p-4 md:p-6 pb-20 lg:pb-6 bg-[#F5F7F4]">
          <SubscriptionBanner />
          <StockTransferBanner />
          {!isCurrentRouteAllowed ? (
            <div className="max-w-2xl mx-auto my-12 p-8 bg-white border border-neutral-200 rounded-2xl shadow-sm text-center">
              <div className="w-16 h-16 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto mb-4 border border-amber-200">
                <ShieldAlert className="w-8 h-8" />
              </div>
              <h2 className="text-xl font-bold text-neutral-900 mb-2">Module Access Restricted</h2>
              <p className="text-sm text-neutral-600 mb-6 max-w-md mx-auto">
                Your store administrator has customized module access for your seller account. This section is currently disabled.
              </p>
              <div className="flex items-center justify-center gap-3">
                <Link
                  to="/seller"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[var(--primary-color)] text-white text-sm font-semibold hover:opacity-95 shadow-sm transition-all"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Return to Dashboard
                </Link>
              </div>
            </div>
          ) : (
            children
          )}
        </main>

        {/* Mobile Bottom Navigation */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-neutral-200 px-2 py-1.5 flex items-center justify-around shadow-[0_-4px_20px_rgba(0,0,0,0.06)]">
          <Link
            to="/seller"
            className={`flex flex-col items-center py-1 px-2.5 rounded-xl text-[11px] font-bold transition-all active:scale-95 ${
              location.pathname === '/seller'
                ? 'text-[var(--primary-dark)] bg-[var(--primary-alpha-10)]'
                : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            <LayoutDashboard className="w-5 h-5 mb-0.5" />
            <span>Home</span>
          </Link>
          <Link
            to="/seller/orders"
            className={`flex flex-col items-center py-1 px-2.5 rounded-xl text-[11px] font-bold transition-all active:scale-95 ${
              location.pathname.startsWith('/seller/orders')
                ? 'text-[var(--primary-dark)] bg-[var(--primary-alpha-10)]'
                : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            <Package className="w-5 h-5 mb-0.5" />
            <span>Orders</span>
          </Link>
          <Link
            to="/seller/product/list"
            className={`flex flex-col items-center py-1 px-2.5 rounded-xl text-[11px] font-bold transition-all active:scale-95 ${
              location.pathname.startsWith('/seller/product')
                ? 'text-[var(--primary-dark)] bg-[var(--primary-alpha-10)]'
                : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            <ShoppingBag className="w-5 h-5 mb-0.5" />
            <span>Products</span>
          </Link>
          <Link
            to="/seller/pos/orders"
            className={`flex flex-col items-center py-1 px-2.5 rounded-xl text-[11px] font-bold transition-all active:scale-95 ${
              location.pathname.startsWith('/seller/pos')
                ? 'text-[var(--primary-dark)] bg-[var(--primary-alpha-10)]'
                : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            <Receipt className="w-5 h-5 mb-0.5" />
            <span>POS</span>
          </Link>
          <button
            onClick={toggleSidebar}
            type="button"
            className="flex flex-col items-center py-1 px-2.5 rounded-xl text-[11px] font-bold text-neutral-500 hover:text-neutral-800 transition-all active:scale-95"
          >
            <span className="relative">
              <Menu className="w-5 h-5 mb-0.5" />
              {pendingRequests > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center" aria-label={`${pendingRequests} requests waiting`}>
                  {pendingRequests}
                </span>
              )}
            </span>
            <span>Menu</span>
          </button>
        </nav>
      </div>
    </div>
  );
}

