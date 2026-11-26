export type TxType = "pemasukan" | "pengeluaran";
export interface Transaction {
  id: string;
  type: TxType;
  amount: number;
  categoryId: string;
  note: string;
  date: string; // YYYY-MM-DD
  receiptPath?: string | null;
  receiptMimeType?: string | null;
  receiptSize?: number | null;
  receiptUploadedAt?: string | null;
}
export interface Category {
  id: string;
  name: string;
  type: TxType;
  isSystem: boolean;
  userId: string | null;
}

export const CATEGORY_NAME_MIN_LENGTH = 1;
export const CATEGORY_NAME_MAX_LENGTH = 60;

/** Normalize a category name (trimmed, lowercase) for case-insensitive duplicate checks. */
export const normalizeCategoryName = (name: string) => name.trim().toLowerCase();

/** Validate and trim a category name according to database rules (1-60 chars after trim). */
export function validateCategoryName(
  rawName: string,
): { valid: true; name: string } | { valid: false; error: string } {
  const name = rawName.trim();
  if (name.length < CATEGORY_NAME_MIN_LENGTH) {
    return { valid: false, error: "Nama kategori wajib diisi." };
  }
  if (name.length > CATEGORY_NAME_MAX_LENGTH) {
    return {
      valid: false,
      error: `Nama kategori maksimal ${CATEGORY_NAME_MAX_LENGTH} karakter.`,
    };
  }
  return { valid: true, name };
}
export interface Goal {
  id: string;
  name: string;
  target: number;
  saved: number;
  deadline?: string | undefined;
  status?: string;
}

export const formatRupiah = (n: number) =>
  new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(n);

export const formatTanggal = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/** Validate that a date string is YYYY-MM-DD and represents a real calendar date. */
export function isValidDateISO(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const parts = dateStr.split("-").map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (y === undefined || m === undefined || d === undefined) return false;
  const date = new Date(`${dateStr}T00:00:00`);
  return (
    !Number.isNaN(date.getTime()) &&
    date.getFullYear() === y &&
    date.getMonth() + 1 === m &&
    date.getDate() === d
  );
}

export type Period = "harian" | "mingguan" | "bulanan";
export function inPeriod(date: string, period: Period, now = new Date()) {
  const d = new Date(date + "T00:00:00");
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === "mingguan") start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  if (period === "bulanan") start.setDate(1);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return d >= start && d < end;
}

export function summarize(txs: Transaction[]) {
  const income = txs.filter((t) => t.type === "pemasukan").reduce((a, t) => a + t.amount, 0);
  const expense = txs.filter((t) => t.type === "pengeluaran").reduce((a, t) => a + t.amount, 0);
  return { income, expense, balance: income - expense };
}

/** Parse "1.250.000" style input into a number. */
export const parseRupiahInput = (v: string) => Number(v.replace(/\D/g, "")) || 0;
export const formatRupiahInput = (v: string) => {
  const n = parseRupiahInput(v);
  return n ? n.toLocaleString("id-ID") : "";
};
