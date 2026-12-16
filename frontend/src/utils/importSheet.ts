import * as XLSX from "xlsx";

/**
 * Reads the product sheet into one object per product row, keyed by column name.
 *
 * Our template has a two-line header: the column names, then a second line that only names the
 * columns under "Unit Pricing Rules" (26 / 27). Reading that second line as the header gave every
 * column a blank name (__EMPTY, __EMPTY_1 ...) and the whole import failed "Missing Name or Price".
 * Here the header line is found by its names, a second header line is merged into it, and the
 * product rows start after it. Sheets with a one-line header (exports, other tools) still work.
 */
export function readProductSheet(sheet: XLSX.WorkSheet): Record<string, unknown>[] {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", blankrows: false });
  if (rows.length === 0) return [];

  const text = (v: unknown) => String(v ?? "").trim();
  const norm = (v: unknown) => text(v).toLowerCase().replace(/^\d+\.\s*/, "");
  const KNOWN = new Set([
    "category", "product name", "name", "sku", "sell price", "selling price", "price", "mrp", "stock",
    "unit pricing rules", "unit price (min qty 2)", "unit price (min qty 4)", "price (min qty 2)",
    "variation id", "brand", "sub cat", "product_name", "product_sku",
  ]);
  const looksLikeHeader = (r: unknown[] | undefined) =>
    !!r && r.filter((v) => KNOWN.has(norm(v))).length >= 2;
  const isSubHeader = (r: unknown[] | undefined) =>
    !!r && r.some((v) => /unit price|min qty|pricing rule/i.test(text(v))) &&
    !r.some((v) => /^\d+(\.\d+)?$/.test(text(v)));

  // The header is the first row (of the first 10) that carries column names; else the first row
  let h = rows.slice(0, 10).findIndex((r) => looksLikeHeader(r as unknown[]));
  if (h < 0) h = 0;
  const header = (rows[h] as unknown[]).map(text);
  let start = h + 1;
  const second = rows[h + 1] as unknown[] | undefined;
  if (isSubHeader(second)) {
    second!.forEach((v, c) => {
      const t = text(v);
      if (!t) return;
      // The sub-header names the column; the merged "Unit Pricing Rules" cell above it doesn't
      if (!header[c] || /unit pricing rules/i.test(header[c])) header[c] = t;
    });
    start = h + 2;
  }

  const used = new Map<string, number>();
  const keys = header.map((name, c) => {
    const base = name || `__EMPTY_${c}`;
    const n = used.get(base) || 0;
    used.set(base, n + 1);
    return n ? `${base}_${n}` : base;
  });

  const out: Record<string, unknown>[] = [];
  for (const r of rows.slice(start) as unknown[][]) {
    if (!r.some((v) => text(v) !== "")) continue;
    if (looksLikeHeader(r) || isSubHeader(r)) continue; // a header line repeated further down
    const obj: Record<string, unknown> = {};
    keys.forEach((k, c) => {
      const v = r[c];
      if (v !== "" && v !== undefined && v !== null) obj[k] = v;
    });
    out.push(obj);
  }
  return out;
}
