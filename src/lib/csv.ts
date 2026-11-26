import type { Transaction } from "./finance";

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = FORMULA_PREFIX.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildTransactionsCsv(
  transactions: Transaction[],
  getCategoryName: (categoryId: string) => string,
): string {
  const header = ["Tanggal", "Jenis", "Kategori", "Catatan", "Nominal (IDR)", "Nota"];
  const rows = transactions.map((t) => [
    escapeCsvCell(t.date),
    escapeCsvCell(t.type === "pemasukan" ? "Pemasukan" : "Pengeluaran"),
    escapeCsvCell(getCategoryName(t.categoryId)),
    escapeCsvCell(t.note),
    escapeCsvCell(t.type === "pemasukan" ? t.amount : -t.amount),
    escapeCsvCell(t.receiptPath ? "Ada" : "Tidak"),
  ]);
  // UTF-8 BOM ensures Excel opens Indonesian characters cleanly
  return "\uFEFF" + [header.join(","), ...rows.map((r) => r.join(","))].join("\r\n");
}

export function downloadCsv(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
