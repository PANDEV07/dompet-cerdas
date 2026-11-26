import { describe, expect, it } from "vitest";
import {
  buildBalanceSheetReport,
  buildCashFlowReport,
  buildLedgerReport,
  buildProfitLossReport,
} from "./reports";
import type { Category, Transaction } from "./finance";

const CATEGORIES: Category[] = [
  { id: "c-gaji", name: "Gaji", type: "pemasukan", isSystem: true, userId: null },
  { id: "c-makan", name: "Makan", type: "pengeluaran", isSystem: true, userId: null },
  { id: "c-cicilan", name: "Cicilan Kredit", type: "pengeluaran", isSystem: true, userId: null },
];

const TXS: Transaction[] = [
  {
    id: "t0",
    type: "pemasukan",
    amount: 2000000,
    categoryId: "c-gaji",
    note: "Gaji Okt",
    date: "2026-10-15",
  },
  {
    id: "t1",
    type: "pemasukan",
    amount: 5000000,
    categoryId: "c-gaji",
    note: "Gaji Nov",
    date: "2026-11-01",
  },
  {
    id: "t2",
    type: "pengeluaran",
    amount: 1200000,
    categoryId: "c-makan",
    note: "Belanja",
    date: "2026-11-05",
  },
  {
    id: "t3",
    type: "pengeluaran",
    amount: 800000,
    categoryId: "c-cicilan",
    note: "Cicilan ke-1",
    date: "2026-11-10",
  },
];

describe("Accounting reports engine (AkuntansiKu-inspired)", () => {
  it("calculates Profit & Loss (Surplus/Defisit) grouped by category within date range", () => {
    const pl = buildProfitLossReport(TXS, CATEGORIES, { from: "2026-11-01", to: "2026-11-30" });
    expect(pl.totalIncome).toBe(5000000);
    expect(pl.totalExpense).toBe(2000000);
    expect(pl.netSurplus).toBe(3000000);
    expect(pl.savingsRatePct).toBe(60);
    expect(pl.expenseRows[0]?.categoryName).toBe("Makan");
    expect(pl.expenseRows[0]?.sharePct).toBe(60);
    expect(pl.expenseRows[1]?.categoryName).toBe("Cicilan Kredit");
  });

  it("calculates Cash Flow separating operating outflow vs credit financing outflow", () => {
    const cf = buildCashFlowReport(
      TXS,
      { amount: 1000000, effectiveDate: "2026-10-01" },
      new Set(["t3"]),
      { from: "2026-11-01", to: "2026-11-30" },
    );
    // Opening cash before Nov 1 = 1,000,000 + 2,000,000 (Oct) = 3,000,000
    expect(cf.openingCash).toBe(3000000);
    expect(cf.operatingInflow).toBe(5000000);
    expect(cf.operatingOutflow).toBe(1200000);
    expect(cf.financingOutflow).toBe(800000);
    expect(cf.netCashChange).toBe(3000000);
    expect(cf.closingCash).toBe(6000000);
  });

  it("calculates Balance Sheet (Net Worth = Cash + Receivables - Credit - Payables)", () => {
    const bs = buildBalanceSheetReport(
      TXS,
      { amount: 1000000, effectiveDate: "2026-10-01" },
      [
        {
          id: "i1",
          status: "PAID",
          due_date: "2026-11-10",
          installment_amount: 800000,
          transaction_id: "t3",
        },
        {
          id: "i2",
          status: "PENDING",
          due_date: "2026-11-20",
          installment_amount: 800000,
          transaction_id: null,
        },
        {
          id: "i3",
          status: "PENDING",
          due_date: "2026-12-20",
          installment_amount: 800000,
          transaction_id: null,
        },
      ],
      "2026-11-26",
      { receivableAsset: 500000, payableLiability: 300000 },
    );
    expect(bs.cashAsset).toBe(6000000);
    expect(bs.receivableAsset).toBe(500000);
    expect(bs.totalAssets).toBe(6500000);
    expect(bs.pendingCreditLiability).toBe(1600000);
    expect(bs.payableLiability).toBe(300000);
    expect(bs.totalLiabilities).toBe(1900000);
    expect(bs.overdueCreditLiability).toBe(800000);
    expect(bs.pendingInstallmentCount).toBe(2);
    expect(bs.netWorth).toBe(4600000);
  });

  it("builds General Ledger with chronological Debit/Credit running balance", () => {
    const ledger = buildLedgerReport(TXS, CATEGORIES, { from: "2026-11-01", to: "2026-11-30" });
    expect(ledger.entries).toHaveLength(3);
    expect(ledger.entries[0]?.runningBalance).toBe(5000000);
    expect(ledger.entries[1]?.runningBalance).toBe(3800000);
    expect(ledger.entries[2]?.runningBalance).toBe(3000000);
    expect(ledger.totalDebit).toBe(5000000);
    expect(ledger.totalCredit).toBe(2000000);
  });
});
