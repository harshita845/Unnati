import mongoose from "mongoose";
import Product from "../../models/Product";
import StockLedger from "../../models/StockLedger";
import {
  findVariantById,
  variantsFromProductDoc,
} from "./variantHelpers";

type StockUpdateOptions = { session?: mongoose.ClientSession; referenceId?: string; sellerId?: string };

/**
 * Decrement stock for dual-inventory (Roll + Loose) variations.
 * Automatically opens sealed rolls when the loose balance is insufficient.
 * Returns { success, sealedStock, openRollBalance, rollsOpened, totalStock }
 */
async function decrementDualInventoryStock(
  product: any,
  variation: any,
  quantity: number,
  options?: StockUpdateOptions
): Promise<boolean> {
  const sealedStock: number = Number(variation.sealedStock) || 0;
  const openRollBalance: number = Number(variation.openRollBalance) || 0;
  const standardRollSize: number = Number(variation.standardRollSize) || 1;
  const sku: string = variation.sku || "unknown";

  const totalAvailable = sealedStock * standardRollSize + openRollBalance;
  if (totalAvailable < quantity) {
    // Insufficient stock
    return false;
  }

  let newOpenRollBalance: number;
  let newSealedStock: number;
  let rollsOpened = 0;

  if (quantity <= openRollBalance) {
    // Enough in loose balance — just deduct from it
    newOpenRollBalance = openRollBalance - quantity;
    newSealedStock = sealedStock;
  } else {
    // Need to open sealed roll(s)
    const neededAfterLoose = quantity - openRollBalance;
    rollsOpened = Math.ceil(neededAfterLoose / standardRollSize);
    // Loose balance from newly opened rolls
    const addedFromRolls = rollsOpened * standardRollSize;
    newOpenRollBalance = addedFromRolls - neededAfterLoose;
    newSealedStock = sealedStock - rollsOpened;
  }

  const newTotalStock = newSealedStock * standardRollSize + newOpenRollBalance;
  const previousTotalStock = totalAvailable;

  const sess = options?.session ?? null;

  // Atomic update on the variation subdoc
  const result = await Product.updateOne(
    { _id: product._id, "variations._id": variation._id },
    {
      $set: {
        "variations.$.sealedStock": newSealedStock,
        "variations.$.openRollBalance": newOpenRollBalance,
        "variations.$.stock": newTotalStock,
      },
    },
    sess ? { session: sess } : {}
  );

  if (result.modifiedCount === 0) return false;

  // Write AUTO_UNBUNDLE ledger entry if rolls were opened
  if (rollsOpened > 0) {
    await StockLedger.create(
      [
        {
          product: product._id,
          variationId: variation._id,
          sku,
          quantity: rollsOpened,
          type: "OUT",
          source: "AUTO_UNBUNDLE",
          referenceId: options?.referenceId ? new mongoose.Types.ObjectId(options.referenceId) : undefined,
          previousStock: sealedStock,
          newStock: newSealedStock,
          seller: options?.sellerId ? new mongoose.Types.ObjectId(options.sellerId) : undefined,
          notes: `Auto-opened ${rollsOpened} roll(s) × ${standardRollSize} ${variation.rollSizeUnit || "units"} to fulfil order of ${quantity} ${variation.rollSizeUnit || "units"}. New loose balance: ${newOpenRollBalance.toFixed(2)}.`,
        },
      ],
      sess ? { session: sess } : {}
    );
  }

  return true;
}

export async function decrementVariantStock(
  productId: string,
  variantId: string | undefined,
  quantity: number,
  options?: StockUpdateOptions
): Promise<boolean> {
  const product = await Product.findById(productId).session(options?.session ?? null);
  if (!product) return false;

  const variants = variantsFromProductDoc(product);
  if (!variants.length) return false;

  let targetId = variantId;
  if (!targetId && variants.length === 1) {
    targetId = String(variants[0]._id);
  }
  if (!targetId) return false;

  const variation = variants.find((v: any) => String(v._id) === targetId);
  if (!variation) return false;

  // --- Dual-Inventory path ---
  if ((variation as any).isDualInventory) {
    return decrementDualInventoryStock(product, variation, quantity, options);
  }

  // --- Standard path ---
  const result = await Product.updateOne(
    { _id: productId, "variations._id": new mongoose.Types.ObjectId(targetId) },
    { $inc: { "variations.$.stock": -quantity } },
    options?.session ? { session: options.session } : {}
  );
  return result.modifiedCount > 0;
}

export async function incrementVariantStock(
  productId: string,
  variantId: string | undefined,
  quantity: number,
  options?: StockUpdateOptions
): Promise<boolean> {
  const product = await Product.findById(productId).session(options?.session ?? null);
  if (!product) return false;

  const variants = variantsFromProductDoc(product);
  let targetId = variantId;
  if (!targetId && variants.length === 1) {
    targetId = String(variants[0]._id);
  }
  if (!targetId) return false;

  const variation = variants.find((v: any) => String(v._id) === targetId);

  // For dual-inventory, purchase adds sealed rolls and recomputes stock
  if (variation && (variation as any).isDualInventory) {
    const currentSealed = Number((variation as any).sealedStock) || 0;
    const openBalance = Number((variation as any).openRollBalance) || 0;
    const rollSize = Number((variation as any).standardRollSize) || 1;
    const newSealed = currentSealed + quantity;
    const newTotal = newSealed * rollSize + openBalance;
    const result2 = await Product.updateOne(
      { _id: productId, "variations._id": new mongoose.Types.ObjectId(targetId) },
      {
        $set: {
          "variations.$.sealedStock": newSealed,
          "variations.$.stock": newTotal,
        },
      },
      options?.session ? { session: options.session } : {}
    );
    return result2.modifiedCount > 0;
  }

  const result = await Product.updateOne(
    { _id: productId, "variations._id": new mongoose.Types.ObjectId(targetId) },
    { $inc: { "variations.$.stock": quantity } },
    options?.session ? { session: options.session } : {}
  );
  return result.modifiedCount > 0;
}

export async function getVariantStock(
  productId: string,
  variantId?: string
): Promise<number> {
  const product = await Product.findById(productId).lean();
  if (!product) return 0;
  const variants = variantsFromProductDoc(product);
  if (variantId) {
    const v = findVariantById(variants, variantId);
    return Number(v?.stock) || 0;
  }
  if (variants.length === 1) return Number(variants[0].stock) || 0;
  return variants.reduce((acc, v) => acc + (Number(v.stock) || 0), 0);
}
