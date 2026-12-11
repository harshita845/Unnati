import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";
import Product from "./models/Product";

// Database address comes from backend/.env (never hardcode credentials here)
dotenv.config({ path: path.resolve(__dirname, "../.env") });
const MONGODB_URI = process.env.MONGODB_URI as string;

async function run() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log("Connected to MongoDB successfully!");

    const product = await Product.findOne({ productName: /test product/i });
    if (!product) {
      console.log("No product named 'test product' found!");
      return;
    }

    console.log("Before update:", {
      id: product._id,
      productName: product.productName,
      isEnquiryOnly: product.isEnquiryOnly,
      taxPreference: product.taxPreference,
    });

    product.isEnquiryOnly = true;
    product.taxPreference = "excluded";
    await product.save();

    const updated = await Product.findById(product._id);
    console.log("After update:", {
      id: updated?._id,
      productName: updated?.productName,
      isEnquiryOnly: updated?.isEnquiryOnly,
      taxPreference: updated?.taxPreference,
    });

  } catch (error) {
    console.error("Error occurred:", error);
  } finally {
    await mongoose.disconnect();
  }
}

run();
