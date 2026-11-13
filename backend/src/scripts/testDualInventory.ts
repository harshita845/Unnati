import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

import connectDB from "../config/db";
import Product from "../models/Product";
import StockLedger from "../models/StockLedger";
import Category from "../models/Category";
import Seller from "../models/Seller";
import { decrementVariantStock } from "../modules/product/variantStockService";

async function runTest() {
  console.log("\n=======================================================");
  console.log("🧪 TESTING DUAL-LEVEL INVENTORY AUTO-UNBUNDLING SYSTEM");
  console.log("=======================================================\n");

  await connectDB();

  // Find a category and seller for testing
  let category = await Category.findOne();
  if (!category) {
    category = await Category.create({ name: "Electrical & Hardware", status: "Active" });
  }

  let seller = await Seller.findOne();
  if (!seller) {
    seller = await Seller.create({
      storeName: "Test Hardware Store",
      sellerName: "Test Seller",
      email: "testhardware@example.com",
      phone: "9999999999",
      password: "dummy",
      status: "Approved",
      isEnabled: true,
    });
  }

  // 1. Create a wire product with Dual-Level Inventory
  console.log("Step 1: Creating wire product with client's opening stock...");
  const wireProduct = await Product.create({
    productName: "Finolex 2.5 sq mm Copper Wire - Red [AUTO_TEST]",
    category: category._id,
    seller: seller._id,
    publish: true,
    status: "Active",
    variations: [
      {
        variationType: "Length",
        value: "Cut to Length",
        name: "Length",
        price: 15, // Rs 15 per foot
        stock: 5 * 90 + 34, // 484 feet
        isDualInventory: true,
        standardRollSize: 90,
        rollSizeUnit: "Feet",
        sealedStock: 5,
        openRollBalance: 34,
        sku: "WIRE-RED-2.5",
        barcode: [`TEST-WIRE-${Date.now()}`],
      },
    ],
  });

  const variant = wireProduct.variations[0];
  const variantId = String(variant._id);

  console.log("✅ Product Created Successfully!");
  console.log("   Product ID:", wireProduct._id);
  console.log("   Variant ID:", variantId);
  console.log("   ----------------------------------------------------");
  console.log("   📊 OPENING STOCK:");
  console.log(`      Sealed Rolls:      ${variant.sealedStock} Rolls`);
  console.log(`      Open Roll Balance: ${variant.openRollBalance} Feet`);
  console.log(`      Roll Size:         ${variant.standardRollSize} Feet`);
  console.log(`      Total Sellable:    ${variant.stock} Feet`);
  console.log("   ----------------------------------------------------\n");

  // 2. Simulate Order for 50 Feet
  console.log("Step 2: Processing customer order of 50 Feet...");
  console.log("   Expected System Action:");
  console.log("   - Deduct 34 Feet from loose balance");
  console.log("   - Auto-break 1 sealed roll (Roll 1 of 5, 90 Feet)");
  console.log("   - Deduct remaining 16 Feet from newly opened roll");
  console.log("   - Expected Closing: 4 Sealed Rolls + 74 Feet loose balance (434 Feet total)\n");

  const dummyOrderId = new mongoose.Types.ObjectId();
  const success = await decrementVariantStock(
    String(wireProduct._id),
    variantId,
    50,
    { referenceId: String(dummyOrderId), sellerId: String(seller._id) }
  );

  console.log("   Deduction call returned:", success ? "SUCCESS (true)" : "FAILED (false)");

  // 3. Check updated product in DB
  const updatedProduct = await Product.findById(wireProduct._id).lean();
  const updatedVariant = updatedProduct?.variations?.[0] as any;

  console.log("\n   ----------------------------------------------------");
  console.log("   📊 CLOSING STOCK IN DATABASE:");
  console.log(`      Sealed Rolls:      ${updatedVariant.sealedStock} Rolls (Expected: 4)`);
  console.log(`      Open Roll Balance: ${updatedVariant.openRollBalance} Feet (Expected: 74)`);
  console.log(`      Total Sellable:    ${updatedVariant.stock} Feet (Expected: 434)`);
  console.log("   ----------------------------------------------------\n");

  // 4. Check StockLedger entry
  console.log("Step 3: Checking Stock Ledger for AUTO_UNBUNDLE audit trail...");
  const ledgerEntries = await StockLedger.find({
    product: wireProduct._id,
    source: "AUTO_UNBUNDLE",
  }).lean();

  if (ledgerEntries.length > 0) {
    const entry = ledgerEntries[0];
    console.log("✅ AUTO_UNBUNDLE Ledger Record Found:");
    console.log(`   Type:           ${entry.type}`);
    console.log(`   Source:         ${entry.source}`);
    console.log(`   Quantity:       ${entry.quantity} Roll(s) opened`);
    console.log(`   Previous Stock: ${entry.previousStock} Rolls`);
    console.log(`   New Stock:      ${entry.newStock} Rolls`);
    console.log(`   Notes:          ${entry.notes}`);
  } else {
    console.log("❌ No AUTO_UNBUNDLE ledger found!");
  }

  // 5. Verification assertion
  const matchesExpected =
    updatedVariant.sealedStock === 4 &&
    updatedVariant.openRollBalance === 74 &&
    updatedVariant.stock === 434 &&
    ledgerEntries.length === 1;

  console.log("\n=======================================================");
  if (matchesExpected) {
    console.log("🎉 TEST PASSED! The auto-unbundling math and persistence match 100%.");
  } else {
    console.log("⚠️ TEST MISMATCH - please check values.");
  }
  console.log("=======================================================\n");

  // Clean up test document
  await Product.deleteOne({ _id: wireProduct._id });
  await StockLedger.deleteMany({ product: wireProduct._id });
  console.log("🧹 Cleaned up temporary test records.");

  process.exit(0);
}

runTest().catch((err) => {
  console.error("Test error:", err);
  process.exit(1);
});

