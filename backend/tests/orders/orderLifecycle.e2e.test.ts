import "dotenv/config";
import { test, before, after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import axios from "axios";
import mongoose from "mongoose";
import AppSettings from "../../src/models/AppSettings";
import Commission from "../../src/models/Commission";
import Customer from "../../src/models/Customer";
import Delivery from "../../src/models/Delivery";
import Order from "../../src/models/Order";
import OrderItem from "../../src/models/OrderItem";
import Product from "../../src/models/Product";
import Refund from "../../src/models/Refund";
import Seller from "../../src/models/Seller";
import { authenticate, requireUserType } from "../../src/middleware/auth";
import { generateToken } from "../../src/services/jwtService";
import * as customerOrders from "../../src/modules/customer/controllers/customerOrderController";
import * as sellerOrders from "../../src/modules/seller/controllers/orderController";
import * as deliveryOrders from "../../src/modules/delivery/controllers/deliveryOrderController";
import * as tracking from "../../src/modules/customer/controllers/trackingController";
import DeliveryTracking from "../../src/models/DeliveryTracking";

/**
 * The whole order lifecycle over HTTP, through the real routes and controllers, against a throwaway
 * local MongoDB: customer places -> every store accepts -> riders near the stores are offered it ->
 * a rider accepts -> each store packs -> the rider collects from each store with that store's code ->
 * out for delivery -> customer OTP -> delivered and settled (commissions, rider payout, COD cash).
 */

const uri = fs.readFileSync(`${process.env.TEST_URI_FILE}`, "utf8").trim();
if (!uri.startsWith("mongodb://127.0.0.1:")) throw new Error("Refusing to run against a non-local database");

// Never call real gateways / SMS from this suite
process.env.RAZORPAY_KEY_ID = "rzp_test_stub";
process.env.RAZORPAY_KEY_SECRET = "stub_secret";
delete process.env.TWOFACTOR_API_KEY;
const origPost = axios.post.bind(axios);
(axios as any).post = async (url: string, body: any, cfg: any) =>
  url.includes("razorpay.com") ? { data: { id: `order_stub${crypto.randomBytes(6).toString("hex")}` } } : origPost(url, body, cfg);

const app = express();
app.use(express.json());
app.set("io", { to: () => ({ emit: () => {} }), emit: () => {} });
const as = (t: any) => [authenticate, requireUserType(t)];
app.post("/customer/orders", ...as("Customer"), customerOrders.createOrder);
app.post("/customer/orders/initiate", ...as("Customer"), customerOrders.initiateOnlineOrder);
app.post("/customer/orders/verify-payment", ...as("Customer"), customerOrders.verifyOnlinePayment);
app.get("/customer/orders/:id", ...as("Customer"), customerOrders.getOrderById);
app.post("/customer/orders/:id/cancel", ...as("Customer"), customerOrders.cancelOrder);
app.post("/customer/orders/:id/refresh-otp", ...as("Customer"), customerOrders.refreshDeliveryOtp);
app.get("/seller/orders/:id", ...as("Seller"), sellerOrders.getOrderById);
app.patch("/seller/orders/:id/status", ...as("Seller"), sellerOrders.updateOrderStatus);
app.get("/delivery/orders/pending", ...as("Delivery"), deliveryOrders.getPendingOrders);
app.get("/delivery/orders/today", ...as("Delivery"), deliveryOrders.getTodayOrders);
app.get("/delivery/orders/:id", ...as("Delivery"), deliveryOrders.getOrderDetails);
app.put("/delivery/orders/:id/status", ...as("Delivery"), deliveryOrders.updateOrderStatus);
app.post("/delivery/orders/:id/accept", ...as("Delivery"), deliveryOrders.acceptOrderController);
app.post("/delivery/orders/:id/reject", ...as("Delivery"), deliveryOrders.rejectOrderController);
app.post("/delivery/orders/:id/pickup", ...as("Delivery"), deliveryOrders.verifyStorePickupController);
app.post("/delivery/orders/:id/send-delivery-otp", ...as("Delivery"), deliveryOrders.sendDeliveryOtp);
app.post("/delivery/orders/:id/verify-delivery-otp", ...as("Delivery"), deliveryOrders.verifyDeliveryOtpController);
app.get("/delivery/active-orders", ...as("Delivery"), tracking.getActiveOrdersTracking);
app.post("/delivery/location", ...as("Delivery"), tracking.updateDeliveryLocation);
app.get("/customer/orders/:orderId/tracking", ...as("Customer"), tracking.getOrderTracking);
app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ success: false, message: err.message }));

const id = () => new mongoose.Types.ObjectId();
const storeA = id(), storeB = id(), customerId = id(), nearRider = id(), farRider = id(), nearRider2 = id();
const tok = {
  customer: generateToken(String(customerId), "Customer" as any),
  storeA: generateToken(String(storeA), "Seller" as any),
  storeB: generateToken(String(storeB), "Seller" as any),
  near: generateToken(String(nearRider), "Delivery" as any),
  near2: generateToken(String(nearRider2), "Delivery" as any),
  far: generateToken(String(farRider), "Delivery" as any),
};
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
const post = (p: string, a: string, b: any = {}) => req("POST", p, a, b);

const address = { address: "1 Test St", city: "Hyderabad", state: "Telangana", pincode: "500001", latitude: 17.4, longitude: 78.47 };
const product = (seller: any, name: string, disc: number, stock: number) => ({
  _id: id(), productName: name, seller, status: "Active", publish: true,
  variations: [{ _id: id(), variationType: "Size", value: "1kg", price: disc + 50, discPrice: disc, compareAtPrice: disc + 50, stock }],
});
const line = (p: any, quantity: number) => ({ product: { id: String(p._id) }, variantId: String(p.variations[0]._id), quantity });
const stockOf = async (p: any) => ((await Product.findById(p._id).lean()) as any).variations[0].stock;
const orderOf = async (oid: string) => (await Order.findById(oid).lean()) as any;
const rider = async (rid: any) => (await Delivery.findById(rid).lean()) as any;
const pickupCodeFor = async (oid: string, storeTok: string) => {
  const r = await req("GET", `/seller/orders/${oid}`, storeTok);
  assert.equal(r.status, 200, r.text);
  return r.body.data.sellerProgress?.pickupCode as string;
};

const placeCod = async (items = [line(rice, 2), line(dal, 1)]) => {
  const r = await post("/customer/orders", tok.customer, { items, address, paymentMethod: "COD" });
  assert.equal(r.status, 201, r.text);
  return String(r.body.data._id);
};
const placePaid = async () => {
  const r = await post("/customer/orders/initiate", tok.customer, { items: [line(rice, 1), line(dal, 1)], address, paymentMethod: "Razorpay" });
  assert.equal(r.status, 200, r.text);
  const d = r.body.data;
  const sig = crypto.createHmac("sha256", "stub_secret").update(`${d.razorpayOrderId}|pay_1`).digest("hex");
  const v = await post("/customer/orders/verify-payment", tok.customer, { orderId: d.orderId, paymentId: "pay_1", razorpayOrderId: d.razorpayOrderId, razorpaySignature: sig });
  assert.equal(v.status, 200, v.text);
  return String(d.orderId);
};
const bothAccept = async (oid: string) => {
  assert.equal((await req("PATCH", `/seller/orders/${oid}/status`, tok.storeA, { status: "Accepted" })).status, 200);
  assert.equal((await req("PATCH", `/seller/orders/${oid}/status`, tok.storeB, { status: "Accepted" })).status, 200);
};
const bothReady = async (oid: string) => {
  assert.equal((await req("PATCH", `/seller/orders/${oid}/status`, tok.storeA, { status: "Ready for pickup" })).status, 200);
  assert.equal((await req("PATCH", `/seller/orders/${oid}/status`, tok.storeB, { status: "Ready for pickup" })).status, 200);
};
const collectAll = async (oid: string, riderTok = tok.near) => {
  for (const s of [tok.storeA, tok.storeB]) {
    const r = await post(`/delivery/orders/${oid}/pickup`, riderTok, { pickupCode: await pickupCodeFor(oid, s) });
    assert.equal(r.status, 200, r.text);
  }
};
const toDoor = async (oid: string) => {
  await bothAccept(oid);
  assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 200);
  await bothReady(oid);
  await collectAll(oid);
  const r = await req("PUT", `/delivery/orders/${oid}/status`, tok.near, { status: "Out for Delivery" });
  assert.equal(r.status, 200, r.text);
  return r;
};

before(async () => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const seller = (sid: any, name: string, lng: number) => ({
    _id: sid, storeName: name, sellerName: name, status: "Approved", email: `${name}@t.local`, mobile: `90000000${sid === storeA ? "11" : "12"}`,
    city: "Hyderabad", commission: 10, location: { type: "Point", coordinates: [lng, 17.4] }, serviceRadiusKm: 20,
  });
  await Seller.collection.insertMany([seller(storeA, "StoreA", 78.47), seller(storeB, "StoreB", 78.48)] as any);
  await Customer.collection.insertOne({ _id: customerId, name: "Cust", email: "c@t.local", phone: "9000000002", totalOrders: 0 } as any);
  const riderDoc = (rid: any, name: string, lng: number, lat: number, city: string, mobile: string) => ({
    _id: rid, name, mobile, email: `${name}@t.local`, city, status: "Active", isOnline: true,
    location: { type: "Point", coordinates: [lng, lat] }, balance: 0, cashCollected: 0,
  });
  await Delivery.collection.insertMany([
    riderDoc(nearRider, "Near", 78.475, 17.401, "Hyderabad", "9100000001"),
    riderDoc(nearRider2, "Near2", 78.476, 17.402, "Hyderabad", "9100000003"),
    riderDoc(farRider, "Far", 75.85, 22.72, "Indore", "9100000002"),
  ] as any);
  rice = product(storeA, "Basmati Rice", 200, 20);
  dal = product(storeB, "Toor Dal", 150, 20);
  await Product.collection.insertMany([rice, dal]);
  await AppSettings.collection.insertOne({ deliveryCharges: 0, freeDeliveryThreshold: 199, platformFee: 0 } as any);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server?.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
beforeEach(async () => {
  await Order.deleteMany({});
  await OrderItem.deleteMany({});
  await Commission.deleteMany({});
  await Refund.deleteMany({});
  await DeliveryTracking.deleteMany({});
  await Delivery.updateMany({}, { $set: { balance: 0, cashCollected: 0 } });
  await Product.updateMany({}, { $set: { "variations.0.stock": 20 } });
  // Only the near riders are online unless a test says otherwise
  await Delivery.updateOne({ _id: nearRider2 }, { $set: { isOnline: false } });
});

// ==================================================================================================
describe("COD order, two stores: placed -> delivered -> settled", () => {
  test("full happy path with every hand-off checked", async () => {
    const oid = await placeCod();
    const o0 = await orderOf(oid);
    assert.equal(o0.status, "Received");
    const total = o0.total;

    // Riders can't see or take it while a store still has to accept
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 400);

    // Store A accepts; order still waits for Store B
    const a1 = await req("PATCH", `/seller/orders/${oid}/status`, tok.storeA, { status: "Accepted" });
    assert.equal(a1.status, 200, a1.text);
    assert.equal(a1.body.data.status, "Received");
    assert.equal((await req("PATCH", `/seller/orders/${oid}/status`, tok.storeA, { status: "Accepted" })).status, 400, "double accept");
    // Store B accepts -> Processed, offered to riders near the stores only
    const b1 = await req("PATCH", `/seller/orders/${oid}/status`, tok.storeB, { status: "Accepted" });
    assert.equal(b1.body.data.status, "Processed");
    const offered = ((await orderOf(oid)).dispatch?.notifiedDeliveryBoys || []).map(String);
    assert.ok(offered.includes(String(nearRider)), "near rider should be offered the order");
    assert.ok(!offered.includes(String(farRider)), "rider in another city must not be offered it");

    // Near rider sees it in Pending; far rider is refused
    const pending = await req("GET", "/delivery/orders/pending", tok.near);
    assert.equal(pending.status, 200, pending.text);
    assert.ok(pending.text.includes(oid), "offered order should be in the near rider's pending list");
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.far)).status, 400);
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 200);
    assert.equal(String((await orderOf(oid)).deliveryBoy), String(nearRider));

    // Rider can't collect before the store has packed
    const codeA = await pickupCodeFor(oid, tok.storeA);
    const codeB = await pickupCodeFor(oid, tok.storeB);
    assert.match(codeA, /^\d{6}$/);
    assert.notEqual(codeA, codeB, "each store has its own code");
    assert.equal((await post(`/delivery/orders/${oid}/pickup`, tok.near, { pickupCode: codeA })).status, 400);

    // Store A packs -> rider collects A only
    await req("PATCH", `/seller/orders/${oid}/status`, tok.storeA, { status: "Ready for pickup" });
    const pA = await post(`/delivery/orders/${oid}/pickup`, tok.near, { pickupCode: codeA });
    assert.equal(pA.status, 200, pA.text);
    assert.equal(pA.body.data.allPickedUp, false);
    // Part of it has left a store: customer can no longer cancel
    assert.equal((await post(`/customer/orders/${oid}/cancel`, tok.customer, { reason: "x" })).status, 400);
    // Can't go out for delivery with a store not collected
    assert.equal((await req("PUT", `/delivery/orders/${oid}/status`, tok.near, { status: "Out for Delivery" })).status, 400);

    // Store B packs; wrong code refused; right code -> Picked up
    await req("PATCH", `/seller/orders/${oid}/status`, tok.storeB, { status: "Ready for pickup" });
    assert.equal((await post(`/delivery/orders/${oid}/pickup`, tok.near, { pickupCode: "000000" })).status, 400);
    const pB = await post(`/delivery/orders/${oid}/pickup`, tok.near, { pickupCode: codeB });
    assert.equal(pB.body.data.allPickedUp, true);
    assert.equal((await orderOf(oid)).status, "Picked up");
    // Stores can no longer cancel
    assert.equal((await req("PATCH", `/seller/orders/${oid}/status`, tok.storeA, { status: "Cancelled" })).status, 400);

    // Out for delivery -> OTP generated for the customer, never shown to the rider
    const out = await req("PUT", `/delivery/orders/${oid}/status`, tok.near, { status: "Out for Delivery" });
    assert.equal(out.status, 200, out.text);
    assert.equal(out.body.otpSent, true);
    const otp = (await orderOf(oid)).deliveryOtp;
    assert.match(otp, /^\d{6}$/);
    for (const p of [`/delivery/orders/${oid}`, "/delivery/orders/today", "/delivery/orders/pending"]) {
      const r = await req("GET", p, tok.near);
      assert.ok(!r.text.includes(`"${otp}"`), `rider endpoint ${p} leaks the customer's delivery OTP`);
    }
    assert.ok(!out.text.includes(`"${otp}"`), "out-for-delivery response leaks the OTP");
    const custView = await req("GET", `/customer/orders/${oid}`, tok.customer);
    assert.ok(custView.text.includes(otp), "customer must be able to see their OTP");

    // Rider can't just set Delivered; wrong OTP refused; cash must be confirmed
    assert.equal((await req("PUT", `/delivery/orders/${oid}/status`, tok.near, { status: "Delivered" })).status, 400);
    assert.equal((await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near, { otp: "111111", cashCollected: true })).status, 400);
    assert.equal((await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near, { otp })).status, 400, "must confirm cash");
    assert.equal((await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.far, { otp, cashCollected: true })).status, 403);

    const done = await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near, { otp, cashCollected: true, paymentMode: "Cash" });
    assert.equal(done.status, 200, done.text);
    const o = await orderOf(oid);
    assert.equal(o.status, "Delivered");
    assert.equal(o.paymentStatus, "Paid");
    assert.ok(o.deliveredAt);
    assert.ok((await OrderItem.find({ order: oid }).lean()).every((i: any) => i.status === "Delivered"));
    const comms = await Commission.find({ order: oid }).lean();
    assert.equal(new Set(comms.map((c: any) => String(c.seller))).size, 2, "both stores get a commission entry");
    const r1 = await rider(nearRider);
    assert.equal(r1.balance, 40, "rider payout");
    assert.equal(r1.cashCollected, total, "rider holds the COD cash");

    // Replaying the OTP settles nothing twice
    assert.equal((await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near, { otp, cashCollected: true })).status, 400);
    assert.equal((await rider(nearRider)).balance, 40);
    assert.equal(await Commission.countDocuments({ order: oid }), comms.length);
    // Stock was taken once at placement and never put back
    assert.equal(await stockOf(rice), 18);
    assert.equal(await stockOf(dal), 19);
  });

  test("COD paid by UPI QR at the door: no cash recorded against the rider", async () => {
    const oid = await placeCod();
    await toDoor(oid);
    const otp = (await orderOf(oid)).deliveryOtp;
    const r = await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near, { otp, paymentMode: "UPI" });
    assert.equal(r.status, 200, r.text);
    assert.equal((await rider(nearRider)).cashCollected, 0);
    assert.equal((await orderOf(oid)).paymentMethod, "UPI (QR Code)");
  });
});

// ==================================================================================================
describe("Online-paid order", () => {
  test("stores can't act until it's paid; at the door no cash is collected", async () => {
    const r = await post("/customer/orders/initiate", tok.customer, { items: [line(rice, 1), line(dal, 1)], address, paymentMethod: "Razorpay" });
    const unpaid = String(r.body.data.orderId);
    assert.equal((await req("PATCH", `/seller/orders/${unpaid}/status`, tok.storeA, { status: "Accepted" })).status, 400);

    const oid = await placePaid();
    await toDoor(oid);
    const otp = (await orderOf(oid)).deliveryOtp;
    const d = await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near, { otp });
    assert.equal(d.status, 200, d.text);
    assert.equal((await rider(nearRider)).cashCollected, 0, "prepaid order: rider holds no cash");
    assert.equal((await rider(nearRider)).balance, 40);
  });
});

// ==================================================================================================
describe("Cancellations and refusals", () => {
  test("a store rejecting the order releases all its stock and riders can't take it", async () => {
    const oid = await placeCod();
    const r = await req("PATCH", `/seller/orders/${oid}/status`, tok.storeA, { status: "Rejected", reason: "out of stock" });
    assert.equal(r.status, 200, r.text);
    assert.equal((await orderOf(oid)).status, "Rejected");
    assert.equal(await stockOf(rice), 20);
    assert.equal(await stockOf(dal), 20);
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 400);
  });

  test("a store with nothing in the order can't touch it", async () => {
    const oid = await placeCod([line(rice, 1)]);
    assert.equal((await req("PATCH", `/seller/orders/${oid}/status`, tok.storeB, { status: "Accepted" })).status, 404);
    assert.equal((await req("GET", `/seller/orders/${oid}`, tok.storeB)).status >= 400, true, "other store must not read the order");
  });

  test("customer cancels before pickup: stock back", async () => {
    const oid = await placeCod();
    await bothAccept(oid);
    assert.equal((await post(`/customer/orders/${oid}/cancel`, tok.customer, { reason: "x" })).status, 200);
    assert.equal(await stockOf(rice), 20);
  });

  test("two riders racing to accept: exactly one gets it", async () => {
    await Delivery.updateOne({ _id: nearRider2 }, { $set: { isOnline: true } });
    const oid = await placeCod();
    await bothAccept(oid);
    const [x, y] = await Promise.all([post(`/delivery/orders/${oid}/accept`, tok.near), post(`/delivery/orders/${oid}/accept`, tok.near2)]);
    assert.deepEqual([x.status, y.status].sort(), [200, 409]);
  });

  test("the only nearby rider declines: the order stays open, and a rider who comes online later delivers it", async () => {
    const oid = await placePaid();
    await bothAccept(oid);
    const rej = await post(`/delivery/orders/${oid}/reject`, tok.near);
    assert.equal(rej.status, 200, rej.text);
    assert.equal(rej.body.allRejected, true);
    let o = await orderOf(oid);
    assert.equal(o.status, "Processed", "a rider declining must not end the order");
    assert.ok(o.dispatch?.waitingForRiderSince, "order is flagged as waiting for a rider");
    assert.equal(await stockOf(rice), 19, "stock stays reserved for the order");
    assert.equal(await Refund.countDocuments({ order: oid }), 0, "nothing to refund: the order is still going ahead");
    // The rider who declined doesn't see it again or get to take it
    assert.ok(!(await req("GET", "/delivery/orders/pending", tok.near)).text.includes(oid));
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 400);

    // Another rider comes online near the stores: they see it and can take it all the way
    await Delivery.updateOne({ _id: nearRider2 }, { $set: { isOnline: true } });
    assert.ok((await req("GET", "/delivery/orders/pending", tok.near2)).text.includes(oid));
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near2)).status, 200);
    await bothReady(oid);
    await collectAll(oid, tok.near2);
    assert.equal((await req("PUT", `/delivery/orders/${oid}/status`, tok.near2, { status: "Out for Delivery" })).status, 200);
    const otp = (await orderOf(oid)).deliveryOtp;
    assert.equal((await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near2, { otp })).status, 200);
    o = await orderOf(oid);
    assert.equal(o.status, "Delivered");
    assert.equal(String(o.deliveryBoy), String(nearRider2));
  });

  test("every offered rider declines: it is re-offered to other riders near the stores", async () => {
    const oid = await placeCod();
    await bothAccept(oid); // only nearRider is online, so only they are offered it
    assert.deepEqual(((await orderOf(oid)).dispatch.notifiedDeliveryBoys || []).map(String), [String(nearRider)]);
    await Delivery.updateOne({ _id: nearRider2 }, { $set: { isOnline: true } });
    const rej = await post(`/delivery/orders/${oid}/reject`, tok.near);
    assert.equal(rej.status, 200, rej.text);
    const o = await orderOf(oid);
    assert.equal(o.status, "Processed");
    const offered = o.dispatch.notifiedDeliveryBoys.map(String);
    assert.ok(offered.includes(String(nearRider2)), "the other nearby rider is now offered it");
    assert.ok(!offered.includes(String(farRider)), "never riders in another city");
    assert.equal(o.dispatch.waitingForRiderSince, undefined, "someone was offered it, so it is not 'waiting'");
    // ...and if they decline too, it still stays open
    assert.equal((await post(`/delivery/orders/${oid}/reject`, tok.near2)).status, 200);
    assert.equal((await orderOf(oid)).status, "Processed");
    assert.ok((await orderOf(oid)).dispatch.waitingForRiderSince);
  });

  test("a nearby rider who wasn't in the original offer can decline it; a far rider can't", async () => {
    const oid = await placeCod();
    await bothAccept(oid);
    await Delivery.updateOne({ _id: nearRider2 }, { $set: { isOnline: true } });
    assert.ok((await req("GET", "/delivery/orders/pending", tok.near2)).text.includes(oid));
    assert.equal((await post(`/delivery/orders/${oid}/reject`, tok.near2)).status, 200);
    assert.ok(!(await req("GET", "/delivery/orders/pending", tok.near2)).text.includes(oid), "declined order leaves their list");
    assert.equal((await post(`/delivery/orders/${oid}/reject`, tok.far)).status, 400);
    assert.ok(!((await orderOf(oid)).dispatch.rejectedDeliveryBoys || []).map(String).includes(String(farRider)));
    // nearRider (originally offered) can still take it
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 200);
  });

  test("customer cancels a PAID order: one pending refund; an unpaid COD cancel creates none", async () => {
    const paid = await placePaid();
    assert.equal((await post(`/customer/orders/${paid}/cancel`, tok.customer, { reason: "x" })).status, 200);
    assert.equal(await Refund.countDocuments({ order: paid }), 1);
    const cod = await placeCod();
    assert.equal((await post(`/customer/orders/${cod}/cancel`, tok.customer, { reason: "x" })).status, 200);
    assert.equal(await Refund.countDocuments({ order: cod }), 0);
  });
});

// ==================================================================================================
describe("Abuse paths", () => {
  test("a rider can't claim an unassigned order through the OTP endpoints", async () => {
    const oid = await placeCod();
    await bothAccept(oid);
    const s = await post(`/delivery/orders/${oid}/send-delivery-otp`, tok.far);
    assert.ok(s.status >= 400, "far rider must be refused");
    assert.equal((await orderOf(oid)).deliveryBoy ?? null, null, "a refused OTP request must not assign the order");
    await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.far, { otp: "123456", cashCollected: true });
    assert.equal((await orderOf(oid)).deliveryBoy ?? null, null, "a refused OTP verification must not assign the order");
    // The real nearby rider can still take it
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 200);
  });

  test("an order can't be marked delivered before the rider has collected it", async () => {
    const oid = await placeCod();
    await bothAccept(oid);
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 200);
    // Customer taps "refresh OTP" while the store is still packing
    await post(`/customer/orders/${oid}/refresh-otp`, tok.customer);
    const otp = (await orderOf(oid)).deliveryOtp;
    if (otp) {
      const d = await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near, { otp, cashCollected: true });
      assert.ok(d.status >= 400, "delivering an order still at the store must be refused");
    }
    assert.notEqual((await orderOf(oid)).status, "Delivered");
    assert.equal((await rider(nearRider)).balance, 0, "no payout for an undelivered order");
    assert.equal(await Commission.countDocuments({ order: oid }), 0);
  });
});

// ==================================================================================================
describe("Live GPS tracking", () => {
  test("the rider's position reaches the customer from accept to the doorstep, and stops after delivery", async () => {
    const oid = await placeCod();
    await bothAccept(oid);
    // Nothing tracked before a rider has it
    assert.deepEqual((await req("GET", "/delivery/active-orders", tok.near)).body.data, []);
    // The customer app polls this, so "no rider yet" is a 200 with no tracking (not a 404)
    const before = await req("GET", `/customer/orders/${oid}/tracking`, tok.customer);
    assert.equal(before.status, 200, before.text);
    assert.equal(before.body.data.tracking, null);

    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 200);
    const active = await req("GET", "/delivery/active-orders", tok.near);
    assert.deepEqual(active.body.data.map((o: any) => String(o._id)), [oid], "accepted order is tracked straight away");

    // On the way to the stores
    let r = await post("/delivery/location", tok.near, { orderId: oid, latitude: 17.41, longitude: 78.47 });
    assert.equal(r.status, 200, r.text);
    let t = (await req("GET", `/customer/orders/${oid}/tracking`, tok.customer)).body.data.tracking;
    assert.equal(t.currentLocation.latitude, 17.41);
    assert.ok(t.distance > 1000 && t.distance < 1200, `~1.1 km from the customer, got ${t.distance}`);
    assert.equal(t.status, "idle", "not picked up yet");

    // Collected, driving to the customer
    await bothReady(oid);
    await collectAll(oid);
    assert.equal((await req("PUT", `/delivery/orders/${oid}/status`, tok.near, { status: "Out for Delivery" })).status, 200);
    await post("/delivery/location", tok.near, { orderId: oid, latitude: 17.405, longitude: 78.47 });
    t = (await req("GET", `/customer/orders/${oid}/tracking`, tok.customer)).body.data.tracking;
    assert.equal(t.status, "in_transit");
    assert.ok(t.eta >= 1, "ETA in minutes");

    // At the door (~20 m away)
    await post("/delivery/location", tok.near, { orderId: oid, latitude: 17.40018, longitude: 78.47 });
    t = (await req("GET", `/customer/orders/${oid}/tracking`, tok.customer)).body.data.tracking;
    assert.equal(t.status, "nearby");
    assert.ok(t.distance < 50, `at the doorstep, got ${t.distance} m`);
    assert.equal(t.route.length, 3, "route keeps the trail");

    // Delivered: no longer an active delivery for the rider
    const otp = (await orderOf(oid)).deliveryOtp;
    const d = await post(`/delivery/orders/${oid}/verify-delivery-otp`, tok.near, { otp, cashCollected: true });
    assert.equal(d.status, 200, d.text);
    assert.deepEqual((await req("GET", "/delivery/active-orders", tok.near)).body.data, []);
  });

  test("only the assigned rider can move the marker, and only the order's customer can see it", async () => {
    const oid = await placeCod();
    await bothAccept(oid);
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 200);
    assert.equal((await post("/delivery/location", tok.near2, { orderId: oid, latitude: 1, longitude: 1 })).status, 404);
    assert.deepEqual((await req("GET", "/delivery/active-orders", tok.near2)).body.data, []);
    assert.equal(await DeliveryTracking.countDocuments({ order: oid }), 0);
    const other = generateToken(String(id()), "Customer" as any);
    await post("/delivery/location", tok.near, { orderId: oid, latitude: 17.41, longitude: 78.47 });
    assert.equal((await req("GET", `/customer/orders/${oid}/tracking`, other)).status, 404);
  });

  test("an address without map coordinates doesn't produce a bogus distance", async () => {
    const oid = await placeCod();
    await Order.updateOne({ _id: oid }, { $set: { "deliveryAddress.latitude": 0, "deliveryAddress.longitude": 0 } });
    await bothAccept(oid);
    assert.equal((await post(`/delivery/orders/${oid}/accept`, tok.near)).status, 200);
    await bothReady(oid);
    await collectAll(oid);
    await req("PUT", `/delivery/orders/${oid}/status`, tok.near, { status: "Out for Delivery" });
    await post("/delivery/location", tok.near, { orderId: oid, latitude: 17.41, longitude: 78.47 });
    const t = (await req("GET", `/customer/orders/${oid}/tracking`, tok.customer)).body.data.tracking;
    assert.equal(t.distance, 0, "no distance to 0,0 (thousands of km)");
    assert.equal(t.status, "in_transit", "not wrongly 'nearby' or 'picked_up far away'");
    assert.equal(t.currentLocation.latitude, 17.41, "the rider's position is still shown");
  });
});
