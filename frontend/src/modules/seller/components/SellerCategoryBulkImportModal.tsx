import React, { useState, useRef } from 'react';
import * as XLSX from 'xlsx';
import { bulkImportSellerOwnCategories } from '../../../services/api/seller/sellerPurchaseService';
import { useToast } from '../../../context/ToastContext';

interface ParsedCategoryRow {
  name: string;
  description: string;
  status: 'Active' | 'Inactive';
  image: string;
  order: number;
  isValid: boolean;
  validationError?: string;
}

interface SellerCategoryBulkImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (newCategories: any[]) => void;
  existingCategoryNames?: string[];
}

export default function SellerCategoryBulkImportModal({
  isOpen,
  onClose,
  onSuccess,
  existingCategoryNames = [],
}: SellerCategoryBulkImportModalProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [parsedRows, setParsedRows] = useState<ParsedCategoryRow[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  if (!isOpen) return null;

  const handleDownloadTemplate = () => {
    try {
      const sampleRows = [
        {
          "Category Name": "Grocery & Gourmet Foods",
          "Description": "Rice, lentils, flours, oils, and cooking essentials",
          "Status": "Active",
          "Image URL": "",
          "Order": 1,
        },
        {
          "Category Name": "Snacks & Munchies",
          "Description": "Chips, biscuits, namkeen, and evening munchies",
          "Status": "Active",
          "Image URL": "",
          "Order": 2,
        },
        {
          "Category Name": "Beverages & Cold Drinks",
          "Description": "Soft drinks, juices, energy drinks, tea and coffee",
          "Status": "Active",
          "Image URL": "",
          "Order": 3,
        },
        {
          "Category Name": "Household & Cleaning",
          "Description": "Detergents, surface cleaners, dishwash and wipes",
          "Status": "Active",
          "Image URL": "",
          "Order": 4,
        },
        {
          "Category Name": "Personal Care & Hygiene",
          "Description": "Soaps, shampoos, toothpaste, and skin care",
          "Status": "Active",
          "Image URL": "",
          "Order": 5,
        },
      ];

      const instructions = [
        { "Field Name": "Category Name", "Required": "Yes", "Description": "The name of the category (must be unique)" },
        { "Field Name": "Description", "Required": "No", "Description": "Brief summary of merchandise in this category" },
        { "Field Name": "Status", "Required": "No", "Description": "Active or Inactive (defaults to Active if empty)" },
        { "Field Name": "Image URL", "Required": "No", "Description": "Public image link (optional)" },
        { "Field Name": "Order", "Required": "No", "Description": "Display order number (e.g. 1, 2, 3)" },
      ];

      const wb = XLSX.utils.book_new();
      const wsData = XLSX.utils.json_to_sheet(sampleRows);
      const wsInfo = XLSX.utils.json_to_sheet(instructions);

      // Auto-size columns
      wsData['!cols'] = [
        { wch: 28 },
        { wch: 50 },
        { wch: 12 },
        { wch: 25 },
        { wch: 10 },
      ];
      wsInfo['!cols'] = [
        { wch: 20 },
        { wch: 12 },
        { wch: 60 },
      ];

      XLSX.utils.book_append_sheet(wb, wsData, "Categories");
      XLSX.utils.book_append_sheet(wb, wsInfo, "Instructions");

      XLSX.writeFile(wb, `Category_Import_Template_${new Date().toISOString().split('T')[0]}.xlsx`);
      showToast('Sample Excel template downloaded', 'success');
    } catch (err: any) {
      showToast('Failed to download template: ' + (err.message || 'Error'), 'error');
    }
  };

  const processFile = (selectedFile: File) => {
    const validExtensions = ['.xlsx', '.xls', '.csv'];
    const hasValidExt = validExtensions.some(ext => selectedFile.name.toLowerCase().endsWith(ext));

    if (!hasValidExt) {
      showToast('Please upload a valid Excel (.xlsx, .xls) or CSV file', 'error');
      return;
    }

    setFile(selectedFile);
    setIsParsing(true);

    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = e.target?.result;
        const workbook = XLSX.read(data, { type: 'binary' });

        // First sheet
        const sheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[sheetName];
        const rawJson: any[] = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

        if (!rawJson || rawJson.length === 0) {
          showToast('The uploaded sheet is empty', 'error');
          setParsedRows([]);
          setIsParsing(false);
          return;
        }

        const existingSet = new Set(existingCategoryNames.map(n => n.toLowerCase().trim()));
        const seenInFile = new Set<string>();

        const rows: ParsedCategoryRow[] = rawJson.map((row, index) => {
          // Normalize column names
          const name = String(
            row['Category Name'] ||
            row['category_name'] ||
            row['Category'] ||
            row['category'] ||
            row['Name'] ||
            row['name'] ||
            ''
          ).trim();

          const description = String(
            row['Description'] ||
            row['description'] ||
            row['Desc'] ||
            row['desc'] ||
            ''
          ).trim();

          const rawStatus = String(
            row['Status'] ||
            row['status'] ||
            'Active'
          ).trim().toLowerCase();
          const status: 'Active' | 'Inactive' = rawStatus === 'inactive' ? 'Inactive' : 'Active';

          const image = String(
            row['Image URL'] ||
            row['image_url'] ||
            row['Image'] ||
            row['image'] ||
            ''
          ).trim();

          const rawOrder = row['Order'] || row['order'] || row['Priority'] || (index + 1);
          const order = Number(rawOrder) || 0;

          let isValid = true;
          let validationError = '';

          if (!name) {
            isValid = false;
            validationError = 'Missing category name';
          } else if (seenInFile.has(name.toLowerCase())) {
            isValid = false;
            validationError = 'Duplicate in this file';
          } else if (existingSet.has(name.toLowerCase())) {
            validationError = 'Already exists in your catalog (will be skipped)';
          } else {
            seenInFile.add(name.toLowerCase());
          }

          return {
            name,
            description,
            status,
            image,
            order,
            isValid,
            validationError,
          };
        });

        setParsedRows(rows);
      } catch (err: any) {
        showToast('Failed to parse file: ' + (err.message || 'Invalid format'), 'error');
        setParsedRows([]);
      } finally {
        setIsParsing(false);
      }
    };

    reader.onerror = () => {
      showToast('Error reading file', 'error');
      setIsParsing(false);
    };

    reader.readAsBinaryString(selectedFile);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      processFile(e.target.files[0]);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const handleClear = () => {
    setFile(null);
    setParsedRows([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const validRows = parsedRows.filter(r => r.isValid && !r.validationError?.includes('Already exists'));
  const skippedCount = parsedRows.filter(r => r.validationError?.includes('Already exists') || !r.isValid).length;

  const handleSubmitImport = async () => {
    if (validRows.length === 0) {
      showToast('No new valid categories to import', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = validRows.map(r => ({
        name: r.name,
        description: r.description,
        status: r.status,
        image: r.image,
        order: r.order,
      }));

      const res = await bulkImportSellerOwnCategories(payload);
      if (res.success && res.data) {
        const createdCount = res.data.createdCount || 0;
        const skipped = res.data.skippedCount || 0;
        showToast(
          `Successfully imported ${createdCount} categories!${skipped > 0 ? ` (${skipped} skipped)` : ''}`,
          'success'
        );

        if (Array.isArray(res.data.created) && res.data.created.length > 0) {
          onSuccess(res.data.created);
        }

        window.dispatchEvent(new CustomEvent('unnati_categories_updated'));
        handleClear();
        onClose();
      } else {
        showToast(res.message || 'Failed to import categories', 'error');
      }
    } catch (err: any) {
      showToast(err?.response?.data?.message || err.message || 'Bulk import failed', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col border border-neutral-200 overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-neutral-100 flex items-center justify-between bg-neutral-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                <polyline points="14 2 14 8 20 8"></polyline>
                <line x1="16" y1="13" x2="8" y2="13"></line>
                <line x1="16" y1="17" x2="8" y2="17"></line>
                <polyline points="10 9 9 9 8 9"></polyline>
              </svg>
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-neutral-900 leading-tight">
                Bulk Category Import
              </h2>
              <p className="text-xs text-neutral-500">
                Upload categories in Excel (.xlsx, .xls) or CSV format
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100 transition-colors"
            aria-label="Close"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>

        {/* Body (Scrollable) */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 sm:space-y-5">
          {/* Step 1: Download Sample Template Card */}
          <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-lg bg-emerald-600 text-white shrink-0 mt-0.5">
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="7 10 12 15 17 10"></polyline>
                  <line x1="12" y1="15" x2="12" y2="3"></line>
                </svg>
              </div>
              <div>
                <h3 className="text-sm font-bold text-emerald-900">Step 1: Download Excel Template</h3>
                <p className="text-xs text-emerald-700 mt-0.5">
                  Use our standardized template pre-configured with headers and sample data.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="w-full sm:w-auto px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-xs shrink-0"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="7 10 12 15 17 10"></polyline>
                <line x1="12" y1="15" x2="12" y2="3"></line>
              </svg>
              <span>Download Template (.xlsx)</span>
            </button>
          </div>

          {/* Step 2: Upload File Card */}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-neutral-600 mb-1.5">
              Step 2: Upload Completed File
            </label>

            <div
              onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
              onDragLeave={() => setIsDragOver(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-5 sm:p-6 text-center cursor-pointer transition-all flex flex-col items-center justify-center gap-2 ${
                isDragOver
                  ? 'border-emerald-500 bg-emerald-50/50'
                  : 'border-neutral-300 hover:border-emerald-400 bg-neutral-50/50 hover:bg-neutral-50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx, .xls, .csv"
                onChange={handleFileChange}
                className="hidden"
              />

              <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="17 8 12 3 7 8"></polyline>
                  <line x1="12" y1="3" x2="12" y2="15"></line>
                </svg>
              </div>

              <div>
                <p className="text-sm font-semibold text-neutral-800">
                  {file ? file.name : 'Click to select or drag & drop file'}
                </p>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Supports Excel (.xlsx, .xls) and CSV files
                </p>
              </div>

              {file && (
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-xs text-neutral-500">
                    ({(file.size / 1024).toFixed(1)} KB)
                  </span>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleClear(); }}
                    className="text-xs text-red-600 hover:underline font-semibold"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Step 3: Parsing / Preview */}
          {isParsing && (
            <div className="py-6 text-center">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-emerald-600 mx-auto"></div>
              <p className="text-xs text-neutral-500 mt-2 font-medium">Reading spreadsheet rows...</p>
            </div>
          )}

          {!isParsing && parsedRows.length > 0 && (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold uppercase tracking-wider text-neutral-600">
                  Step 3: Preview ({parsedRows.length} Rows Detected)
                </label>
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="px-2 py-0.5 rounded-full font-bold bg-emerald-100 text-emerald-800">
                    {validRows.length} Ready to Import
                  </span>
                  {skippedCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full font-medium bg-amber-100 text-amber-800">
                      {skippedCount} Skipped / Invalid
                    </span>
                  )}
                </div>
              </div>

              {/* Preview Table */}
              <div className="border border-neutral-200 rounded-xl overflow-hidden max-h-56 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-neutral-100 sticky top-0 text-neutral-600 font-bold uppercase text-[10px]">
                    <tr>
                      <th className="py-2 px-3 border-b border-neutral-200">#</th>
                      <th className="py-2 px-3 border-b border-neutral-200">Category Name</th>
                      <th className="py-2 px-3 border-b border-neutral-200">Description</th>
                      <th className="py-2 px-3 border-b border-neutral-200">Status</th>
                      <th className="py-2 px-3 border-b border-neutral-200">Order</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100">
                    {parsedRows.map((r, i) => (
                      <tr
                        key={i}
                        className={
                          !r.isValid
                            ? 'bg-red-50/60'
                            : r.validationError
                            ? 'bg-amber-50/50'
                            : 'hover:bg-neutral-50'
                        }
                      >
                        <td className="py-2 px-3 text-neutral-400 font-mono text-[11px]">{i + 1}</td>
                        <td className="py-2 px-3 font-semibold text-neutral-900">
                          {r.name || <span className="text-red-500 italic">Empty</span>}
                          {r.validationError && (
                            <span className="block text-[10px] text-amber-700 font-normal">
                              {r.validationError}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-neutral-600 max-w-xs truncate">
                          {r.description || '—'}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              r.status === 'Active'
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-neutral-100 text-neutral-600'
                            }`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-neutral-500">{r.order}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 sm:px-6 py-3 sm:py-4 border-t border-neutral-200 bg-neutral-50 flex flex-col sm:flex-row items-center justify-end gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-full sm:w-auto px-4 py-2 border border-neutral-300 rounded-xl text-xs sm:text-sm font-semibold text-neutral-700 hover:bg-neutral-100 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmitImport}
            disabled={isSubmitting || validRows.length === 0}
            className={`w-full sm:w-auto px-5 py-2 rounded-xl text-xs sm:text-sm font-bold text-white transition-all flex items-center justify-center gap-2 shadow-sm ${
              isSubmitting || validRows.length === 0
                ? 'bg-neutral-300 text-neutral-500 cursor-not-allowed'
                : 'bg-emerald-600 hover:bg-emerald-700 active:scale-95'
            }`}
          >
            {isSubmitting ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>
                <span>Importing Categories...</span>
              </>
            ) : (
              <>
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="17 8 12 3 7 8"></polyline>
                  <line x1="12" y1="3" x2="12" y2="15"></line>
                </svg>
                <span>Import {validRows.length} Categories</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

