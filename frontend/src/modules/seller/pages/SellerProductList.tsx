import { useState, useEffect, useMemo, useRef, lazy, Suspense } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  getProducts,
  deleteProduct,
  updateProduct,
  type Product,
} from "../../../services/api/productService";
import {
  getCategories,
  type Category,
} from "../../../services/api/categoryService";
import { getSellerProfile } from "../../../services/api/auth/sellerAuthService";
import { getSellerOwnCategories } from "../../../services/api/seller/sellerPurchaseService";
import { useToast } from "../../../context/ToastContext";
import QRScannerModal from "../../../components/QRScannerModal";
import { openBarcodeScanner } from '../../../utils/scannerPlatform';
import { useAuth } from "../../../context/AuthContext";
import SellerStockBulkEdit from "./SellerStockBulkEdit";

/** Own chunk so production shows `SellerStockBulkImport-*.js` — proves new import code deployed (not old inlined bundle). */
const SellerStockBulkImport = lazy(() => import("./SellerStockBulkImport"));
import { getAppSettings } from "../../../services/api/admin/adminSettingsService";
import VariationDropdown from "../../../components/VariationDropdown";
import { variationImageCell } from "../../../utils/productImportImages";
import { extraFieldCells, extraFieldHeaders } from "../../../utils/productImportFields";

interface ProductVariation {
  id: string;
  // Export: the product-level main image, and this variant's own photo (column 40)
  productMainImage?: string;
  productExtras?: string[];
  fullDescription?: string;
  variantOwnImage?: string;
  variationValue?: string;
  productId: string;
  name: string;
  seller: string;
  sellerId: string;
  image: string;
  variation: string;
  stock: number | "Unlimited";
  price: number;
  compareAtPrice: number;
  status: "Published" | "Unpublished";
  category: string;
  categoryId: string;
  publish: boolean;
  // New fields mapping
  subCategory: string; // 2
  subSubCategory: string; // 3
  // name is 4
  sku: string; // 5
  rackNumber: string; // 6
  description: string; // 7
  barcode: string; // 8
  hsnCode: string; // 9
  unit: string; // 10
  sizeName: string; // 11
  colorName: string; // 12
  attributeName: string; // 13
  allVariations?: any[];
  taxCategory: string; // 14
  gst: string; // 15
  purchasePrice: number; // 16
  // compareAtPrice is 17 (MRP)
  // price is 18 (Selling Price)
  deliveryTime: string; // 19
  // stock is 20
  offerPrice: number; // 21 (Online Offer Price)
  wholesalePrice: number; // New Wholesale Price
  lowStockQuantity: number; // 22
  brand: string; // 23
  valueMrp: number; // 24
  valuePurchase: number; // 25
  mainImage?: string;
  galleryImage1?: string;
  galleryImage2?: string;
  galleryImage3?: string;
  galleryImages?: string[];
}

const STATUS_OPTIONS = ["All Products", "Published", "Unpublished"];
const STOCK_OPTIONS = ["All Products", "In Stock", "Out of Stock", "Low Stock"];

export default function SellerProductList() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, isAuthenticated, token } = useAuth();
  const isEnabled = user?.isEnabled !== false;

  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  // The shared catalogue, which is what a product's category has to come from (the Add Product form
  // uses it too). `categories` above can be the seller's own private list, which the bulk import can't use.
  const [catalogueCategories, setCatalogueCategories] = useState<Category[]>([]);
  const [canCreateCategories, setCanCreateCategories] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [sortColumn, setSortColumn] = useState<string | null>(null);
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showBulkEdit, setShowBulkEdit] = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [savingChanges, setSavingChanges] = useState(false);
  const [changedProductIds, setChangedProductIds] = useState<Set<string>>(new Set());
  const [barcodeSettings, setBarcodeSettings] = useState<any>(null);

  const [filterCategory, setFilterCategory] = useState("All Category");
  const [filterStatus, setFilterStatus] = useState("All Products");
  const [filterStock, setFilterStock] = useState("All Products");
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(() => (typeof window !== 'undefined' && window.innerWidth < 1024 ? 'cards' : 'table'));
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const activeFiltersCount = (filterCategory !== "All Category" ? 1 : 0) + (filterStatus !== "All Products" ? 1 : 0) + (filterStock !== "All Products" ? 1 : 0);

  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, pages: 1 });

  // Scanner State
  const [showScanner, setShowScanner] = useState(false);
  const lastScanRef = useRef({ code: '', time: 0 });

  // Barcode Selection Modal State
  const [showBarcodeSelectModal, setShowBarcodeSelectModal] = useState(false);
  const [barcodeSelectData, setBarcodeSelectData] = useState<{barcodes: string[], name: string, sp: number, mrp: number} | null>(null);
  const [productSyncTick, setProductSyncTick] = useState(0);

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 768) {
        setViewMode('cards');
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const handleSync = () => {
      setProductSyncTick(t => t + 1);
    };
    window.addEventListener('productUpdated', handleSync);
    window.addEventListener('unnati_categories_updated', handleSync);
    return () => {
      window.removeEventListener('productUpdated', handleSync);
      window.removeEventListener('unnati_categories_updated', handleSync);
    };
  }, []);

  // Fetch products and categories
  const fetchData = async () => {
    try {
      setLoading(true);
      setError(null);
      setHasUnsavedChanges(false);
      setChangedProductIds(new Set());

      let isCatPermOff = false;
      try {
        const profileRes = await getSellerProfile();
        if (profileRes?.success && profileRes?.data) {
          isCatPermOff = profileRes.data.canCreateCategories === true;
          setCanCreateCategories(isCatPermOff);
        }
      } catch (e) {
        console.error("Error fetching seller profile in ProductList:", e);
      }

      // Fetch categories for filter dropdown
      const categoriesResponse = isCatPermOff ? await getSellerOwnCategories() : await getCategories();
      if (categoriesResponse.success) {
        setCategories(categoriesResponse.data);
      }

      // The bulk import files each row under a real catalogue category. For sellers who may also keep
      // their own categories (the default) the list above has none of them, so no category in a sheet
      // could ever match and every row fell back to the oldest category in the system.
      try {
        const catalogueResponse = isCatPermOff ? await getCategories() : categoriesResponse;
        if (catalogueResponse.success) setCatalogueCategories(catalogueResponse.data as Category[]);
      } catch (e) {
        console.error("Could not load the category catalogue for bulk import:", e);
      }

      // Fetch products using Seller API
      // Note: Seller API usually supports pagination. Admin view fetches all (limit 1000).
      // To mimic Admin view exactly (client side sorting/filtering of all products), we fetch heavily.
      // Or we respect server side pagination.
      // The user wants "same to same". Admin view assumes getting all and client filtering.
      // We will try to fetch a large number to support client side operations if consistent.
      // However, for optimization, standard seller list uses pagination.
      // But AdminStockManagement logic heavily relies on client-side flattening of variations from ALL products.
      // If we only fetch page 1, we can't sort across all variations easily if we rely on client logic.
      // We will use a large limit to mimic Admin behavior.
      const params: any = {
        limit: 1000,
      };

      if (searchTerm) params.search = searchTerm;
      if (filterCategory !== "All Category") params.category = filterCategory;
      if (filterStatus !== "All Products") {
         if (filterStatus === "Published") params.status = "published";
         if (filterStatus === "Unpublished") params.status = "unpublished";
      }

      const response = await getProducts(params);
      if (response.success) {
        setProducts(response.data);
         if (response.pagination) setPagination(response.pagination);
      }

      // Fetch barcode settings
      const settingsRes = await getAppSettings();
      if (settingsRes.success && settingsRes.data.barcodeSettings) {
          setBarcodeSettings(settingsRes.data.barcodeSettings);
      }

    } catch (err: any) {
      console.error("Error fetching products:", err);
      setError(
          err.response?.data?.message || err.message || "Failed to load products. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isAuthenticated || !token) {
      setLoading(false);
      return;
    }
    fetchData();
  }, [
    isAuthenticated,
    token,
    searchTerm,
    filterCategory,
    filterStatus,
    location.key,
    productSyncTick,
  ]);

  // Handle Barcode Scan
  const onScanSuccess = (decodedText: string) => {
    const now = Date.now();
    if (decodedText === lastScanRef.current.code && (now - lastScanRef.current.time < 2000)) {
      return;
    }
    lastScanRef.current = { code: decodedText, time: now };

    setSearchTerm(decodedText);
    setCurrentPage(1);
    setShowScanner(false);
  };

  const startScanner = () => {
    openBarcodeScanner(() => setShowScanner(true));
  };

  const stopScanner = () => {
    setShowScanner(false);
  };

  const handleDelete = async (productId: string) => {
    if (!isEnabled) return;
    if (window.confirm("Are you sure you want to delete this product?")) {
      try {
        const response = await deleteProduct(productId);
        if (response.success || response.message === "Product deleted successfully") {
          alert("Product deleted successfully");
          fetchData();
        } else {
          alert("Failed to delete product");
        }
      } catch (error) {
        console.error("Error deleting product:", error);
        alert("An error occurred while deleting the product");
      }
    }
  };

  const handleEdit = (productId: string) => {
    if (!isEnabled) return;
    navigate(`/seller/product/edit/${productId}`);
  };

  // Inline edit handler
  const handleInlineChange = (productId: string, field: string, value: any) => {
    if (!isEnabled) return;
    setProducts((prevProducts) => {
        const newProducts = [...prevProducts];
        const productIndex = newProducts.findIndex((p) => p._id === productId);

        if (productIndex !== -1) {
            newProducts[productIndex] = {
                ...newProducts[productIndex],
                [field]: value,
            };
             if (field === 'status') {
                const isPub = value === 'Published' || value === 'Active';
                newProducts[productIndex].publish = isPub;
                newProducts[productIndex].status = isPub ? 'Active' : 'Inactive';
             }
        }
        return newProducts;
    });

    setChangedProductIds((prev) => {
        const newSet = new Set(prev);
        newSet.add(productId);
        return newSet;
    });
    setHasUnsavedChanges(true);
  };

  const handleSaveChanges = async () => {
    if (changedProductIds.size === 0) return;

    setSavingChanges(true);
    try {
        const promises = Array.from(changedProductIds).map(async (productId) => {
            const product = products.find((p) => p._id === productId);
            if (!product) return;

            const updateData = {
                productName: product.productName,
                category: typeof product.category === 'object' && product.category ? product.category._id : product.category,
                compareAtPrice: product.compareAtPrice,
                price: product.price,
                stock: product.stock,
                publish: product.publish,
                status: (product.publish ? "Active" : "Inactive") as "Active" | "Inactive",
                discPrice: (product as any).offerPrice || product.discPrice,
            };

            await updateProduct(productId, updateData);
        });

        await Promise.all(promises);
        setChangedProductIds(new Set());
        setHasUnsavedChanges(false);
        alert("Changes saved successfully!");
        fetchData();
    } catch (error) {
        console.error("Failed to save changes:", error);
        alert("Failed to save some changes. Please try again.");
    } finally {
        setSavingChanges(false);
    }
  };

  const handleToggleStatus = async (productId: string, currentStatus: boolean) => {
      if (!isEnabled) return;
      try {
          const nextActive = !currentStatus;
          const response = await updateProduct(productId, {
            publish: nextActive,
            status: nextActive ? "Active" : "Inactive"
          });
          if (response.success) {
              setProducts(prev => prev.map(p => p._id === productId ? {
                ...p,
                publish: nextActive,
                status: nextActive ? "Active" : "Inactive"
              } : p));
          } else {
              alert("Failed to update status");
          }
      } catch (error) {
          console.error("Error toggling status:", error);
          alert("Failed to update status");
      }
  };


  const handlePrintBarcode = (barcodeVal: string, name?: string, sp?: number, mrp?: number) => {
      if(!barcodeVal || barcodeVal === "-") {
          alert("No barcode found for this product");
          return;
      }

      // Check for multiple barcodes
      if (barcodeVal.includes(',')) {
          const barcodes = barcodeVal.split(',').map(b => b.trim()).filter(b => b);
          if (barcodes.length > 1) {
              setBarcodeSelectData({
                  barcodes,
                  name: name || '',
                  sp: sp || 0,
                  mrp: mrp || 0
              });
              setShowBarcodeSelectModal(true);
              return;
          }
      }

      executePrintBarcode(barcodeVal, name, sp, mrp);
  };

  const executePrintBarcode = (barcodeVal: string, name?: string, sp?: number, mrp?: number) => {
      // Reusing logic from AdminStockManagement
      const qty = 1;
      const savedSize = localStorage.getItem('barcode_print_size') || 'medium';

      const customSettings = barcodeSettings;
      let containerWidth = 250;
       let barcodeHeight = 55;
       let fontSize = 14;
       let productNameSize = 14;
       let barcodeTextSize = 12;
       let barcodeModuleWidth = 2;
       let pageWidthMm = 50;
       let pageHeightMm = 30;
       let showName = true;
       let showPrice = true;
       let isCustom = false;

       // Barcode readability on label/thermal printers depends heavily on:
       // - Quiet zone (white margin around bars)
       // - Avoiding fractional bar widths (fractional widths get anti-aliased and scanners often fail)
       // If caller accidentally passes "a, b" or a trailing comma, print the first clean token.
       const cleanedBarcodeVal = (barcodeVal || "").toString().split(",")[0].trim();
       const isNumericBarcode = /^[0-9]+$/.test(cleanedBarcodeVal);
       // Prefer EAN13 for 13-digit numeric codes to reduce density on small labels.
       const barcodeFormat = isNumericBarcode && cleanedBarcodeVal.length === 13 ? "EAN13" : "CODE128";
       const showBarcodeValueInSvg = barcodeFormat !== "EAN13";

       if (customSettings) {
           isCustom = true;
           barcodeHeight = customSettings.barcodeHeight;
           fontSize = customSettings.fontSize;
           productNameSize = customSettings.productNameSize;
           if (typeof customSettings.barcodeWidth === 'number') {
               barcodeModuleWidth = customSettings.barcodeWidth;
           }
           showName = customSettings.showName ?? true;
           showPrice = customSettings.showPrice ?? true;
           pageWidthMm = customSettings.width;
           pageHeightMm = customSettings.height;
       }

         if (!isCustom) {
             if (savedSize === 'small') {
                 containerWidth = 200;
                 pageWidthMm = 45;
                 pageHeightMm = 25;
                 barcodeHeight = 32;
                 fontSize = 10;
                 productNameSize = 10;
                 barcodeModuleWidth = 2;
             } else if (savedSize === 'large') {
                 containerWidth = 320;
                 pageWidthMm = 60;
                 pageHeightMm = 35;
                 barcodeHeight = 42;
                 fontSize = 11;
                 productNameSize = 12;
                 barcodeModuleWidth = 2;
             } else {
                 pageWidthMm = 50;
                 pageHeightMm = 30;
                 barcodeHeight = 36;
                 fontSize = 10;
                 productNameSize = 11;
                 barcodeModuleWidth = 2;
             }
         }

       barcodeTextSize = Math.max(9, Math.min(12, Math.round(fontSize * 1.0)));
       if (isCustom) {
           if (typeof customSettings?.barcodeWidth === 'number') {
               barcodeModuleWidth = customSettings.barcodeWidth;
           } else if (customSettings?.width) {
               barcodeModuleWidth = customSettings.width <= 50 ? 2 : 3;
           }
       }

         // Force integer bar width; we'll auto-fallback thinner in the print window if needed.
         const initialBarWidth = Math.max(1, Math.round(barcodeModuleWidth));
         const hasUserBarcodeWidth = isCustom && typeof (customSettings as any)?.barcodeWidth === 'number';

       const maxNameChars = isCustom ? 40 : (savedSize === 'small' ? 22 : savedSize === 'large' ? 45 : 30);
       const fullName = (name || '').toString().trim();
       const displayName = fullName.length > maxNameChars ? `${fullName.slice(0, maxNameChars)}…` : fullName;

      const printWindow = window.open('', '_blank');
      if(!printWindow) {
          alert("Please allow popups to print barcodes");
          return;
      }

      let styleContent = '';
      if (isCustom && customSettings) {
          styleContent = `
              @page {
                size: ${customSettings.width}mm ${customSettings.height}mm;
                margin: 0;
              }
              body {
                  margin: 0;
                  padding: 0;
                  width: ${customSettings.width}mm;
              }
               .barcode-container {
                   width: ${customSettings.width}mm;
                   height: ${customSettings.height}mm;
                   display: flex;
                   flex-direction: column;
                   align-items: stretch;
                   justify-content: flex-start;
                   text-align: left;
                   overflow: hidden;
                   page-break-after: always;
                   box-sizing: border-box;
                   padding: 2mm;
                   gap: 1px;
               }
          `;
       } else {
           styleContent = `
               @page { size: ${pageWidthMm}mm ${pageHeightMm}mm; margin: 0; }
               body { font-family: 'Inter', sans-serif; margin: 0; padding: 0; width: ${pageWidthMm}mm; }
               .barcode-grid { display: block; }
               .barcode-container {
                   text-align: left;
                   border: 0;
                   padding: 2mm;
                   page-break-inside: avoid;
                   page-break-after: always;
                   display: flex;
                   flex-direction: column;
                   align-items: stretch;
                   justify-content: flex-start;
                   width: ${pageWidthMm}mm;
                   height: ${pageHeightMm}mm;
                   background: white;
                   box-sizing: border-box;
                   border-radius: 0;
                   overflow: hidden;
                   gap: 1px;
               }
           `;
       }

      const htmlContent = `
        <html>
          <head>
            <title>Print Barcode</title>
            <style>
              @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap');
              body { font-family: 'Inter', sans-serif; }
              ${styleContent}
                .product-name {
                    font-size: ${productNameSize}px;
                    font-weight: 600;
                    margin: 0 0 1px 0;
                    color: #000;
                    line-height: 1.05;
                    text-transform: none;
                    max-width: 100%;
                    white-space: nowrap;
                    overflow: hidden;
                    text-overflow: ellipsis;
                    display: ${showName ? 'block' : 'none'};
                }
                .price-row {
                    display: ${showPrice ? 'flex' : 'none'};
                    gap: 6px;
                    margin-top: 1px;
                    font-size: ${fontSize}px;
                   font-weight: 700;
                   color: #000;
                   justify-content: space-between;
                   align-items: baseline;
                   white-space: nowrap;
                   width: 100%;
                }
                 .price-item { white-space: nowrap; }
                 .barcode-text {
                     font-size: ${barcodeTextSize}px;
                     font-weight: 700;
                     color: #000;
                     text-align: center;
                     line-height: 1;
                     margin-top: 1px;
                 }
                 svg.barcode {
                     width: auto;
                     height: ${barcodeHeight}px;
                     max-width: 100%;
                     display: block;
                    align-self: center;
                    margin: 0 auto;
                    shape-rendering: crispEdges;
                }
                svg.barcode * { shape-rendering: crispEdges; }
             </style>
             <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js"></script>
           </head>
           <body>
               <div class="${isCustom ? '' : 'barcode-grid'}">
                 <div class="barcode-container">
                   <div class="product-name">${displayName}</div>
                    <svg class="barcode"
                     jsbarcode-format="${barcodeFormat}"
                     jsbarcode-value="${cleanedBarcodeVal}"
                     jsbarcode-width="${initialBarWidth}"
                     jsbarcode-height="${barcodeHeight}"
                     jsbarcode-textmargin="1"
                     jsbarcode-fontoptions="bold"
                     jsbarcode-displayValue="true"
                     jsbarcode-fontSize="${barcodeTextSize}"
                     jsbarcode-background="#ffffff"
                     jsbarcode-lineColor="#000000"
                     jsbarcode-margin="8">
                   </svg>
                 ${showBarcodeValueInSvg ? '' : `<div class="barcode-text">${cleanedBarcodeVal}</div>`}
                 <div class="price-row">
                     ${customSettings?.mrpLabel ? `<div class="price-item">${customSettings.mrpLabel}:${mrp}</div>` : mrp ? `<div class="price-item">MRP:${mrp}</div>` : ''}
                     ${customSettings?.spLabel ? `<div class="price-item">${customSettings.spLabel}:${sp}</div>` : sp ? `<div class="price-item">SP:${sp}</div>` : ''}
                 </div>
              </div>
             </div>
             <script>
               (function () {
                 var svg = document.querySelector("svg.barcode");
                 var container = document.querySelector(".barcode-container");
                 if (!svg || !container || typeof JsBarcode === "undefined") return;

                 var value = ${JSON.stringify(cleanedBarcodeVal)};
                 var format = ${JSON.stringify(barcodeFormat)};
                 var height = ${barcodeHeight};
                 var fontSize = ${barcodeTextSize};
                 var textMargin = 1;

                  // Try a small set of integer widths/margins, picking the first that fits the label.
                  // If user explicitly set bar width, keep width fixed and only adjust margins.
                  // This avoids browser scaling (anti-aliased bars) while keeping quiet-zone when possible.
                  var tries;
                  if (${hasUserBarcodeWidth ? 'true' : 'false'}) {
                    tries = [
                      { w: ${initialBarWidth}, m: 8 },
                      { w: ${initialBarWidth}, m: 6 },
                      { w: ${initialBarWidth}, m: 0 }
                    ];
                  } else {
                    tries = [
                      { w: ${initialBarWidth}, m: 8 },
                      { w: ${initialBarWidth}, m: 6 },
                      { w: ${initialBarWidth}, m: 0 },
                      { w: Math.max(1, ${initialBarWidth} - 1), m: 0 },
                      { w: 1, m: 0 }
                    ];
                  }

                  function render(cfg) {
                    JsBarcode(svg, value, {
                      format: format,
                      width: cfg.w,
                      height: height,
                      displayValue: ${showBarcodeValueInSvg ? 'true' : 'false'},
                      fontSize: fontSize,
                      fontOptions: "bold",
                      textMargin: textMargin,
                      background: "#ffffff",
                      lineColor: "#000000",
                     margin: cfg.m
                   });
                 }

                 function getSvgAttrWidth() {
                   var w = svg.getAttribute("width");
                   var n = w ? parseFloat(w) : NaN;
                   return isFinite(n) ? n : 0;
                 }

                 var available = container.getBoundingClientRect().width;
                 for (var i = 0; i < tries.length; i++) {
                   render(tries[i]);
                   // Width attribute is in CSS px; compare to container's CSS px width.
                   var rendered = getSvgAttrWidth();
                   if (rendered > 0 && rendered <= available) break;
                 }
               })();
               setTimeout(() => {
                   window.print();
                   window.close();
               }, 800);
             </script>
           </body>
        </html>
      `;
      printWindow.document.write(htmlContent);
      printWindow.document.close();
  };

  // Flatten products with variations into individual rows
  const productVariations = useMemo(() => {
    const variations: ProductVariation[] = [];

    products.forEach((product) => {
      const p: any = product;

      // Category
      let categoryName = "Unknown";
      let categoryId = "";
      if (typeof product.category === "object" && product.category) {
        categoryName = product.category.name || "Unknown";
        categoryId = product.category._id || "";
      } else if (typeof product.category === "string") {
         const catObj = categories.find((c) => c._id === product.category);
         categoryName = catObj?.name || "Unknown";
         categoryId = product.category; // string
      }

      // SubCategory
      const subCategoryName = typeof p.subcategory === "object" ? p.subcategory?.name || "-" : "-";
      // SubSubCategory
      const subSubCategoryName = p.subSubCategory || "-";
      // Brand
      const brandName = typeof p.brand === "object" ? p.brand?.name || "-" : "-";
      // Tax
      const taxName = typeof p.tax === "object" ? p.tax?.name || "-" : "-";
      const gstVal = typeof p.tax === "object" ? p.tax?.percentage + "%" || "-" : "-";

      const sellerName = typeof product.seller === "object" && product.seller ? (product.seller as any).storeName || (product.seller as any).sellerName : "Me";
      const sellerId = typeof product.seller === "object" ? "" : product.seller || "";

      // Base fields
      const baseGallery = Array.isArray((product as any).galleryImages)
        ? (product as any).galleryImages
        : Array.isArray((product as any).galleryImageUrls)
        ? (product as any).galleryImageUrls
        : [];
      const baseMainImg =
        product.mainImage || baseGallery[0] || (product as any).image || "";
      const baseBarcodeVal = Array.isArray(p.barcode)
        ? p.barcode.join(", ")
        : (p.barcode || "-");

      const baseVariation = {
        // Every product-form field beyond the original columns, for export (same table the import reads)
        productExtras: extraFieldCells(product),
        productId: product._id,
        name: product.productName,
        seller: sellerName,
        sellerId: sellerId,
        image: baseMainImg,
        mainImage: baseMainImg,
        galleryImage1: baseGallery[0] || "",
        galleryImage2: baseGallery[1] || "",
        galleryImage3: baseGallery[2] || "",
        galleryImages: baseGallery,
        category: categoryName,
        categoryId: categoryId,
        subCategory: subCategoryName,
        subSubCategory: subSubCategoryName,
        sku: p.itemCode || p.sku || "",
        rackNumber: p.rackNumber || "-",
        description: p.smallDescription || p.description || "-",
        // Export "Desc" = the full description (the short one has its own column)
        fullDescription: p.description || "",
        barcode: baseBarcodeVal,
        hsnCode: p.hsnCode || "-",
        unit: p.pack || "-",
        mfgDate: p.mfgDate || "",
        expiryDate: p.expiryDate || "",
        storageCity: p.storageLocation?.city || "-",
        storageWarehouse: p.storageLocation?.warehouse || "-",
        storageRoom: p.storageLocation?.room || "-",
        taxCategory: taxName,
        gst: gstVal,
        purchasePrice: Number(p.purchasePrice) || 0,
        compareAtPrice: Number(p.compareAtPrice) || 0,
        price: Number(p.price) || 0,
        deliveryTime: p.deliveryTime || "-",
        wholesalePrice: Number((p as any).wholesalePrice) || 0,
        lowStockQuantity: Number(p.lowStockQuantity) || 5,
        brand: brandName,
        publish: product.publish,
        allVariations: product.variations || [],
      };

      if (product.variations && product.variations.length > 0) {
        product.variations.forEach((v: any, index: number) => {
          const currentStock = Number(v.stock) || 0;
          const isSize = (v.name || "").toLowerCase().includes("size");
          const isColor = (v.name || "").toLowerCase().includes("color");
          const variantBarcodes = Array.isArray(v.barcode)
            ? v.barcode
            : v.barcode
            ? [v.barcode]
            : [];
          const variantGallery = Array.isArray(v.galleryImages) && v.galleryImages.length > 0
            ? v.galleryImages
            : baseGallery;
          const variantMainImg =
            v.mainImage || v.image || baseMainImg || variantGallery[0] || "";

          variations.push({
            ...baseVariation,
            id: `${product._id}-${index}`,
            // Same "Type: value" as the import's 28. Variations (name can already be "Type: value")
            variation: `${v.variationType || v.name || "Standard"}: ${v.value || v.title || "Default"}`,
            variationValue: v.value,
            // Column 40 only when this variant's photo differs from the product photo
            variantOwnImage: (v.mainImage || v.image || "") !== baseMainImg ? v.mainImage || v.image || "" : "",
            productMainImage: baseMainImg,
            stock: currentStock,
            price: Number(v.price) || baseVariation.price,
            compareAtPrice: Number(v.compareAtPrice) || baseVariation.compareAtPrice,
            offerPrice: Number(v.discPrice) || Number((p as any).discPrice) || 0,
            status: product.publish ? "Published" : "Unpublished",
            sku: v.sku || baseVariation.sku,
            image: variantMainImg,
            mainImage: variantMainImg,
            galleryImage1: variantGallery[0] || "",
            galleryImage2: variantGallery[1] || "",
            galleryImage3: variantGallery[2] || "",
            galleryImages: variantGallery,
            barcode: variantBarcodes.length
              ? variantBarcodes.join(", ")
              : (baseVariation.barcode !== "-" ? baseVariation.barcode : "-"),
            sizeName: isSize ? v.value : "-",
            colorName: isColor ? v.value : "-",
            attributeName: v.name || "-",
            valueMrp: (Number(v.compareAtPrice) || Number(baseVariation.compareAtPrice) || 0) * currentStock,
            valuePurchase: (Number(baseVariation.purchasePrice) || 0) * currentStock,
          });
        });
      } else {
         const currentStock = Number(product.stock) || 0;
         variations.push({
            ...baseVariation,
             id: product._id,
             variation: "Default",
             stock: currentStock,
             offerPrice: Number(p.discPrice) || 0,
             status: product.publish ? "Published" : "Unpublished",
             sizeName: "-",
             colorName: "-",
             attributeName: "-",
             valueMrp: (Number(baseVariation.compareAtPrice) || 0) * currentStock,
             valuePurchase: (Number(baseVariation.purchasePrice) || 0) * currentStock,
         });
      }
    });

    return variations;
  }, [products, categories]);

  const handleSort = (column: string) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortColumn(column);
      setSortDirection("asc");
    }
  };

  const SortIcon = ({ column }: { column: string }) => (
    <span className="text-neutral-400 text-xs ml-1">
      {sortColumn === column ? (sortDirection === "asc" ? "↑" : "↓") : "⇅"}
    </span>
  );

  // Filter products
  const filteredProducts = useMemo(() => {
    return productVariations.filter((product) => {
      const matchesCategory =
        filterCategory === "All Category" ||
        product.categoryId === filterCategory;
      const matchesStatus =
        filterStatus === "All Products" || product.status === filterStatus;
      const lowStockThreshold = Number(product.lowStockQuantity) || 5;
      const numStock = typeof product.stock === "number" ? product.stock : Number(product.stock) || 0;
      const matchesStock =
        filterStock === "All Products" ||
        (filterStock === "In Stock" && numStock > 0) ||
        (filterStock === "Low Stock" && numStock > 0 && numStock <= lowStockThreshold) ||
        (filterStock === "Out of Stock" && numStock <= 0) ||
        (filterStock === "Unlimited" && (product.stock === "Unlimited" || (product as any).isUnlimited));
      const term = (searchTerm || "").trim().toLowerCase();
      const matchesSearch =
        !term ||
        (product.name || "").toLowerCase().includes(term) ||
        (product.sku || "").toLowerCase().includes(term) ||
        (product.category || "").toLowerCase().includes(term) ||
        (product.subCategory || "").toLowerCase().includes(term) ||
        (product.subSubCategory || "").toLowerCase().includes(term) ||
        (product.brand || "").toLowerCase().includes(term) ||
        (product.description || "").toLowerCase().includes(term) ||
        (product.hsnCode || "").toLowerCase().includes(term) ||
        (product.rackNumber || "").toLowerCase().includes(term) ||
        ((product as any).storageLocation || "").toLowerCase().includes(term) ||
        ((product as any).storageCity || "").toLowerCase().includes(term) ||
        ((product as any).storageWarehouse || "").toLowerCase().includes(term) ||
        ((product as any).storageRoom || "").toLowerCase().includes(term) ||
        (product.unit || "").toLowerCase().includes(term) ||
        (product.variation || "").toLowerCase().includes(term) ||
        (product.sizeName || "").toLowerCase().includes(term) ||
        (product.colorName || "").toLowerCase().includes(term) ||
        (product.attributeName || "").toLowerCase().includes(term) ||
        (Array.isArray(product.barcode)
          ? product.barcode.some((b: string) => String(b).toLowerCase().includes(term))
          : (product.barcode && String(product.barcode).toLowerCase().includes(term)));

      return (
        matchesCategory &&
        matchesStatus &&
        matchesStock &&
        matchesSearch
      );
    });
  }, [
    productVariations,
    filterCategory,
    filterStatus,
    filterStock,
    searchTerm,
  ]);

  // Sort products
  const sortedProducts = useMemo(() => {
    if (!sortColumn) return filteredProducts;

    return [...filteredProducts].sort((a, b) => {
      let aValue: string | number;
      let bValue: string | number;

      // Handle sort columns
      switch (sortColumn) {
        case "id": aValue = a.id; bValue = b.id; break;
        case "name": aValue = (a.name || "").toLowerCase(); bValue = (b.name || "").toLowerCase(); break;
        case "variation": aValue = (a.variation || "").toLowerCase(); bValue = (b.variation || "").toLowerCase(); break;
        case "stock": aValue = typeof a.stock === "number" ? a.stock : 999999; bValue = typeof b.stock === "number" ? b.stock : 999999; break;
        case "status": aValue = a.status; bValue = b.status; break;
        // Add more sorts as needed
        case "price": aValue = a.price; bValue = b.price; break;
        default: return 0;
      }

      if (aValue < bValue) return sortDirection === "asc" ? -1 : 1;
      if (aValue > bValue) return sortDirection === "asc" ? 1 : -1;
      return 0;
    });
  }, [filteredProducts, sortColumn, sortDirection]);

  // Client Side Pagination implementation matching Admin View
  const totalPages = Math.ceil(sortedProducts.length / rowsPerPage);
  const startIndex = (currentPage - 1) * rowsPerPage;
  const endIndex = startIndex + rowsPerPage;
  const displayedProducts = sortedProducts.slice(startIndex, endIndex);

  const handleExport = () => {
    const headers = [
      "Category",
      "Sub Cat",
      "Sub Sub Cat",
      "Product Name",
      "SKU",
      "Rack",
      "Desc",
      "Barcode",
      "HSN",
      "Unit",
      "Size",
      "Color",
      "Tax Cat",
      "GST",
      "Pur. Price",
      "MRP",
      "Sell Price",
      "Del. Time",
      "Stock",
      "Offer Price",
      "Wholesale Price",
      "Low Stock",
      "Brand",
      "Val (MRP)",
      "Val (Pur)",
      "Unit Price (Min Qty 2)",
      "Unit Price (Min Qty 4)",
      "Variations",
      "Main Image",
      "Gallery Image 1",
      "Gallery Image 2",
      "Gallery Image 3",
      "Mfg Date",
      "Expiry Date",
      "Barcode",
      "City",
      "Warehouse",
      "Room",
      "Status",
      "Variation Images",
      ...extraFieldHeaders(false),
    ];

    const escapeCsv = (val: any) => {
        if (val === null || val === undefined) return '';
        const stringVal = String(val);
        if (stringVal.includes(',') || stringVal.includes('"') || stringVal.includes('\n')) {
            return `"${stringVal.replace(/"/g, '""')}"`;
        }
        return stringVal;
    };

    const csvContent = [
      headers.join(","),
      ...sortedProducts.map((product) =>
        [
          escapeCsv(product.category),
          escapeCsv(product.subCategory),
          escapeCsv(product.subSubCategory),
          escapeCsv(product.name),
          escapeCsv(product.sku),
          escapeCsv(product.rackNumber),
          escapeCsv((product as any).fullDescription || "-"),
          escapeCsv(product.barcode),
          escapeCsv(product.hsnCode),
          escapeCsv(product.unit),
          escapeCsv(product.sizeName),
          escapeCsv(product.colorName),
          escapeCsv(product.taxCategory),
          escapeCsv(product.gst),
          escapeCsv(product.purchasePrice),
          escapeCsv(product.compareAtPrice),
          escapeCsv(product.price),
          escapeCsv(product.deliveryTime),
          escapeCsv(product.stock),
          escapeCsv(product.offerPrice),
          escapeCsv(product.wholesalePrice),
          escapeCsv(product.lowStockQuantity),
          escapeCsv(product.brand),
          escapeCsv(product.valueMrp),
          escapeCsv(product.valuePurchase),
          escapeCsv((product as any).unitPriceMinQty2 ?? ""),
          escapeCsv((product as any).unitPriceMinQty4 ?? ""),
          escapeCsv((product as any).variation ?? ""),
          escapeCsv((product as any).productMainImage || (product as any).mainImage || (product as any).image || ""),
          escapeCsv((product as any).galleryImage1 || (product as any).galleryImages?.[0] || ""),
          escapeCsv((product as any).galleryImage2 || (product as any).galleryImages?.[1] || ""),
          escapeCsv((product as any).galleryImage3 || (product as any).galleryImages?.[2] || ""),
          escapeCsv((product as any).mfgDate || ""),
          escapeCsv((product as any).expiryDate || ""),
          escapeCsv(product.barcode || ""),
          escapeCsv((product as any).storageCity && (product as any).storageCity !== "-" ? (product as any).storageCity : ""),
          escapeCsv((product as any).storageWarehouse && (product as any).storageWarehouse !== "-" ? (product as any).storageWarehouse : ""),
          escapeCsv((product as any).storageRoom && (product as any).storageRoom !== "-" ? (product as any).storageRoom : ""),
          escapeCsv(product.publish ? "Active" : "Inactive"),
          escapeCsv(variationImageCell((product as any).variationValue, (product as any).variantOwnImage)),
          ...(((product as any).productExtras as string[] | undefined) || extraFieldHeaders(false).map(() => "")).map((c) => escapeCsv(c)),
        ].join(",")
      ),
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `products_export_${new Date().toISOString().split("T")[0]}.csv`
    );
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="flex flex-col h-full bg-gradient-to-br from-[var(--primary-alpha-10)] to-[var(--primary-alpha-10)]">
      {/* Page Content */}
      <div className="flex-1 p-2.5 sm:p-4 md:p-6">
        {/* Main Panel */}
        <div className="bg-white rounded-xl shadow-sm border border-neutral-200 overflow-hidden">
          {/* Header */}
          <div className="bg-[var(--primary-color)] text-white px-4 py-3 sm:px-6 sm:py-4 flex flex-wrap gap-2.5 justify-between items-center">
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold">Product List</h2>
              <span className="text-xs bg-white/20 text-white px-2 py-0.5 rounded-full font-medium">
                {sortedProducts.length}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {/* View Mode Toggle: Cards vs Table */}
              <div className="inline-flex items-center bg-black/20 p-0.5 rounded-lg">
                <button
                  type="button"
                  onClick={() => setViewMode('cards')}
                  className={`px-2.5 py-1 rounded text-xs font-bold transition-all flex items-center gap-1 ${
                    viewMode === 'cards' ? 'bg-white text-[var(--primary-dark)] shadow-xs' : 'text-white/85 hover:text-white'
                  }`}
                  title="Card View (Recommended on mobile)"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>
                  <span>Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`px-2.5 py-1 rounded text-xs font-bold transition-all flex items-center gap-1 ${
                    viewMode === 'table' ? 'bg-white text-[var(--primary-dark)] shadow-xs' : 'text-white/85 hover:text-white'
                  }`}
                  title="Table View (Spreadsheet)"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>
                  <span>Table</span>
                </button>
              </div>

              {hasUnsavedChanges && (
                <button
                  onClick={handleSaveChanges}
                  disabled={savingChanges}
                  className="bg-white text-[var(--primary-color)] px-3 py-1 sm:px-4 sm:py-1.5 rounded-lg font-bold text-xs sm:text-sm hover:bg-neutral-100 transition-colors shadow-sm flex items-center gap-2"
                >
                  {savingChanges ? "Saving..." : "Save Changes"}
                </button>
              )}
            </div>
          </div>

          {!isEnabled && (
            <div className="bg-red-50 p-3 sm:p-4 border-b border-red-100">
              <p className="text-red-700 text-xs sm:text-sm font-medium">Your account is disabled. Editing actions are restricted.</p>
            </div>
          )}

          {/* Filters and Controls */}
          <div className="p-3 sm:p-4 border-b border-neutral-200 bg-white">
            {/* Mobile Filter Toggle Button */}
            <div className="flex sm:hidden items-center justify-between gap-2 mb-2.5">
              <button
                type="button"
                onClick={() => setShowMobileFilters(!showMobileFilters)}
                className={`flex-1 py-1.5 px-3 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                  showMobileFilters || activeFiltersCount > 0
                    ? 'bg-[var(--primary-alpha-10)] text-[var(--primary-dark)] border-[var(--primary-color)]'
                    : 'bg-neutral-50 text-neutral-700 border-neutral-200 hover:bg-neutral-100'
                }`}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>
                <span>Filters {activeFiltersCount > 0 ? `(${activeFiltersCount})` : ''}</span>
                <span className="text-[10px] ml-0.5">{showMobileFilters ? '▲' : '▼'}</span>
              </button>
              {activeFiltersCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setFilterCategory("All Category");
                    setFilterStatus("All Products");
                    setFilterStock("All Products");
                    setCurrentPage(1);
                  }}
                  className="text-xs text-red-600 hover:underline px-2 font-medium"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Filters Row: always visible on desktop, toggleable on mobile */}
            <div className={`${showMobileFilters ? 'grid' : 'hidden sm:grid'} grid-cols-1 sm:grid-cols-3 gap-3 mb-3.5`}>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Filter By Category
                </label>
                <select
                  value={filterCategory}
                  onChange={(e) => {
                    setFilterCategory(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full px-3 py-2 bg-neutral-50 border border-neutral-300 rounded-lg text-xs sm:text-sm focus:ring-1 focus:ring-[var(--primary-color)] focus:outline-none cursor-pointer">
                  <option value="All Category">All Category</option>
                  {categories.map((cat) => (
                    <option key={cat._id} value={cat._id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Filter by Status
                </label>
                <select
                  value={filterStatus}
                  onChange={(e) => {
                    setFilterStatus(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full px-3 py-2 bg-neutral-50 border border-neutral-300 rounded-lg text-xs sm:text-sm focus:ring-1 focus:ring-[var(--primary-color)] focus:outline-none cursor-pointer">
                  {STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 mb-1">
                  Filter by Stock
                </label>
                <select
                  value={filterStock}
                  onChange={(e) => {
                    setFilterStock(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full px-3 py-2 bg-neutral-50 border border-neutral-300 rounded-lg text-xs sm:text-sm focus:ring-1 focus:ring-[var(--primary-color)] focus:outline-none cursor-pointer">
                  {STOCK_OPTIONS.map((stock) => (
                    <option key={stock} value={stock}>
                      {stock}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Table Controls (Search, Show, Action Buttons) */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              {/* Search + Show */}
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <input
                    type="text"
                    className="w-full !pl-3.5 !pr-10 py-2 bg-neutral-50 border border-neutral-300 rounded-lg text-xs sm:text-sm focus:ring-1 focus:ring-[var(--primary-color)] focus:outline-none placeholder:text-neutral-400"
                    value={searchTerm}
                    onChange={(e) => {
                      setSearchTerm(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Search name, SKU, barcode..."
                  />
                  <button
                    onClick={() => {
                      openBarcodeScanner(() => setShowScanner(true));
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-500 hover:text-[var(--primary-color)] transition-colors p-1"
                    title="Scan Barcode"
                  >
                    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 7V5a2 2 0 0 1 2-2h2m10 0h2a2 2 0 0 1 2 2v2m0 10v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" strokeLinecap="round" strokeLinejoin="round"/>
                      <path d="M7 12h10" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-xs text-neutral-500 hidden sm:inline">Show</span>
                  <select
                    value={rowsPerPage}
                    onChange={(e) => {
                      setRowsPerPage(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="bg-neutral-50 border border-neutral-300 rounded-lg py-2 px-2 text-xs focus:ring-1 focus:ring-[var(--primary-color)] focus:outline-none cursor-pointer">
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                    <option value={500}>500</option>
                  </select>
                </div>
              </div>

              {/* Action Buttons: Responsive Grid / Row */}
              <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
                <button
                  onClick={() => navigate("/seller/product/add")}
                  disabled={!isEnabled}
                  className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-95 shadow-xs ${isEnabled ? "bg-[var(--primary-color)] hover:bg-[var(--primary-dark)] text-white" : "bg-neutral-200 text-neutral-500 cursor-not-allowed"}`}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="12" y1="5" x2="12" y2="19"></line>
                    <line x1="5" y1="12" x2="19" y2="12"></line>
                  </svg>
                  <span>Add</span>
                </button>
                <button
                  onClick={() => setShowBulkEdit(true)}
                  disabled={!isEnabled}
                  className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-95 shadow-xs ${isEnabled ? "bg-[var(--primary-color)] hover:bg-[var(--primary-dark)] text-white" : "bg-neutral-200 text-neutral-500 cursor-not-allowed"}`}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                  </svg>
                  <span>Bulk Edit</span>
                </button>
                <button
                  onClick={() => setShowBulkImport(true)}
                  disabled={!isEnabled}
                  className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-95 shadow-xs ${
                    isEnabled ? "bg-neutral-800 hover:bg-neutral-900 text-white" : "bg-neutral-200 text-neutral-500 cursor-not-allowed"
                  }`}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
                  <span>Import</span>
                </button>
                <button
                  onClick={handleExport}
                  className="bg-neutral-100 hover:bg-neutral-200 text-neutral-800 border border-neutral-300 px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-95 shadow-xs">
                  <span>Export</span>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="6 9 12 15 18 9"></polyline>
                  </svg>
                </button>
              </div>
            </div>
          </div>

          {/* Products View: Cards on mobile, Table on desktop */}
          {viewMode === 'cards' ? (
            <div className="p-3 sm:p-4 space-y-3 bg-neutral-50/40">
              {loading ? (
                <div className="p-12 text-center text-neutral-400">Loading products...</div>
              ) : error ? (
                <div className="p-12 text-center text-red-600">{error}</div>
              ) : displayedProducts.length === 0 ? (
                <div className="p-12 text-center text-neutral-400">No products found.</div>
              ) : (
                displayedProducts.map((product) => {
                  const num = typeof product.stock === "number" ? product.stock : Number(product.stock) || 0;
                  const low = Number(product.lowStockQuantity) || 5;
                  const isOutOfStock = num <= 0;
                  const isLowStock = num > 0 && num <= low;

                  return (
                    <div
                      key={product.id}
                      className="bg-white rounded-xl border border-neutral-200 p-3.5 shadow-xs hover:shadow-sm transition-all space-y-3"
                    >
                      <div className="flex items-start gap-3">
                        {product.image ? (
                          <img
                            src={product.image}
                            alt={product.name}
                            className="w-16 h-16 object-cover rounded-lg border border-neutral-200 shrink-0 bg-neutral-50"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src =
                                'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="60" height="80"%3E%3Crect width="60" height="80" fill="%23e5e7eb"/%3E%3Ctext x="50%25" y="50%25" text-anchor="middle" dy=".3em" fill="%239ca3af" font-size="10"%3ENo Image%3C/text%3E%3C/svg%3E';
                            }}
                          />
                        ) : (
                          <div className="w-16 h-16 bg-neutral-100 rounded-lg flex items-center justify-center text-xs text-neutral-400 shrink-0">
                            No Img
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-1.5">
                            <h4 className="font-bold text-sm text-neutral-900 leading-snug line-clamp-2">{product.name}</h4>
                            <button
                              onClick={() => handleToggleStatus(product.productId, product.publish)}
                              disabled={!isEnabled}
                              className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold transition-all active:scale-95 ${
                                product.publish
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-neutral-100 text-neutral-600 border border-neutral-200'
                              }`}
                            >
                              {product.publish ? 'Active' : 'Inactive'}
                            </button>
                          </div>
                          <p className="text-xs text-neutral-500 mt-0.5 truncate">
                            {product.category} {product.subCategory ? `› ${product.subCategory}` : ''}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-1.5">
                            <span className="font-black text-sm text-neutral-900 font-mono">₹{product.price}</span>
                            {product.compareAtPrice > product.price && (
                              <span className="text-xs text-neutral-400 line-through font-mono">₹{product.compareAtPrice}</span>
                            )}
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                              isOutOfStock
                                ? 'bg-red-50 text-red-700 border border-red-200'
                                : isLowStock
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            }`}>
                              {isOutOfStock ? 'Out of Stock' : isLowStock ? `Low: ${num}` : `Stock: ${num}`}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Variations Dropdown if present */}
                      {product.allVariations && product.allVariations.length > 0 && (
                        <div className="bg-neutral-50 rounded-lg p-2 border border-neutral-100 text-xs">
                          <VariationDropdown variations={product.allVariations} />
                        </div>
                      )}

                      {/* Bottom row: SKU & Quick action buttons */}
                      <div className="flex items-center justify-between pt-2 border-t border-neutral-100 text-xs">
                        <div className="flex items-center gap-1.5 text-neutral-500 font-mono text-[11px] truncate max-w-[50%]">
                          <span>SKU: {product.sku || '-'}</span>
                          {product.barcode && product.barcode !== '-' && (
                            <span className="text-[10px] bg-neutral-100 px-1.5 py-0.5 rounded text-neutral-600 truncate">
                              {Array.isArray(product.barcode) ? product.barcode[0] : String(product.barcode).split(',')[0]}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={() => handleEdit(product.productId)}
                            disabled={!isEnabled}
                            className="px-2.5 py-1 rounded-lg bg-[var(--primary-color)]/10 text-[var(--primary-dark)] hover:bg-[var(--primary-color)]/20 font-bold text-xs flex items-center gap-1 active:scale-95 transition-all"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
                            Edit
                          </button>
                          <button
                            onClick={() => handlePrintBarcode(product.barcode, product.name, product.price, product.compareAtPrice)}
                            className="p-1.5 text-neutral-600 hover:bg-neutral-100 rounded-lg border border-neutral-200 active:scale-95 transition-all"
                            title="Print Barcode"
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h2m-2 4h2m-2 4h2m4-8h2m-2 4h2m-2 4h2"/></svg>
                          </button>
                          <button
                            onClick={() => handleDelete(product.productId)}
                            disabled={!isEnabled}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg border border-red-100 active:scale-95 transition-all"
                            title="Delete"
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            /* Table View */
            <div className="overflow-x-auto overflow-y-auto max-h-[70vh] sm:max-h-[calc(100vh-320px)] min-h-[350px] horizontal-scrollbar pb-2 relative border border-neutral-200/80 rounded-xl shadow-sm">
              <table className="w-full min-w-max text-left border-separate border-spacing-0">
              <thead className="sticky top-0 z-20 bg-neutral-50 shadow-sm">
                <tr className="bg-neutral-50 text-xs font-bold text-neutral-800">
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">Image</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">1. Category</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">2. Sub Cat</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">3. Sub Sub Cat</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">4. Product Name</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">5. SKU</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">6. Rack</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">7. Desc</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">8. Barcode</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">9. HSN</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">10. Unit</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">11. Size</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">12. Color</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">Variations</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">13. Tax Cat</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">14. GST</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">15. Pur. Price</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">16. MRP</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">17. Sell Price</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">18. Del. Time</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">19. Stock</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">20. Offer Price</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">Wholesale Price</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">21. Low Stock</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">22. Brand</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">23. Val (MRP)</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">24. Val (Pur)</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">Status</th>
                  <th className="p-4 whitespace-nowrap sticky top-0 bg-neutral-50 z-20 shadow-sm border-b border-neutral-200">Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td
                      colSpan={29}
                      className="p-8 text-center text-neutral-400">
                      Loading products...
                    </td>
                  </tr>
                ) : error ? (
                  <tr>
                    <td colSpan={29} className="p-8 text-center text-red-600">
                      {error}
                    </td>
                  </tr>
                ) : displayedProducts.length === 0 ? (
                  <tr>
                    <td
                      colSpan={29}
                      className="p-8 text-center text-neutral-400">
                      No products found.
                    </td>
                  </tr>
                ) : (
                  displayedProducts.map((product) => (
                    <tr
                      key={product.id}
                      className="hover:bg-neutral-50 transition-colors text-sm text-neutral-700 border-b border-neutral-200">
                      <td className="p-4 align-middle">
                        {product.image ? (
                          <img
                            src={product.image}
                            alt={product.name}
                            className="w-10 h-10 object-cover rounded border border-neutral-200"
                            onError={(e) => {
                              (e.target as HTMLImageElement).src =
                                'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="60" height="80"%3E%3Crect width="60" height="80" fill="%23e5e7eb"/%3E%3Ctext x="50%25" y="50%25" text-anchor="middle" dy=".3em" fill="%239ca3af" font-size="10"%3ENo Image%3C/text%3E%3C/svg%3E';
                            }}
                          />
                        ) : (
                          <div className="w-10 h-10 bg-neutral-100 rounded flex items-center justify-center text-xs text-neutral-400">
                            No Img
                          </div>
                        )}
                      </td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.category}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.subCategory}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.subSubCategory}</td>
                      <td className="p-4 align-middle text-sm font-medium text-neutral-800">{product.name}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.sku}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.rackNumber}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600 max-w-xs truncate" title={product.description}>{product.description}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">
                        <div className="flex flex-wrap gap-1">
                          {Array.isArray(product.barcode) ? (
                            product.barcode.map((b: string) => (
                              <span key={b} className="bg-pink-50 text-[var(--primary-dark)] px-2 py-0.5 rounded border border-pink-100/50 text-[10px] font-medium">
                                {b}
                              </span>
                            ))
                          ) : product.barcode && product.barcode !== "-" ? (
                            product.barcode.split(', ').map((b: string) => (
                              <span key={b} className="bg-pink-50 text-[var(--primary-dark)] px-2 py-0.5 rounded border border-pink-100/50 text-[10px] font-medium">
                                {b}
                              </span>
                            ))
                          ) : (
                            <span className="text-gray-400">-</span>
                          )}
                        </div>
                      </td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.hsnCode}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.unit}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.sizeName}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.colorName}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600 min-w-[150px]">
                        {product.allVariations && product.allVariations.length > 0 ? (
                           <VariationDropdown variations={product.allVariations} />
                        ) : (
                           <span className="text-gray-400">-</span>
                        )}
                      </td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.taxCategory}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.gst}</td>
                      <td className="p-4 align-middle text-sm text-neutral-800 text-right">{product.purchasePrice}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600 text-right">{product.compareAtPrice}</td>
                      <td className="p-4 align-middle text-sm font-medium text-neutral-800 text-right">{product.price}</td>
                      <td className="p-4 align-middle text-sm text-right whitespace-nowrap">
                        {(() => {
                          const num = typeof product.stock === "number" ? product.stock : Number(product.stock) || 0;
                          const low = Number(product.lowStockQuantity) || 5;
                          if (num <= 0) {
                            return (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700">
                                Out of Stock (0)
                              </span>
                            );
                          }
                          if (num <= low) {
                            return (
                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                                Low Stock ({num})
                              </span>
                            );
                          }
                          return (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                              In Stock ({num})
                            </span>
                          );
                        })()}
                      </td>
                      <td className="p-4 align-middle text-sm text-[var(--primary-color)] text-right">{product.offerPrice > 0 ? product.offerPrice : "-"}</td>
                      <td className="p-4 align-middle text-sm text-neutral-800 text-right">{product.wholesalePrice > 0 ? product.wholesalePrice : "-"}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600 text-center">{product.lowStockQuantity}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600">{product.brand}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600 text-right">{product.valueMrp.toLocaleString()}</td>
                      <td className="p-4 align-middle text-sm text-neutral-600 text-right">{product.valuePurchase.toLocaleString()}</td>

                      <td className="p-4 align-middle text-center">
                          <button
                            onClick={() => handleToggleStatus(product.productId, product.publish)}
                            disabled={!isEnabled}
                            title="Click to toggle status"
                            className={`px-3 py-1 rounded-full text-xs font-semibold transition-all hover:scale-105 active:scale-95 ${product.publish ? 'bg-[var(--primary-color)]/10 text-[var(--primary-color)] hover:bg-[var(--primary-color)]/20' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'} ${!isEnabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                          >
                             {product.publish ? 'Active' : 'Inactive'}
                          </button>
                      </td>
                      <td className="p-4 align-middle">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => handleEdit(product.productId)}
                            disabled={!isEnabled}
                            className={`p-1 rounded ${isEnabled ? 'text-[var(--primary-color)] hover:bg-[var(--primary-color)]/20' : 'text-neutral-400'}`}
                            title="Edit Details">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                            </svg>
                          </button>
                          <button
                            onClick={() => handleDelete(product.productId)}
                            disabled={!isEnabled}
                            className={`p-1 rounded ${isEnabled ? 'text-red-600 hover:bg-red-50' : 'text-neutral-400'}`}
                            title="Delete">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3 6 5 6 21 6"></polyline>
                              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                              <line x1="10" y1="11" x2="10" y2="17"></line>
                              <line x1="14" y1="11" x2="14" y2="17"></line>
                            </svg>
                          </button>
                          <button
                            onClick={() => handlePrintBarcode(product.barcode, product.name, product.price, product.compareAtPrice)}
                            className="p-1 text-[var(--primary-color)] hover:bg-[var(--primary-color)]/20 rounded"
                            title="Print Barcode">
                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3 7V5a2 2 0 0 1 2-2h2"></path>
                              <path d="M17 3h2a2 2 0 0 1 2 2v2"></path>
                              <path d="M21 17v2a2 2 0 0 1-2 2h-2"></path>
                              <path d="M7 21H5a2 2 0 0 1-2-2v-2"></path>
                              <rect x="7" y="7" width="3" height="10"></rect>
                              <rect x="14" y="7" width="3" height="10"></rect>
                              <line x1="11" y1="7" x2="11" y2="17"></line>
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

          {/* Pagination Footer */}
          <div className="px-4 sm:px-6 py-3 border-t border-neutral-200 flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-0">
            <div className="text-xs sm:text-sm text-neutral-700">
              Showing {startIndex + 1} to{" "}
              {Math.min(endIndex, sortedProducts.length)} of{" "}
              {sortedProducts.length} entries
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                className={`p-2 border border-[var(--primary-color)] rounded ${currentPage === 1
                  ? "text-neutral-400 cursor-not-allowed bg-neutral-50 border-neutral-300"
                  : "text-[var(--primary-color)] hover:bg-[var(--primary-color)]/20"
                  }`}
                aria-label="Previous page">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg">
                  <path
                    d="M15 18L9 12L15 6"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <button className="px-3 py-1.5 border border-[var(--primary-color)] bg-[var(--primary-color)] text-white rounded font-medium text-sm">
                {currentPage}
              </button>
              <button
                onClick={() =>
                  setCurrentPage((prev) => Math.min(totalPages, prev + 1))
                }
                disabled={currentPage === totalPages}
                className={`p-2 border border-[var(--primary-color)] rounded ${currentPage === totalPages
                  ? "text-neutral-400 cursor-not-allowed bg-neutral-50 border-neutral-300"
                  : "text-[var(--primary-color)] hover:bg-[var(--primary-color)]/20"
                  }`}
                aria-label="Next page">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg">
                  <path
                    d="M9 18L15 12L9 6"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>

      {showBulkEdit && (
        <SellerStockBulkEdit
          products={products}
          categories={categories}
          canCreateCategories={canCreateCategories}
          onClose={() => setShowBulkEdit(false)}
          onSave={fetchData}
        />
      )}

      {showBulkImport && (
        <Suspense
          fallback={
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <div className="bg-white rounded-lg px-6 py-4 shadow text-sm text-neutral-600">
                Loading bulk import…
              </div>
            </div>
          }
        >
          <SellerStockBulkImport
            categories={catalogueCategories}
            onClose={() => setShowBulkImport(false)}
            onSuccess={() => {
              fetchData();
            }}
          />
        </Suspense>
      )}

      {showScanner && (
        <QRScannerModal
          onClose={() => setShowScanner(false)}
          onScanSuccess={(decodedText) => {
            setSearchTerm(decodedText);
            setShowScanner(false);
            setCurrentPage(1);
          }}
        />
      )}

      {/* Barcode Selection Modal */}
      {showBarcodeSelectModal && barcodeSelectData && (
          <div className="fixed inset-0 bg-black/60 z-[110] flex items-center justify-center p-4 backdrop-blur-[2px]">
              <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm animate-in fade-in zoom-in duration-200 overflow-hidden">
                  <div className="bg-[var(--primary-color)] px-4 py-3 text-white flex justify-between items-center">
                      <h3 className="font-bold text-lg">Select Barcode to Print</h3>
                      <button onClick={() => setShowBarcodeSelectModal(false)} className="hover:bg-white/20 p-1 rounded-full transition-colors">
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12"></path></svg>
                      </button>
                  </div>
                  <div className="p-4 max-h-[60vh] overflow-y-auto">
                      <p className="text-sm text-gray-600 mb-3 font-medium">This product has multiple barcodes. Please select one to print:</p>
                      <div className="space-y-2">
                          {barcodeSelectData.barcodes.map((b, idx) => (
                              <button
                                  key={idx}
                                  onClick={() => {
                                      setShowBarcodeSelectModal(false);
                                      executePrintBarcode(b, barcodeSelectData.name, barcodeSelectData.sp, barcodeSelectData.mrp);
                                  }}
                                  className="w-full text-left bg-gray-50 hover:bg-[var(--primary-color)]/10 border border-gray-200 hover:border-[var(--primary-color)] p-3 rounded-lg group transition-all"
                              >
                                  <div className="flex justify-between items-center">
                                      <span className="font-mono text-base font-bold text-gray-800 group-hover:text-[var(--primary-color)]">{b}</span>
                                      <svg className="w-5 h-5 text-gray-400 group-hover:text-[var(--primary-color)] opacity-0 group-hover:opacity-100 transition-all" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 9l-5 5-5-5"></path>
                                      </svg>
                                  </div>
                              </button>
                          ))}
                      </div>
                  </div>
                  <div className="p-3 bg-gray-50 text-center border-t border-gray-100">
                      <button
                          onClick={() => setShowBarcodeSelectModal(false)}
                          className="px-6 py-2 border border-gray-300 rounded-lg text-gray-600 font-medium hover:bg-gray-100 transition-colors text-sm"
                      >
                          Cancel
                      </button>
                  </div>
              </div>
          </div>
      )}
    </div>
  );
}
