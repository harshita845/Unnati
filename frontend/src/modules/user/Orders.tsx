import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { duration, staggerContainer, staggerItem, tapSoft } from '../../lib/motion';

const MotionLink = motion(Link);
import { useOrders } from '../../hooks/useOrders';
import { formatAmount } from '../../utils/priceUtils';


const getCustomerStatusInfo = (status: string) => {
  switch (status) {
    case 'Received':
    case 'Placed':
    case 'Pending':
      return {
        label: 'Order Placed',
        className: 'text-amber-700',
      };
    case 'Accepted':
    case 'Processed':
      return {
        label: 'Preparing',
        className: 'text-blue-700',
      };
    case 'Shipped':
    case 'Picked up':
    case 'Out for Delivery':
    case 'On the way':
      return {
        label: 'Out for Delivery',
        className: 'text-emerald-700',
      };
    case 'Delivered':
      return {
        label: 'Delivered',
        className: 'text-emerald-700',
      };
    case 'Cancelled':
    case 'Rejected':
      return {
        label: 'Cancelled',
        className: 'text-red-600',
      };
    case 'Returned':
    case 'Return Requested':
      return {
        label: 'Returned',
        className: 'text-neutral-500',
      };
    default:
      return {
        label: status || 'Order Placed',
        className: 'text-neutral-500',
      };
  }
};

const formatDate = (dateString: string) => {
  const date = new Date(dateString);
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export default function Orders() {
  const { orders } = useOrders();

  if (orders.length === 0) {
    return (
      <div className="min-h-screen bg-[var(--brand-cream,#FDF9F2)] px-4 md:px-6 lg:px-8 py-16 text-center">
        <motion.div
          className="text-6xl md:text-8xl mb-4"
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1, y: [0, -6, 0] }}
          transition={{ opacity: { duration: duration.base }, scale: { duration: duration.base }, y: { duration: 2.4, ease: 'easeInOut', repeat: Infinity } }}
        >
          📦
        </motion.div>
        <h2 className="text-lg md:text-xl font-semibold text-neutral-900 mb-2">No orders yet</h2>
        <p className="text-[var(--brand-ink-muted,#5B6B60)] mb-6 md:mb-8 md:text-lg">Start shopping to see your orders here!</p>
        <Link
          to="/"
          className="inline-block bg-[var(--brand-green,#236B34)] text-white px-6 md:px-8 py-3 md:py-3.5 rounded-xl font-bold hover:bg-[var(--brand-green-dark,#1B5128)] transition-colors shadow-sm md:text-base"
        >
          Start Shopping
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--brand-cream,#FDF9F2)] pb-24 md:pb-16">
      <div className="px-4 md:px-6 lg:px-8 py-4 md:py-6 bg-white border-b border-[var(--brand-border,#E9E2D3)] mb-4 md:mb-6 sticky top-0 z-10 shadow-sm">
        <h1 className="text-lg md:text-xl font-semibold text-neutral-900">My Orders</h1>
      </div>

      <motion.div
        className="max-w-[1280px] mx-auto px-4 md:px-6 lg:px-8 space-y-3 md:space-y-4"
        variants={staggerContainer(0.05)}
        initial="hidden"
        animate="show"
      >
        {orders.map((order) => {
          const shortId = order.orderNumber || order.id.split('-').slice(-1)[0];
          const statusInfo = getCustomerStatusInfo(order.status);
          return (
            <MotionLink
              key={order.id}
              to={`/orders/${order.id}`}
              variants={staggerItem}
              whileTap={tapSoft}
              className="block bg-white rounded-xl border border-neutral-200 p-4"
            >
              <div className="flex items-start justify-between mb-3">
                <div>
                  <div className="text-sm font-semibold text-[var(--brand-ink,#1C2B20)] mb-1">
                    Order #{shortId}
                  </div>
                  <div className="text-xs text-[var(--brand-ink-muted,#5B6B60)]">{formatDate(order.createdAt)}</div>
                </div>
                <span
                  className={`text-xs font-medium ${statusInfo.className}`}
                >
                  {statusInfo.label}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <div className="text-sm text-[var(--brand-ink-muted,#5B6B60)]">
                  {order.totalItems} {order.totalItems === 1 ? 'item' : 'items'}
                </div>
                <div className="text-base font-semibold text-neutral-900 tabular-nums">
                  ₹{formatAmount(order.totalAmount)}
                </div>
              </div>
            </MotionLink>
          );
        })}
      </motion.div>
    </div>
  );
}
