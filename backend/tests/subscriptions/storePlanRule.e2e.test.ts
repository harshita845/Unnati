import "dotenv/config";
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import axios from "axios";
import mongoose from "mongoose";
import AppSettings from "../../src/models/AppSettings";
import Category from "../../src/models/Category";
import Customer from "../../src/models/Customer";
import Product from "../../src/models/Product";
import Seller from "../../src/models/Seller";
import SellerSubscription from "../../src/models/SellerSubscription";
import SubscriptionPlan from "../../src/models/SubscriptionPlan";
import SubscriptionSettings from "../../src/models/SubscriptionSettings";
import { authenticate, requireUserType } from "../../src/middleware/auth";
import { generateToken } from "../../src/services/jwtService";
import * as sellerAuth from "../../src/modules/seller/controllers/sellerAuthController";
import * as customerOrders from "../../src/modules/customer/controllers/customerOrderController";
import {
  clearSellerPlanAccessCache,
  startSellerPurchase,
  syncSellerVisibility,
  verifySellerPurchase,
} from "../../src/services/sellerSubscriptionService";

/**
 * Store-wide plan rule ("Require plan for all sellers" on): a seller can only sign up by choosing a
 * plan, and nothing they list can be seen or bought by customers until that plan is actually paid.
 */

const uri = fs.readFileSync(`${process.env.TEST_URI_FILE}`, "utf8").trim();
if (!uri.startsWith("mongodb://127.0.0.1:")) throw new Error("Refusing to run against a non-local database");

process.env.RAZORPAY_KEY_ID = "rzp_test_stub";
process.env.RAZORPAY_KEY_SECRET = "stub_secret";
delete process.env.TWOFACTOR_API_KEY;
const origPost = axios.post.bind(axios);
(axios as any).post = async (url: string, body: any, cfg: any) =>
  url.includes("razorpay.com") ? { data: { id: `order_stub${crypto.randomBytes(6).toString("hex")}` } } : origPost(url, body, cfg);

const app = express();
app.use(express.json());
app.set("io", { to: () => ({ emit: () => {} }), emit: () => {} });
app.post("/auth/seller/register", sellerAuth.register);
app.post("/customer/orders", authenticate, requireUserType("Customer"), customerOrders.createOrder);
app.use((err: any, _req: any, res: any, _next: any) => res.status(500).json({ success: false, message: err.message }));

const id = () => new mongoose.Types.ObjectId();
const customerId = id();
const categoryId = id();
let planId = "";
let base = "";
let server: any;

const post = async (path: string, body: any, auth?: string) => {
  const r = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: r.status, body: json, text };
};

let n = 0;
const signup = (extra: any = {}) => {
  n++;
  return post("/auth/seller/register", {
    sellerName: `Owner ${n}`, mobile: `98000000${String(n).padStart(2, "0")}`, email: `s${n}@t.local`,
    storeName: `Store ${n}`, category: "Grocery", address: "1 Market Rd", city: "Hyderabad",
    latitude: 17.4, longitude: 78.47, serviceRadiusKm: 10, ...extra,
  });
};

const address = { address: "1 Test St", city: "Hyderabad", state: "Telangana", pincode: "500001", latitude: 17.401, longitude: 78.471 };
const orderFrom = async (product: any) =>
  post("/customer/orders", {
    items: [{ product: { id: String(product._id) }, variantId: String(product.variations[0]._id), quantity: 1 }],
    address,
    paymentMethod: "COD",
  }, generateToken(String(customerId), "Customer" as any));

/** A seller who signed up with a plan and was approved by admin, with one product listed. */
const approvedSellerWithProduct = async () => {
  const r = await signup({ selectedPlanId: planId });
  assert.equal(r.status, 201, r.text);
  const sellerId = String(r.body.data.user.id);
  await Seller.updateOne({ _id: sellerId }, { $set: { status: "Approved", isEnabled: true } });
  const product = {
    _id: id(), productName: `Rice ${n}`, seller: new mongoose.Types.ObjectId(sellerId), category: categoryId,
    status: "Active", publish: true, subscriptionHidden: false,
    variations: [{ _id: id(), variationType: "Size", value: "1kg", price: 250, discPrice: 200, compareAtPrice: 250, stock: 10 }],
  };
  await Product.collection.insertOne(product as any);
  return { sellerId, product };
};

const payForPlan = async (sellerId: string) => {
  const started: any = await startSellerPurchase(sellerId, planId, "Online");
  const rz = started.razorpay;
  assert.ok(rz?.orderId, "online payment starts a Razorpay order");
  const sig = crypto.createHmac("sha256", "stub_secret").update(`${rz.orderId}|pay_sub_1`).digest("hex");
  await verifySellerPurchase(sellerId, started.subscription._id, rz.orderId, "pay_sub_1", sig);
  clearSellerPlanAccessCache();
};

before(async () => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  await SubscriptionSettings.create({ requirePlanForAllSellers: true, paymentMethods: { online: true, manual: true, wallet: true }, gstPercent: 0 } as any);
  await Category.collection.insertOne({ _id: categoryId, name: "Rice", slug: "rice", status: "Active", parentId: null } as any);
  const plan = await SubscriptionPlan.create({
    name: "Basic Monthly", price: 499, durationValue: 1, durationUnit: "month", categories: [categoryId], isActive: true,
  } as any);
  planId = String(plan._id);
  await Customer.collection.insertOne({ _id: customerId, name: "Cust", email: "c@t.local", phone: "9000000002", totalOrders: 0 } as any);
  await AppSettings.collection.insertOne({ deliveryCharges: 0, freeDeliveryThreshold: 0, platformFee: 0 } as any);
  server = app.listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  server?.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

describe("Store-wide plan rule", () => {
  test("a seller can't sign up without choosing a plan", async () => {
    const r = await signup();
    assert.equal(r.status, 400, r.text);
    assert.match(r.body.message, /plan/i);
    assert.equal(await Seller.countDocuments({ email: `s${n}@t.local` }), 0, "no account is created");

    const bad = await signup({ selectedPlanId: String(id()) });
    assert.equal(bad.status, 400, "a plan that doesn't exist is refused");
  });

  test("signing up with a plan creates a locked store: hidden and unable to sell until it pays", async () => {
    const { sellerId, product } = await approvedSellerWithProduct();
    const seller: any = await Seller.findById(sellerId).lean();
    assert.equal(seller.subscriptionLocked, true, "store starts locked");
    assert.equal(String(seller.selectedPlan), planId);

    // Even a product that slipped through as visible can't be ordered while the store is locked
    const blocked = await orderFrom(product);
    assert.ok(blocked.status === 403 || blocked.status === 409, blocked.text);

    // The visibility sync hides everything the locked store lists
    await syncSellerVisibility(sellerId);
    assert.equal(((await Product.findById(product._id).lean()) as any).subscriptionHidden, true);
    assert.equal((await orderFrom(product)).status >= 400, true);
  });

  test("starting a payment isn't enough: the store unlocks only after the payment is verified", async () => {
    const { sellerId, product } = await approvedSellerWithProduct();
    const started: any = await startSellerPurchase(sellerId, planId, "Online");
    clearSellerPlanAccessCache();
    await syncSellerVisibility(sellerId);
    assert.equal(((await Seller.findById(sellerId).lean()) as any).subscriptionLocked, true, "unpaid = still locked");

    // A forged signature is refused and changes nothing
    await assert.rejects(
      verifySellerPurchase(sellerId, started.subscription._id, started.razorpay.orderId, "pay_fake", "0".repeat(64))
    );
    clearSellerPlanAccessCache();
    await syncSellerVisibility(sellerId);
    assert.equal(((await Seller.findById(sellerId).lean()) as any).subscriptionLocked, true);
    assert.ok((await orderFrom(product)).status >= 400);
  });

  test("after paying, the store goes live and customers can order", async () => {
    const { sellerId, product } = await approvedSellerWithProduct();
    await syncSellerVisibility(sellerId);
    await payForPlan(sellerId);

    const seller: any = await Seller.findById(sellerId).lean();
    assert.equal(seller.subscriptionLocked, false, "paid store is unlocked");
    assert.equal(((await Product.findById(product._id).lean()) as any).subscriptionHidden, false, "products visible");
    assert.equal(await SellerSubscription.countDocuments({ seller: sellerId, status: "Active" }), 1);

    const ok = await orderFrom(product);
    assert.equal(ok.status, 201, ok.text);
  });
});
