import { describe, expect, it } from "vitest";
import { buildDebtWhatsAppReminderUrl, summarizeDebts, type DebtRecord } from "./debts";

const SAMPLE_DEBTS: DebtRecord[] = [
  {
    id: "d1",
    kind: "PIUTANG",
    counterpartyName: "Budi",
    counterpartyPhone: "0812-1111-2222",
    description: "Pesanan kue",
    totalAmount: 500000,
    paidAmount: 200000,
    remainingAmount: 300000,
    dueDate: "2026-11-20",
    status: "CICILAN",
    createdAt: "2026-11-01T00:00:00Z",
    payments: [],
  },
  {
    id: "d2",
    kind: "UTANG",
    counterpartyName: "Supplier Tepung",
    counterpartyPhone: "0813-9999-0000",
    description: "Stok bahan",
    totalAmount: 800000,
    paidAmount: 0,
    remainingAmount: 800000,
    dueDate: "2026-12-05",
    status: "BELUM_LUNAS",
    createdAt: "2026-11-10T00:00:00Z",
    payments: [],
  },
  {
    id: "d3",
    kind: "PIUTANG",
    counterpartyName: "Siti",
    counterpartyPhone: "",
    description: "Lunas",
    totalAmount: 250000,
    paidAmount: 250000,
    remainingAmount: 0,
    dueDate: "2026-11-01",
    status: "LUNAS",
    createdAt: "2026-10-20T00:00:00Z",
    payments: [],
  },
];

describe("Debts & Receivables helpers (BukuWarung-inspired)", () => {
  it("summarizes remaining receivables, payables, and overdue items while excluding LUNAS", () => {
    const summary = summarizeDebts(SAMPLE_DEBTS, "2026-11-26");
    expect(summary).toEqual({
      totalReceivableRemaining: 300000,
      totalPayableRemaining: 800000,
      activeReceivableCount: 1,
      activePayableCount: 1,
      overdueCount: 1,
    });
  });

  it("builds normalized wa.me reminder URL with remaining balance details", () => {
    const url = buildDebtWhatsAppReminderUrl(SAMPLE_DEBTS[0]!, "Toko Rasa");
    expect(url.startsWith("https://wa.me/6281211112222?text=")).toBe(true);
    const decoded = decodeURIComponent(url);
    expect(decoded).toContain("Halo Budi");
    expect(decoded).toContain("Toko Rasa");
    expect(decoded).toContain("300.000");
  });
});
