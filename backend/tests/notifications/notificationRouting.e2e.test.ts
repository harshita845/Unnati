import "dotenv/config";
import { test, before, after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import express from "express";
import mongoose from "mongoose";
import AppSettings from "../../src/models/AppSettings";
import Admin from "../../src/models/Admin";
import Customer from "../../src/models/Customer";
import Delivery from "../../src/models/Delivery";
import DeliveryAssignment from "../../src/models/DeliveryAssignment";
import Notification from "../../src/models/Notification";
import Order from "../../src/models/Order";
import OrderItem from "../../src/models/OrderItem";
import Product from "../../src/models/Product";
import Return from "../../src/models/Return";
import Seller from "../../src/models/Seller";
import { authenticate, requireUserType } from "../../src/middleware/auth";
import { generateToken } from "../../src/services/jwtService";
import { setPushTransport } from "../../src/services/pushService";
import * as customerOrders from "../../src/modules/customer/controllers/customerOrderController";
import * as sellerOrders from "../../src/modules/seller/controllers/orderController";
import * as sellerReturns from "../../src/modules/seller/controllers/returnController";
import * as deliveryOrders from "../../src/modules/delivery/controllers/deliveryOrderController";
import * as adminOrders from "../../src/modules/admin/controllers/adminOrderController";
import * as adminNotifications from "../../src/modules/admin/controllers/adminNotificationController";
import * as fcm from "../../src/modules/notification/controllers/fcmController";

/**
 * Who gets told what, end to end over HTTP against a throwaway local MongoDB:
 *  - normal order (2 stores): placed -> accepted -> offered -> rider -> packed -> picked up -> out -> delivered
 *  - return: requested -> approved -> rider -> picked up at the door -> store checks -> handed back
 *  - replacement: same, with the rider collecting the new item at the store first
 *  - admin notifications: one person / one app / everyone
 * Every push is captured (no Firebase call) and checked: it went to the right app ("audience") and
 * the right account, carries app "unnati", and opens a page inside that app.
 */

const uri = fs.readFileSync(`${process.env.TEST_URI_FILE}`, "utf8").trim();
if (!uri.startsWith("mongodb://127.0.0.1:")) throw new Error("Refusing to run against a non-local database");
delete process.env.TWOFACTOR_API_KEY;

const app = express();
app.use(express.json());
app.set("io", { to: () => ({ emit: () => {} }), emit: () => {} });
const as = (t: any) => [authenticate, requireUserType(t)];
app.post("/customer/orders", ...as("Customer"), customerOrders.createOrder);
app.post("/customer/orders/:id/cancel", ...as("Customer"), customerOrders.cancelOrder);
app.post("/customer/returns", ...as("Customer"), customerOrders.requestReturnOrReplace);
app.get("/seller/orders/:id", ...as("Seller"), sellerOrders.getOrderById);
app.patch("/seller/orders/:id/status", ...as("Seller"), sellerOrders.updateOrderStatus);
app.patch("/seller/returns/:id/status", ...as("Seller"), sellerReturns.updateReturnStatus);
app.patch("/seller/returns/:id/condition", ...as("Seller"), sellerReturns.setReturnCondition);
app.put("/delivery/orders/:id/status", ...as("Delivery"), deliveryOrders.updateOrderStatus);
app.post("/delivery/orders/:id/accept", ...as("Delivery"), deliveryOrders.acceptOrderController);
app.post("/delivery/orders/:id/pickup", ...as("Delivery"), deliveryOrders.verifyStorePickupController);
app.post("/delivery/orders/:id/verify-delivery-otp", ...as("Delivery"), deliveryOrders.verifyDeliveryOtpController);
app.get("/delivery/return-tasks", ...as("Delivery"), deliveryOrders.getReturnTasks);
app.patch("/delivery/return-tasks/:id/status", ...as("Delivery"), deliveryOrders.updateReturnTaskStatus);
app.patch("/admin/orders/:id/status", ...as("Admin"), adminOrders.updateOrderStatus);
app.post("/admin/notifications", ...as("Admin"), adminNotifications.createNotification);
app.post("/notification/save-token", authenticate, fcm.saveFCMToken);
app.post("/notification/remove-token", authenticate, fcm.removeFCMToken);
app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ success: false, message: err.message }));

const oid = () => new mongoose.Types.ObjectId();
const storeA = oid(), storeB = oid(), customerId = oid(), otherCustomer = oid(), riderId = oid(), adminId = oid();
const tok = {
  customer: generateToken(String(customerId), "Customer" as any),
  other: generateToken(String(otherCustomer), "Customer" as any),
  storeA: generateToken(String(storeA), "Seller" as any),
  storeB: generateToken(String(storeB), "Seller" as any),
  rider: generateToken(String(riderId), "Delivery" as any),
  admin: generateToken(String(adminId), "Admin" as any),
};
// Device tokens. "browser-1" is one browser where the customer AND store A are both signed in.
const DEVICE = { customer: "browser-1", storeA: "browser-1", storeB: "dev-storeB", rider: "dev-rider", admin: "dev-admin", other: "dev-other" };

type Sent = { tokens: string[]; data: Record<string, string>; notification?: any };
let sent: Sent[] = [];

let base = "";
let server: any;
let rice: any, dal: any;

const req = async (method: string, path: string, auth: string, body?: any) => {
  const r = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${auth}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: r.status, body: json, text };
};
const ok = (r: { status: number; text: string }, code = 200) => assert.equal(r.status, code, r.text);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Some notifications are sent in the background: wait for them */
const waitFor = async (pred: () => boolean, label: string) => {
  for (let i = 0; i < 50 && !pred(); i++) await sleep(40);
  assert.ok(pred(), `timed out waiting for: ${label}\n${describeSent()}`);
};
const describeSent = () => sent.map((s) => `${s.data.audience}/${s.data.recipientId} ${s.data.type} "${s.data.title}" -> ${s.tokens.join(",")}`).join("\n");
const pushesFor = (audience: string, id: any) => sent.filter((s) => s.data.audience === audience && s.data.recipientId === String(id));
const titlesFor = (audience: string, id: any) => pushesFor(audience, id).map((s) => s.data.title);

const address = { address: "1 Test St", city: "Hyderabad", state: "Telangana", pincode: "500001", latitude: 17.4, longitude: 78.47 };
const product = (seller: any, name: string, disc: number, stock: number) => ({
  _id: oid(), productName: name, seller, status: "Active", publish: true,
  variations: [{ _id: oid(), variationType: "Size", value: "1kg", price: disc + 50, discPrice: disc, compareAtPrice: disc + 50, stock }],
});
const line = (p: any, quantity: number) => ({ product: { id: String(p._id) }, variantId: String(p.variations[0]._id), quantity });
const pickupCodeFor = async (orderId: string, storeTok: string) => {
  const r = await req("GET", `/seller/orders/${orderId}`, storeTok);
  ok(r);
  return r.body.data.sellerProgress?.pickupCode as string;
};

/** Every push must be an Unnati push for one app, opening a page in that app, to that account's devices */
const assertWellFormed = async () => {
  const deviceOf: Record<string, Record<string, string>> = {
    Customer: { [String(customerId)]: DEVICE.customer, [String(otherCustomer)]: DEVICE.other },
    Seller: { [String(storeA)]: DEVICE.storeA, [String(storeB)]: DEVICE.storeB },
    Delivery: { [String(riderId)]: DEVICE.rider },
    Admin: { [String(adminId)]: DEVICE.admin },
  };
  for (const s of sent) {
    const d = s.data;
    assert.equal(d.app, "unnati", "every push says it is from Unnati");
    assert.ok(["Customer", "Seller", "Delivery", "Admin"].includes(d.audience), `audience ${d.audience}`);
    assert.equal(s.notification, undefined, "web pushes are data-only (the Unnati worker decides what to show)");
    const link = d.link;
    if (d.audience === "Customer") assert.ok(!/^\/(seller|delivery|admin)(\/|$)/.test(link), `customer link stays in the customer app: ${link}`);
    if (d.audience === "Seller") assert.ok(link.startsWith("/seller"), `seller link: ${link}`);
    if (d.audience === "Delivery") assert.ok(link.startsWith("/delivery"), `delivery link: ${link}`);
    if (d.audience === "Admin") assert.ok(link.startsWith("/admin"), `admin link: ${link}`);
    if (d.recipientId) {
      assert.deepEqual(s.tokens, [deviceOf[d.audience][d.recipientId]], `${d.audience} push only to that account's device`);
    }
  }
};

before(async () => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  await Notification.syncIndexes();
  setPushTransport(async (m: any) => {
    sent.push({ tokens: [...m.tokens], data: { ...m.data }, notification: m.notification });
    return { successCount: m.tokens.length, failureCount: 0, responses: m.tokens.map(() => ({ success: true })) } as any;
  });
  const seller = (sid: any, name: string, lng: number, mobile: string, fcmToken: string) => ({
    _id: sid, storeName: name, sellerName: name, status: "Approved", email: `${name}@t.local`, mobile,
    city: "Hyderabad", commission: 10, location: { type: "Point", coordinates: [lng, 17.4] }, serviceRadiusKm: 20, fcmToken,
  });
  await Seller.collection.insertMany([
    seller(storeA, "StoreA", 78.47, "9000000011", DEVICE.storeA),
    seller(storeB, "StoreB", 78.48, "9000000012", DEVICE.storeB),
  ] as any);
  await Customer.collection.insertMany([
    { _id: customerId, name: "Cust", email: "c@t.local", phone: "9000000002", totalOrders: 0, refCode: "T-C1", fcmToken: DEVICE.customer },
    { _id: otherCustomer, name: "Other", email: "o@t.local", phone: "9000000003", totalOrders: 0, refCode: "T-C2", fcmToken: DEVICE.other },
  ] as any);
  await Delivery.collection.insertOne({
    _id: riderId, name: "Ravi", mobile: "9100000001", email: "r@t.local", city: "Hyderabad", status: "Active", isOnline: true,
    location: { type: "Point", coordinates: [78.475, 17.401] }, balance: 0, cashCollected: 0, fcmToken: DEVICE.rider,
  } as any);
  await Admin.collection.insertOne({ _id: adminId, firstName: "Ad", lastName: "Min", email: "a@t.local", mobile: "9200000001", role: "Super Admin", fcmToken: DEVICE.admin } as any);
  rice = product(storeA, "Basmati Rice", 200, 20);
  dal = product(storeB, "Toor Dal", 150, 20);
  await Product.collection.insertMany([rice, dal]);
  await AppSettings.collection.insertOne({ deliveryCharges: 0, freeDeliveryThreshold: 199, platformFee: 0, returnWindowDays: 7 } as any);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  setPushTransport(null);
  server?.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
beforeEach(async () => {
  sent = [];
  await Promise.all([Order.deleteMany({}), OrderItem.deleteMany({}), Return.deleteMany({}), DeliveryAssignment.deleteMany({}), Notification.deleteMany({})]);
  await Product.updateMany({}, { $set: { "variations.0.stock": 20 } });
  await Delivery.updateMany({}, { $set: { balance: 0, cashCollected: 0, isOnline: true } });
});

/** Runs a two-store COD order all the way to Delivered, returning its id */
const deliverOrder = async () => {
  const placed = await req("POST", "/customer/orders", tok.customer, { items: [line(rice, 2), line(dal, 1)], address, paymentMethod: "COD" });
  ok(placed, 201);
  const orderId = String(placed.body.data._id);
  ok(await req("PATCH", `/seller/orders/${orderId}/status`, tok.storeA, { status: "Accepted" }));
  ok(await req("PATCH", `/seller/orders/${orderId}/status`, tok.storeB, { status: "Accepted" }));
  ok(await req("POST", `/delivery/orders/${orderId}/accept`, tok.rider));
  ok(await req("PATCH", `/seller/orders/${orderId}/status`, tok.storeA, { status: "Ready for pickup" }));
  ok(await req("PATCH", `/seller/orders/${orderId}/status`, tok.storeB, { status: "Ready for pickup" }));
  for (const s of [tok.storeA, tok.storeB]) {
    ok(await req("POST", `/delivery/orders/${orderId}/pickup`, tok.rider, { pickupCode: await pickupCodeFor(orderId, s) }));
  }
  ok(await req("PUT", `/delivery/orders/${orderId}/status`, tok.rider, { status: "Out for Delivery" }));
  const otp = ((await Order.findById(orderId).select("deliveryOtp").lean()) as any).deliveryOtp;
  ok(await req("POST", `/delivery/orders/${orderId}/verify-delivery-otp`, tok.rider, { otp, cashCollected: true, paymentMode: "Cash" }));
  return orderId;
};

// ==================================================================================================
describe("normal order flow", () => {
  test("each person is told every step, in their own app only", async () => {
    const orderId = await deliverOrder();
    const o: any = await Order.findById(orderId).lean();
    assert.equal(o.status, "Delivered");

    assert.deepEqual(titlesFor("Customer", customerId), [
      "Order accepted",
      "Delivery partner assigned",
      "Order packed",
      "Order picked up",
      "Out for delivery",
      "Order delivered",
    ]);
    for (const store of [storeA, storeB]) {
      const t = titlesFor("Seller", store);
      assert.equal(t[0], "New order received", "store hears about the new order first");
      for (const want of ["Delivery partner assigned", "Order picked up", "Order delivered"]) {
        assert.ok(t.includes(want), `store ${String(store)} should get "${want}", got ${t.join(" | ")}`);
      }
      assert.equal(pushesFor("Seller", store).find((p) => p.data.title === "New order received")!.data.silentInApp, "1",
        "open seller app shows its own new-order alert, no second toast");
    }
    const riderTitles = titlesFor("Delivery", riderId);
    assert.deepEqual(riderTitles, ["New delivery request"], "rider gets the offer (and nothing for steps they did themselves)");

    // Nobody else is told, and the other customer hears nothing
    assert.equal(pushesFor("Customer", otherCustomer).length, 0);
    assert.equal(sent.filter((s) => s.data.audience === "Admin").length, 0, "admin gets no push for a normal order");

    // Each notification is also in the right inbox in the database
    const customerInbox = await Notification.countDocuments({ recipientType: "Customer", recipientId: customerId });
    assert.equal(customerInbox, 6);
    assert.equal(await Notification.countDocuments({ recipientType: "Seller", recipientId: customerId }), 0);
    await assertWellFormed();
  });

  test("a step reported twice notifies once", async () => {
    const orderId = await deliverOrder();
    const before = sent.length;
    const { notifyOrderStatus } = await import("../../src/services/orderPushService");
    await notifyOrderStatus(orderId, "Delivered");
    await notifyOrderStatus(orderId, "Out for Delivery");
    assert.equal(sent.length, before, "no repeat pushes");
  });

  test("cancelled by the customer: stores are told, customer gets a confirmation", async () => {
    const placed = await req("POST", "/customer/orders", tok.customer, { items: [line(rice, 1), line(dal, 1)], address, paymentMethod: "COD" });
    ok(placed, 201);
    const orderId = String(placed.body.data._id);
    ok(await req("POST", `/customer/orders/${orderId}/cancel`, tok.customer, { reason: "changed my mind" }));
    assert.ok(titlesFor("Customer", customerId).includes("Order cancelled"));
    assert.ok(titlesFor("Seller", storeA).includes("Order cancelled"));
    assert.ok(titlesFor("Seller", storeB).includes("Order cancelled"));
    assert.equal(pushesFor("Delivery", riderId).length, 0, "no rider was involved yet");
    await assertWellFormed();
  });

  test("admin changes an order: the customer and stores are told", async () => {
    const placed = await req("POST", "/customer/orders", tok.customer, { items: [line(rice, 1), line(dal, 1)], address, paymentMethod: "COD" });
    ok(placed, 201);
    const orderId = String(placed.body.data._id);
    ok(await req("PATCH", `/admin/orders/${orderId}/status`, tok.admin, { status: "Cancelled", adminNotes: "out of area" }));
    assert.equal(((await Order.findById(orderId).lean()) as any).status, "Cancelled");
    assert.ok(titlesFor("Customer", customerId).includes("Order cancelled"));
    assert.ok(titlesFor("Seller", storeA).includes("Order cancelled"));
    await assertWellFormed();
  });
});

// ==================================================================================================
const requestAfterDelivery = async (requestType: "Return" | "Replacement") => {
  const orderId = await deliverOrder();
  const item: any = await OrderItem.findOne({ order: orderId, seller: storeA }).lean();
  sent = [];
  const r = await req("POST", "/customer/returns", tok.customer, {
    orderId, orderItemId: String(item._id), requestType, reason: "Damaged", quantity: 1,
    images: requestType === "Replacement" ? ["https://example.com/photo.jpg"] : undefined,
  });
  assert.ok(r.status === 200 || r.status === 201, r.text);
  const ret: any = await Return.findOne({ order: orderId }).lean();
  assert.ok(ret, "return request saved");
  return { orderId, item, returnId: String(ret._id) };
};

const approveAndAccept = async (returnId: string) => {
  ok(await req("PATCH", `/seller/returns/${returnId}/status`, tok.storeA, { status: "Approved" }));
  await waitFor(() => titlesFor("Delivery", riderId).some((t) => /pickup/.test(t)), "rider offered the pickup");
  const tasks = await req("GET", "/delivery/return-tasks", tok.rider);
  ok(tasks);
  assert.equal(tasks.body.data.length, 1, "rider sees exactly this task");
  const assignmentId = String(tasks.body.data[0]._id || tasks.body.data[0].id || tasks.body.data[0].assignmentId);
  ok(await req("PATCH", `/delivery/return-tasks/${assignmentId}/status`, tok.rider, { status: "Accepted" }));
  return assignmentId;
};

describe("return flow", () => {
  test("requested -> approved -> picked up -> handed back: everyone told in their own app", async () => {
    const { returnId } = await requestAfterDelivery("Return");

    // The store hears about the request in the seller app (and admin in the admin panel)
    await waitFor(() => titlesFor("Seller", storeA).includes("New return request"), "store told about the request");
    assert.equal(pushesFor("Seller", storeB).length, 0, "the other store is not involved");
    assert.ok(sent.some((s) => s.data.audience === "Admin" && s.data.title === "New return request"));

    const assignmentId = await approveAndAccept(returnId);
    await waitFor(() => pushesFor("Customer", customerId).length >= 2, "customer told about approval and rider");

    const ret: any = await Return.findById(returnId).lean();
    ok(await req("PATCH", `/delivery/return-tasks/${assignmentId}/status`, tok.rider, { status: "Picked Up", code: ret.pickupOtp }));
    const cond = await req("PATCH", `/seller/returns/${returnId}/condition`, tok.storeA, { restock: true });
    ok(cond);
    ok(await req("PATCH", `/delivery/return-tasks/${assignmentId}/status`, tok.rider, { status: "Delivered", code: cond.body.data.handoverCode }));

    const done: any = await Return.findById(returnId).lean();
    assert.equal(done.status, "Completed");
    await sleep(200);
    const customerPushes = pushesFor("Customer", customerId);
    assert.ok(customerPushes.length >= 3, `customer told at each step:\n${describeSent()}`);
    assert.ok(customerPushes.every((p) => p.data.link.startsWith("/orders/")), `customer links open their order page: ${customerPushes.map((p) => p.data.title + " " + p.data.link).join(" | ")}`);

    // The finished task is gone from the rider's list (no stale "customer's pickup code" screen)
    const tasks = await req("GET", "/delivery/return-tasks", tok.rider);
    assert.equal(tasks.body.data.length, 0);
    await assertWellFormed();
  });
});

describe("replacement flow", () => {
  test("rider collects the new item first, swaps at the door, hands the old one back", async () => {
    const { returnId } = await requestAfterDelivery("Replacement");
    await waitFor(() => titlesFor("Seller", storeA).includes("New replacement request"), "store told about the request");
    assert.equal(pushesFor("Seller", storeA).find((p) => p.data.title === "New replacement request")!.data.link, "/seller/replace-requests");

    const assignmentId = await approveAndAccept(returnId);
    let ret: any = await Return.findById(returnId).lean();
    // At the door before collecting the new item: refused
    assert.equal((await req("PATCH", `/delivery/return-tasks/${assignmentId}/status`, tok.rider, { status: "Picked Up", code: ret.pickupOtp })).status, 400);
    ok(await req("PATCH", `/delivery/return-tasks/${assignmentId}/status`, tok.rider, { status: "In Transit", code: ret.storePickupCode }));
    ok(await req("PATCH", `/delivery/return-tasks/${assignmentId}/status`, tok.rider, { status: "Picked Up", code: ret.pickupOtp }));
    const cond = await req("PATCH", `/seller/returns/${returnId}/condition`, tok.storeA, { restock: false });
    ok(cond);
    ok(await req("PATCH", `/delivery/return-tasks/${assignmentId}/status`, tok.rider, { status: "Delivered", code: cond.body.data.handoverCode }));
    ret = await Return.findById(returnId).lean();
    assert.equal(ret.status, "Completed");
    await sleep(200);
    assert.ok(pushesFor("Customer", customerId).length >= 3, describeSent());
    await assertWellFormed();
  });
});

// ==================================================================================================
describe("admin notifications", () => {
  test("to one store: only that store, in the seller app", async () => {
    ok(await req("POST", "/admin/notifications", tok.admin, { recipientType: "Seller", recipientId: String(storeB), title: "Hi B", message: "Stock check" }), 201);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].data.audience, "Seller");
    assert.equal(sent[0].data.recipientId, String(storeB));
    assert.deepEqual(sent[0].tokens, [DEVICE.storeB]);
    assert.ok(sent[0].data.link.startsWith("/seller"));
  });

  test("to everyone: each app gets its own copy, marked for that app", async () => {
    ok(await req("POST", "/admin/notifications", tok.admin, { recipientType: "All", title: "Holiday", message: "Closed on Monday" }), 201);
    const audiences = sent.map((s) => s.data.audience).sort();
    assert.deepEqual(audiences, ["Admin", "Customer", "Delivery", "Seller"]);
    // The shared browser (customer + store A) gets the customer copy and the seller copy, each
    // marked for its own app, so each shows only in its own app
    const toShared = sent.filter((s) => s.tokens.includes("browser-1")).map((s) => s.data.audience).sort();
    assert.deepEqual(toShared, ["Customer", "Seller"]);
    await assertWellFormed();
  });
});

describe("device tokens", () => {
  test("a browser token belongs to one account per app; logout removes it", async () => {
    // The other customer signs in on browser-1: it moves to them (still store A's in the seller app)
    ok(await req("POST", "/notification/save-token", tok.other, { token: "browser-1", platform: "web", userType: "customer" }));
    const c1: any = await Customer.findById(customerId).lean();
    const c2: any = await Customer.findById(otherCustomer).lean();
    const a: any = await Seller.findById(storeA).lean();
    assert.equal(c1.fcmToken, undefined, "previous customer on this browser no longer gets its pushes");
    assert.equal(c2.fcmToken, "browser-1");
    assert.equal(a.fcmToken, "browser-1", "the seller app on the same browser is untouched");

    ok(await req("POST", "/notification/remove-token", tok.other, { token: "browser-1", platform: "web" }));
    assert.equal(((await Customer.findById(otherCustomer).lean()) as any).fcmToken, undefined);
    assert.equal(((await Seller.findById(storeA).lean()) as any).fcmToken, "browser-1");

    // restore for other tests
    await Customer.updateOne({ _id: customerId }, { $set: { fcmToken: DEVICE.customer } });
    await Customer.updateOne({ _id: otherCustomer }, { $set: { fcmToken: DEVICE.other } });
  });
});
