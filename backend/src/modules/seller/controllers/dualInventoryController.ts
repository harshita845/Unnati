import { Request, Response } from "express";
import mongoose from "mongoose";
import Product from "../../../models/Product";

/**
 * PATCH /seller/products/:productId/variations/:variationId/dual-inventory
 * Configure or update dual-inventory (Roll + Loose) settings for a variation.
 */
export const updateDualInventory = async (req: Request, res: Response): Promise<void> => {
  try {
    const { productId, variationId } = req.params;
    const {
      isDualInventory,
      standardRollSize,
      rollSizeUnit,
      sealedStock,
      openRollBalance,
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(productId) || !mongoose.Types.ObjectId.isValid(variationId)) {
      res.status(400).json({ success: false, message: "Invalid product or variation ID" });
      return;
    }

    const product = await Product.findById(productId).lean();
    if (!product) {
      res.status(404).json({ success: false, message: "Product not found" });
      return;
    }

    const variation = (product.variations as any[]).find(
      (v: any) => String(v._id) === variationId
    );
    if (!variation) {
      res.status(404).json({ success: false, message: "Variation not found" });
      return;
    }

    // Build the $set payload
    const setPayload: Record<string, any> = {};

    if (typeof isDualInventory === "boolean") {
      setPayload["variations.$.isDualInventory"] = isDualInventory;
    }
    if (standardRollSize !== undefined) {
      setPayload["variations.$.standardRollSize"] = Number(standardRollSize);
    }
    if (rollSizeUnit !== undefined) {
      setPayload["variations.$.rollSizeUnit"] = String(rollSizeUnit);
    }
    if (sealedStock !== undefined) {
      setPayload["variations.$.sealedStock"] = Number(sealedStock);
    }
    if (openRollBalance !== undefined) {
      setPayload["variations.$.openRollBalance"] = Number(openRollBalance);
    }

    // Recompute `stock` as (sealedStock × standardRollSize) + openRollBalance
    const effSealed = sealedStock !== undefined ? Number(sealedStock) : Number(variation.sealedStock || 0);
    const effOpen = openRollBalance !== undefined ? Number(openRollBalance) : Number(variation.openRollBalance || 0);
    const effRollSize = standardRollSize !== undefined ? Number(standardRollSize) : Number(variation.standardRollSize || 1);
    const isEnabled = typeof isDualInventory === "boolean" ? isDualInventory : Boolean(variation.isDualInventory);

    if (isEnabled) {
      setPayload["variations.$.stock"] = effSealed * effRollSize + effOpen;
    }

    const result = await Product.updateOne(
      { _id: productId, "variations._id": new mongoose.Types.ObjectId(variationId) },
      { $set: setPayload }
    );

    if (result.modifiedCount === 0) {
      res.status(400).json({ success: false, message: "No changes applied" });
      return;
    }

    res.json({
      success: true,
      message: "Dual inventory updated",
      data: {
        sealedStock: effSealed,
        openRollBalance: effOpen,
        standardRollSize: effRollSize,
        rollSizeUnit,
        stock: isEnabled ? effSealed * effRollSize + effOpen : undefined,
      },
    });
  } catch (err: any) {
    console.error("[dualInventory] updateDualInventory error:", err);
    res.status(500).json({ success: false, message: err.message || "Internal server error" });
  }
};

/**
 * GET /seller/products/:productId/variations/:variationId/dual-inventory
 * Returns the current dual-inventory state for a variation.
 */
export const getDualInventory = async (req: Request, res: Response): Promise<void> => {
  try {
    const { productId, variationId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(productId) || !mongoose.Types.ObjectId.isValid(variationId)) {
      res.status(400).json({ success: false, message: "Invalid product or variation ID" });
      return;
    }

    const product = await Product.findById(productId).lean();
    if (!product) {
      res.status(404).json({ success: false, message: "Product not found" });
      return;
    }

    const variation = (product.variations as any[]).find(
      (v: any) => String(v._id) === variationId
    );
    if (!variation) {
      res.status(404).json({ success: false, message: "Variation not found" });
      return;
    }

    res.json({
      success: true,
      data: {
        isDualInventory: Boolean(variation.isDualInventory),
        standardRollSize: Number(variation.standardRollSize || 0),
        rollSizeUnit: variation.rollSizeUnit || "",
        sealedStock: Number(variation.sealedStock || 0),
        openRollBalance: Number(variation.openRollBalance || 0),
        totalStock: Number(variation.stock || 0),
      },
    });
  } catch (err: any) {
    console.error("[dualInventory] getDualInventory error:", err);
    res.status(500).json({ success: false, message: err.message || "Internal server error" });
  }
};

