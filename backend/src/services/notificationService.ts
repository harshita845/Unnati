import Notification from "../models/Notification";
import Admin from "../models/Admin";
import Seller from "../models/Seller";
import Customer from "../models/Customer";
import Delivery from "../models/Delivery";
import { getSocketIO } from "../socket/socketService";
import { pushToAudience, pushToUsers } from "./pushService";

type NotificationOptions = {
  type?: "Info" | "Success" | "Warning" | "Error" | "Order" | "Payment" | "System";
  link?: string;
  actionLabel?: string;
  priority?: "Low" | "Medium" | "High" | "Urgent";
  expiresAt?: Date;
  /** Same key = same event for the same person: notified once, however often it is reported */
  dedupeKey?: string;
  /** What the push says it is (ORDER_STATUS, NEW_ORDER, ...); defaults to the notification type */
  pushType?: string;
  /** The open app already shows this itself (offer popup, store alert): no extra in-app toast */
  silentInApp?: boolean;
  /** false: only the bell / live update, no phone or browser push */
  push?: boolean;
};

const isDuplicateKeyError = (err: any) => err?.code === 11000;

/** The socket room(s) of one person in their own app */
const emitToRecipient = (recipientType: string, recipientId: string, event: string, payload: any) => {
  const io = getSocketIO();
  if (!io) return;
  if (recipientType === "Admin") io.to(`admin-${recipientId}`).emit(event, payload);
  else if (recipientType === "Seller") io.to(`seller-${recipientId}`).emit(event, payload);
  else if (recipientType === "Delivery") io.to(`delivery-${recipientId}`).emit(event, payload);
  else if (recipientType === "Customer") io.to(`customer-${recipientId}`).emit(event, payload);
};

/**
 * Send notification to specific user
 */
export const sendNotification = async (
  recipientType: "Admin" | "Seller" | "Customer" | "Delivery",
  recipientId: string,
  title: string,
  message: string,
  options?: NotificationOptions
) => {
  // An event reported twice (retry, two screens, slow request) notifies once
  if (options?.dedupeKey && (await Notification.exists({ dedupeKey: options.dedupeKey }))) return null;

  let notification: any;
  try {
    notification = await Notification.create({
      recipientType,
      recipientId,
      title,
      message,
      type: options?.type || "Info",
      link: options?.link,
      actionLabel: options?.actionLabel,
      priority: options?.priority || "Medium",
      expiresAt: options?.expiresAt,
      isRead: false,
      ...(options?.dedupeKey ? { dedupeKey: options.dedupeKey } : {}),
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) return null;
    throw err;
  }

  try {
    emitToRecipient(recipientType, recipientId, "new-notification", {
      _id: notification._id,
      title: notification.title,
      message: notification.message,
      type: notification.type,
      link: notification.link,
      createdAt: notification.createdAt,
      isRead: false,
    });
  } catch (err) {
    console.error("Failed to emit socket notification:", err);
  }

  if (options?.push !== false) {
    const res = await pushToUsers(recipientType, [String(recipientId)], {
      title,
      body: message,
      link: options?.link,
      type: options?.pushType || options?.type || "Info",
      notificationId: String(notification._id),
      silentInApp: options?.silentInApp,
    });
    if (res.sent > 0) await Notification.updateOne({ _id: notification._id }, { $set: { sentAt: new Date() } }).catch(() => undefined);
  }

  return notification;
};

/**
 * Send notification to all users of a type
 */
export const sendBroadcastNotification = async (
  recipientType: "Admin" | "Seller" | "Customer" | "Delivery",
  title: string,
  message: string,
  options?: NotificationOptions
) => {
  // Get all users of the specified type
  let userIds: string[] = [];

  switch (recipientType) {
    case "Admin":
      const admins = await Admin.find().select("_id");
      userIds = admins.map((a) => a._id.toString());
      break;
    case "Seller":
      const sellers = await Seller.find().select("_id");
      userIds = sellers.map((s) => s._id.toString());
      break;
    case "Customer":
      const customers = await Customer.find().select("_id");
      userIds = customers.map((c) => c._id.toString());
      break;
    case "Delivery":
      const deliveries = await Delivery.find().select("_id");
      userIds = deliveries.map((d) => d._id.toString());
      break;
  }

  // Create notifications for all users
  const notifications = await Promise.all(
    userIds.map((userId) =>
      Notification.create({
        recipientType,
        recipientId: userId,
        title,
        message,
        type: options?.type || "Info",
        link: options?.link,
        actionLabel: options?.actionLabel,
        priority: options?.priority || "Medium",
        expiresAt: options?.expiresAt,
        isRead: false,
      })
    )
  );

  try {
    const io = getSocketIO();
    if (io && notifications.length > 0) {
      const first = notifications[0];
      const socketPayload = {
        _id: first._id,
        title: first.title,
        message: first.message,
        type: first.type,
        link: first.link,
        createdAt: first.createdAt,
        isRead: false,
      };
      // Only that app's rooms: a customer broadcast must not pop up in the seller/rider/admin apps
      if (recipientType === "Admin") {
        io.to("admin-notifications").emit("new-notification", socketPayload);
      } else if (recipientType === "Seller") {
        for (const id of userIds) io.to(`seller-${id}`).emit("new-notification", socketPayload);
      } else if (recipientType === "Delivery") {
        io.to("delivery-notifications").emit("new-notification", socketPayload);
      } else if (recipientType === "Customer") {
        io.to("customer-notifications").emit("new-notification", socketPayload);
      }
    }
  } catch (err) {
    console.error("Failed to emit socket broadcast notification:", err);
  }

  if (options?.push !== false && notifications.length > 0) {
    await pushToAudience(recipientType, {
      title,
      body: message,
      link: options?.link,
      type: options?.pushType || options?.type || "Info",
      silentInApp: options?.silentInApp,
    });
  }

  return notifications;
};

/**
 * Send order status notification
 */
export const sendOrderStatusNotification = async (
  orderId: string,
  customerId: string,
  status: string
) => {
  const statusMessages: Record<string, { title: string; message: string }> = {
    Processed: {
      title: "Order Processed",
      message:
        "Your order has been processed and is being prepared for shipment.",
    },
    Shipped: {
      title: "Order Shipped",
      message: "Your order has been shipped and is on its way!",
    },
    "Out for Delivery": {
      title: "Out for Delivery",
      message: "Your order is out for delivery and will reach you soon.",
    },
    Delivered: {
      title: "Order Delivered",
      message:
        "Your order has been delivered successfully. Thank you for shopping with us!",
    },
    Cancelled: {
      title: "Order Cancelled",
      message:
        "Your order has been cancelled. If you have any questions, please contact support.",
    },
  };

  const statusInfo = statusMessages[status];
  if (!statusInfo) return;

  return sendNotification(
    "Customer",
    customerId,
    statusInfo.title,
    statusInfo.message,
    {
      type: "Order",
      link: `/orders/${orderId}`,
      priority: status === "Cancelled" ? "High" : "Medium",
    }
  );
};

/**
 * Send product approval notification
 */
export const sendProductApprovalNotification = async (
  sellerId: string,
  productId: string,
  status: "Approved" | "Rejected",
  rejectionReason?: string
) => {
  const title = status === "Approved" ? "Product Approved" : "Product Rejected";
  const message =
    status === "Approved"
      ? "Your product has been approved and is now live on the platform."
      : `Your product has been rejected. Reason: ${
          rejectionReason || "Not specified"
        }`;

  return sendNotification("Seller", sellerId, title, message, {
    type: status === "Approved" ? "Success" : "Error",
    link: `/products/${productId}`,
    priority: "Medium",
  });
};
