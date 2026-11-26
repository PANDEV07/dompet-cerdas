// src/lib/gps.test.ts
// Updated tests for revised GPS‑1 behavior
import { afterEach, describe, test, expect, vi } from "vitest";
import { calculateProjection, type CreditInstallment, type ProjectionInput } from "./gps";
import * as finance from "./finance";

/** Helper to create a transaction */
function tx(id: string, type: "pemasukan" | "pengeluaran", amount: number, date: string) {
  return { id, type, amount, categoryId: "c1", note: "", date } as const;
}

/** Helper to create an installment */
function inst(id: string, dueDate: string, amount: number, status: string = "PENDING") {
  return {
    id,
    simulation_id: "s1",
    user_id: "u1",
    amount,
    due_date: dueDate,
    status,
  } as CreditInstallment;
}

/** Helper to create a saving goal */
function goal(id: string, target: number, saved: number) {
  return { id, name: "Goal", target, saved } as const;
}

/* ---------------------------------------------------------------------------
   Original tests (Tahap 1) – must stay unchanged
   --------------------------------------------------------------------------- */

describe("calculateProjection", () => {
  test("opening balance present with no obligations", () => {
    const input: ProjectionInput = {
      transactions: [
        tx("t1", "pemasukan", 1000, "2023-01-01"),
        tx("t2", "pengeluaran", 400, "2023-01-02"),
      ],
      installments: [],
      goals: [],
      openingBalance: 5000,
    };
    const res = calculateProjection(input);
    const expectedBalance = 5000 + 1000 - 400;
    expect(res.initialBalance).toBe(expectedBalance);
    expect(res.balanceKnown).toBe(true);
    const monthKey = finance.todayISO().slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(expectedBalance);
    expect(res.assumptions).toHaveLength(0);
  });

  test("opening balance present with installment due today", () => {
    const today = finance.todayISO();
    const input: ProjectionInput = {
      transactions: [],
      installments: [inst("i1", today, 200)],
      goals: [],
      openingBalance: 3000,
    };
    const res = calculateProjection(input);
    const monthKey = today.slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(3000 - 200);
    expect(res.assumptions).toHaveLength(0);
    expect(res.lateInstallments.lateCount).toBe(0);
  });

  test("no opening balance results in null projections", () => {
    const input: ProjectionInput = { transactions: [], installments: [], goals: [] };
    const res = calculateProjection(input);
    expect(res.initialBalance).toBeNull();
    expect(res.balanceKnown).toBe(false);
    expect(res.assumptions).toContain(
      "Saldo awal tidak diketahui; proyeksi tidak lengkap."
    );
    const monthKey = finance.todayISO().slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBeNull();
  });
});

/* ---------------------------------------------------------------------------
   Regression tests (Tahap 2) – single consolidated block
   --------------------------------------------------------------------------- */

describe("calculateProjection regression tests", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // Helper to freeze system clock and finance.todayISO consistently
  function freezeDate(isoDate: string) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${isoDate}T12:00:00Z`));
    vi.spyOn(finance, "todayISO").mockReturnValue(isoDate);
  }

  // Helper to create a date string offset by days from today
  function offsetDate(days: number) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  test("openingBalanceDate filters transactions before date", () => {
    const input: ProjectionInput = {
      transactions: [tx("t1", "pemasukan", 500, "2023-01-10")],
      installments: [],
      goals: [],
      openingBalance: 1000,
      openingBalanceDate: "2023-02-01",
    };
    const res = calculateProjection(input);
    expect(res.initialBalance).toBe(1000);
    const monthKey = finance.todayISO().slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(1000);
  });

  test("openingBalanceDate includes transaction on the date", () => {
    const input: ProjectionInput = {
      transactions: [tx("t1", "pemasukan", 500, "2023-02-01")],
      installments: [],
      goals: [],
      openingBalance: 1000,
      openingBalanceDate: "2023-02-01",
    };
    const res = calculateProjection(input);
    expect(res.initialBalance).toBe(1500);
    const monthKey = finance.todayISO().slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(1500);
  });

  test("openingBalanceDate includes transaction after the date", () => {
    const input: ProjectionInput = {
      transactions: [tx("t1", "pemasukan", 500, "2023-03-05")],
      installments: [],
      goals: [],
      openingBalance: 1000,
      openingBalanceDate: "2023-02-01",
    };
    const res = calculateProjection(input);
    expect(res.initialBalance).toBe(1500);
    const monthKey = finance.todayISO().slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(1500);
  });

  test("opening balance zero is treated as known balance", () => {
    const input: ProjectionInput = {
      transactions: [
        tx("t1", "pemasukan", 200, "2023-01-01"),
        tx("t2", "pengeluaran", 50, "2023-01-02"),
      ],
      installments: [],
      goals: [],
      openingBalance: 0,
    };
    const res = calculateProjection(input);
    expect(res.balanceKnown).toBe(true);
    expect(res.initialBalance).toBe(150);
  });

  test("multiple income and expense transactions sum correctly", () => {
    const input: ProjectionInput = {
      transactions: [
        tx("t1", "pemasukan", 1000, "2023-01-01"),
        tx("t2", "pemasukan", 500, "2023-01-05"),
        tx("t3", "pengeluaran", 300, "2023-01-07"),
        tx("t4", "pengeluaran", 200, "2023-01-09"),
      ],
      installments: [],
      goals: [],
      openingBalance: 0,
    };
    const res = calculateProjection(input);
    expect(res.initialBalance).toBe(1000 + 500 - 300 - 200);
  });

  test("transactions combined with installments affect projection", () => {
    freezeDate("2023-01-15");
    const today = finance.todayISO();
    const input: ProjectionInput = {
      transactions: [tx("t1", "pemasukan", 1000, "2023-01-01")],
      installments: [inst("i1", today, 200), inst("i2", offsetDate(30), 300)],
      goals: [],
      openingBalance: 500,
    };
    const res = calculateProjection(input);
    const monthKey = today.slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(500 + 1000 - 200);
  });

  test("late pending installment counted, paid installment ignored", () => {
    freezeDate("2023-01-15");
    const past = offsetDate(-5);
    const input: ProjectionInput = {
      transactions: [],
      installments: [inst("i1", past, 400, "PENDING"), inst("i2", past, 150, "PAID")],
      goals: [],
      openingBalance: 2000,
    };
    const res = calculateProjection(input);
    expect(res.lateInstallments.lateCount).toBe(1);
    expect(res.lateInstallments.lateTotal).toBe(400);
    const monthKey = past.slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(2000);
  });


  test("CANCELLED installment does not affect projection", () => {
    const today = finance.todayISO();
    const input: ProjectionInput = {
      transactions: [],
      installments: [inst("i1", today, 300, "CANCELLED")],
      goals: [],
      openingBalance: 1000,
    };
    const res = calculateProjection(input);
    const monthKey = today.slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(1000);
    expect(res.lateInstallments.lateCount).toBe(0);
  });

  test("saving goals are returned together with opening balance", () => {
    const g1 = goal("g1", 5000, 1500);
    const input: ProjectionInput = {
      transactions: [],
      installments: [],
      goals: [g1],
      openingBalance: 2000,
    };
    const res = calculateProjection(input);
    expect(res.savingGoals).toEqual([g1]);
    const monthKey = finance.todayISO().slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBe(2000);
  });

  test("horizonMonths set to 24 does not throw", () => {
    const input: ProjectionInput = {
      transactions: [],
      installments: [],
      goals: [],
      openingBalance: 1000,
      horizonMonths: 24,
    };
    expect(() => calculateProjection(input)).not.toThrow();
    const res = calculateProjection(input);
    const months = Object.keys(res.monthlyProjection);
    expect(months.length).toBeGreaterThanOrEqual(24);
  });

  test("PAID installment past due is not counted as late", () => {
    freezeDate("2023-01-05");
    const past = offsetDate(-10);
    const input: ProjectionInput = {
      transactions: [],
      installments: [inst("i1", past, 500, "PAID")],
      goals: [],
      openingBalance: 3000,
    };
    const res = calculateProjection(input);
    expect(res.lateInstallments.lateCount).toBe(0);
    const monthKey = past.slice(0, 7);
    expect(res.monthlyProjection[monthKey]).toBeUndefined();
    expect(res.monthlyProjection["2023-01"]).toBe(3000);
  });

  test("invalid openingBalanceDate throws error", () => {
    const input: ProjectionInput = {
      transactions: [],
      installments: [],
      goals: [],
      openingBalance: 1000,
      openingBalanceDate: "invalid-date",
    };
    expect(() => calculateProjection(input)).toThrow();
  });

  test("stress test: mixed data with horizon 18 months", () => {
    freezeDate("2023-01-01");
    const input: ProjectionInput = {
      transactions: [
        tx("t1", "pemasukan", 2000, "2023-01-05"),
        tx("t2", "pengeluaran", 800, "2023-02-10"),
      ],
      installments: [
        inst("i1", "2023-01-15", 300), // pending future
        inst("i2", "2023-03-01", 400, "PENDING"), // pending future
        inst("i3", "2022-12-20", 150, "PAID"), // ignored
        inst("i4", "2023-02-20", 250, "CANCELLED"), // ignored
      ],
      goals: [goal("g1", 5000, 1200)],
      openingBalance: 5000,
      openingBalanceDate: "2023-01-01",
      horizonMonths: 18,
    };
    const res = calculateProjection(input);
    // Expected balances per month based on current algorithm
    // initialBalance = 5000 + 2000 - 800 = 6200
    // Jan 2023: -300 liability => 5900
    // Feb 2023: no liability => 5900
    // Mar 2023: -400 liability => 5500
    expect(res.monthlyProjection["2023-01"]).toBe(5900);
    expect(res.monthlyProjection["2023-02"]).toBe(5900);
    expect(res.monthlyProjection["2023-03"]).toBe(5500);
    expect(res.lateInstallments.lateCount).toBe(0);
    expect(res.savingGoals).toEqual([goal("g1", 5000, 1200)]);
  });
});
