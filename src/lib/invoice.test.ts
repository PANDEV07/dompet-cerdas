import { describe, expect, it } from "vitest";
import { buildWhatsAppInvoiceUrl, calculateInvoiceTotals, normalizeWhatsAppPhone } from "./invoice";

describe("Invoice calculator & WhatsApp share helper", () => {
  it("calculates subtotal, capped discount, tax, and grand total accurately", () => {
    const totals = calculateInvoiceTotals(
      [
        { id: "1", description: "Jasa Desain", qty: 2, unitPrice: 500000 },
        { id: "2", description: "Hosting", qty: 1, unitPrice: 200000 },
      ],
      200000,
      11,
    );
    expect(totals).toEqual({
      subtotal: 1200000,
      discount: 200000,
      taxableBase: 1000000,
      taxAmount: 110000,
      grandTotal: 1110000,
    });
  });

  it("normalizes Indonesian phone numbers and builds safe wa.me link", () => {
    expect(normalizeWhatsAppPhone("0812-3456-7890")).toBe("6281234567890");
    expect(normalizeWhatsAppPhone("+62 812 9999")).toBe("628129999");

    const url = buildWhatsAppInvoiceUrl(
      {
        invoiceNumber: "INV-20261126-101",
        issueDate: "2026-11-26",
        dueDate: "2026-12-03",
        senderName: "Toko Maju",
        senderContact: "081200001111",
        recipientName: "Budi",
        recipientPhone: "081234567890",
        items: [{ id: "1", description: "Produk A", qty: 1, unitPrice: 150000 }],
        discountAmount: 0,
        taxPercent: 0,
        notes: "Transfer BCA",
      },
      { subtotal: 150000, discount: 0, taxableBase: 150000, taxAmount: 0, grandTotal: 150000 },
    );
    expect(url.startsWith("https://wa.me/6281234567890?text=")).toBe(true);
    expect(decodeURIComponent(url)).toContain("INV-20261126-101");
    expect(decodeURIComponent(url)).toContain("Transfer BCA");
  });
});
