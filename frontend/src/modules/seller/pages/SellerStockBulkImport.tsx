import { readProductSheet } from "../../../utils/importSheet";
import React, { useState, useRef, useEffect } from "react";
import axios from "axios";
import * as XLSX from "xlsx";
import {
  createProduct,
  CreateProductData,
  getProducts,
  getProductById,
  updateStock,
} from "../../../services/api/productService";
import { Category } from "../../../services/api/categoryService";
import { useAuth } from "../../../context/AuthContext";
import { uploadImage } from "../../../services/api/uploadService";
import ImportImagesPanel from "../../../components/ImportImagesPanel";
import { addImageGuideSheet, addFieldGuideSheet } from "../../../utils/importTemplateGuide";
import { clearDashPlaceholders, extraFieldHeaders, readProductFields, variantDisplayName, PRODUCT_LEVEL_KEYS } from "../../../utils/productImportFields";
import { mergeVariantRows, PendingProduct, resolveSheetImages, VARIATION_IMAGES_COLUMN } from "../../../utils/productImportImages";

/** After deploy: pink header ke neeche yeh line dikhni chahiye; `SellerStockBulkImport-*.js` mein bhi search karo. */
export const SELLER_BULK_IMPORT_BUILD_ID = "Ecommerce-bulk-import-2025-03-24";

interface SellerStockBulkImportProps {
  categories: Category[];
  onClose: () => void;
  onSuccess: () => void;
}

/** Strip BOM / zero-width chars; normalize so "PRODUCT NAME", "Product_Name", "<BOM>PRODUCT_NAME" all match. */
function normalizeHeaderKey(k: string): string {
  return String(k)
    .replace(/^\uFEFF/, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "_")
    .replace(/_+/g, "_");
}

/** Merge normalized header aliases onto the row so template columns always resolve. */
function normalizeExcelRow(row: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...row };
  for (const [k, v] of Object.entries(row)) {
    const nk = normalizeHeaderKey(k);
    if (nk && !(nk in merged)) merged[nk] = v;
  }
  return merged;
}

/** First matching column by exact key, then normalized header match (Excel BOM/spacing/case). */
function rowCell(row: Record<string, unknown>, keys: string[]): string | undefined {
  const pick = (v: unknown) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === "number" && !Number.isNaN(v)) return String(v);
    const s = String(v).trim();
    return s !== "" ? s : undefined;
  };

  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(row, key)) {
      const got = pick(row[key]);
      if (got !== undefined) return got;
    }
  }
  const normalizedWants = new Set(keys.map((w) => normalizeHeaderKey(w)));
  for (const rk of Object.keys(row)) {
    if (normalizedWants.has(normalizeHeaderKey(rk))) {
      const got = pick(row[rk]);
      if (got !== undefined) return got;
    }
  }
  return undefined;
}

function safeNonNegativeNumber(n: unknown, fallback = 0): number {
  const x = typeof n === "number" ? n : parseFloat(String(n ?? ""));
  if (!Number.isFinite(x) || Number.isNaN(x) || x < 0) return fallback;
  return x;
}

function normalizeImportKeyPart(v: unknown): string {
  const s = String(v ?? "").trim().toLowerCase();
  if (!s || s === "0" || s === "-" || s === "--" || s === "na" || s === "n/a") {
    return "";
  }
  return s;
}

function rowSignature(row: Record<string, unknown>): string {
  const parts = Object.keys(row)
    .sort((a, b) => a.localeCompare(b))
    .map((k) => `${normalizeHeaderKey(k)}=${normalizeImportKeyPart(row[k])}`);
  return parts.join("|");
}

/** Never send NaN in variations; collect human-readable issues for one console.warn per row. */
function sanitizeImportVariations(
  variations: unknown[],
  fallbackPrice: number,
  fallbackStock: number
): { list: Record<string, unknown>[]; issues: string[] } {
  const fp = Number.isFinite(fallbackPrice) && fallbackPrice > 0 ? fallbackPrice : 1;
  const fs = Math.floor(safeNonNegativeNumber(fallbackStock, 0));
  const issues: string[] = [];

  const list = variations.map((v, idx) => {
    const raw = v != null && typeof v === "object" ? (v as Record<string, unknown>) : {};
    const out: Record<string, unknown> = { ...raw };

    const rawPrice = typeof raw.price === "number" ? raw.price : parseFloat(String(raw.price ?? ""));
    let price = rawPrice;
    if (!Number.isFinite(price) || price < 0) {
      issues.push(`variation[${idx}] price invalid (NaN/empty) → ${fp}`);
      price = fp;
    }
    out.price = price;

    const rawStockParsed =
      typeof raw.stock === "number" ? raw.stock : parseFloat(String(raw.stock ?? ""));
    const hadBadStock =
      raw.stock != null &&
      String(raw.stock).trim() !== "" &&
      (!Number.isFinite(rawStockParsed) || Number.isNaN(rawStockParsed) || rawStockParsed < 0);
    const stockNum = Math.floor(safeNonNegativeNumber(raw.stock, fs));
    if (hadBadStock) {
      issues.push(`variation[${idx}] stock invalid (NaN/empty) → ${stockNum}`);
    }
    out.stock = stockNum;

    let disc = typeof raw.discPrice === "number" ? raw.discPrice : parseFloat(String(raw.discPrice ?? ""));
    if (!Number.isFinite(disc) || disc < 0) disc = 0;
    if (disc > price) disc = 0;
    out.discPrice = disc;

    let mrp = typeof raw.compareAtPrice === "number" ? raw.compareAtPrice : parseFloat(String(raw.compareAtPrice ?? ""));
    if (!Number.isFinite(mrp) || mrp < 0) {
      mrp = price;
    }
    out.compareAtPrice = mrp;

    let wholesale =
      typeof raw.wholesalePrice === "number"
        ? raw.wholesalePrice
        : parseFloat(String(raw.wholesalePrice ?? ""));
    if (!Number.isFinite(wholesale) || wholesale < 0) wholesale = 0;
    out.wholesalePrice = wholesale;

    return out;
  });

  return { list, issues };
}

/** 24-char hex Mongo ObjectId — used so we never send brand/category *names* as IDs. */
function isValidObjectIdString(id: unknown): boolean {
  if (id == null || typeof id !== "string") return false;
  const s = id.trim();
  return /^[a-fA-F0-9]{24}$/.test(s);
}

/** Readable message for API throws (axios) or Error — bulk import UI + console. */
function bulkImportErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const d = err.response?.data;
    if (d && typeof d === "object" && d !== null) {
      const o = d as Record<string, unknown>;
      if (typeof o.message === "string" && o.message.trim()) return o.message.trim();
      if (typeof o.error === "string" && o.error.trim()) return o.error.trim();
      if (Array.isArray(o.errors) && o.errors.length) {
        try {
          return JSON.stringify(o.errors);
        } catch {
          /* fall through */
        }
      }
    }
    if (typeof d === "string" && d.trim()) return d.trim();
    const st = err.response?.status;
    if (st) return `Server error (${st})${err.message ? `: ${err.message}` : ""}`;
  }
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

/**
 * Stock Management CSV export: `Variation Id`, `Stock`, no product-template price columns.
 * That file must update existing variation stock — not create new products.
 */
function isStockManagementCsv(headersNormalized: string[]): boolean {
  const hasVid = headersNormalized.includes("variation_id");
  const hasStock =
    headersNormalized.includes("stock") || headersNormalized.includes("current_stock");
  if (!hasVid || !hasStock) return false;
  // Do not use broad "mrp" — "16. MRP" / "24. Val (MRP)" would false-match. Rely on sell / retail import columns.
  const hasCreatePriceCols = headersNormalized.some(
    (k) =>
      k.includes("sell_price") ||
      k.includes("product_retail_price") ||
      k.includes("product_selling_price")
  );
  return !hasCreatePriceCols;
}

/** Map variation subdocument _id -> { productId, variationId } for stock CSV rows that only store 24-char variation ids. */
async function buildMongoVariationLookup(): Promise<
  Map<string, { productId: string; variationId: string }>
> {
  const map = new Map<string, { productId: string; variationId: string }>();
  let page = 1;
  const limit = 200;
  for (;;) {
    const res = await getProducts({
      page,
      limit,
      sortBy: "createdAt",
      sortOrder: "desc",
    });
    if (!res.success || !res.data?.length) break;
    for (const p of res.data) {
      const pid = (p as { _id?: string })._id;
      if (!pid) continue;
      for (const v of (p as { variations?: { _id?: string }[] }).variations || []) {
        const vid = v?._id != null ? String(v._id) : "";
        if (vid) map.set(vid, { productId: pid, variationId: vid });
      }
    }
    const pages = (res as { pagination?: { pages?: number } }).pagination?.pages ?? 1;
    if (page >= pages) break;
    page += 1;
  }
  return map;
}

export default function SellerStockBulkImport({
  categories,
  onClose,
  onSuccess,
}: SellerStockBulkImportProps) {
  const [file, setFile] = useState<File | null>(null);
  const [previewData, setPreviewData] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState({ total: 0, current: 0, success: 0, failed: 0 });
  // Product photos picked from this computer (matched to file names / paths in the sheet)
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [stage, setStage] = useState<string>("");
  const [importFailures, setImportFailures] = useState<
    { row: number; label: string; message: string }[]
  >([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadInFlightRef = useRef(false);
  const { user } = useAuth();

  useEffect(() => {
    console.info("[Seller bulk import]", SELLER_BULK_IMPORT_BUILD_ID);
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      setFile(selectedFile);
      setImportFailures([]);
      readExcel(selectedFile);
    }
  };

  const readExcel = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const data = e.target?.result;
      const workbook = XLSX.read(data, { type: "binary" });
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];

      const isHeaderLikeRow = (r: any) => {
        if (!r || typeof r !== "object") return true;
        const vals = Object.values(r).map((v) => String(v ?? "").trim().toLowerCase());
        return vals.some((v) =>
          [
            "1. category",
            "2. sub cat",
            "4. product name",
            "product name",
            "5. sku",
            "price (min qty 2)",
            "26. price (min qty 2)",
            "26. unit price (min qty 2)",
            "27. unit price (min qty 4)",
            "unit pricing rules",
          ].includes(v)
        );
      };

      // Initial parse to check header structure
      // Finds the header line (merging the template's second header line) and returns the product rows
      const json: any[] = readProductSheet(sheet);

      const cleaned = json.filter((r) => !isHeaderLikeRow(r));
      setPreviewData(cleaned);
    };
    reader.readAsBinaryString(file);
  };

  const mapRowToProduct = (row: any): Partial<CreateProductData> => {
    // Helper to find category ID by name
    const findCategory = (name: string) => categories.find((c) => c.name?.toLowerCase() === name?.toLowerCase())?._id || "";

    const variations = [];
    // Exports write "-" for an empty cell
    const filled = (v?: string) => (v && v.trim() !== "-" ? v : "");
    const sizeVal = filled(rowCell(row, ["Size", "11. Size", "PRODUCT_SIZE"]));
    const colorVal = filled(rowCell(row, ["Color", "12. Color", "PRODUCT_COLOR"]));

    // New Generic Variations Column (wins over Size / Color, same as the admin import)
    const rawVars = filled(rowCell(row, ["Variations", "28. Variations", "PRODUCT_VARIATIONS"]));
    if (!rawVars) {
      if (sizeVal) variations.push({ name: "Size", value: sizeVal });
      if (colorVal) variations.push({ name: "Color", value: colorVal });
    }
    if (rawVars) {
        String(rawVars).split(';').forEach(v => {
            const [name, val] = v.split(':').map(s => s.trim());
            if (name && val) {
                variations.push({ name: name, value: val });
            }
        });
    }

    let unitPricing: { minQty: number; price: number }[] = [];
    try {
        // Check for specific columns first (New Template Format)
        const priceFor2 = parseFloat(
          rowCell(row, [
            "26. Unit Price (Min Qty 2)",
            "Unit Price (Min Qty 2)",
            "26. Price (Min Qty 2)",
            "27. Price (Min Qty 2)",
            "Price (Min Qty 2)",
          ]) || "0"
        );
        const priceFor4 = parseFloat(
          rowCell(row, [
            "27. Unit Price (Min Qty 4)",
            "Unit Price (Min Qty 4)",
            "27. Price (Min Qty 4)",
            "28. Unit Price (Min Qty 4)",
            "28. Price (Min Qty 4)",
            "Price (Min Qty 4)",
          ]) || "0"
        );

        if (priceFor2 > 0) unitPricing.push({ minQty: 2, price: priceFor2 });
        if (priceFor4 > 0) unitPricing.push({ minQty: 4, price: priceFor4 });

        // Fallback or additional rules from single column (Old Format)
        const rawPricing = rowCell(row, [
          "Unit Pricing", "Tiered Pricing", "Pricing Rules",
          "27. Unit Pricing Rules (e.g. 2=100; 5=90)", "27. Unit Pricing Rules",
          "27. Pricing Rules", "Unit Pricing Rules",
        ]);

        if (rawPricing) {
             const pricingStr = String(rawPricing).trim();

             // 1. Try Simple Syntax: "2=100; 5=90"
             if (pricingStr.includes('=') && !pricingStr.startsWith('[')) {
                unitPricing = pricingStr.split(';').map(pair => {
                    const [qty, price] = pair.split('=').map(s => s.trim());
                    return { minQty: parseInt(qty), price: parseFloat(price) };
                }).filter(p => !isNaN(p.minQty) && !isNaN(p.price));
             }
             // 2. Try JSON Syntax
             else if (pricingStr.startsWith('[')) {
                 unitPricing = JSON.parse(pricingStr);
             }
        }
    } catch (e) {
        console.warn("Failed to parse unit pricing for row", row);
    }

    return {
      categoryId: findCategory(rowCell(row, ["Category", "1. Category", "PRODUCT_CATEGORY", "product_category"]) || ""),
      subcategoryId: rowCell(row, ["Sub Cat", "2. Sub Cat", "PRODUCT_SUB_CATEGORY"]) || "",
      subSubCategoryId: rowCell(row, ["Sub Sub Cat", "3. Sub Sub Cat"]) || "",
      productName:
        rowCell(row, [
          "Product Name",
          "4. Product Name",
          "PRODUCT_NAME",
          "product_name",
          "Name",
          "PRODUCT NAME",
        ]) || "",
      itemCode: rowCell(row, ["SKU", "5. SKU", "PRODUCT_SKU", "product_sku"]) || "",
      rackNumber: rowCell(row, ["Rack", "6. Rack"]) || "",
      smallDescription: rowCell(row, ["Desc", "7. Desc", "PRODUCT_DESCRIPTION", "DESCRIPTION"]) || "",
      // barcode: row['Barcode'] || row['8. Barcode'] || "", // CreateProductData does not strictly have barcode? It's mapped in backend usually? Or variations?
      // Looking at productService.ts: CreateProductData has itemCode, rackNumber, hsnCode, etc. It doesn't have 'barcode' at top level.
      // But updateProduct supports it via payload.
      // We will assume backend handles it if passed as 'any' or put it in variations first element if needed.
      // Let's pass it anyway.
      // barcode: row['Barcode'] || ...
      hsnCode: rowCell(row, ["HSN", "9. HSN", "PRODUCT_HSN"]) || "",
      // pack: row['Unit'] || row['10. Unit'] || "", // unit
      variations: variations.length > 0 ? variations : [], // Provide empty array if none
      taxId: rowCell(row, ["Tax Cat", "13. Tax Cat"]) || "",
      purchasePrice: parseFloat(rowCell(row, ["Pur. Price", "15. Pur. Price", "16. Pur. Price", "PRODUCT_PURCHASE_PRICE"]) || "0"),
      // compareAtPrice: parseFloat(row['MRP'] || row['17. MRP'] || "0"), // Product interface has compareAtPrice, CreateProductData has variations which have compareAtPrice.
      // Note: createProduct in productService creates a product structure. Some fields might be top level, others in variations.
      // Let's create a minimal valid structure based on CreateProductData
      deliveryTime:
        rowCell(row, [
          "Del. Time",
          "18. Del. Time",
          "19. Del. Time",
          "PRODUCT_DELIVERY_TIME",
        ]) || "",
      lowStockQuantity: parseInt(
        rowCell(row, ["Low Stock", "22. Low Stock", "21. Low Stock", "PRODUCT_LOW_STOCK"]) || "5",
        10
      ),
      brandId: rowCell(row, ["Brand", "24. Brand", "23. Brand", "PRODUCT_BRAND"]) || "",
      barcode:
        rowCell(row, [
          "35. Barcode",
          "35.Barcode",
          "32. Barcode",
          "32.Barcode",
          "Barcode",
          "8. Barcode",
          "BARCODE",
          "barcode",
        ]) || "",
      mfgDate:
        rowCell(row, [
          "33. Mfg Date",
          "33.Mfg Date",
          "30. Mfg Date",
          "30.Mfg Date",
          "Mfg Date",
          "29. Mfg Date",
          "PRODUCT_MFG_DATE",
        ]) || "",
      expiryDate:
        rowCell(row, [
          "34. Expiry Date",
          "34.Expiry Date",
          "31. Expiry Date",
          "31.Expiry Date",
          "Expiry Date",
          "30. Expiry Date",
          "PRODUCT_EXPIRY_DATE",
        ]) || "",

      publish: (() => {
        const st = (
          rowCell(row, ["39. Status", "39.Status", "Status", "status", "PRODUCT_STATUS"]) || ""
        ).toLowerCase().trim();
        if (
          st === "inactive" ||
          st === "unpublished" ||
          st === "false" ||
          st === "0" ||
          st === "draft" ||
          st === "disabled"
        ) {
          return false;
        }
        return true;
      })(),
      storageLocation: {
        city:
          rowCell(row, ["36. City", "36.City", "City", "city", "STORAGE_CITY", "storageCity"]) ||
          undefined,
        warehouse:
          rowCell(row, [
            "37. Warehouse",
            "37.Warehouse",
            "Warehouse",
            "warehouse",
            "STORAGE_WAREHOUSE",
            "storageWarehouse",
          ]) || undefined,
        room:
          rowCell(row, ["38. Room", "38.Room", "Room", "room", "STORAGE_ROOM", "storageRoom"]) ||
          undefined,
        rackNumber: rowCell(row, ["Rack", "6. Rack"]) || undefined,
      },
      popular: false,
      dealOfDay: false,
      isReturnable: false,
      totalAllowedQuantity: 10,

      // Main Logic adjustment for createProduct call to match structure
      // We'll put price, stock, mrp into the first variation if no variations exist, or top level if supported.
      // CreateProductData requires variations: ProductVariation[]

      mainImage:
        rowCell(row, [
          "29. Main Image",
          "29.Main Image",
          "Main Image",
          "mainImage",
          "main_image",
          "29. Image",
          "29.Image",
          "Image",
          "Img",
          "PRODUCT_IMAGE",
          "PRODUCT_MAIN_IMAGE",
        ]) || "",
      galleryImages: [
        rowCell(row, ["30. Gallery Image 1", "30.Gallery Image 1", "Gallery Image 1", "Gallery Image1", "Galleary Image1", "Galleary Image 1", "gallery image 1", "galleryImage1"]),
        rowCell(row, ["31. Gallery Image 2", "31.Gallery Image 2", "Gallery Image 2", "Gallery Image2", "Galleary Image2", "Galleary Image 2", "gallery image 2", "galleryImage2"]),
        rowCell(row, ["32. Gallery Image 3", "32.Gallery Image 3", "Gallery Image 3", "Gallery Image3", "Galleary Image3", "Galleary Image 3", "gallery image 3", "galleryImage3"]),
      ].filter(Boolean) as string[],

    } as any; // Casting to any to allow flexible mapping, specifically for the variations array construction below
  };

  const handleUpload = async () => {
    if (!previewData.length) return;
    if (uploadInFlightRef.current || uploading) return;
    uploadInFlightRef.current = true;
    const apiBase =
      import.meta.env.VITE_API_BASE_URL ||
      "/api/v1";

    setUploading(true);
    setImportFailures([]);
    const failures: { row: number; label: string; message: string }[] = [];
    const total = previewData.length;
    let successCount = 0;
    let failedCount = 0;
    setProgress({ total, current: 0, success: 0, failed: 0 });

    const firstNorm = normalizeExcelRow(
      previewData[0] && typeof previewData[0] === "object"
        ? (previewData[0] as Record<string, unknown>)
        : {}
    );
    const stockImportMode = isStockManagementCsv(
      Object.keys(firstNorm).map(normalizeHeaderKey)
    );

    console.log("[Seller bulk import] START — user clicked Upload & Import", {
      fileName: file?.name ?? "(unknown)",
      rowCount: total,
      mode: stockImportMode ? "stock CSV (update existing variation stock)" : "product rows (create product per row)",
      api: stockImportMode
        ? `PATCH ${apiBase}/products/{productId}/variations/{variationId}/stock`
        : `POST ${apiBase}/products`,
    });
    let mongoVariationLookup: Map<string, { productId: string; variationId: string }> | null =
      null;
    if (stockImportMode) {
      const needsMongo = previewData.some((raw) => {
        const r = normalizeExcelRow(
          raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
        );
        const vid = rowCell(r, ["Variation Id", "variation_id"]);
        if (!vid) return false;
        const s = String(vid).trim();
        return /^[a-fA-F0-9]{24}$/.test(s) && !/^([a-fA-F0-9]{24})-\d+$/.test(s);
      });
      if (needsMongo) {
        mongoVariationLookup = await buildMongoVariationLookup();
      }
    }
    const seenImportKeys = new Set<string>();

    // Photos from this computer (product rows only): upload them and put the links into the rows
    let sheetRows = previewData.map((r) =>
      clearDashPlaceholders(normalizeExcelRow(r && typeof r === "object" ? (r as Record<string, unknown>) : {}))
    );
    // Imported fine, but something in the sheet was ignored (unknown brand, "Maybe" in a Yes/No cell ...)
    const importNotes: string[] = [];
    if (!stockImportMode) {
      setStage("Uploading images…");
      const resolved = await resolveSheetImages(sheetRows, imageFiles, (f) => uploadImage(f), {
        onProgress: (done, totalImages) => setStage(`Uploading images… ${done}/${totalImages}`),
        confirm: (m) => window.confirm(m),
      });
      setStage("");
      if (!resolved) {
        setUploading(false);
        uploadInFlightRef.current = false;
        return;
      }
      sheetRows = resolved.rows;
    }
    // Product rows are created after all rows are read, so variant rows of one product can be merged
    const pending: PendingProduct[] = [];

    for (let i = 0; i < total; i++) {
        const row = sheetRows[i];
        try {
            if (stockImportMode) {
              const vidRaw = rowCell(row, ["Variation Id", "variation_id"]);
              if (!vidRaw) throw new Error("Missing Variation Id");
              const vidStr = String(vidRaw).trim();
              const stockNum = Math.floor(
                safeNonNegativeNumber(rowCell(row, ["Stock", "Current Stock"]), 0)
              );

              const composite = /^([a-fA-F0-9]{24})-(\d+)$/.exec(vidStr);
              if (composite) {
                const productId = composite[1];
                const idx = parseInt(composite[2], 10);
                const pr = await getProductById(productId);
                if (!pr.success || !pr.data) throw new Error("Product not found");
                const vars = pr.data.variations || [];
                const v = vars[idx];
                if (!v?._id) throw new Error("Variation not found at index");
                const res = await updateStock(productId, String(v._id), stockNum);
                if (!res?.success) throw new Error(res?.message || "Stock update failed");
                successCount++;
                continue;
              }

              if (/^[a-fA-F0-9]{24}$/.test(vidStr)) {
                if (!mongoVariationLookup) {
                  mongoVariationLookup = await buildMongoVariationLookup();
                }
                const found = mongoVariationLookup.get(vidStr);
                if (!found) throw new Error("Variation not found");
                const res = await updateStock(found.productId, found.variationId, stockNum);
                if (!res?.success) throw new Error(res?.message || "Stock update failed");
                successCount++;
                continue;
              }

              throw new Error("Invalid Variation Id");
            }

            const rawData = mapRowToProduct(row);

            // A category written in the sheet that doesn't exist here has to fail the row, by name.
            // Sent with no category, the server filed the product under the oldest category in the
            // system (Bridal & Wedding Wear) and then refused it for lacking a plan for *that*
            // category, which is what a hardware sheet showed on every row: "This category needs an
            // active subscription plan". If the category list didn't load there is nothing to compare with.
            const categoryText = (rowCell(row, ["Category", "1. Category", "PRODUCT_CATEGORY", "product_category"]) || "").trim();
            if (categories.length > 0 && categoryText && categoryText !== "-" && !isValidObjectIdString(rawData.categoryId)) {
              failures.push({
                row: i + 1,
                label:
                  rowCell(row, ["5. SKU", "SKU", "sku", "ITEM_CODE", "PRODUCT_SKU"]) ||
                  rowCell(row, ["4. Product Name", "Product Name", "PRODUCT_NAME"]) ||
                  "—",
                message: `Category "${categoryText}" doesn't exist yet. Ask the admin to add it (or correct the name in your sheet), then import again.`,
              });
              failedCount++;
              setProgress((prev) => ({ ...prev, current: i + 1, success: successCount, failed: failedCount }));
              continue;
            }

            // Construct proper CreateProductData payload
            // We need to ensure variations array is populated correctly with price/stock/mrp
            let price = safeNonNegativeNumber(
              rowCell(row, [
                "Sell Price",
                "17. Sell Price",
                "18. Sell Price",
                "Selling Price",
                "PRODUCT_RETAIL_PRICE",
                "PRODUCT_SELLING_PRICE",
                "Price",
                "Retail Price",
                "Sale Price",
              ]),
              0
            );
            let mrp = safeNonNegativeNumber(
              rowCell(row, ["MRP", "16. MRP", "17. MRP", "PRODUCT_MRP", "Compare At Price"]),
              0
            );
            const stock = Math.floor(
              safeNonNegativeNumber(
                rowCell(row, [
                  "Stock",
                  "19. Stock",
                  "20. Stock",
                  "PRODUCT_QUANTITY",
                  "PRODUCT_STOCK",
                  "Current Stock",
                ]),
                0
              )
            );
            let discPrice = safeNonNegativeNumber(
              rowCell(row, ["Offer Price", "20. Offer Price", "21. Offer Price", "PRODUCT_OFFER_PRICE"]),
              0
            );
            const wholesalePrice = safeNonNegativeNumber(
              rowCell(row, [
                "Wholesale Price",
                "21. Wholesale Price",
                "22. Wholesale Price",
                "PRODUCT_WHOLESALE_PRICE",
              ]),
              0
            );

            if (price <= 0 && mrp > 0) price = mrp;
            if (price <= 0) {
              const alt = safeNonNegativeNumber(rowCell(row, ["Price", "Retail Price", "Sell Price"]), 0);
              if (alt > 0) price = alt;
            }
            if (price <= 0 && mrp > 0) price = mrp;
            if (mrp <= 0 && price > 0) mrp = price;
            if (price <= 0) price = 1;
            if (mrp <= 0) mrp = price;
            if (discPrice > price) discPrice = 0;

            const safePrice = Number.isFinite(price) && !Number.isNaN(price) ? Math.max(0, price) : 1;
            const safeMrp = Number.isFinite(mrp) && !Number.isNaN(mrp) ? Math.max(0, mrp) : safePrice;

            // mapRowToProduct uses `variations` for Size/Color tags only (no price). Never send those as API variations
            // or the backend drops them and price is missing. Spread `...rawData` must not overwrite this array.
            const excelAttrs = rawData.variations && Array.isArray(rawData.variations) ? rawData.variations : [];
            // Must use .every: if first row is Size/Color (no price) but another row has price: 0, .some() wrongly
            // picked excelAttrs — backend then reads variations[0].price → undefined → 400.
            const hasPricedExcelVariation =
              excelAttrs.length > 0 &&
              excelAttrs.every(
                (v: any) =>
                  v != null &&
                  typeof v.price === "number" &&
                  !Number.isNaN(v.price) &&
                  v.price >= 0
              );

            let varTitle =
              rowCell(row, ["Variation", "Variation Name", "VARIATION", "Variant"]) || "Default";
            if (/^variation\s*:/i.test(varTitle)) {
              varTitle = varTitle.replace(/^variation\s*:\s*/i, "").trim() || "Default";
            }

            const defaultVariation: Record<string, unknown> = {
              price: safePrice,
              discPrice: Number.isFinite(discPrice) && discPrice >= 0 ? discPrice : 0,
              stock,
              status: stock > 0 ? "In stock" : "Sold out",
              compareAtPrice: safeMrp,
              wholesalePrice: Number.isFinite(wholesalePrice) ? wholesalePrice : 0,
              title: varTitle,
              // The product API requires a type and value on every variant
              variationType: "Standard",
              name: "Standard",
              value: varTitle,
            };
            const code = rawData.itemCode != null ? String(rawData.itemCode).trim() : "";
            if (code) defaultVariation.sku = code;

            // "28. Variations" (e.g. "Weight: 500g; Weight: 1kg") names this row's variant(s): each becomes
            // a real variant with this row's price and stock (same as the admin import)
            const namedVariants = excelAttrs
              .filter((a: any) => a && String(a.name ?? "").trim() && String(a.value ?? "").trim())
              .map((a: any) => ({
                ...defaultVariation,
                variationType: String(a.name).trim(),
                value: String(a.value).trim(),
                name: variantDisplayName(String(a.name), String(a.value)),
                title: String(a.value).trim(),
              }));
            const variations = hasPricedExcelVariation
              ? (excelAttrs as any)
              : namedVariants.length > 0
                ? namedVariants
                : [defaultVariation];

            const { variations: _excelVariationAttrs, ...rawWithoutVariations } = rawData as any;

            const variationPayload =
              Array.isArray(variations) && variations.length > 0
                ? variations
                : [
                    {
                      price: safePrice,
                      discPrice: 0,
                      stock,
                      status: stock > 0 ? "In stock" : "Sold out",
                      compareAtPrice: safeMrp,
                      title: varTitle,
                    },
                  ];

            const { list: normalizedVariations, issues: variationIssues } = sanitizeImportVariations(
              variationPayload as unknown[],
              safePrice,
              stock
            );

            const productNameTrimmed = String(rawData.productName ?? "").trim();
            const productNameFinal = productNameTrimmed || "Untitled";

            const importRowIssues: string[] = [...variationIssues];
            if (!productNameTrimmed) {
              importRowIssues.push("productName empty → using Untitled");
            }

            const purchaseRaw =
              typeof rawData.purchasePrice === "number"
                ? rawData.purchasePrice
                : parseFloat(String(rawData.purchasePrice ?? ""));
            const purchasePriceFinal =
              Number.isFinite(purchaseRaw) && !Number.isNaN(purchaseRaw) && purchaseRaw >= 0
                ? purchaseRaw
                : 0;
            if (
              rawData.purchasePrice != null &&
              String(rawData.purchasePrice).trim() !== "" &&
              !Number.isFinite(purchaseRaw)
            ) {
              importRowIssues.push("purchasePrice invalid (NaN) → 0");
            }

            const lowRaw =
              typeof rawData.lowStockQuantity === "number"
                ? rawData.lowStockQuantity
                : parseInt(String(rawData.lowStockQuantity ?? ""), 10);
            const lowStockFinal =
              Number.isFinite(lowRaw) && !Number.isNaN(lowRaw) && lowRaw >= 0
                ? Math.floor(lowRaw)
                : 5;
            if (
              rawData.lowStockQuantity != null &&
              String(rawData.lowStockQuantity).trim() !== "" &&
              (!Number.isFinite(lowRaw) || Number.isNaN(lowRaw))
            ) {
              importRowIssues.push(`lowStockQuantity invalid (NaN) → ${lowStockFinal}`);
            }

            if (importRowIssues.length > 0) {
              console.warn(
                `[Bulk import] Row ${i + 1} (${code || productNameFinal}):`,
                importRowIssues.join(" | ")
              );
            }

            const categoryIdFinal = isValidObjectIdString(rawData.categoryId) ? rawData.categoryId : undefined;
            // "2. Sub Cat" and "23. Brand" are usually names: the server looks them up (sub category under
            // this row's category) and reports any name it can't find, which is shown after the import.
            const cellText = (v: unknown) => {
              const t = String(v ?? "").trim();
              return t && t !== "-" ? t : undefined;
            };
            const subcategoryIdFinal = categoryIdFinal ? cellText(rawData.subcategoryId) : undefined;
            const brandIdFinal = cellText(rawData.brandId);

            const productPayload: CreateProductData = {
                ...rawWithoutVariations,
                productName: productNameFinal,
                categoryId: categoryIdFinal,
                subcategoryId: subcategoryIdFinal,
                subSubCategoryId: rawData.subSubCategoryId,
                brandId: brandIdFinal,
                // Bulk-imported products should appear active immediately.
                // Active unless the sheet says Inactive / Draft in "39. Status"
                publish: (rawData as any).publish !== false,
                popular: false,
                dealOfDay: false,
                isReturnable: false,
                totalAllowedQuantity: 10, // Default (a "Max Allowed Qty" column overrides it)
                mainImage: rawData.mainImage,
                galleryImages: rawData.galleryImages,
                variations: normalizedVariations as any,
                itemCode: code || undefined,
                rackNumber: rawData.rackNumber,
                hsnCode: rawData.hsnCode,
                purchasePrice: purchasePriceFinal,
                deliveryTime: rawData.deliveryTime,
                lowStockQuantity: lowStockFinal,
            };

            // Every product-form field beyond the original columns (short description, SEO, returns, ...)
            const fields = readProductFields(row);
            Object.assign(productPayload, fields.payload);
            // Server: a product already in the list is topped up with new options, not copied again
            (productPayload as any).bulkImport = true;
            for (const w of fields.warnings) importNotes.push(`Row ${i + 1} (${productNameFinal}): ${w.field} ${w.message}`);

            const signature = rowSignature(row);
            if (seenImportKeys.has(signature)) {
              const label =
                rowCell(row, ["5. SKU", "SKU", "sku", "ITEM_CODE", "PRODUCT_SKU"]) ||
                rowCell(row, ["4. Product Name", "Product Name", "PRODUCT_NAME"]) ||
                "—";
              failures.push({
                row: i + 1,
                label,
                message: "Duplicate row in same import skipped",
              });
              failedCount++;
              setProgress(prev => ({ ...prev, current: i + 1, success: successCount, failed: failedCount }));
              continue;
            }
            seenImportKeys.add(signature);

            pending.push({ row: i + 1, label: code || productNameFinal, rawRow: row, payload: productPayload as any });
            setProgress(prev => ({ ...prev, current: i + 1, success: successCount, failed: failedCount }));
            continue;
        } catch (err) {
            const message = bulkImportErrorMessage(err);
            const label =
              rowCell(row, ["5. SKU", "SKU", "sku", "ITEM_CODE", "PRODUCT_SKU"]) ||
              rowCell(row, ["4. Product Name", "Product Name", "PRODUCT_NAME"]) ||
              "—";
            failures.push({ row: i + 1, label, message });
            console.error("Failed to import row", i + 1, label, message, row, err);
            failedCount++;
        }
        setProgress(prev => ({ ...prev, current: i + 1, success: successCount, failed: failedCount }));
    }

    // Variant rows of the same product become one product; each variant keeps its own picture
    if (pending.length > 0) {
      const { products, duplicates } = mergeVariantRows(pending, PRODUCT_LEVEL_KEYS);
      for (const d of duplicates) {
        failures.push({ row: d.row, label: d.label, message: d.message });
        failedCount++;
      }
      let done = 0;
      setStage("Creating products…");
      for (const product of products) {
        try {
          const res = await createProduct(product.payload as CreateProductData);
          if (!res?.success) throw new Error(res?.message || "Import failed");
          for (const w of (res as any)?.warnings || []) importNotes.push(`Row ${product.rows.join(", ")} (${product.label}): ${w}`);
          successCount += product.rows.length;
        } catch (err) {
          const message = bulkImportErrorMessage(err);
          for (const r of product.rows) failures.push({ row: r, label: product.label, message });
          console.error("Failed to import rows", product.rows, product.label, message, err);
          failedCount += product.rows.length;
        }
        done++;
        setStage(`Creating products… ${done}/${products.length}`);
        setProgress(prev => ({ ...prev, success: successCount, failed: failedCount }));
      }
      setStage("");
    }

    setUploading(false);
    setImportFailures(failures);

    const summary =
      failedCount === 0 && successCount > 0
        ? "completed — all rows succeeded"
        : successCount > 0 && failedCount > 0
          ? "completed — partial (some rows failed)"
          : failedCount > 0 && successCount === 0
            ? "completed — all rows failed"
            : "completed — nothing imported";

    console.log("[Seller bulk import] DONE", {
      fileName: file?.name ?? "(unknown)",
      successRows: successCount,
      failedRows: failedCount,
      summary,
    });

    const notes = importNotes.length
      ? `\n\nNotes about this import:\n${importNotes.slice(0, 6).join("\n")}${importNotes.length > 6 ? `\n...and ${importNotes.length - 6} more` : ""}`
      : "";
        if (failures.length > 0) {
      alert(
        `Import finished.\nSuccess: ${successCount}\nFailed: ${failedCount}\n\nSee the red box below for the exact error on each row.${notes}`
      );
      if (successCount > 0) onSuccess();
      uploadInFlightRef.current = false;
      return;
    }

    alert(`Import complete! Success: ${successCount}${notes}`);
    if (successCount > 0) {
      onSuccess();
      onClose();
    }
    uploadInFlightRef.current = false;
  };

  useEffect(() => {
    return () => {
      uploadInFlightRef.current = false;
    };
  }, []);

  const handleDownloadTemplate = () => {
    // Standard Columns (0-24)
    const stdCols = [
        "1. Category", "2. Sub Cat", "3. Sub Sub Cat", "4. Product Name", "5. SKU", "6. Rack", "7. Desc",
        "8. Barcode", "9. HSN", "10. Unit", "11. Size", "12. Color", "13. Tax Cat", "14. GST",
        "15. Pur. Price", "16. MRP", "17. Sell Price", "18. Del. Time", "19. Stock", "20. Offer Price",
        "21. Wholesale Price", "22. Low Stock", "23. Brand", "24. Val (MRP)", "25. Val (Pur)"
    ];

    const trailingCols = [
        "28. Variations",
        "29. Main Image",
        "30. Gallery Image 1",
        "31. Gallery Image 2",
        "32. Gallery Image 3",
        "33. Mfg Date",
        "34. Expiry Date",
        "35. Barcode",
        "36. City",
        "37. Warehouse",
        "38. Room",
        "39. Status",
        VARIATION_IMAGES_COLUMN,
        // 41+: the rest of the product form (short description, video, SEO, returns, warranty ...)
        ...extraFieldHeaders(true),
    ];

    // Row 1: Standard Cols + "Unit Pricing Rules" (Merged) + Trailing Cols
    const row1 = [...stdCols, "Unit Pricing Rules", "", ...trailingCols];

    // Row 2: Standard Cols + Sub-Headers + Trailing Cols
    const row2 = [
      ...stdCols,
      "26. Unit Price (Min Qty 2)",
      "27. Unit Price (Min Qty 4)",
      ...trailingCols,
    ];

    const ws = XLSX.utils.aoa_to_sheet([row1, row2]);

    // Merges
    const merges = [];

    // Vertical Merges for Standard Columns (0 to 24)
    for (let i = 0; i < stdCols.length; i++) {
        merges.push({ s: { r: 0, c: i }, e: { r: 1, c: i } });
    }
    // Horizontal Merge for Unit Pricing (Index 25-26)
    merges.push({ s: { r: 0, c: 25 }, e: { r: 0, c: 26 } });

    // Vertical Merges for Trailing Columns (Index 27 to 38)
    for (let i = 0; i < trailingCols.length; i++) {
        const colIdx = 27 + i;
        merges.push({ s: { r: 0, c: colIdx }, e: { r: 1, c: colIdx } });
    }

    ws['!merges'] = merges;

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Product Template");
    addFieldGuideSheet(wb);
    addImageGuideSheet(wb);
    XLSX.writeFile(wb, "product_import_template.xlsx");
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl h-[92vh] sm:h-[80vh] flex flex-col">
        <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-neutral-200 bg-[var(--primary-color)] text-white rounded-t-lg">
          <div>
            <h2 className="text-lg font-semibold">Bulk Import Products</h2>
            <p className="text-[10px] text-white/85 font-normal tracking-wide mt-0.5">
              {SELLER_BULK_IMPORT_BUILD_ID}
            </p>
          </div>
          <button onClick={onClose} className="text-white hover:bg-[var(--primary-dark)] p-2 rounded">✕</button>
        </div>

        <div className="flex-1 overflow-auto p-3 sm:p-6 flex flex-col gap-6 min-w-0">
          {!file ? (
            <div className="border-2 border-dashed border-neutral-300 rounded-lg p-5 sm:p-12 flex flex-col items-center justify-center text-center hover:bg-neutral-50 transition-colors">
              <svg className="w-16 h-16 text-neutral-400 mb-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"></path></svg>
              <h3 className="text-lg font-medium text-neutral-900 mb-2">Select Excel File</h3>
              <p className="text-neutral-500 mb-6 max-w-md">Upload an Excel file (.xlsx, .xls) containing your product data. Ensure columns match the Product List structure.</p>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="bg-[var(--primary-color)] text-white px-6 py-3 rounded-lg hover:bg-[var(--primary-dark)] transition"
              >
                Choose File
              </button>
              <button
                onClick={handleDownloadTemplate}
                 className="mt-2 text-sm text-[var(--primary-color)] hover:underline"
              >
                  Excel Format
              </button>
              <a
                href={`${import.meta.env.BASE_URL}sample_product_import_template_filled.csv`}
                download="sample_product_import_template_filled.csv"
                className="mt-1 text-sm text-[var(--primary-color)] hover:underline block"
              >
                Sample file (demo data)
              </a>
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept=".xlsx, .xls, .csv"
                className="hidden"
              />
              <div className="mt-8 text-left text-sm text-neutral-500 bg-neutral-100 p-3 sm:p-4 rounded w-full max-w-lg">
                <p className="font-semibold mb-2">Expected Columns ({40 + extraFieldHeaders(true).length} Total):</p>
                <div className="grid grid-cols-1 min-[420px]:grid-cols-2 md:grid-cols-3 gap-x-3 gap-y-1.5 [&>span]:break-words">
                   <span>1. Category</span>
                   <span>2. Sub Cat</span>
                   <span>3. Sub Sub Cat</span>
                   <span>4. Product Name</span>
                   <span>5. SKU</span>
                   <span>6. Rack</span>
                   <span>7. Desc</span>
                   <span>8. Barcode</span>
                   <span>9. HSN</span>
                   <span>10. Unit</span>
                   <span>11. Size</span>
                   <span>12. Color</span>
                   <span>13. Tax Cat</span>
                   <span>14. GST</span>
                   <span>15. Pur. Price</span>
                   <span>16. MRP</span>
                   <span>17. Sell Price</span>
                   <span>18. Del. Time</span>
                   <span>19. Stock</span>
                   <span>20. Offer Price</span>
                   <span>21. Wholesale Price</span>
                   <span>22. Low Stock</span>
                   <span>23. Brand</span>
                   <span>24. Val (MRP)</span>
                   <span>25. Val (Pur)</span>
                   <span>26. Unit Price (Min Qty 2)</span>
                   <span>27. Unit Price (Min Qty 4)</span>
                   <span>28. Variations</span>
                   <span>29. Main Image</span>
                   <span>30. Gallery Image 1</span>
                   <span>31. Gallery Image 2</span>
                   <span>32. Gallery Image 3</span>
                   <span>33. Mfg Date</span>
                   <span>34. Expiry Date</span>
                   <span>35. Barcode</span>
                   <span>36. City</span>
                   <span>37. Warehouse</span>
                   <span>38. Room</span>
                   <span>39. Status</span>
                   <span>40. Variation Images</span>
                   {extraFieldHeaders(true).map((h) => (
                     <span key={h}>{h}</span>
                   ))}
                </div>
                <p className="mt-3 text-xs">
                  Images: write a link, a file name (<code>rice.jpg</code>) or a path from your computer (<code>D:\Images\rice.jpg</code>), then
                  select the photos after choosing the file. Variant photos: <code>500g: rice-500.jpg; 1kg: rice-1kg.jpg</code> in column 40.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between mb-2">
                 <div className="flex items-center gap-3">
                    <span className="font-medium text-neutral-900">{file.name}</span>
                    <span className="text-sm text-neutral-500">({previewData.length} rows found)</span>
                 </div>
                 <button
                   onClick={() => {
                     setFile(null);
                     setImportFailures([]);
                   }}
                   className="text-red-600 hover:text-red-700 text-sm"
                 >
                   Remove File
                 </button>
              </div>

              <ImportImagesPanel rows={previewData} files={imageFiles} onFilesChange={setImageFiles} disabled={uploading} />

              <div className="flex-1 overflow-auto border border-neutral-200 rounded-lg">
                 <table className="w-full text-left text-sm">
                    <thead className="bg-neutral-50 sticky top-0">
                       <tr>
                          {previewData.length > 0 && Object.keys(previewData[0]).slice(0, 10).map(header => (
                             <th key={header} className="p-2 border-b font-medium text-neutral-700">{header}</th>
                          ))}
                          {previewData.length > 0 && Object.keys(previewData[0]).length > 10 && <th className="p-2 border-b text-neutral-500">...more</th>}
                       </tr>
                    </thead>
                    <tbody>
                       {previewData.slice(0, 10).map((row, i) => ( // Show only first 10 for preview
                          <tr key={i} className="border-b hover:bg-neutral-50">
                             {Object.values(row).slice(0, 10).map((val: any, j) => (
                                <td key={j} className="p-2 truncate max-w-[150px]">{val}</td>
                             ))}
                             {Object.keys(row).length > 10 && <td className="p-2 text-neutral-400">...</td>}
                          </tr>
                       ))}
                    </tbody>
                 </table>
                 {previewData.length > 10 && (
                   <div className="p-2 text-center text-xs text-neutral-500 bg-neutral-50 border-t">
                     ...and {previewData.length - 10} more rows
                   </div>
                 )}
              </div>

              {uploading && (
                  <div className="space-y-2">
                      <div className="flex justify-between text-sm">
                          <span>{stage || "Importing..."}</span>
                          <span>{progress.current} / {progress.total}</span>
                      </div>
                      <div className="w-full bg-neutral-200 rounded-full h-2.5">
                          <div className="bg-[var(--primary-color)] h-2.5 rounded-full" style={{ width: `${(progress.current / progress.total) * 100}%` }}></div>
                      </div>
                      <div className="flex gap-4 text-xs">
                          <span className="text-[var(--primary-color)]">Success: {progress.success}</span>
                          <span className="text-red-600">Failed: {progress.failed}</span>
                      </div>
                  </div>
              )}

              {!uploading && importFailures.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm">
                  <p className="font-semibold text-red-900 mb-2">
                    Failed rows ({importFailures.length}) — exact error
                  </p>
                  <ul className="max-h-52 overflow-y-auto space-y-2 text-red-900">
                    {importFailures.map((f, idx) => (
                      <li key={idx} className="border-b border-red-100 pb-2 last:border-0">
                        <span className="font-medium">Row {f.row}</span>
                        <span className="text-red-700"> · {f.label}</span>
                        <div className="mt-1 text-red-800 whitespace-pre-wrap break-words font-mono text-xs">
                          {f.message}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-4 py-3 sm:px-6 sm:py-4 border-t border-neutral-200 flex flex-col sm:flex-row justify-end gap-2 sm:gap-3 bg-neutral-50 rounded-b-lg">
          <button onClick={onClose} className="w-full sm:w-auto px-4 py-2 border rounded-lg hover:bg-neutral-100 text-sm font-medium transition-colors">Cancel</button>

          <button
             onClick={handleUpload}
             disabled={!file || uploading || previewData.length === 0}
             className={`w-full sm:w-auto px-4 py-2 rounded-lg text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors ${!file || uploading ? "bg-neutral-400 cursor-not-allowed" : "bg-[var(--primary-color)] hover:bg-[var(--primary-dark)]"}`}
          >
             {uploading ? "Importing..." : "Upload & Import"}
          </button>
        </div>
      </div>
    </div>
  );
}
