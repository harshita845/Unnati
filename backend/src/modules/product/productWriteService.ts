import mongoose from "mongoose";
import Product from "../../models/Product";
import Seller from "../../models/Seller";
import Category from "../../models/Category";
import { createProductSchema } from "./dto/product.dto";
import {
  normalizeCreatePayload,
  NormalizedProductPayload,
} from "./productNormalizer";
import { ProductWritePolicy } from "./types";
import { variantToMongooseSubdoc } from "./variantHelpers";
import { toDetail } from "./productReadMapper";
import {
  SubscriptionError,
  assertSellerCanListProduct,
  isProductHiddenForSeller,
} from "../../services/sellerSubscriptionService";

async function resolveAdminSeller(sellerId?: string): Promise<string> {
  if (sellerId && mongoose.Types.ObjectId.isValid(sellerId)) {
    const seller = await Seller.findById(sellerId);
    if (!seller) throw new Error("Seller not found");
    return sellerId;
  }

  let adminSeller = await Seller.findOne({
    $or: [
      { email: "admin-store@Unnatistores.com" },
      { mobile: "9999999999" },
    ],
  });

  if (!adminSeller) {
    adminSeller = await Seller.create({
      sellerName: "Unnati Stores Admin",
      storeName: "Unnati Stores Admin Store",
      email: "admin-store@Unnatistores.com",
      mobile: "9999999999",
      password: "AdminStore@123",
      address: "Unnati Stores HQ",
      city: "Admin City",
      category: "Admin",
      commission: 0,
      status: "Approved",
      isEnabled: true,
      requireProductApproval: false,
      location: { type: "Point", coordinates: [0, 0] },
    });
  } else if (!adminSeller.isEnabled || adminSeller.status !== "Approved") {
    adminSeller.isEnabled = true;
    adminSeller.status = "Approved";
    await adminSeller.save();
  }

  return String(adminSeller._id);
}

async function resolveCategoryId(
  categoryId?: string,
  isShopByStoreOnly?: boolean
): Promise<string | undefined> {
  if (categoryId) return categoryId;
  if (isShopByStoreOnly) return undefined;

  const defaultCategory = await Category.findOne({ status: "Active" })
    .sort({ createdAt: 1 })
    .select("_id")
    .lean();
  return defaultCategory?._id ? String(defaultCategory._id) : undefined;
}

async function inheritHeaderCategoryId(
  categoryId?: string,
  headerCategoryId?: string
): Promise<string | undefined> {
  if (headerCategoryId) return headerCategoryId;
  if (!categoryId) return undefined;
  try {
    const cat = await Category.findById(categoryId)
      .select("headerCategoryId")
      .lean();
    return cat?.headerCategoryId ? String(cat.headerCategoryId) : undefined;
  } catch {
    return undefined;
  }
}

function buildMongooseDoc(
  payload: NormalizedProductPayload,
  sellerId: string
): Record<string, unknown> {
  const variations = payload.variations.map(variantToMongooseSubdoc);

  const doc: Record<string, unknown> = {
    productName: payload.productName,
    seller: sellerId,
    variations,
    publish: payload.publish,
    popular: payload.popular,
    dealOfDay: payload.dealOfDay,
    status: payload.status,
    isReturnable: payload.isReturnable,
    tags: payload.tags,
    requiresApproval: false,
    rating: 0,
    reviewsCount: 0,
    discount: 0,
    isShopByStoreOnly: payload.isShopByStoreOnly,
  };

  const firstVariantImage = payload.variations?.find((v) => v.mainImage)?.mainImage;
  if (firstVariantImage) doc.mainImage = firstVariantImage;

  if (payload.video) doc.video = payload.video;
  if (payload.smallDescription) doc.smallDescription = payload.smallDescription;
  if (payload.description) doc.description = payload.description;

  if (payload.category) doc.category = payload.category;
  if (payload.subcategory) doc.subcategory = payload.subcategory;
  if (payload.subSubCategory) doc.subSubCategory = payload.subSubCategory;
  if (payload.headerCategoryId) doc.headerCategoryId = payload.headerCategoryId;
  if (payload.brand) doc.brand = payload.brand;
  if (payload.gst != null) doc.gst = payload.gst;
  if (payload.tax) doc.tax = payload.tax;
  if (payload.hsnCode) doc.hsnCode = payload.hsnCode;
  if (payload.seoTitle) doc.seoTitle = payload.seoTitle;
  if (payload.seoKeywords) doc.seoKeywords = payload.seoKeywords;
  if (payload.seoDescription) doc.seoDescription = payload.seoDescription;
  if (payload.seoImageAlt) doc.seoImageAlt = payload.seoImageAlt;
  if (payload.manufacturer) doc.manufacturer = payload.manufacturer;
  if (payload.madeIn) doc.madeIn = payload.madeIn;
  if (payload.marketer) doc.marketer = payload.marketer;
  if (payload.shelfLife) doc.shelfLife = payload.shelfLife;
  if (payload.mfgDate) doc.mfgDate = payload.mfgDate;
  if (payload.expiryDate) doc.expiryDate = payload.expiryDate;
  if (payload.pack) doc.pack = payload.pack;
  if (payload.fssaiLicNo) doc.fssaiLicNo = payload.fssaiLicNo;
  if (payload.maxReturnDays != null) doc.maxReturnDays = payload.maxReturnDays;
  if (payload.returnPolicyText) doc.returnPolicyText = payload.returnPolicyText;
  if (payload.warrantyType) doc.warrantyType = payload.warrantyType;
  if (payload.warrantyDuration) doc.warrantyDuration = payload.warrantyDuration;
  if (payload.totalAllowedQuantity != null)
    doc.totalAllowedQuantity = payload.totalAllowedQuantity;
  if (payload.lowStockQuantity != null)
    doc.lowStockQuantity = payload.lowStockQuantity;
  if (payload.deliveryTime) doc.deliveryTime = payload.deliveryTime;
  if (payload.commission != null) doc.commission = payload.commission;
  if (payload.shopId) doc.shopId = payload.shopId;
  if (payload.isEnquiryOnly != null) doc.isEnquiryOnly = payload.isEnquiryOnly;
  if (payload.taxPreference) doc.taxPreference = payload.taxPreference;
  if (payload.storageLocation) doc.storageLocation = payload.storageLocation;

  return doc;
}

/** Subscription check for seller product writes, surfaced as a normal product error. */
const assertSubscriptionAllows = async (sellerId: string, categoryId: unknown, excludeProductId?: unknown) => {
  try {
    await assertSellerCanListProduct(sellerId, categoryId, excludeProductId);
  } catch (error) {
    if (error instanceof SubscriptionError) throw new ProductWriteError(error.message, error.statusCode);
    throw error;
  }
};

export class ProductWriteService {
  static async createProduct(
    body: Record<string, unknown>,
    policy: ProductWritePolicy
  ) {
    const zodResult = createProductSchema.safeParse(body);
    if (!zodResult.success) {
      const message = zodResult.error.issues.map((e) => e.message).join(", ");
      throw new ProductWriteError(message, 400);
    }

    const normalized = normalizeCreatePayload(body, {
      publish: policy.defaultPublish,
    });

    const payloadBarcodes: string[] = [];
    for (const variant of normalized.variations) {
      if (Array.isArray(variant.barcode)) {
        for (const bc of variant.barcode) {
          const trimmed = String(bc).trim();
          if (trimmed) payloadBarcodes.push(trimmed);
        }
      }
    }

    const duplicatesInPayload = payloadBarcodes.filter((bc, idx) => payloadBarcodes.indexOf(bc) !== idx);
    if (duplicatesInPayload.length > 0) {
      throw new ProductWriteError(
        `Duplicate barcode(s) found across variants: ${Array.from(new Set(duplicatesInPayload)).join(", ")}`,
        400
      );
    }

    if (payloadBarcodes.length > 0) {
      const otherProduct = await Product.findOne({
        $or: [
          { barcode: { $in: payloadBarcodes } },
          { "variations.barcode": { $in: payloadBarcodes } }
        ]
      });
      if (otherProduct) {
        throw new ProductWriteError(
          `Barcode is already in use by another product: "${otherProduct.productName}"`,
          400
        );
      }
    }

    if (!normalized.productName) {
      throw new ProductWriteError("Product name is required", 400);
    }

    if (!normalized.isShopByStoreOnly && !normalized.category) {
      normalized.category = await resolveCategoryId(undefined, false);
    }

    if (!normalized.isShopByStoreOnly && !normalized.category) {
      throw new ProductWriteError("Category is required", 400);
    }

    let sellerId: string;
    if (policy.role === "seller") {
      if (!policy.sellerId) {
        throw new ProductWriteError("Seller authentication required", 401);
      }
      if (
        normalized.seller &&
        normalized.seller !== policy.sellerId
      ) {
        throw new ProductWriteError(
          "You can only create products for your own account",
          403
        );
      }
      sellerId = policy.sellerId;
    } else {
      sellerId = await resolveAdminSeller(
        policy.allowSellerAssignment ? normalized.seller : undefined
      );
    }

    normalized.headerCategoryId = await inheritHeaderCategoryId(
      normalized.category,
      normalized.headerCategoryId
    );

    // Subscription categories: sellers need an active plan (and room under its product limit)
    if (policy.role === "seller") await assertSubscriptionAllows(sellerId, normalized.category);

    const doc = buildMongooseDoc(normalized, sellerId);
    // Hidden from customers if the seller has no plan for this category (e.g. added by admin)
    (doc as any).subscriptionHidden = await isProductHiddenForSeller(sellerId, normalized.category);
    const product = await Product.create(doc);
    return toDetail(product);
  }

  /**
   * Bulk import only. If the seller already has a product with this name in this category, don't
   * create a second copy: options (variants) it doesn't have yet are added to it, and if it already
   * has them all nothing changes. Never overwrites existing data. Returns null when there is no such
   * product (the caller then creates it as usual).
   */
  static async mergeIntoExisting(body: Record<string, unknown>, policy: ProductWritePolicy) {
    const normalized = normalizeCreatePayload(body, { publish: policy.defaultPublish });
    const name = normalized.productName;
    if (!name || !normalized.category) return null;

    const sellerId =
      policy.role === "seller"
        ? policy.sellerId
        : await resolveAdminSeller(policy.allowSellerAssignment ? normalized.seller : undefined);
    if (!sellerId) return null;

    const escaped = name.replace(/\s+/g, " ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
    // Same seller, category, sub category and name. Without the sub category, items that share a
    // name across sub categories (a CPVC and a UPVC "REDUCING BUSH-20x15", with their own SKU and
    // price) were folded into the first one and the second was never created.
    const existing = await Product.findOne({
      seller: sellerId,
      category: normalized.category,
      ...((normalized as any).subcategory ? { subcategory: (normalized as any).subcategory } : {}),
      productName: new RegExp(`^\\s*${escaped}\\s*$`, "i"),
    });
    if (!existing) return null;

    const key = (v: any) => `${String(v.variationType || "").trim().toLowerCase()}|${String(v.value || "").trim().toLowerCase()}`;
    const have = new Set(existing.variations.map(key));
    // A product typed with no option at all is the placeholder "Standard / Default" variant
    const placeholder = (v: any) => key(v) === "standard|default";
    const fresh = normalized.variations.filter((v) => !have.has(key(v)) && !(placeholder(v) && existing.variations.length > 0));
    const skipped = normalized.variations.filter((v) => !fresh.includes(v)).map((v) => v.value);

    if (fresh.length) {
      const barcodes = fresh.flatMap((v) => (Array.isArray(v.barcode) ? v.barcode : [])).map((b) => String(b).trim()).filter(Boolean);
      if (new Set(barcodes).size !== barcodes.length) {
        throw new ProductWriteError(`Duplicate barcode(s) found across variants: ${barcodes.filter((b, i) => barcodes.indexOf(b) !== i).join(", ")}`, 400);
      }
      if (barcodes.length) {
        const clash = await Product.findOne({ $or: [{ barcode: { $in: barcodes } }, { "variations.barcode": { $in: barcodes } }] });
        if (clash) throw new ProductWriteError(`Barcode is already in use by another product: "${clash.productName}"`, 400);
      }
      existing.variations.push(...(fresh.map(variantToMongooseSubdoc) as any));
      await existing.save();
    }
    return { product: existing, added: fresh.map((v) => v.value), skipped };
  }

  static async updateProduct(
    productId: string,
    body: Record<string, unknown>,
    policy: ProductWritePolicy
  ) {
    const query: Record<string, unknown> = { _id: productId };
    if (policy.role === "seller" && policy.sellerId) {
      query.seller = policy.sellerId;
    }

    const existing = await Product.findOne(query);
    if (!existing) {
      throw new ProductWriteError("Product not found", 404);
    }

    const mergedBody: Record<string, unknown> = {
      ...existing.toObject(),
      ...body,
      productName: body.productName ?? existing.productName,
    };

    if (!body.variants && !body.variations) {
      mergedBody.variations = existing.variations;
    }

    const normalized = normalizeCreatePayload(mergedBody, {
      publish: existing.publish,
    });

    const payloadBarcodes: string[] = [];
    for (const variant of normalized.variations) {
      if (Array.isArray(variant.barcode)) {
        for (const bc of variant.barcode) {
          const trimmed = String(bc).trim();
          if (trimmed) payloadBarcodes.push(trimmed);
        }
      }
    }

    const duplicatesInPayload = payloadBarcodes.filter((bc, idx) => payloadBarcodes.indexOf(bc) !== idx);
    if (duplicatesInPayload.length > 0) {
      throw new ProductWriteError(
        `Duplicate barcode(s) found across variants: ${Array.from(new Set(duplicatesInPayload)).join(", ")}`,
        400
      );
    }

    if (payloadBarcodes.length > 0) {
      const otherProduct = await Product.findOne({
        _id: { $ne: productId },
        $or: [
          { barcode: { $in: payloadBarcodes } },
          { "variations.barcode": { $in: payloadBarcodes } }
        ]
      });
      if (otherProduct) {
        throw new ProductWriteError(
          `Barcode is already in use by another product: "${otherProduct.productName}"`,
          400
        );
      }
    }

    if (policy.role === "seller") {
      delete (normalized as any).seller;
    } else if (normalized.seller) {
      await resolveAdminSeller(normalized.seller);
    }

    normalized.headerCategoryId = await inheritHeaderCategoryId(
      normalized.category ?? String(existing.category),
      normalized.headerCategoryId ?? (existing.headerCategoryId ? String(existing.headerCategoryId) : undefined)
    );

    const sellerId =
      policy.role === "seller"
        ? policy.sellerId!
        : normalized.seller
          ? await resolveAdminSeller(normalized.seller)
          : String(existing.seller);

    // Moving a product into another subscription category needs a plan for that category
    const finalCategory = normalized.category ?? String(existing.category);
    if (policy.role === "seller" && normalized.category && String(normalized.category) !== String(existing.category)) {
      await assertSubscriptionAllows(sellerId, normalized.category, existing._id);
    }

    const doc = buildMongooseDoc(normalized, sellerId);
    delete doc.seller;

    Object.assign(existing, doc);
    (existing as any).subscriptionHidden = await isProductHiddenForSeller(sellerId, finalCategory);
    if (doc.storageLocation) {
      const sl = doc.storageLocation as any;
      existing.storageLocation = {
        city: sl.city,
        warehouse: sl.warehouse,
        room: sl.room,
        rackNumber: sl.rackNumber,
      };
      existing.markModified("storageLocation");
    } else {
      existing.storageLocation = undefined;
      existing.markModified("storageLocation");
    }
    await existing.save();
    return toDetail(existing);
  }

  static async bulkImportProducts(
    products: Record<string, unknown>[],
    policy: ProductWritePolicy
  ) {
    const results = { success: 0, failed: 0, errors: [] as { index: number; error: string }[] };

    for (let i = 0; i < products.length; i++) {
      try {
        await ProductWriteService.createProduct(products[i], policy);
        results.success++;
      } catch (err: any) {
        results.failed++;
        results.errors.push({
          index: i,
          error: err?.message || "Unknown error",
        });
      }
    }

    return results;
  }
}

export class ProductWriteError extends Error {
  statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

/** JSON reply for a bulk-import row that matched an existing product (see mergeIntoExisting) */
export function importMergeResponse(
  merged: { product: any; added: string[]; skipped: string[] },
  warnings: string[]
) {
  const name = merged.product.productName;
  const note = merged.added.length
    ? `Already in your products: added ${merged.added.join(", ")} to the existing "${name}" instead of creating a duplicate`
    : `"${name}" is already in your products with the same options, so nothing was added (no duplicate created)`;
  return {
    success: true,
    message: note,
    data: toDetail(merged.product),
    merged: true,
    warnings: [...warnings, note],
  };
}
