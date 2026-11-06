export type TxType = "pemasukan" | "pengeluaran";
export interface Transaction {
  id: string;
  type: TxType;
  amount: number;
  categoryId: string;
  note: string;
  date: string; // YYYY-MM-DD
}
export interface Category {
  id: string;
  name: string;
  type: TxType;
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
