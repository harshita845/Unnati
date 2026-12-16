/** Share a link with the phone's share sheet, or copy it when sharing isn't available. */
export async function shareLink(opts: { title?: string; text?: string; url?: string }): Promise<'shared' | 'copied' | 'failed'> {
  const url = opts.url || window.location.href;
  try {
    if (navigator.share) {
      await navigator.share({ title: opts.title, text: opts.text, url });
      return 'shared';
    }
  } catch (e: any) {
    if (e?.name === 'AbortError') return 'failed';
  }
  try {
    await navigator.clipboard.writeText(opts.text ? `${opts.text} ${url}` : url);
    return 'copied';
  } catch {
    return 'failed';
  }
}

/** Download rows as a CSV file that opens in Excel. */
export function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]) {
  const esc = (v: any) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
