import type { Category, Transaction } from "./finance";

export type DateRange = {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
};

export type CategoryTotalRow = {
  categoryId: string;
  categoryName: string;
  count: number;
  amount: number;
  sharePct: number;
};

export type ProfitLossReport = {
  incomeRows: CategoryTotalRow[];
  expenseRows: CategoryTotalRow[];
  totalIncome: number;
  totalExpense: number;
  netSurplus: number;
  savingsRatePct: number;
};

export type CashFlowReport = {
  openingBalanceKnown: boolean;
  openingCash: number;
  operatingInflow: number;
  operatingOutflow: number;
  financingOutflow: number; // credit installment payments
  netCashChange: number;
  closingCash: number;
};

export type BalanceSheetReport = {
  cashAsset: number;
  cashAssetKnown: boolean;
  receivableAsset: number;
  totalAssets: number;
  pendingCreditLiability: number;
  overdueCreditLiability: number;
  pendingInstallmentCount: number;
  payableLiability: number;
  totalLiabilities: number;
  netWorth: number;
};

export type LedgerEntry = {
  id: string;
  date: string;
  description: string;
  debit: number; // cash inflow / pemasukan
  credit: number; // cash outflow / pengeluaran
  runningBalance: number;
};

export type LedgerReport = {
  entries: LedgerEntry[];
  totalDebit: number;
  totalCredit: number;
  netMovement: number;
};

export type ReportInstallment = {
  id: string;
  status: string;
  due_date: string;
  installment_amount: number;
  transaction_id: string | null;
};

export function filterTransactionsByRange(
  transactions: Transaction[],
  range: DateRange,
): Transaction[] {
  return transactions.filter((t) => {
    if (range.from && t.date < range.from) return false;
    if (range.to && t.date > range.to) return false;
    return true;
  });
}

function getCatName(categories: Category[], categoryId: string): string {
  if (!categoryId) return "Tanpa kategori";
  return categories.find((c) => c.id === categoryId)?.name ?? "Tanpa kategori";
}

/**
 * Laporan Laba Rugi (Surplus / Defisit) ala AkuntansiKu.
 */
export function buildProfitLossReport(
  transactions: Transaction[],
  categories: Category[],
  range: DateRange,
): ProfitLossReport {
  const scoped = filterTransactionsByRange(transactions, range);
  const incMap = new Map<string, { count: number; amount: number }>();
  const expMap = new Map<string, { count: number; amount: number }>();

  let totalIncome = 0;
  let totalExpense = 0;

  for (const t of scoped) {
    const key = t.categoryId || "__uncategorized__";
    if (t.type === "pemasukan") {
      totalIncome += t.amount;
      const cur = incMap.get(key) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += t.amount;
      incMap.set(key, cur);
    } else {
      totalExpense += t.amount;
      const cur = expMap.get(key) ?? { count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += t.amount;
      expMap.set(key, cur);
    }
  }

  const toRows = (map: Map<string, { count: number; amount: number }>, total: number) =>
    [...map.entries()]
      .map(([key, v]) => ({
        categoryId: key === "__uncategorized__" ? "" : key,
        categoryName: getCatName(categories, key === "__uncategorized__" ? "" : key),
        count: v.count,
        amount: v.amount,
        sharePct: total > 0 ? Math.round((v.amount / total) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.amount - a.amount);

  const netSurplus = totalIncome - totalExpense;
  const savingsRatePct = totalIncome > 0 ? Math.round((netSurplus / totalIncome) * 1000) / 10 : 0;

  return {
    incomeRows: toRows(incMap, totalIncome),
    expenseRows: toRows(expMap, totalExpense),
    totalIncome,
    totalExpense,
    netSurplus,
    savingsRatePct,
  };
}

/**
 * Computes actual cash balance up to (and including) an optional cutoff date using
 * the unified opening_balances formula.
 */
export function computeCashAsOf(
  transactions: Transaction[],
  openingBalance: { amount: number; effectiveDate: string } | null | undefined,
  asOfDate?: string,
): number {
  const base = openingBalance?.amount ?? 0;
  const eff = openingBalance?.effectiveDate;
  let delta = 0;
  for (const t of transactions) {
    if (eff && t.date < eff) continue;
    if (asOfDate && t.date > asOfDate) continue;
    delta += t.type === "pemasukan" ? t.amount : -t.amount;
  }
  return base + delta;
}

/**
 * Laporan Arus Kas (Cash Flow Statement) ala AkuntansiKu:
 * Memisahkan pengeluaran operasional vs pembayaran cicilan kredit (pendanaan).
 */
export function buildCashFlowReport(
  transactions: Transaction[],
  openingBalance: { amount: number; effectiveDate: string } | null | undefined,
  linkedCreditTxIds: Set<string>,
  range: DateRange,
): CashFlowReport {
  const openingBalanceKnown = openingBalance !== null && openingBalance !== undefined;
  const eff = openingBalance?.effectiveDate;

  // Cash strictly BEFORE range.from
  let openingCash = openingBalance?.amount ?? 0;
  if (range.from) {
    for (const t of transactions) {
      if (eff && t.date < eff) continue;
      if (t.date < range.from) {
        openingCash += t.type === "pemasukan" ? t.amount : -t.amount;
      }
    }
  }

  let operatingInflow = 0;
  let operatingOutflow = 0;
  let financingOutflow = 0;

  for (const t of filterTransactionsByRange(transactions, range)) {
    if (eff && t.date < eff) continue;
    if (t.type === "pemasukan") {
      operatingInflow += t.amount;
    } else if (linkedCreditTxIds.has(t.id)) {
      financingOutflow += t.amount;
    } else {
      operatingOutflow += t.amount;
    }
  }

  const netCashChange = operatingInflow - operatingOutflow - financingOutflow;
  const closingCash = openingCash + netCashChange;

  return {
    openingBalanceKnown,
    openingCash,
    operatingInflow,
    operatingOutflow,
    financingOutflow,
    netCashChange,
    closingCash,
  };
}

/**
 * Neraca / Laporan Posisi Keuangan (Balance Sheet) ala AkuntansiKu:
 * Aset (Kas Aktual + Piutang Aktif) - Kewajiban (Angsuran Kredit Pending + Utang Aktif) = Kekayaan Bersih.
 */
export function buildBalanceSheetReport(
  transactions: Transaction[],
  openingBalance: { amount: number; effectiveDate: string } | null | undefined,
  installments: ReportInstallment[],
  asOfDate: string,
  debtTotals: { receivableAsset?: number; payableLiability?: number } = {},
): BalanceSheetReport {
  const cashAssetKnown = openingBalance !== null && openingBalance !== undefined;
  const cashAsset = computeCashAsOf(transactions, openingBalance, asOfDate);
  const receivableAsset = debtTotals.receivableAsset ?? 0;
  const totalAssets = cashAsset + receivableAsset;

  let pendingCreditLiability = 0;
  let overdueCreditLiability = 0;
  let pendingInstallmentCount = 0;

  for (const inst of installments) {
    if (inst.status === "PAID" || inst.transaction_id !== null) continue;
    pendingCreditLiability += inst.installment_amount;
    pendingInstallmentCount += 1;
    if (inst.due_date < asOfDate) {
      overdueCreditLiability += inst.installment_amount;
    }
  }

  const payableLiability = debtTotals.payableLiability ?? 0;
  const totalLiabilities = pendingCreditLiability + payableLiability;

  return {
    cashAsset,
    cashAssetKnown,
    receivableAsset,
    totalAssets,
    pendingCreditLiability,
    overdueCreditLiability,
    pendingInstallmentCount,
    payableLiability,
    totalLiabilities,
    netWorth: totalAssets - totalLiabilities,
  };
}

/**
 * Buku Besar / Jurnal (General Ledger) untuk seluruh transaksi atau satu kategori spesifik.
 */
export function buildLedgerReport(
  transactions: Transaction[],
  categories: Category[],
  range: DateRange,
  categoryIdFilter: string = "semua",
): LedgerReport {
  const scoped = filterTransactionsByRange(transactions, range)
    .filter((t) => {
      if (categoryIdFilter === "semua") return true;
      if (categoryIdFilter === "tanpa-kategori") return !t.categoryId;
      return t.categoryId === categoryIdFilter;
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  let running = 0;
  let totalDebit = 0;
  let totalCredit = 0;

  const entries: LedgerEntry[] = scoped.map((t) => {
    const debit = t.type === "pemasukan" ? t.amount : 0;
    const credit = t.type === "pengeluaran" ? t.amount : 0;
    totalDebit += debit;
    totalCredit += credit;
    running += debit - credit;
    return {
      id: t.id,
      date: t.date,
      description: t.note || getCatName(categories, t.categoryId),
      debit,
      credit,
      runningBalance: running,
    };
  });

  return {
    entries,
    totalDebit,
    totalCredit,
    netMovement: totalDebit - totalCredit,
  };
}
