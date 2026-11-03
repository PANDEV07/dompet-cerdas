import { useSyncExternalStore } from "react";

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
}

interface State {
  transactions: Transaction[];
  categories: Category[];
  goals: Goal[];
}

// Starts empty: real data will come from the user's own backend later.
let state: State = { transactions: [], categories: [], goals: [] };
const listeners = new Set<() => void>();
const set = (fn: (s: State) => State) => {
  state = fn(state);
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function useFinance() {
  return useSyncExternalStore(subscribe, () => state, () => state);
}
const uid = () => Math.random().toString(36).slice(2, 10);

export const actions = {
  addTransaction: (t: Omit<Transaction, "id">) =>
    set((s) => ({ ...s, transactions: [{ ...t, id: uid() }, ...s.transactions] })),
  removeTransaction: (id: string) =>
    set((s) => ({ ...s, transactions: s.transactions.filter((t) => t.id !== id) })),
  addCategory: (c: Omit<Category, "id">) =>
    set((s) => ({ ...s, categories: [...s.categories, { ...c, id: uid() }] })),
  removeCategory: (id: string) =>
    set((s) => ({ ...s, categories: s.categories.filter((c) => c.id !== id) })),
  addGoal: (g: Omit<Goal, "id">) => set((s) => ({ ...s, goals: [...s.goals, { ...g, id: uid() }] })),
  depositGoal: (id: string, amount: number) =>
    set((s) => ({
      ...s,
      goals: s.goals.map((g) => (g.id === id ? { ...g, saved: g.saved + amount } : g)),
    })),
  removeGoal: (id: string) => set((s) => ({ ...s, goals: s.goals.filter((g) => g.id !== id) })),
};

export const formatRupiah = (n: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);

export const formatTanggal = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });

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
