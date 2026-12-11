import Order from "../models/Order";
import OrderItem from "../models/OrderItem";
import Delivery from "../models/Delivery";
import { sendNotification } from "./notificationService";

/**
 * Order notifications (bell + push) for the people involved in an order, each in their own app:
 *  - customer: every step of their order (customer app)
 *  - store(s): new order, picked up, delivered, cancelled (seller app)
 *  - rider: new offers, assigned by admin, cancelled (delivery app)
 *
 * Works without a live socket (serverless) and never throws: a failed notification must not fail
 * the order update. Each event has a dedupe key, so an event reported twice notifies once.
 */

type Who = "Customer" | "Seller" | "Delivery";

const safe = async (who: Who, id: unknown, title: string, message: string, opts: Parameters<typeof sendNotification>[4]) => {
  if (!id) return;
  try {
    await sendNotification(who, String(id), title, message, opts);
  } catch (err: any) {
    console.error(`[ORDER NOTIFY] ${who} ${String(id)}: ${err?.message || err}`);
  }
};

const loadOrder = (orderId: unknown) =>
  Order.findById(orderId).select("orderNumber customer deliveryBoy status customerName").lean() as Promise<any>;

const sellersOf = async (orderId: unknown): Promise<string[]> =>
  (await OrderItem.distinct("seller", { order: orderId })).map(String);

const CUSTOMER_TEXT: Record<string, (n: string) => { title: string; message: string }> = {
  Processed: (n) => ({ title: "Order accepted", message: `The store accepted your order #${n} and is preparing it.` }),
  "Ready for pickup": (n) => ({ title: "Order packed", message: `Your order #${n} is packed and waiting for the delivery partner.` }),
  "Picked up": (n) => ({ title: "Order picked up", message: `The delivery partner has picked up your order #${n}.` }),
  "Out for Delivery": (n) => ({ title: "Out for delivery", message: `Your order #${n} is on its way to you. Keep your delivery code ready.` }),
  Delivered: (n) => ({ title: "Order delivered", message: `Your order #${n} has been delivered. Thank you for shopping with Unnati!` }),
  Cancelled: (n) => ({ title: "Order cancelled", message: `Your order #${n} has been cancelled.` }),
  Rejected: (n) => ({ title: "Order rejected", message: `Sorry, your order #${n} could not be accepted by the store.` }),
};

const SELLER_TEXT: Record<string, (n: string) => { title: string; message: string }> = {
  Delivered: (n) => ({ title: "Order delivered", message: `Order #${n} has been delivered to the customer.` }),
  Cancelled: (n) => ({ title: "Order cancelled", message: `Order #${n} has been cancelled.` }),
  Rejected: (n) => ({ title: "Order rejected", message: `Order #${n} was rejected.` }),
};

/**
 * The order reached a new status: tell the customer, the stores (for the steps they care about)
 * and the rider (when it was cancelled under them).
 */
export const notifyOrderStatus = async (orderId: unknown, status?: string) => {
  try {
    const order = await loadOrder(orderId);
    if (!order) return;
    const st = status || order.status;
    const n = order.orderNumber;
    const id = String(order._id);
    const ended = st === "Cancelled" || st === "Rejected";

    const c = CUSTOMER_TEXT[st];
    if (c) {
      const t = c(n);
      await safe("Customer", order.customer, t.title, t.message, {
        type: "Order",
        link: `/orders/${id}`,
        priority: ended ? "High" : "Medium",
        pushType: "ORDER_STATUS",
        dedupeKey: `order:${id}:status:${st}:customer`,
      });
    }

    const s = SELLER_TEXT[st];
    if (s) {
      const t = s(n);
      for (const sellerId of await sellersOf(id)) {
        await safe("Seller", sellerId, t.title, t.message, {
          type: "Order",
          link: `/seller/orders/${id}`,
          priority: ended ? "High" : "Medium",
          pushType: "ORDER_STATUS",
          dedupeKey: `order:${id}:status:${st}:seller:${sellerId}`,
        });
      }
    }

    if (ended && order.deliveryBoy) {
      await safe("Delivery", order.deliveryBoy, "Order cancelled", `Order #${n} has been cancelled. Do not pick it up.`, {
        type: "Order",
        link: `/delivery/orders`,
        priority: "High",
        pushType: "ORDER_STATUS",
        dedupeKey: `order:${id}:status:${st}:rider:${String(order.deliveryBoy)}`,
      });
    }
  } catch (err: any) {
    console.error("[ORDER NOTIFY] status:", err?.message || err);
  }
};

/** A new (paid or COD) order: each store involved is told in the seller app. */
export const notifySellersNewOrder = async (orderId: unknown) => {
  try {
    const order = await loadOrder(orderId);
    if (!order) return;
    const id = String(order._id);
    for (const sellerId of await sellersOf(id)) {
      const count = await OrderItem.countDocuments({ order: id, seller: sellerId });
      await safe("Seller", sellerId, "New order received", `Order #${order.orderNumber}: ${count} item(s) from ${order.customerName || "a customer"}. Accept it to start.`, {
        type: "Order",
        link: `/seller/orders/${id}`,
        priority: "High",
        pushType: "NEW_ORDER",
        silentInApp: true, // the open seller app already plays its own new-order alert
        dedupeKey: `order:${id}:new:seller:${sellerId}`,
      });
    }
  } catch (err: any) {
    console.error("[ORDER NOTIFY] new order:", err?.message || err);
  }
};

/** Riders were offered the order (delivery app popup when open, push otherwise). */
export const notifyRidersOfOffer = async (orderId: unknown, riderIds: unknown[]) => {
  try {
    const order = await loadOrder(orderId);
    if (!order) return;
    const id = String(order._id);
    for (const riderId of riderIds) {
      await safe("Delivery", riderId, "New delivery request", `Order #${order.orderNumber} is ready near you — open the app to accept.`, {
        type: "Order",
        link: `/delivery/orders/pending`,
        priority: "High",
        pushType: "NEW_ORDER_OFFER",
        silentInApp: true, // the open delivery app already shows the offer popup
        dedupeKey: `order:${id}:offer:rider:${String(riderId)}`,
      });
    }
  } catch (err: any) {
    console.error("[ORDER NOTIFY] offer:", err?.message || err);
  }
};

/** A rider took the order (accepted it, or admin assigned one). */
export const notifyRiderAssigned = async (orderId: unknown, riderId: unknown, byAdmin = false) => {
  try {
    const order = await loadOrder(orderId);
    if (!order || !riderId) return;
    const id = String(order._id);
    const rider: any = await Delivery.findById(riderId).select("name").lean();
    const riderName = rider?.name || "A delivery partner";

    await safe("Customer", order.customer, "Delivery partner assigned", `${riderName} will deliver your order #${order.orderNumber}.`, {
      type: "Order",
      link: `/orders/${id}`,
      pushType: "ORDER_STATUS",
      dedupeKey: `order:${id}:rider:${String(riderId)}:customer`,
    });
    for (const sellerId of await sellersOf(id)) {
      await safe("Seller", sellerId, "Delivery partner assigned", `${riderName} will collect order #${order.orderNumber}.`, {
        type: "Order",
        link: `/seller/orders/${id}`,
        pushType: "ORDER_STATUS",
        dedupeKey: `order:${id}:rider:${String(riderId)}:seller:${sellerId}`,
      });
    }
    if (byAdmin) {
      await safe("Delivery", riderId, "Order assigned to you", `Admin assigned order #${order.orderNumber} to you.`, {
        type: "Order",
        link: `/delivery/orders/${id}`,
        priority: "High",
        pushType: "ORDER_ASSIGNED",
        dedupeKey: `order:${id}:assigned:rider:${String(riderId)}`,
      });
    }
  } catch (err: any) {
    console.error("[ORDER NOTIFY] rider assigned:", err?.message || err);
  }
};

/** The rider collected one store's part of the order. */
export const notifyStorePickedUp = async (orderId: unknown, sellerId: unknown) => {
  try {
    const order = await loadOrder(orderId);
    if (!order || !sellerId) return;
    const id = String(order._id);
    await safe("Seller", sellerId, "Order picked up", `The delivery partner collected your items for order #${order.orderNumber}.`, {
      type: "Order",
      link: `/seller/orders/${id}`,
      pushType: "ORDER_STATUS",
      dedupeKey: `order:${id}:pickedup:seller:${String(sellerId)}`,
    });
  } catch (err: any) {
    console.error("[ORDER NOTIFY] store picked up:", err?.message || err);
  }
};
