import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";
dotenv.config({ path: path.join(__dirname, "../../.env") });

import connectDB from "../config/db";
import Product from "../models/Product";
import Category from "../models/Category";
import Seller from "../models/Seller";

async function seedHardwareProducts() {
  console.log("🔌 Seeding Hardware & Electrical Dual-Inventory Products...");
  await connectDB();

  // Find or create category
  let category = await Category.findOne({
    name: { $regex: /hardware|electrical/i },
  });

  if (!category) {
    category = await Category.findOne({ status: "Active" });
  }

  if (!category) {
    category = await Category.create({
      name: "Hardware & Electrical",
      status: "Active",
      description: "Wires, cables, pipes, and electrical supplies",
      image: "https://images.unsplash.com/photo-1558346490-a72e53ae2d4f?w=600&auto=format&fit=crop&q=80",
    });
  }

  // Find or create active seller
  let seller = await Seller.findOne({ isEnabled: true, status: "Approved" });
  if (!seller) {
    seller = await Seller.findOne();
  }

  if (!seller) {
    console.error("No seller found in database!");
    process.exit(1);
  }

  console.log(`Using Category: "${category.name}" (${category._id})`);
  console.log(`Using Seller: "${seller.storeName || seller.sellerName}" (${seller._id})`);

  // Hardware Dual-Inventory Products matching client use case
  const hardwareItems = [
    {
      productName: "Finolex 2.5 sq mm Flame Retardant Copper Wire (Red)",
      description: "High-grade industrial & residential 2.5 sq mm copper wire. Sold in full sealed rolls or cut to custom loose length (feet).",
      smallDescription: "2.5 sq mm Copper Wire - Cut to length",
      mainImage: "https://images.unsplash.com/photo-1544716278-ca5e3f4abd8c?w=600&auto=format&fit=crop&q=80",
      pack: "Feet",
      hsnCode: "8544",
      gst: 18,
      isDualInventory: true,
      standardRollSize: 90,
      rollSizeUnit: "Feet",
      sealedStock: 5,
      openRollBalance: 34,
      unitPrice: 18, // Rs 18 / foot
      mrp: 22,
      sku: "WIRE-FIN-2.5-RED",
      barcode: "8901234560011",
    },
    {
      productName: "Polycab 1.5 sq mm Single Core FR PVC Insulated Wire (Blue)",
      description: "Original Polycab house wire, fire-resistant. Procured in 90-meter sealed coils, available in loose cut length.",
      smallDescription: "1.5 sq mm Polycab Wire - Blue",
      mainImage: "https://images.unsplash.com/photo-1558346490-a72e53ae2d4f?w=600&auto=format&fit=crop&q=80",
      pack: "Meters",
      hsnCode: "8544",
      gst: 18,
      isDualInventory: true,
      standardRollSize: 90,
      rollSizeUnit: "Meters",
      sealedStock: 8,
      openRollBalance: 20,
      unitPrice: 32, // Rs 32 / meter
      mrp: 38,
      sku: "WIRE-POLY-1.5-BLU",
      barcode: "8901234560028",
    },
    {
      productName: "Supreme 1/2 Inch Heavy Duty Braided Garden Hose Pipe",
      description: "Flexible, kink-resistant garden & industrial water hose pipe. Standard roll is 100 feet, cut to length as required.",
      smallDescription: "1/2 inch Water Hose Pipe - Cut to length",
      mainImage: "https://images.unsplash.com/photo-1585320806297-9794b3e4eeae?w=600&auto=format&fit=crop&q=80",
      pack: "Feet",
      hsnCode: "3917",
      gst: 18,
      isDualInventory: true,
      standardRollSize: 100,
      rollSizeUnit: "Feet",
      sealedStock: 3,
      openRollBalance: 45,
      unitPrice: 25, // Rs 25 / foot
      mrp: 30,
      sku: "PIPE-SUP-0.5-GRN",
      barcode: "8901234560035",
    },
  ];

  for (const item of hardwareItems) {
    const totalSellable = item.sealedStock * item.standardRollSize + item.openRollBalance;

    // Remove existing if any with same SKU
    await Product.deleteMany({ "variations.sku": item.sku });

    const created = await Product.create({
      productName: item.productName,
      description: item.description,
      smallDescription: item.smallDescription,
      mainImage: item.mainImage,
      category: category._id,
      seller: seller._id,
      pack: item.pack,
      hsnCode: item.hsnCode,
      gst: item.gst,
      publish: true,
      status: "Active",
      stock: totalSellable,
      price: item.unitPrice,
      compareAtPrice: item.mrp,
      variations: [
        {
          variationType: "Length",
          value: "Cut to Length",
          name: "Length",
          price: item.unitPrice,
          compareAtPrice: item.mrp,
          discPrice: item.unitPrice,
          purchasePrice: Math.round(item.unitPrice * 0.75),
          stock: totalSellable,
          sku: item.sku,
          barcode: [item.barcode],
          status: "Available",
          mainImage: item.mainImage,
          isDualInventory: true,
          standardRollSize: item.standardRollSize,
          rollSizeUnit: item.rollSizeUnit,
          sealedStock: item.sealedStock,
          openRollBalance: item.openRollBalance,
        },
      ],
    });

    console.log(`✅ Seeded: "${created.productName}"`);
    console.log(`   - Opening Stock: ${item.sealedStock} Rolls + ${item.openRollBalance} ${item.rollSizeUnit} (Total: ${totalSellable} ${item.rollSizeUnit})`);
    console.log(`   - SKU: ${item.sku} | Barcode: ${item.barcode} | ID: ${created._id}`);
  }

  console.log("\n🎉 All 3 Hardware Dual-Inventory products seeded successfully!");
  process.exit(0);
}

seedHardwareProducts().catch((err) => {
  console.error("Seeding error:", err);
  process.exit(1);
});

