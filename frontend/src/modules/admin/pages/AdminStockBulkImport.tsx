import { readProductSheet } from "../../../utils/importSheet";
import { getSellers } from "../../../services/api/admin/adminSellerService";
import React, { useState, useRef, useEffect } from "react";
import axios from "axios";
import * as XLSX from "xlsx";
import {
  Category,
  CreateProductData,
  createProduct,
} from "../../../services/api/admin/adminProductService";
import { useAuth } from "../../../context/AuthContext";
import { uploadImage } from "../../../services/api/uploadService";
import ImportImagesPanel from "../../../components/ImportImagesPanel";
import { addImageGuideSheet, addFieldGuideSheet } from "../../../utils/importTemplateGuide";
import { clearDashPlaceholders, extraFieldHeaders, readProductFields, variantDisplayName, PRODUCT_LEVEL_KEYS } from "../../../utils/productImportFields";
import { mergeVariantRows, PendingProduct, resolveSheetImages, VARIATION_IMAGES_COLUMN } from "../../../utils/productImportImages";

interface AdminStockBulkImportProps {
  categories: Category[];
  onClose: () => void;
  onSuccess: () => void;
}

function normalizeHeaderKey(k: string): string {
  return String(k)
    .replace(/^\uFEFF/, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "_")
    .replace(/_+/g, "_");
}

function normalizeExcelRow(row: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...row };
  for (const [k, v] of Object.entries(row)) {
    const nk = normalizeHeaderKey(k);
    if (nk && !(nk in merged)) merged[nk] = v;
  }
  return merged;
}

function rowCell(row: Record<string, unknown>, keys: string[]): string | undefined {
  const pick = (v: unknown) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === "number" && !Number.isNaN(v)) {
      const s = String(v);
      // Avoid Excel/JS scientific notation (e.g. 1.23e+15) for IDs like SKU/Barcode.
      if (/[eE][+-]?\d+/.test(s)) return XLSX.SSF.format("0", v);
      return s;
    }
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

export default function AdminStockBulkImport({
  categories,
  onClose,
  onSuccess,
}: AdminStockBulkImportProps) {
  const [file, setFile] = useState<File | null>(null);
  const [previewData, setPreviewData] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState({ total: 0, current: 0, success: 0, failed: 0 });
  // Product photos picked from this computer (matched to file names / paths in the sheet)
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [stage, setStage] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadInFlightRef = useRef(false);
  const { user } = useAuth(); // To get seller ID if needed, but admin creates for default admin store usually
  // Which seller's store the products go into (blank = the admin's own store)
  const [sellers, setSellers] = useState<{ _id: string; storeName?: string; sellerName?: string; status?: string }[]>([]);
  const [targetSeller, setTargetSeller] = useState("");
  useEffect(() => {
    getSellers()
      .then((res) => setSellers((res.data || []).filter((s: any) => s.status !== "Rejected")))
      .catch(() => setSellers([]));
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) {
      setFile(selectedFile);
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

      // Filter out any leftover header row
      const cleaned = json.filter((r) => !isHeaderLikeRow(r));
      setPreviewData(cleaned);
    };
    reader.readAsBinaryString(file);
  };

  const mapRowToProduct = (row: Record<string, unknown>): Partial<CreateProductData> => {
    const findCategory = (name: string) => {
      const trimmed = name.trim().toLowerCase();
      if (!trimmed || trimmed === "-" || trimmed === "none" || trimmed === "all category") return "";
      const matched = categories.find((c) => c.name?.trim().toLowerCase() === trimmed);
      return matched?._id || "";
    };

    const productName = rowCell(row, ["Product Name", "4. Product Name", "Name", "PRODUCT_NAME", "product_name"]) || "";
    const categoryName = rowCell(row, ["Category", "1. Category", "PRODUCT_CATEGORY", "product_category"]) || "";
    const skuRaw = rowCell(row, ["SKU", "5. SKU", "PRODUCT_SKU", "product_sku"]) || "";
    const sku = skuRaw === "0" || skuRaw === "-" ? "" : skuRaw;

    const price = safeNonNegativeNumber(
      rowCell(row, ["Sell Price", "17. Sell Price", "Selling Price", "Price", "PRODUCT_PRICE"]),
      0
    );
    const mrp = safeNonNegativeNumber(rowCell(row, ["MRP", "16. MRP", "PRODUCT_MRP"]), 0);
    const offerPrice = safeNonNegativeNumber(
      rowCell(row, ["Offer Price", "20. Offer Price", "PRODUCT_OFFER_PRICE", "discPrice"]),
      0
    );
    const stock = Math.floor(
      safeNonNegativeNumber(rowCell(row, ["Stock", "19. Stock", "PRODUCT_STOCK"]), 0)
    );
    const purchasePrice = safeNonNegativeNumber(
      rowCell(row, ["Pur. Price", "15. Pur. Price", "PRODUCT_PURCHASE_PRICE"]),
      0
    );
    const wholesalePrice = safeNonNegativeNumber(
      rowCell(row, ["Wholesale Price", "21. Wholesale Price", "PRODUCT_WHOLESALE_PRICE"]),
      0
    );
    const lowStockQuantity = Math.floor(
      safeNonNegativeNumber(rowCell(row, ["Low Stock", "22. Low Stock", "PRODUCT_LOW_STOCK"]), 5)
    );

    const compareAtPrice = mrp >= price ? mrp : price;
    const discPrice = offerPrice > 0 && offerPrice <= price ? offerPrice : price;

    const barcodeRaw =
      rowCell(row, [
        "35. Barcode",
        "35.Barcode",
        "32. Barcode",
        "32.Barcode",
        "Barcode",
        "8. Barcode",
        "BARCODE",
        "barcode",
      ]) || "";
    const barcodeStr = String(barcodeRaw).trim();
    const isScientific = /^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(barcodeStr);
    const barcodeParts = isScientific ? [barcodeStr] : barcodeStr.split(/[+,;|\n]+/g);
    const barcodes = barcodeParts
      .map((b) => b.trim())
      .filter((b) => {
        if (!b) return false;
        const bl = b.toLowerCase();
        return b !== "-" && b !== "--" && bl !== "na" && bl !== "n/a";
      });
    const uniqueBarcodes = Array.from(new Set(barcodes));

    const city =
      rowCell(row, ["36. City", "36.City", "City", "city", "STORAGE_CITY", "storageCity"]) || "";
    const warehouse =
      rowCell(row, [
        "37. Warehouse",
        "37.Warehouse",
        "Warehouse",
        "warehouse",
        "STORAGE_WAREHOUSE",
        "storageWarehouse",
      ]) || "";
    const room =
      rowCell(row, ["38. Room", "38.Room", "Room", "room", "STORAGE_ROOM", "storageRoom"]) || "";
    const rackNumber = rowCell(row, ["Rack", "6. Rack"]) || "";

    // Sheets and exports write "-" for an empty cell
    const filled = (v?: string) => (v && v.trim() !== "-" ? v : "");
    const sizeVal = filled(rowCell(row, ["Size", "11. Size", "PRODUCT_SIZE"]));
    const colorVal = filled(rowCell(row, ["Color", "12. Color", "PRODUCT_COLOR"]));
    const rawVars = filled(rowCell(row, ["Variations", "28. Variations", "PRODUCT_VARIATIONS"]));

    let variations: any[] | undefined = undefined;
    if (rawVars) {
      const parsedVars: any[] = [];
      String(rawVars).split(";").forEach((v) => {
        const parts = v.split(":").map((s) => s.trim());
        if (parts.length >= 2 && parts[0] && parts[1]) {
          parsedVars.push({
            variationType: parts[0],
            value: parts[1],
            name: variantDisplayName(parts[0], parts[1]),
            price,
            stock,
            compareAtPrice,
            discPrice,
            purchasePrice,
            wholesalePrice,
            sku: sku || undefined,
            barcode: uniqueBarcodes,
            rackNumber: rackNumber || undefined,
          });
        }
      });
      if (parsedVars.length > 0) variations = parsedVars;
    } else if (sizeVal || colorVal) {
      const vType = sizeVal ? "Size" : "Color";
      const vVal = sizeVal || colorVal || "Default";
      variations = [
        {
          variationType: vType,
          value: vVal,
          name: sizeVal && colorVal ? `${sizeVal} / ${colorVal}` : vVal,
          price,
          stock,
          compareAtPrice,
          discPrice,
          purchasePrice,
          wholesalePrice,
          sku: sku || undefined,
          barcode: uniqueBarcodes,
          rackNumber: rackNumber || undefined,
        },
      ];
    }

    const unitPricing: { minQty: number; price: number }[] = [];
    try {
      const priceFor2 = safeNonNegativeNumber(
        rowCell(row, [
          "26. Unit Price (Min Qty 2)",
          "Unit Price (Min Qty 2)",
          "26. Price (Min Qty 2)",
          "27. Price (Min Qty 2)",
          "Price (Min Qty 2)",
        ]),
        0
      );
      const priceFor4 = safeNonNegativeNumber(
        rowCell(row, [
          "27. Unit Price (Min Qty 4)",
          "Unit Price (Min Qty 4)",
          "27. Price (Min Qty 4)",
          "28. Price (Min Qty 4)",
          "Price (Min Qty 4)",
        ]),
        0
      );
      if (priceFor2 > 0) unitPricing.push({ minQty: 2, price: priceFor2 });
      if (priceFor4 > 0) unitPricing.push({ minQty: 4, price: priceFor4 });
    } catch {
      console.warn("Failed to parse unit pricing for row", row);
    }

    const statusVal = rowCell(row, ["39. Status", "39.Status", "Status", "status", "STATUS"]);
    let isPublish = true;
    if (statusVal) {
      const s = String(statusVal).toLowerCase().trim();
      if (
        s === "inactive" ||
        s === "unpublished" ||
        s === "false" ||
        s === "0" ||
        s === "draft" ||
        s === "disabled"
      ) {
        isPublish = false;
      }
    }

    const catId = findCategory(categoryName);

    return {
      category: catId || undefined,
      // A name; the server finds it under this row's category (unknown names are reported back)
      subcategory: catId ? (rowCell(row, ["Sub Cat", "2. Sub Cat", "PRODUCT_SUB_CATEGORY"]) || "").trim().replace(/^-$/, "") || undefined : undefined,
      subSubCategory: rowCell(row, ["Sub Sub Cat", "3. Sub Sub Cat"]) || undefined,
      productName,
      sku: sku || undefined,
      itemCode: sku || undefined,
      rackNumber,
      description: rowCell(row, ["Desc", "7. Desc", "PRODUCT_DESCRIPTION"]) || "",
      barcode: uniqueBarcodes,
      hsnCode: rowCell(row, ["HSN", "9. HSN", "PRODUCT_HSN"]) || "",
      pack: rowCell(row, ["Unit", "10. Unit", "PRODUCT_UNIT"]) || "",
      variations: variations && variations.length > 0 ? variations : undefined,
      tax: rowCell(row, ["Tax Cat", "13. Tax Cat"]) || undefined,
      purchasePrice,
      compareAtPrice,
      price,
      deliveryTime: rowCell(row, ["Del. Time", "18. Del. Time", "PRODUCT_DELIVERY_TIME"]) || "",
      stock,
      discPrice,
      wholesalePrice,
      lowStockQuantity,
      brand: rowCell(row, ["Brand", "23. Brand", "PRODUCT_BRAND"]) || undefined,
      mfgDate:
        rowCell(row, ["33. Mfg Date", "33.Mfg Date", "30. Mfg Date", "30.Mfg Date", "Mfg Date", "29. Mfg Date"]) || "",
      expiryDate:
        rowCell(row, ["34. Expiry Date", "34.Expiry Date", "31. Expiry Date", "31.Expiry Date", "Expiry Date", "30. Expiry Date"]) || "",
      unitPricing: unitPricing.length > 0 ? unitPricing : undefined,
      storageLocation: {
        city: city || undefined,
        warehouse: warehouse || undefined,
        room: room || undefined,
        rackNumber: rackNumber || undefined,
      },
      publish: isPublish,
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
          "IMAGE",
          "image",
        ]) || "",
      galleryImages: [
        rowCell(row, ["30. Gallery Image 1", "30.Gallery Image 1", "Gallery Image 1", "Gallery Image1", "Galleary Image1", "Galleary Image 1", "gallery image 1", "galleryImage1"]),
        rowCell(row, ["31. Gallery Image 2", "31.Gallery Image 2", "Gallery Image 2", "Gallery Image2", "Galleary Image2", "Galleary Image 2", "gallery image 2", "galleryImage2"]),
        rowCell(row, ["32. Gallery Image 3", "32.Gallery Image 3", "Gallery Image 3", "Gallery Image3", "Galleary Image3", "Galleary Image 3", "gallery image 3", "galleryImage3"]),
      ].filter(Boolean) as string[],
    };
  };

  const handleUpload = async () => {
    if (!previewData.length) return;
    if (uploadInFlightRef.current || uploading) return;
    uploadInFlightRef.current = true;
    setUploading(true);
    const failureDetails: string[] = [];
    // Imported fine, but something in the sheet was ignored (unknown brand, "Maybe" in a Yes/No cell ...)
    const importNotes: string[] = [];

    // 1. Photos from this computer: upload them and put the links into the rows
    setStage("Uploading images…");
    const resolved = await resolveSheetImages(
      previewData.map((r) => clearDashPlaceholders(normalizeExcelRow(r && typeof r === "object" ? (r as Record<string, unknown>) : {}))),
      imageFiles,
      (f) => uploadImage(f),
      {
        onProgress: (done, totalImages) => setStage(`Uploading images… ${done}/${totalImages}`),
        confirm: (m) => window.confirm(m),
      }
    );
    if (!resolved) {
      setStage("");
      setUploading(false);
      uploadInFlightRef.current = false;
      return;
    }
    const rows = resolved.rows;
    setStage("");

    // 2. Build every product from its row
    const total = rows.length;
    let successCount = 0;
    let failedCount = 0;
    setProgress({ total, current: 0, success: 0, failed: 0 });
    const seenImportKeys = new Set<string>();
    const pending: PendingProduct[] = [];

    for (let i = 0; i < total; i++) {
      const row = rows[i];
      try {
        const productData = mapRowToProduct(row);
        // Every product-form field beyond the original columns (short description, SEO, returns, ...)
        const fields = readProductFields(row);
        Object.assign(productData, fields.payload);
        // Server: a product already in the list is topped up with new options, not copied again
        (productData as any).bulkImport = true;
        if (targetSeller) (productData as any).seller = targetSeller;
        for (const w of fields.warnings) importNotes.push(`Row ${i + 1} (${String(productData.productName || "")}): ${w.field} ${w.message}`);

        // Basic validation
        if (
          !String(productData.productName || "").trim() ||
          !Number.isFinite(Number(productData.price)) ||
          Number(productData.price) <= 0
        ) {
           throw new Error(`Missing required Name or Price (Name: "${productData.productName}", Price: ${productData.price})`);
        }

        const signature = rowSignature(row);
        if (seenImportKeys.has(signature)) {
          throw new Error("Duplicate row in same import skipped");
        }
        seenImportKeys.add(signature);
        pending.push({ row: i + 1, label: String(productData.productName), rawRow: row, payload: productData as any });
      } catch (err) {
        failureDetails.push(`Row ${i + 1} (${row["4. Product Name"] || row["Product Name"] || "Unnamed"}): ${err instanceof Error ? err.message : String(err)}`);
        failedCount++;
      }
    }

    // 3. Variant rows of the same product become one product; each variant keeps its own picture
    const { products, duplicates } = mergeVariantRows(pending, PRODUCT_LEVEL_KEYS);
    for (const d of duplicates) {
      failureDetails.push(`Row ${d.row} (${d.label}): ${d.message}`);
      failedCount++;
    }

    // 4. Create
    let processedRows = total - pending.length + duplicates.length;
    setProgress({ total, current: processedRows, success: 0, failed: failedCount });
    for (const product of products) {
      try {
        const created: any = await createProduct(product.payload as any);
        for (const w of created?.warnings || []) importNotes.push(`Row ${product.rows.join(", ")} (${product.label}): ${w}`);
        successCount += product.rows.length;
      } catch (err) {
        const apiMsg =
          axios.isAxiosError(err) &&
          err.response?.data &&
          typeof err.response.data === "object" &&
          err.response.data !== null &&
          "message" in err.response.data
            ? String((err.response.data as { message?: unknown }).message ?? "")
            : err instanceof Error
            ? err.message
            : String(err);
        console.error("Failed to import rows", product.rows, apiMsg || err);
        failureDetails.push(`Row ${product.rows.join(", ")} (${product.label}): ${apiMsg}`);
        failedCount += product.rows.length;
      }
      processedRows += product.rows.length;
      setProgress({ total, current: processedRows, success: successCount, failed: failedCount });
    }

    setUploading(false);
    const msg = failedCount > 0
      ? `Import Finished.\nSuccess: ${successCount}\nFailed: ${failedCount}\n\nErrors:\n${failureDetails.slice(0, 5).join("\n")}${failureDetails.length > 5 ? `\n...and ${failureDetails.length - 5} more` : ""}`
      : `Import Complete! All ${successCount} rows imported successfully${
          products.length < successCount ? ` (${products.length} products with their variants)` : ""
        }.`;
    const notes = importNotes.length
      ? `\n\nNotes about this import:\n${importNotes.slice(0, 6).join("\n")}${importNotes.length > 6 ? `\n...and ${importNotes.length - 6} more` : ""}`
      : "";
    alert(msg + notes);
    if (successCount > 0) {
        onSuccess();
        onClose();
    }
    uploadInFlightRef.current = false;
  };

  const handleDownloadTemplate = () => {
    // 2-Row Header Structure for "Sub-Column" effect (65 Columns Total)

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

    // Row 2: Standard Cols + Sub-Headers for Unit Pricing + Trailing Cols
    const row2 = [...stdCols, "26. Price (Min Qty 2)", "27. Price (Min Qty 4)", ...trailingCols];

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
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-lg shadow-xl w-full max-w-4xl h-[80vh] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-200 bg-[var(--primary-color)] text-white rounded-t-lg">
          <h2 className="text-lg font-semibold">Bulk Import Products</h2>
          <button onClick={onClose} className="text-white hover:bg-[var(--primary-dark)] p-2 rounded">✕</button>
        </div>

        <div className="flex-1 overflow-auto p-6 flex flex-col gap-6">
          {!file ? (
            <div className="border-2 border-dashed border-neutral-300 rounded-lg p-12 flex flex-col items-center justify-center text-center hover:bg-neutral-50 transition-colors">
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
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept=".xlsx, .xls, .csv"
                className="hidden"
              />
              <div className="mt-8 text-left text-sm text-neutral-500 bg-neutral-100 p-4 rounded w-full max-w-lg">
                <p className="font-semibold mb-2">Expected Columns ({40 + extraFieldHeaders(true).length} Total):</p>
                <div className="grid grid-cols-3 gap-2">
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
                 <button onClick={() => setFile(null)} className="text-red-600 hover:text-red-700 text-sm">Remove File</button>
              </div>

              <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3">
                <label className="text-sm font-semibold text-neutral-800" htmlFor="import-seller">Import for seller</label>
                <select
                  id="import-seller"
                  value={targetSeller}
                  onChange={(e) => setTargetSeller(e.target.value)}
                  disabled={uploading}
                  className="min-w-[240px] rounded border border-neutral-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">Admin store (default)</option>
                  {sellers.map((s) => (
                    <option key={s._id} value={s._id}>{s.storeName || s.sellerName}{s.sellerName && s.storeName ? ` (${s.sellerName})` : ""}</option>
                  ))}
                </select>
                <span className="text-xs text-neutral-500">The products are added to this seller's store.</span>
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
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-neutral-200 flex justify-end gap-3 bg-neutral-50 rounded-b-lg">
          <button onClick={onClose} className="px-4 py-2 border rounded hover:bg-neutral-100">Cancel</button>

          <button
             onClick={handleUpload}
             disabled={!file || uploading || previewData.length === 0}
             className={`px-4 py-2 rounded text-white flex items-center gap-2 ${!file || uploading ? "bg-neutral-400 cursor-not-allowed" : "bg-[var(--primary-color)] hover:bg-[var(--primary-dark)]"}`}
          >
             {uploading ? "Importing..." : "Upload & Import"}
          </button>
        </div>
      </div>
    </div>
  );
}
