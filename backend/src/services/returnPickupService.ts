import crypto from "crypto";
import mongoose from "mongoose";
import Return from "../models/Return";
import Order from "../models/Order";
import OrderItem from "../models/OrderItem";
import Seller from "../models/Seller";
import Delivery from "../models/Delivery";
import Customer from "../models/Customer";
import DeliveryAssignment from "../models/DeliveryAssignment";
import { sendBroadcastNotification, sendNotification } from "./notificationService";
import { sendPushNotification } from "./firebaseAdmin";
import { findDeliveryBoysNearLocation } from "./orderNotificationService";
import { getSocketIO } from "../socket/socketService";
import { completeReturnRequest } from "./returnCompletionService";
import { restoreOrderItemStock, takeOrderItemStock } from "./orderStockService";

/**
 * The return / replacement pickup, end to end:
 *
 *  1. Store or admin approves → a rider is chosen and offered the pickup (popup + push), and the
 *     customer is told. Two codes are created: a pickup code the customer shows at the door, and a
 *     handover code the store shows when the item comes back.
 *  2. Rider accepts (customer told who is coming) or declines (offered to the next rider; admin
 *     is told if nobody is left).
 *  3. At the customer's door the rider enters the customer's pickup code → "Picked Up".
 *  4. At the store the rider enters the store's handover code → completed (stock back, refund or
 *     replacement, in returnCompletionService).
 *
 * A Replacement is a swap at the door, in one trip:
 *  - approval sets one new unit aside (refused when none is in stock);
 *  - rider collects the NEW item at the store first (store's collect code) → "In Transit";
 *  - at the customer: hands over the new item, takes the old one, enters the customer's code;
 *  - back at the store: the store checks the old item (good → restock / damaged → not), then
 *    gives the handover code to finish.
 */

const makeCode = () => String(crypto.randomInt(1000, 10000));

const pushTo = async (model: any, id: string, title: string, body: string, data: Record<string, string>) => {
  try {
    const doc: any = await model.findById(id).select("fcmToken fcmTokenMobile").lean();
    const token = doc?.fcmTokenMobile || doc?.fcmToken;
    if (token) await sendPushNotification([token], { title, body, data });
  } catch (err) {
    console.error("Return pickup: push failed", err);
  }
};

/** Tell the customer (bell + push) and refresh their open order page. */
export const notifyCustomerAboutReturn = async (returnDoc: any, title: string, message: string) => {
  const orderId = String(returnDoc.order?._id || returnDoc.order);
  const customerId = String(returnDoc.customer?._id || returnDoc.customer);
  sendNotification("Customer", customerId, title, message, {
    type: "Order",
    link: `/orders/${orderId}`,
    priority: "High",
  }).catch((err) => console.error("Return pickup: customer notification failed", err));
  void pushTo(Customer, customerId, title, message, { type: "RETURN_UPDATE", link: `/orders/${orderId}` });
  try {
    getSocketIO()?.to(`order-${orderId}`).emit("return-status-updated", {
      returnId: String(returnDoc._id),
      orderId,
    });
  } catch {
    // socket not ready: the order page also re-checks on its own
  }
};

/** Refresh the store's request pages (the store's live alert channel). */
const pingStore = (sellerId: string | null | undefined, payload: Record<string, any>) => {
  if (!sellerId) return;
  try {
    getSocketIO()?.to(`seller-${sellerId}`).emit("seller-notification", { type: "RETURN_UPDATED", ...payload, timestamp: new Date() });
  } catch {
    // ignore
  }
};

const isActiveRider = async (id: unknown) =>
  !!id && mongoose.isValidObjectId(String(id)) && !!(await Delivery.exists({ _id: id, status: "Active" }));

/**
 * Who should collect it: an explicit choice, else the rider who delivered the order, else the
 * nearest online rider to the store. Riders who already declined are skipped.
 */
const chooseRider = async (returnDoc: any, explicitId?: string | null): Promise<string | null> => {
  const declined = new Set((returnDoc.declinedRiders || []).map(String));
  if (explicitId && !declined.has(String(explicitId)) && (await isActiveRider(explicitId))) return String(explicitId);

  const order: any = await Order.findById(returnDoc.order).select("deliveryBoy").lean();
  if (order?.deliveryBoy && !declined.has(String(order.deliveryBoy)) && (await isActiveRider(order.deliveryBoy))) {
    return String(order.deliveryBoy);
  }

  const item: any = await OrderItem.findById(returnDoc.orderItem).select("seller").lean();
  const seller: any = item?.seller ? await Seller.findById(item.seller).select("location serviceRadiusKm city").lean() : null;
  const coords = seller?.location?.coordinates;
  if (coords?.length === 2) {
    const nearby = await findDeliveryBoysNearLocation(coords[1], coords[0], seller.serviceRadiusKm || 10, seller.city);
    const next = nearby.find((r) => !declined.has(String(r.deliveryBoyId)));
    if (next) return String(next.deliveryBoyId);
  }
  return null;
};

/** What the rider app shows for one pickup (never includes the codes — those come from the people). */
export const buildReturnTaskView = async (assignment: any) => {
  const ret: any = await Return.findById(assignment.returnRequest)
    .populate("order", "orderNumber customerName customerPhone deliveryAddress")
    .populate({ path: "orderItem", select: "productName productImage quantity seller", populate: { path: "seller", select: "storeName address city mobile location" } })
    .lean();
  if (!ret) return null;
  const store: any = ret.orderItem?.seller || {};
  const storeCoords = store.location?.coordinates;
  return {
    id: String(assignment._id),
    returnRequestId: String(ret._id),
    orderId: ret.order?._id ? String(ret.order._id) : undefined,
    orderNumber: ret.order?.orderNumber,
    productName: ret.orderItem?.productName || "Item",
    productImage: ret.orderItem?.productImage,
    images: ret.images || [],
    quantity: ret.quantity,
    reason: ret.reason,
    description: ret.description,
    requestType: ret.requestType,
    customerName: ret.order?.customerName,
    customerPhone: ret.order?.customerPhone,
    address: ret.order?.deliveryAddress,
    store: {
      name: store.storeName,
      address: [store.address, store.city].filter(Boolean).join(", "),
      phone: store.mobile,
      latitude: storeCoords?.[1],
      longitude: storeCoords?.[0],
    },
    status: assignment.status,
    createdAt: assignment.assignedAt,
  };
};

/**
 * Offer the pickup to a rider (first time, or after someone declined). Returns the rider id, or
 * null when nobody is available — the request stays Approved and the admin is told.
 */
export const assignReturnPickup = async (
  returnId: string,
  opts: { explicitRiderId?: string | null; assignedBy?: string | null } = {}
): Promise<string | null> => {
  const ret: any = await Return.findById(returnId);
  if (!ret) return null;

  if (!ret.pickupOtp) ret.pickupOtp = makeCode();
  if (!ret.handoverCode) ret.handoverCode = makeCode();
  if (ret.requestType === "Replacement" && !ret.storePickupCode) ret.storePickupCode = makeCode();

  const riderId = await chooseRider(ret, opts.explicitRiderId);
  const existing: any = await DeliveryAssignment.findOne({ returnRequest: ret._id });
  const assignedBy = opts.assignedBy || existing?.assignedBy || ret.processedBy || riderId;

  if (riderId) {
    const assignment = await DeliveryAssignment.findOneAndUpdate(
      { returnRequest: ret._id },
      {
        $set: {
          order: ret.order,
          returnRequest: ret._id,
          deliveryBoy: riderId,
          assignedAt: new Date(),
          assignedBy,
          status: "Assigned",
          assignmentType: ret.requestType === "Replacement" ? "Replacement" : "Return",
        },
        $unset: { acceptedAt: 1, pickedUpAt: 1, deliveredAt: 1, failedAt: 1 },
      },
      { upsert: true, new: true }
    );
    ret.assignedRider = riderId;
    ret.pickupScheduled = new Date();
    await ret.save();

    const view = await buildReturnTaskView(assignment);
    const label = ret.requestType === "Replacement" ? "replacement pickup" : "return pickup";
    try {
      getSocketIO()?.to(`delivery-${riderId}`).emit("new-return-task", view);
    } catch {
      // the rider app also checks for new tasks on its own
    }
    void pushTo(Delivery, riderId, `New ${label}`, `${view?.productName || "Item"} from ${view?.customerName || "a customer"} — tap to accept`, {
      type: "RETURN_TASK",
      link: "/delivery/orders/return",
    });
    return riderId;
  }

  // Nobody left to offer it to
  if (existing && existing.status !== "Delivered") {
    existing.status = "Cancelled";
    await existing.save();
  }
  ret.assignedRider = undefined;
  await ret.save();
  sendBroadcastNotification(
    "Admin",
    "Return pickup needs a rider",
    `No delivery partner is available to collect the ${ret.requestType.toLowerCase()} for request ${ret._id}. Assign one from Return/Replace Requests.`,
    { type: "Warning", link: ret.requestType === "Replacement" ? "/admin/replace-requests" : "/admin/return-requests", priority: "High" }
  ).catch(() => undefined);
  return null;
};

/**
 * Replacement approval: take one new unit out of stock for this customer now, so it can't be sold
 * to someone else before the rider collects it. Returns false when there isn't one.
 */
export const reserveReplacementStock = async (returnId: string): Promise<boolean> => {
  const ret: any = await Return.findById(returnId);
  if (!ret || ret.requestType !== "Replacement") return true;
  if (ret.replacementReserved) return true;
  const item: any = await OrderItem.findById(ret.orderItem);
  if (!item) return false;
  const taken = await takeOrderItemStock(item, Number(ret.quantity) || item.quantity);
  if (!taken) return false;
  await Return.updateOne({ _id: ret._id }, { $set: { replacementReserved: true } });
  return true;
};

/** Put a set-aside replacement unit back on the shelf (request rejected before the swap). */
const releaseReplacementStock = async (ret: any) => {
  if (!ret?.replacementReserved || ret.newItemCollectedAt) return;
  const item: any = await OrderItem.findById(ret.orderItem?._id || ret.orderItem);
  if (item) {
    await restoreOrderItemStock({
      product: item.product,
      variantId: item.variantId,
      variation: item.variation,
      quantity: Number(ret.quantity) || item.quantity,
    });
  }
  await Return.updateOne({ _id: ret._id }, { $set: { replacementReserved: false } });
};

/** Store or admin approved: schedule the pickup and tell the customer. */
export const onReturnApproved = async (returnId: string, opts: { explicitRiderId?: string | null; assignedBy?: string | null } = {}) => {
  const riderId = await assignReturnPickup(returnId, opts);
  const ret: any = await Return.findById(returnId).populate("orderItem", "productName");
  if (ret) {
    if (ret.requestType === "Replacement") {
      await notifyCustomerAboutReturn(
        ret,
        "Your replacement is approved",
        `A delivery partner will bring a new ${ret.orderItem?.productName || "item"} and take the old one back. Your code is ${ret.pickupOtp} — share it only after you have received the new item.`
      );
    } else {
      await notifyCustomerAboutReturn(
        ret,
        "Your return request is approved",
        `${ret.orderItem?.productName || "Your item"} will be collected from your address. Your pickup code is ${ret.pickupOtp} — share it with the delivery partner only when you hand over the item.`
      );
    }
  }
  return riderId;
};

/** Store or admin rejected: tell the customer why. */
export const onReturnRejected = async (returnId: string) => {
  const ret: any = await Return.findById(returnId).populate("orderItem", "productName");
  if (!ret) return;
  // Rejected after approval: call off the rider's pickup and free the set-aside unit
  await releaseReplacementStock(ret);
  await DeliveryAssignment.updateMany(
    { returnRequest: ret._id, status: { $in: ["Assigned", "Accepted"] } },
    { $set: { status: "Cancelled" } }
  );
  const what = ret.requestType === "Replacement" ? "replacement" : "return";
  await notifyCustomerAboutReturn(
    ret,
    `Your ${what} request was declined`,
    `${ret.orderItem?.productName || "Your item"}: ${ret.rejectionReason || "the store could not accept this request"}.`
  );
};

type RiderResult = { ok: true; message: string; data?: any } | { ok: false; status: number; message: string };

const loadRiderTask = async (assignmentId: string, riderId: string) => {
  if (!mongoose.isValidObjectId(assignmentId)) return null;
  const assignment: any = await DeliveryAssignment.findOne({
    _id: assignmentId,
    deliveryBoy: riderId,
    assignmentType: { $in: ["Return", "Replacement"] },
  });
  if (!assignment?.returnRequest) return null;
  const ret: any = await Return.findById(assignment.returnRequest).populate("orderItem", "productName seller");
  return ret ? { assignment, ret } : null;
};

export const riderAcceptReturn = async (assignmentId: string, riderId: string): Promise<RiderResult> => {
  const task = await loadRiderTask(assignmentId, riderId);
  if (!task) return { ok: false, status: 404, message: "Task not found" };
  const { assignment, ret } = task;
  if (assignment.status === "Accepted") return { ok: true, message: "Already accepted" };
  if (assignment.status !== "Assigned") return { ok: false, status: 400, message: `This task is already ${assignment.status}` };

  assignment.status = "Accepted";
  assignment.acceptedAt = new Date();
  await assignment.save();
  if (ret.status === "Approved") {
    ret.status = "Processing";
    await ret.save();
  }

  const rider: any = await Delivery.findById(riderId).select("name mobile").lean();
  const who = `${rider?.name || "A delivery partner"}${rider?.mobile ? ` (${rider.mobile})` : ""}`;
  await notifyCustomerAboutReturn(
    ret,
    "Delivery partner assigned",
    ret.requestType === "Replacement"
      ? `${who} will pick up your new ${ret.orderItem?.productName || "item"} from the store and bring it to you.`
      : `${who} will collect ${ret.orderItem?.productName || "your item"}. Share pickup code ${ret.pickupOtp} when you hand it over.`
  );
  pingStore(ret.orderItem?.seller ? String(ret.orderItem.seller) : null, { returnId: String(ret._id), status: "Processing" });
  return { ok: true, message: "Pickup accepted. Go to the customer's address." };
};

export const riderDeclineReturn = async (assignmentId: string, riderId: string): Promise<RiderResult> => {
  const task = await loadRiderTask(assignmentId, riderId);
  if (!task) return { ok: false, status: 404, message: "Task not found" };
  const { assignment, ret } = task;
  if (!["Assigned", "Accepted"].includes(assignment.status)) {
    return { ok: false, status: 400, message: `This task is already ${assignment.status}` };
  }
  await Return.updateOne(
    { _id: ret._id },
    { $addToSet: { declinedRiders: new mongoose.Types.ObjectId(riderId) }, ...(ret.status === "Processing" ? { $set: { status: "Approved" } } : {}) }
  );
  const nextRider = await assignReturnPickup(String(ret._id));
  return {
    ok: true,
    message: nextRider ? "Declined. The pickup was offered to another partner." : "Declined. The admin will assign someone else.",
  };
};

export const riderConfirmPickup = async (assignmentId: string, riderId: string, code: string): Promise<RiderResult> => {
  const task = await loadRiderTask(assignmentId, riderId);
  if (!task) return { ok: false, status: 404, message: "Task not found" };
  const { assignment, ret } = task;
  const isReplacement = ret.requestType === "Replacement";
  const readyStatus = isReplacement ? "In Transit" : "Accepted";
  if (assignment.status !== readyStatus) {
    return {
      ok: false,
      status: 400,
      message:
        assignment.status === "Assigned"
          ? "Accept the task first"
          : isReplacement && assignment.status === "Accepted"
            ? "Collect the new item from the store first"
            : `This task is already ${assignment.status}`,
    };
  }
  if (!ret.pickupOtp || String(code || "").trim() !== ret.pickupOtp) {
    return { ok: false, status: 400, message: "Wrong pickup code. Ask the customer for the code shown on their order page." };
  }
  assignment.status = "Picked Up";
  assignment.pickedUpAt = new Date();
  await assignment.save();
  ret.status = "Picked Up";
  ret.pickupCompleted = new Date();
  await ret.save();

  await notifyCustomerAboutReturn(
    ret,
    isReplacement ? "Item exchanged" : "Item picked up",
    isReplacement
      ? `You received your new ${ret.orderItem?.productName || "item"}. The old one is going back to the store.`
      : `${ret.orderItem?.productName || "Your item"} was collected and is on its way back to the store.`
  );
  pingStore(ret.orderItem?.seller ? String(ret.orderItem.seller) : null, {
    returnId: String(ret._id),
    status: "Picked Up",
    message: `${ret.orderItem?.productName || "A returned item"} is on its way back to your store. When it arrives, check it, mark it Good or Damaged, then give the rider the handover code.`,
  });
  return {
    ok: true,
    message: isReplacement ? "Exchange done. Take the old item back to the store." : "Pickup confirmed. Take the item to the store.",
  };
};

export const riderConfirmHandover = async (assignmentId: string, riderId: string, code: string): Promise<RiderResult> => {
  const task = await loadRiderTask(assignmentId, riderId);
  if (!task) return { ok: false, status: 404, message: "Task not found" };
  const { assignment, ret } = task;
  if (assignment.status !== "Picked Up") {
    return { ok: false, status: 400, message: assignment.status === "Delivered" ? "Already handed over" : "Confirm the pickup from the customer first" };
  }
  if (ret.restock === null || ret.restock === undefined) {
    return { ok: false, status: 400, message: "The store must first check the item and mark it Good or Damaged. Then they'll see the handover code." };
  }
  if (!ret.handoverCode || String(code || "").trim() !== ret.handoverCode) {
    return { ok: false, status: 400, message: "Wrong handover code. Ask the store for the code shown on their Return Requests page." };
  }
  assignment.status = "Delivered";
  assignment.deliveredAt = new Date();
  await assignment.save();
  ret.handedOverAt = new Date();
  await ret.save();

  // Stock back + refund / replacement, shared with the seller and admin screens
  const fresh: any = await Return.findById(ret._id);
  const outcome = await completeReturnRequest(fresh);
  pingStore(ret.orderItem?.seller ? String(ret.orderItem.seller) : null, { returnId: String(ret._id), status: "Completed" });
  try {
    getSocketIO()?.to(`order-${String(ret.order)}`).emit("return-status-updated", { returnId: String(ret._id), orderId: String(ret.order) });
  } catch {
    // ignore
  }
  return { ok: true, message: "Item handed over to the store. Task complete.", data: { refundIssued: outcome.refundIssued } };
};

/** Replacement: rider collects the NEW item at the store (store's collect code). */
export const riderCollectReplacement = async (assignmentId: string, riderId: string, code: string): Promise<RiderResult> => {
  const task = await loadRiderTask(assignmentId, riderId);
  if (!task) return { ok: false, status: 404, message: "Task not found" };
  const { assignment, ret } = task;
  if (ret.requestType !== "Replacement") return { ok: false, status: 400, message: "Only replacements start at the store" };
  if (assignment.status !== "Accepted") {
    return { ok: false, status: 400, message: assignment.status === "Assigned" ? "Accept the task first" : `This task is already ${assignment.status}` };
  }
  if (!ret.storePickupCode || String(code || "").trim() !== ret.storePickupCode) {
    return { ok: false, status: 400, message: "Wrong code. Ask the store for the collect code on their Replace Requests page." };
  }
  assignment.status = "In Transit";
  assignment.inTransitAt = new Date();
  await assignment.save();
  ret.newItemCollectedAt = new Date();
  await ret.save();

  await notifyCustomerAboutReturn(
    ret,
    "Your new item is on the way",
    `The delivery partner has your new ${ret.orderItem?.productName || "item"}. Keep the old one ready, and give your code ${ret.pickupOtp} after you receive the new one.`
  );
  pingStore(ret.orderItem?.seller ? String(ret.orderItem.seller) : null, { returnId: String(ret._id), status: "Processing" });
  return { ok: true, message: "New item collected. Go to the customer to swap it." };
};

/**
 * The store checked the item that came back: good (back into stock) or damaged (kept out).
 * Required before the rider can finish, so damaged goods never go back on sale by accident.
 */
export const setReturnedItemCondition = async (returnId: string, sellerId: string, restock: boolean) => {
  if (!mongoose.isValidObjectId(returnId)) return { ok: false as const, status: 404, message: "Request not found" };
  const ret: any = await Return.findById(returnId);
  if (!ret) return { ok: false as const, status: 404, message: "Request not found" };
  const owns = await OrderItem.exists({ _id: ret.orderItem, seller: sellerId });
  if (!owns) return { ok: false as const, status: 404, message: "Request not found" };
  if (ret.status !== "Picked Up") {
    return { ok: false as const, status: 400, message: "You can check the item once the delivery partner brings it back" };
  }
  ret.restock = !!restock;
  await ret.save();
  return { ok: true as const, message: restock ? "Marked good — it goes back into stock" : "Marked damaged — it stays out of stock", handoverCode: ret.handoverCode };
};
