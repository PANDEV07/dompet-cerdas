// src/lib/gps.ts
/**
 * Financial GPS calculation engine.
 *
 * Pure‑function that receives pre‑filtered data (transactions, credit installments,
 * and saving goals) and returns a projection of future cash‑flow. No I/O, no
 * database access – suitable for unit testing.
 *
 * Revised requirements:
 * 1. `openingBalance` optional. When missing the initial balance is *unknown*.
 *    `initialBalance` is `null` and **all** monthly projections become `null`
 *    (rather than assuming zero).
 * 2. Date handling uses plain calendar strings (`YYYY‑MM‑DD`). No timezone
 *    manipulation; comparison is lexical because the format is ISO‑compatible.
 * 3. Only instalments with `status === "PENDING"` and `due_date >= today`
 *    (including today) are future obligations. Instalments past due are
 *    collected into `lateInstallments` but never affect the projection.
 * 4. `PAID` instalments are ignored.
 * 5. Saving goals are returned unchanged and never affect any balance.
 * 6. `horizonMonths` must be a positive integer; otherwise the function throws.
 */

import { Transaction, Goal, summarize, todayISO } from "./finance";

export interface CreditInstallment {
  id: string;
  simulation_id: string;
  user_id: string;
  amount: number;
  due_date: string; // "YYYY-MM-DD"
  status: string; // "PENDING" | "PAID" | other
}

export interface ProjectionInput {
  transactions: Transaction[];
  installments: CreditInstallment[];
  goals: Goal[];
  /** Optional opening balance (saldo awal).*/
  openingBalance?: number;
  /** Optional opening balance effective date. */
  openingBalanceDate?: string;
  /** Number of future months to project – defaults to 12. */
  horizonMonths?: number;
}


export interface ProjectionResult {
  /** `null` when opening balance is unknown. */
  initialBalance: number | null;
  /** Convenience flag – true when `initialBalance` is known. */
  balanceKnown: boolean;
  /** Human‑readable notes about assumptions made during the calculation. */
  assumptions: string[];
  /** Projected end‑of‑month balance for each month in the horizon.
   * Keys are `YYYY‑MM` strings. Value `null` means projection unavailable
   * because the initial balance is unknown.
   */
  monthlyProjection: Record<string, number | null>;
  /** Saving goals (passed through unchanged). */
  savingGoals: Goal[];
  /** Information about pending instalments that are already past due. */
  lateInstallments: { lateCount: number; lateTotal: number };
}

/** Helper: compare two ISO date strings (YYYY‑MM‑DD) as calendar dates. */
function isOnOrAfter(date: string, reference: string): boolean {
  return date >= reference; // lexical works for ISO dates
}

/** Validate that a date string is in YYYY‑MM‑DD format and represents a real calendar date. */
function isValidDate(dateStr: string): boolean {
  const isoRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoRegex.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(`${dateStr}T00:00:00`);
  return (
    date.getFullYear() === y &&
    date.getMonth() + 1 === m &&
    date.getDate() === d
  );
}

/** Main calculation function. */
export function calculateProjection(input: ProjectionInput): ProjectionResult {
  const {
    transactions,
    installments,
    goals,
    openingBalance,
    openingBalanceDate,
    horizonMonths = 12,
  } = input;

  if (!Number.isInteger(horizonMonths) || horizonMonths <= 0) {
    throw new Error("horizonMonths harus berupa bilangan bulat positif");
  }

  // Validate and apply openingBalanceDate filter if provided
  let filteredTransactions = transactions;
  if (openingBalanceDate !== undefined) {
    if (!isValidDate(openingBalanceDate)) {
      throw new Error(`Invalid openingBalanceDate format or value: ${openingBalanceDate}`);
    }
    filteredTransactions = transactions.filter((t) => isOnOrAfter(t.date, openingBalanceDate));
  }

  const { income, expense } = summarize(filteredTransactions);

  const initialBalanceKnown = typeof openingBalance === "number";
  const initialBalance = initialBalanceKnown ? openingBalance! + income - expense : null;

  const assumptions: string[] = [];
  if (!initialBalanceKnown) {
    assumptions.push("Saldo awal tidak diketahui; proyeksi tidak lengkap.");
  }

  const today = todayISO();

  const pendingFuture: CreditInstallment[] = [];
  const lateInst: CreditInstallment[] = [];
  for (const inst of installments) {
    if (!isValidDate(inst.due_date)) {
      throw new Error(`Invalid due_date format or value: ${inst.due_date}`);
    }
    if (inst.status !== "PENDING") continue;
    if (isOnOrAfter(inst.due_date, today)) {
      pendingFuture.push(inst);
    } else {
      lateInst.push(inst);
    }
  }

  if (lateInst.length > 0) {
    assumptions.push(`${lateInst.length} instalmen PENDING sudah lewat dan tidak dihitung dalam proyeksi.`);
  }

  const monthLiabilities: Record<string, number> = {};
  for (const inst of pendingFuture) {
    const monthKey = inst.due_date.slice(0, 7);
    monthLiabilities[monthKey] = (monthLiabilities[monthKey] ?? 0) + inst.amount;
  }

  const monthlyProjection: Record<string, number | null> = {};
  const startDate = new Date();
  for (let i = 0; i < horizonMonths; i++) {
    const monthDate = new Date(startDate.getFullYear(), startDate.getMonth() + i, 1);
    const key = `${monthDate.getFullYear()}-${(monthDate.getMonth() + 1)
      .toString()
      .padStart(2, "0")}`;
    monthlyProjection[key] = initialBalanceKnown ? 0 : null;
  }

  if (initialBalanceKnown) {
    let running = initialBalance!;
    for (let i = 0; i < horizonMonths; i++) {
      const monthDate = new Date(startDate.getFullYear(), startDate.getMonth() + i, 1);
      const key = `${monthDate.getFullYear()}-${(monthDate.getMonth() + 1)
        .toString()
        .padStart(2, "0")}`;
      const liability = monthLiabilities[key] ?? 0;
      running -= liability;
      monthlyProjection[key] = running;
    }
  }

  return {
    initialBalance,
    balanceKnown: initialBalanceKnown,
    assumptions,
    monthlyProjection,
    savingGoals: goals,
    lateInstallments: {
      lateCount: lateInst.length,
      lateTotal: lateInst.reduce((sum, i) => sum + i.amount, 0),
    },
  };
}
