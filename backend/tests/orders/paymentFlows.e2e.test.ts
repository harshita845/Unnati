import "dotenv/config";
import { test, before, after, beforeEach, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import axios from "axios";
import mongoose from "mongoose";
import { getAvailableGateways } from "../../src/services/paymentGatewayService";
import AppSettings from "../../src/models/AppSettings";
import Customer from "../../src/models/Customer";
import Order from "../../src/models/Order";
import Product from "../../src/models/Product";
import Seller from "../../src/models/Seller";
import { authenticate, requireUserType } from "../../src/middleware/auth";
import { generateToken } from "../../src/services/jwtService";
import { expireUnpaidOnlineOrders } from "../../src/services/orderLifecycleService";
import {
  createOrder,
  initiateOnlineOrder,
  verifyOnlinePayment,
  abandonOnlinePayment,
  retryOrderPayment,
  switchToCod,
  cancelOrder,
  getOrderQuote,
} from "../../src/modules/customer/controllers/customerOrderController";

/**
 * End-to-end checkout for every payment method (COD, Razorpay, Cashfree), driven over HTTP through the
 * real routes, auth middleware and controllers, against a throwaway local MongoDB.
 *
 * Razorpay: when RAZORPAY_KEY_ID is a test key, real sandbox orders are created and the checkout
 * signature is produced the same way Razorpay's popup does (HMAC of order_id|payment_id).
 * Cashfree: the Cashfree API is stubbed (set CASHFREE_* to hit the sandbox instead).
 */

const uri = fs.readFileSync(`${process.env.TEST_URI_FILE}`, "utf8").trim();
if (!uri.startsWith("mongodb://127.0.0.1:")) throw new Error("Refusing to run against a non-local database");

const realRazorpay = (process.env.RAZORPAY_KEY_ID || "").startsWith("rzp_test_") && !!process.env.RAZORPAY_KEY_SECRET;
if (!realRazorpay) {
  process.env.RAZORPAY_KEY_ID = "rzp_test_stub";
  process.env.RAZORPAY_KEY_SECRET = "stub_secret";
}
const realCashfree = !!process.env.CASHFREE_APP_ID && !!process.env.CASHFREE_SECRET_KEY && process.env.CASHFREE_MODE !== "production";
if (process.env.CASHFREE_MODE === "production") throw new Error("Refusing to run against production Cashfree");
if (!realCashfree) {
  // Stubbed API below; the server only offers gateways that have keys
  process.env.CASHFREE_APP_ID = "cf_test_stub";
  process.env.CASHFREE_SECRET_KEY = "cf_stub_secret";
}

// ---- Gateway stubs -------------------------------------------------------------------------------
const cashfreeOrders = new Map<string, { order_amount: number; order_status: string }>();
const origPost = axios.post.bind(axios);
const origGet = axios.get.bind(axios);
let razorpayDown = false;
let cashfreeConfiguredForTest = true;
(axios as any).post = async (url: string, body: any, cfg: any) => {
  if (url.includes("api.razorpay.com")) {
    if (razorpayDown) throw Object.assign(new Error("Request failed"), { response: { data: { error: { description: "Authentication failed" } } } });
    if (!realRazorpay) return { data: { id: `order_stub${crypto.randomBytes(6).toString("hex")}`, amount: body.amount } };
  }
  if (url.includes("cashfree.com") && !realCashfree) {
    if (!cashfreeConfiguredForTest) throw Object.assign(new Error("Request failed with status code 401"), { response: { status: 401, data: { message: "authentication Failed" } } });
    cashfreeOrders.set(body.order_id, { order_amount: body.order_amount, order_status: "ACTIVE" });
    return { data: { payment_session_id: `session_${body.order_id}` } };
  }
  return origPost(url, body, cfg);
};
(axios as any).get = async (url: string, cfg: any) => {
  if (url.includes("cashfree.com") && !realCashfree) {
    const cfId = decodeURIComponent(url.split("/orders/")[1]);
    const o = cashfreeOrders.get(cfId);
    if (!o) throw Object.assign(new Error("404"), { response: { status: 404 } });
    return { data: { cf_order_id: `cf_${cfId}`, ...o } };
  }
  return origGet(url, cfg);
};

// ---- App -----------------------------------------------------------------------------------------
const emitted: { room: string; event: string }[] = [];
const fakeIo: any = { to: (room: string) => ({ emit: (event: string) => emitted.push({ room, event }) }), emit: () => {} };
const app = express();
app.use(express.json());
app.set("io", fakeIo);
const c = [authenticate, requireUserType("Customer")];
app.post("/customer/orders", ...c, createOrder);
app.post("/customer/orders/quote", ...c, getOrderQuote);
app.post("/customer/orders/initiate", ...c, initiateOnlineOrder);
app.post("/customer/orders/verify-payment", ...c, verifyOnlinePayment);
app.post("/customer/orders/:id/abandon-payment", ...c, abandonOnlinePayment);
app.post("/customer/orders/:id/retry-payment", ...c, retryOrderPayment);
app.post("/customer/orders/:id/switch-to-cod", ...c, switchToCod);
app.post("/customer/orders/:id/cancel", ...c, cancelOrder);

let base = "";
let server: any;
const id = () => new mongoose.Types.ObjectId();
const sellerId = id();
const customerId = id();
const otherCustomerId = id();
const token = generateToken(String(customerId), "Customer" as any);
const otherToken = generateToken(String(otherCustomerId), "Customer" as any);
let atta: any, ghee: any;

const call = async (path: string, body: any = {}, auth = token) => {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${auth}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as any };
};

const address = { name: "Test", phone: "9000000002", address: "1 Test St", city: "Hyderabad", state: "Telangana", pincode: "500001", latitude: 17.4, longitude: 78.47 };
const product = (name: string, price: number, disc: number, stock: number) => ({
  _id: id(), productName: name, seller: sellerId, status: "Active", publish: true,
  variations: [{ _id: id(), variationType: "Size", value: "1kg", price, discPrice: disc, compareAtPrice: price, stock }],
});
const line = (p: any, quantity: number) => ({ product: { id: String(p._id) }, variantId: String(p.variations[0]._id), quantity });
const stockOf = async (p: any) => ((await Product.findById(p._id).lean()) as any).variations[0].stock;
const totalOrders = async (cid = customerId) => ((await Customer.findById(cid).lean()) as any).totalOrders || 0;
const rzpSign = (rzpOrderId: string, paymentId: string) =>
  crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!).update(`${rzpOrderId}|${paymentId}`).digest("hex");
const cart = () => ({ items: [line(atta, 2), line(ghee, 1)], address });

before(async () => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  await Seller.collection.insertOne({
    _id: sellerId, storeName: "Test Store", status: "Approved", email: "s@t.local", mobile: "9000000001",
    location: { type: "Point", coordinates: [78.47, 17.4] }, serviceRadiusKm: 20,
  } as any);
  await Customer.collection.insertMany([
    { _id: customerId, name: "Test", email: "c@t.local", phone: "9000000002", totalOrders: 0 },
    { _id: otherCustomerId, name: "Other", email: "o@t.local", phone: "9000000003", totalOrders: 0 },
  ] as any);
  atta = product("Whole Wheat Atta", 400, 350, 10);
  ghee = product("Cow Ghee", 700, 650, 5);
  await Product.collection.insertMany([atta, ghee]);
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
  await Customer.updateMany({}, { $set: { totalOrders: 0, totalSpent: 0 } });
  await Product.updateOne({ _id: atta._id }, { $set: { "variations.0.stock": 10 } });
  await Product.updateOne({ _id: ghee._id }, { $set: { "variations.0.stock": 5 } });
  emitted.length = 0;
  razorpayDown = false;
  cashfreeConfiguredForTest = true;
});

// ==================================================================================================
describe("Cash on Delivery", () => {
  test("places the order: Received, unpaid, stock taken, store notified, matches the quote", async () => {
    const quote = await call("/customer/orders/quote", { ...cart(), paymentMethod: "COD" });
    assert.equal(quote.status, 200, JSON.stringify(quote.body));
    const r = await call("/customer/orders", { ...cart(), paymentMethod: "COD" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const o: any = await Order.findById(r.body.data._id).lean();
    assert.equal(o.status, "Received");
    assert.equal(o.paymentStatus, "Pending");
    assert.equal(o.paymentMethod, "COD");
    assert.equal(o.total, quote.body.data.total);
    assert.equal(o.total, 350 * 2 + 650);
    assert.equal(await stockOf(atta), 8);
    assert.equal(await stockOf(ghee), 4);
    assert.equal(await totalOrders(), 1);
    assert.ok(emitted.length > 0, "store/admin should be notified of a COD order");
  });

  test("the frontend's 'Cash' label is accepted as COD", async () => {
    const r = await call("/customer/orders", { ...cart(), paymentMethod: "Cash" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  });

  test("customer cancel puts the stock back", async () => {
    const r = await call("/customer/orders", { ...cart(), paymentMethod: "COD" });
    const cancel = await call(`/customer/orders/${r.body.data._id}/cancel`, { reason: "changed mind" });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    assert.equal(((await Order.findById(r.body.data._id).lean()) as any).status, "Cancelled");
    assert.equal(await stockOf(atta), 10);
    assert.equal(await stockOf(ghee), 5);
  });

  test("more than the stock is refused and nothing is taken", async () => {
    const r = await call("/customer/orders", { items: [line(ghee, 6)], address, paymentMethod: "COD" });
    assert.ok(r.status >= 400 && r.status < 500, `expected 4xx, got ${r.status}`);
    assert.equal(await Order.countDocuments(), 0);
    assert.equal(await stockOf(ghee), 5);
  });

  test("an online method cannot be pushed through the COD endpoint, and COD cannot be 'initiated'", async () => {
    assert.equal((await call("/customer/orders", { ...cart(), paymentMethod: "Razorpay" })).status, 400);
    assert.equal((await call("/customer/orders/initiate", { ...cart(), paymentMethod: "COD" })).status, 400);
    assert.equal(await Order.countDocuments(), 0);
  });

  test("requires a logged-in customer", async () => {
    assert.equal((await call("/customer/orders", { ...cart(), paymentMethod: "COD" }, "bad")).status, 401);
  });
});

// ==================================================================================================
describe(`Razorpay (${realRazorpay ? "real test-mode API" : "stubbed API"})`, () => {
  const initiate = async () => {
    const r = await call("/customer/orders/initiate", { ...cart(), paymentMethod: "Razorpay", gateway: "Razorpay" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data;
  };

  test("initiate: order is Pending, stock reserved, gateway order opened for the right amount, not yet counted", async () => {
    const quote = await call("/customer/orders/quote", { ...cart(), paymentMethod: "Razorpay" });
    const d = await initiate();
    assert.equal(d.gateway, "Razorpay");
    assert.match(d.razorpayOrderId, /^order_/);
    assert.equal(d.key, process.env.RAZORPAY_KEY_ID);
    const o: any = await Order.findById(d.orderId).lean();
    assert.equal(o.status, "Pending");
    assert.notEqual(o.paymentStatus, "Paid");
    assert.equal(o.gatewayOrderId, d.razorpayOrderId);
    assert.ok(o.paymentExpiresAt > new Date());
    assert.equal(d.amount, o.total);
    assert.equal(o.total, quote.body.data.total, "charged amount must equal quoted amount");
    assert.equal(await stockOf(atta), 8);
    assert.equal(await totalOrders(), 0);
    assert.equal(emitted.filter((e) => e.event !== "orderUpdated").length, 0, "store must not be told before payment");
  });

  test("valid signature: Paid, Received, counted, store notified; verifying twice is harmless", async () => {
    const d = await initiate();
    const body = { orderId: d.orderId, paymentId: "pay_TEST123", razorpayOrderId: d.razorpayOrderId, razorpaySignature: rzpSign(d.razorpayOrderId, "pay_TEST123") };
    const v = await call("/customer/orders/verify-payment", body);
    assert.equal(v.status, 200, JSON.stringify(v.body));
    const o: any = await Order.findById(d.orderId).lean();
    assert.equal(o.paymentStatus, "Paid");
    assert.equal(o.status, "Received");
    assert.equal(o.paymentId, "pay_TEST123");
    assert.equal(o.paymentExpiresAt, undefined);
    assert.equal(await totalOrders(), 1);
    assert.ok(emitted.length > 0);

    const again = await call("/customer/orders/verify-payment", body);
    assert.equal(again.status, 200);
    assert.equal(await totalOrders(), 1, "double verify must not double count");
    assert.equal(await stockOf(atta), 8, "double verify must not double deduct");
  });

  test("forged / mismatched signatures are rejected and the order stays unpaid", async () => {
    const d = await initiate();
    const other = await initiate();
    const forged = [
      { razorpayOrderId: d.razorpayOrderId, razorpaySignature: "deadbeef" },
      // A genuine signature, but for a different (cheaper) Razorpay order
      { razorpayOrderId: other.razorpayOrderId, razorpaySignature: rzpSign(other.razorpayOrderId, "pay_X") },
      { razorpayOrderId: d.razorpayOrderId, razorpaySignature: rzpSign(other.razorpayOrderId, "pay_X") },
    ];
    for (const f of forged) {
      const v = await call("/customer/orders/verify-payment", { orderId: d.orderId, paymentId: "pay_X", ...f });
      assert.equal(v.status, 400, JSON.stringify(f));
    }
    assert.notEqual(((await Order.findById(d.orderId).lean()) as any).paymentStatus, "Paid");
  });

  test("another customer cannot verify, abandon, retry or switch my order", async () => {
    const d = await initiate();
    const sig = { orderId: d.orderId, paymentId: "pay_Y", razorpayOrderId: d.razorpayOrderId, razorpaySignature: rzpSign(d.razorpayOrderId, "pay_Y") };
    assert.equal((await call("/customer/orders/verify-payment", sig, otherToken)).status, 404);
    assert.ok((await call(`/customer/orders/${d.orderId}/abandon-payment`, {}, otherToken)).status >= 400);
    assert.equal((await call(`/customer/orders/${d.orderId}/retry-payment`, {}, otherToken)).status, 403);
    assert.equal((await call(`/customer/orders/${d.orderId}/switch-to-cod`, {}, otherToken)).status, 404);
    assert.equal(((await Order.findById(d.orderId).lean()) as any).status, "Pending");
  });

  test("popup dismissed: order released and stock returned; a late payment is flagged for refund", async () => {
    const d = await initiate();
    const a = await call(`/customer/orders/${d.orderId}/abandon-payment`, { reason: "dismissed" });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(await stockOf(atta), 10);
    assert.equal(await stockOf(ghee), 5);
    const late = await call("/customer/orders/verify-payment", { orderId: d.orderId, paymentId: "pay_LATE", razorpayOrderId: d.razorpayOrderId, razorpaySignature: rzpSign(d.razorpayOrderId, "pay_LATE") });
    assert.equal(late.status, 409, JSON.stringify(late.body));
    const o: any = await Order.findById(d.orderId).lean();
    assert.equal(o.status, "Cancelled");
    assert.match(o.adminNotes || "", /Refund required/);
    assert.equal(await stockOf(atta), 10, "a refunded late payment must not take stock");
  });

  test("abandon cannot cancel a paid order", async () => {
    const d = await initiate();
    await call("/customer/orders/verify-payment", { orderId: d.orderId, paymentId: "pay_Z", razorpayOrderId: d.razorpayOrderId, razorpaySignature: rzpSign(d.razorpayOrderId, "pay_Z") });
    const a = await call(`/customer/orders/${d.orderId}/abandon-payment`, {});
    assert.ok(a.status >= 400, `expected refusal, got ${a.status}`);
    assert.equal(((await Order.findById(d.orderId).lean()) as any).status, "Received");
  });

  test("payment window expires: order cancelled and stock released by the sweeper", async () => {
    const d = await initiate();
    await Order.updateOne({ _id: d.orderId }, { $set: { paymentExpiresAt: new Date(Date.now() - 1000) } });
    assert.equal(await expireUnpaidOnlineOrders(), 1);
    assert.equal(((await Order.findById(d.orderId).lean()) as any).status, "Cancelled");
    assert.equal(await stockOf(atta), 10);
  });

  test("retry payment opens a fresh gateway order that can then be paid", async () => {
    const d = await initiate();
    const r = await call(`/customer/orders/${d.orderId}/retry-payment`, {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.notEqual(r.body.data.razorpayOrderId, d.razorpayOrderId);
    assert.equal(r.body.data.amount, d.amount);
    // The old gateway order can no longer be used
    const stale = await call("/customer/orders/verify-payment", { orderId: d.orderId, paymentId: "pay_OLD", razorpayOrderId: d.razorpayOrderId, razorpaySignature: rzpSign(d.razorpayOrderId, "pay_OLD") });
    assert.equal(stale.status, 400);
    const v = await call("/customer/orders/verify-payment", { orderId: d.orderId, paymentId: "pay_NEW", razorpayOrderId: r.body.data.razorpayOrderId, razorpaySignature: rzpSign(r.body.data.razorpayOrderId, "pay_NEW") });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    assert.equal(await totalOrders(), 1);
  });

  test("retry is refused for a cancelled order", async () => {
    const d = await initiate();
    await call(`/customer/orders/${d.orderId}/abandon-payment`, {});
    assert.equal((await call(`/customer/orders/${d.orderId}/retry-payment`, {})).status, 400);
  });

  test("switch to COD: order goes to the store as a COD order and is counted", async () => {
    const d = await initiate();
    const s = await call(`/customer/orders/${d.orderId}/switch-to-cod`, {});
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const o: any = await Order.findById(d.orderId).lean();
    assert.equal(o.status, "Received");
    assert.equal(o.paymentStatus, "Pending");
    assert.equal(o.paymentExpiresAt, undefined);
    assert.equal(await stockOf(atta), 8, "stock stays reserved");
    // The sweeper must not cancel it any more
    assert.equal(await expireUnpaidOnlineOrders(), 0);
    assert.equal(await totalOrders(), 1, "a switched-to-COD order should count like any placed order");
  });

  test("switch to COD twice does not re-notify or double count", async () => {
    const d = await initiate();
    assert.equal((await call(`/customer/orders/${d.orderId}/switch-to-cod`, {})).status, 200);
    emitted.length = 0;
    assert.equal((await call(`/customer/orders/${d.orderId}/switch-to-cod`, {})).status, 400);
    assert.equal(emitted.length, 0);
    assert.equal(await totalOrders(), 1);
  });

  test("switch to COD cannot revive an order whose payment window already expired", async () => {
    const d = await initiate();
    await Order.updateOne({ _id: d.orderId }, { $set: { paymentExpiresAt: new Date(Date.now() - 1000) } });
    await expireUnpaidOnlineOrders();
    assert.equal((await call(`/customer/orders/${d.orderId}/switch-to-cod`, {})).status, 400);
    assert.equal(((await Order.findById(d.orderId).lean()) as any).status, "Cancelled");
    assert.equal(await stockOf(atta), 10, "released stock must not be handed out twice");
  });

  test("gateway failure: customer gets a clean error and the reserved stock is released", async () => {
    razorpayDown = true;
    const r = await call("/customer/orders/initiate", { ...cart(), paymentMethod: "Razorpay" });
    assert.equal(r.status, 502);
    assert.equal(await stockOf(atta), 10);
    assert.equal(await stockOf(ghee), 5);
    const o: any = await Order.findOne().lean();
    assert.equal(o?.status, "Cancelled");
  });
});

// ==================================================================================================
describe(`Cashfree (${realCashfree ? "real sandbox API" : "stubbed API — no CASHFREE_* credentials in .env"})`, () => {
  const initiate = async () => {
    const r = await call("/customer/orders/initiate", { ...cart(), paymentMethod: "Cashfree", gateway: "Cashfree" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data;
  };
  const markPaid = (gatewayOrderId: string, amount?: number) => {
    const o = cashfreeOrders.get(gatewayOrderId)!;
    o.order_status = "PAID";
    if (amount !== undefined) o.order_amount = amount;
  };

  test("initiate: Pending, stock reserved, payment session returned", async () => {
    const d = await initiate();
    assert.equal(d.gateway, "Cashfree");
    assert.ok(d.paymentSessionId);
    assert.equal(d.isSandbox, true);
    const o: any = await Order.findById(d.orderId).lean();
    assert.equal(o.status, "Pending");
    assert.equal(o.paymentGateway, "Cashfree");
    assert.match(o.gatewayOrderId, /^cust_/);
    assert.equal(await stockOf(atta), 8);
  });

  test("verify before Cashfree says PAID is refused", async () => {
    const d = await initiate();
    assert.equal((await call("/customer/orders/verify-payment", { orderId: d.orderId })).status, 400);
    assert.equal(((await Order.findById(d.orderId).lean()) as any).status, "Pending");
  });

  test("verify after PAID: Paid, Received, counted", async () => {
    const d = await initiate();
    const o0: any = await Order.findById(d.orderId).lean();
    markPaid(o0.gatewayOrderId);
    const v = await call("/customer/orders/verify-payment", { orderId: d.orderId });
    assert.equal(v.status, 200, JSON.stringify(v.body));
    const o: any = await Order.findById(d.orderId).lean();
    assert.equal(o.paymentStatus, "Paid");
    assert.equal(o.status, "Received");
    assert.equal(await totalOrders(), 1);
  });

  test("PAID for a different amount is refused", async () => {
    const d = await initiate();
    const o0: any = await Order.findById(d.orderId).lean();
    markPaid(o0.gatewayOrderId, 1);
    assert.equal((await call("/customer/orders/verify-payment", { orderId: d.orderId })).status, 400);
  });

  test("a Razorpay-style signature cannot be used to confirm an unpaid Cashfree order", async () => {
    const d = await initiate();
    const o0: any = await Order.findById(d.orderId).lean();
    const v = await call("/customer/orders/verify-payment", {
      orderId: d.orderId, paymentId: "pay_F", razorpayOrderId: o0.gatewayOrderId, razorpaySignature: "f".repeat(64),
    });
    assert.equal(v.status, 400, "sending Razorpay fields must not bypass the Cashfree status check");
  });

  test("modal closed: abandon releases stock", async () => {
    const d = await initiate();
    assert.equal((await call(`/customer/orders/${d.orderId}/abandon-payment`, {})).status, 200);
    assert.equal(await stockOf(atta), 10);
  });

  test("Cashfree rejects the credentials: 502 and stock released", async () => {
    cashfreeConfiguredForTest = false;
    const r = await call("/customer/orders/initiate", { ...cart(), paymentMethod: "Cashfree" });
    assert.equal(r.status, 502);
    assert.equal(await stockOf(atta), 10);
  });

  test("Cashfree keys missing on the server: clear 503, no order created, checkout told to hide it", async () => {
    const saved = { id: process.env.CASHFREE_APP_ID, secret: process.env.CASHFREE_SECRET_KEY };
    delete process.env.CASHFREE_SECRET_KEY;
    try {
      const r = await call("/customer/orders/initiate", { ...cart(), paymentMethod: "Cashfree" });
      assert.equal(r.status, 503, JSON.stringify(r.body));
      assert.match(r.body.message, /Cashfree is not available/);
      assert.equal(await Order.countDocuments(), 0, "no order, no stock reserved");
      assert.equal(await stockOf(atta), 10);
      assert.deepEqual(getAvailableGateways(), { razorpay: true, cashfree: false });
    } finally {
      process.env.CASHFREE_APP_ID = saved.id;
      process.env.CASHFREE_SECRET_KEY = saved.secret;
    }
    assert.equal(getAvailableGateways().cashfree, true);
  });
});
