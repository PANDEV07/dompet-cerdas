// src/lib/db.test.tsx
// Unit tests for database hooks and transaction CRUD behaviors.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, renderHook, act, fireEvent, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  useOpeningBalance,
  useAddTransaction,
  useUpdateTransaction,
  useDeleteTransaction,
  useCategories,
  useAddCategory,
  useUpdateCategory,
  useDeleteCategory,
  usePayCreditInstallment,
} from "./db";
import React from "react";

const mockNavigate = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (opts: unknown) => opts,
  Link: ({
    children,
    to,
    activeProps: _activeProps,
    ...props
  }: {
    children?: React.ReactNode;
    to?: string;
    activeProps?: unknown;
    [k: string]: unknown;
  }) => React.createElement("a", { href: to, ...props }, children),
  useNavigate: () => mockNavigate,
}));

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

// Helper to wait for a condition without waitFor utility
const awaitUntil = async (condition: () => boolean) => {
  await act(async () => {
    while (!condition()) {
      await new Promise((r) => setTimeout(r, 10));
    }
  });
};
vi.mock("@/integrations/supabase/client", () => {
  const mockObj: any = {};
  mockObj.select = vi.fn(() => mockObj);
  mockObj.eq = vi.fn(() => mockObj);
  mockObj.single = vi.fn();
  mockObj.upsert = vi.fn();
  mockObj.order = vi.fn(() => mockObj);
  const mockFrom = vi.fn(() => mockObj);
  const mockSupabase = {
    from: mockFrom,
    rpc: vi.fn(),
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "test-user" } }, error: null }),
    },
  };
  return { supabase: mockSupabase };
});

// Import after mocking – Vitest will replace the module with the mock above
import { supabase } from "@/integrations/supabase/client";
import { Transaksi } from "@/routes/_authenticated/transaksi";

function createTestWrapper(queryClient?: QueryClient) {
  const qc =
    queryClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 0 } },
    });
  return {
    queryClient: qc,
    Wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    ),
  };
}

function Wrapper({ children }: { children: React.ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  (supabase.auth.getUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: { user: { id: "test-user" } },
    error: null,
  });
});

describe("useOpeningBalance", () => {
  it("returns null when no opening balance row (PGRST116)", async () => {
    (supabase as any).from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116" } }),
    });
    const { result } = renderHook(() => useOpeningBalance(), { wrapper: Wrapper });
    await awaitUntil(() => result.current.openingBalance !== undefined);
    expect(result.current.openingBalance).toBeNull();
    expect(result.current.error).toBeUndefined();
  });

  it("returns opening balance when row exists", async () => {
    (supabase as any).from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi
        .fn()
        .mockResolvedValue({ data: { amount: "1500", effective_date: "2023-02-01" }, error: null }),
    });
    const { result } = renderHook(() => useOpeningBalance(), { wrapper: Wrapper });
    await awaitUntil(() => result.current.openingBalance !== undefined);
    expect(result.current.openingBalance).toEqual({ amount: 1500, effectiveDate: "2023-02-01" });
  });

  it("handles zero opening balance correctly", async () => {
    (supabase as any).from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi
        .fn()
        .mockResolvedValue({ data: { amount: "0", effective_date: "2023-03-01" }, error: null }),
    });
    const { result } = renderHook(() => useOpeningBalance(), { wrapper: Wrapper });
    await awaitUntil(() => result.current.openingBalance !== undefined);
    expect(result.current.openingBalance).toEqual({ amount: 0, effectiveDate: "2023-03-01" });
  });

  it("upserts successfully via upsert_opening_balance RPC and invalidates query", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "opening_balances") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116" } }),
        } as any;
      }
      return {} as any;
    });
    (supabase as any).rpc.mockResolvedValue({ data: null, error: null });
    const { result } = renderHook(() => useOpeningBalance(), { wrapper: Wrapper });
    await awaitUntil(() => result.current.openingBalance !== undefined);
    await act(async () => {
      await result.current.setOpeningBalance({ amount: 2000, effectiveDate: "2023-04-01" });
    });
    expect(result.current.saveError).toBeUndefined();
    expect(supabase.rpc).toHaveBeenCalledWith("upsert_opening_balance", {
      p_amount: 2000,
      p_effective_date: "2023-04-01",
    });
  });

  it("propagates upsert_opening_balance RPC error", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "opening_balances") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST116" } }),
        } as any;
      }
      return {} as any;
    });
    (supabase as any).rpc.mockResolvedValue({ data: null, error: new Error("Upsert failed") });
    const { result } = renderHook(() => useOpeningBalance(), { wrapper: Wrapper });
    await awaitUntil(() => result.current.openingBalance !== undefined);
    await act(async () => {
      await expect(
        result.current.setOpeningBalance({ amount: 500, effectiveDate: "2023-05-01" }),
      ).rejects.toThrow("Upsert failed");
    });
    await awaitUntil(() => result.current.saveError !== undefined);
    expect(result.current.saveError).toBeInstanceOf(Error);
    expect((result.current.saveError as Error).message).toBe("Upsert failed");
  });

  it("shows clear error when table is missing", async () => {
    (supabase as any).from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: null,
        error: { message: "PGRST116: Table opening_balances does not exist", code: "PGRST116" },
      }),
    });
    const { result } = renderHook(() => useOpeningBalance(), { wrapper: Wrapper });
    await awaitUntil(() => result.current.error !== undefined);
    expect(result.current.error).toBeDefined();
    expect((result.current.error as any).message).toContain(
      "Table opening_balances does not exist",
    );
  });
});

describe("Transaction CRUD hooks", () => {
  it("useUpdateTransaction calls update_transaction RPC and invalidates transactions cache", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: "cat-out", type: "PENGELUARAN" },
            error: null,
          }),
        };
      }
      if (table === "credit_installments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      return {};
    });
    (supabase as any).rpc.mockResolvedValue({ data: "tx-1", error: null });

    const { queryClient, Wrapper: TestWrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useUpdateTransaction(), { wrapper: TestWrapper });

    await act(async () => {
      await result.current.mutateAsync({
        id: "tx-1",
        type: "pengeluaran",
        amount: 75000,
        categoryId: "cat-out",
        note: "  Belanja harian  ",
        date: "2026-05-10",
      });
    });

    expect(supabase.rpc).toHaveBeenCalledWith("update_transaction", {
      p_transaction_id: "tx-1",
      p_type: "PENGELUARAN",
      p_amount: 75000,
      p_transaction_date: "2026-05-10",
      p_category_id: "cat-out",
      p_description: "Belanja harian",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["transactions"] });
  });

  it("useUpdateTransaction propagates RPC errors and does not invalidate cache", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "credit_installments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      return {};
    });
    (supabase as any).rpc.mockResolvedValue({ data: null, error: new Error("Update gagal") });

    const { queryClient, Wrapper: TestWrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useUpdateTransaction(), { wrapper: TestWrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          id: "tx-1",
          type: "pemasukan",
          amount: 100000,
          categoryId: "",
          note: "Gaji",
          date: "2026-05-10",
        }),
      ).rejects.toThrow("Update gagal");
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it("validates amount > 0 and valid ISO date on add and update", async () => {
    const { Wrapper: TestWrapper } = createTestWrapper();
    const addHook = renderHook(() => useAddTransaction(), { wrapper: TestWrapper });
    const updateHook = renderHook(() => useUpdateTransaction(), { wrapper: TestWrapper });

    await act(async () => {
      await expect(
        addHook.result.current.mutateAsync({
          type: "pengeluaran",
          amount: 0,
          categoryId: "",
          note: "",
          date: "2026-05-10",
        }),
      ).rejects.toThrow("Nominal transaksi harus lebih dari 0.");
    });

    await act(async () => {
      await expect(
        addHook.result.current.mutateAsync({
          type: "pengeluaran",
          amount: 50000,
          categoryId: "",
          note: "",
          date: "2026-02-30",
        }),
      ).rejects.toThrow("Tanggal transaksi tidak valid.");
    });

    await act(async () => {
      await expect(
        updateHook.result.current.mutateAsync({
          id: "tx-1",
          type: "pemasukan",
          amount: -100,
          categoryId: "",
          note: "",
          date: "2026-05-10",
        }),
      ).rejects.toThrow("Nominal transaksi harus lebih dari 0.");
    });

    await act(async () => {
      await expect(
        updateHook.result.current.mutateAsync({
          id: "tx-1",
          type: "pemasukan",
          amount: 10000,
          categoryId: "",
          note: "",
          date: "invalid-date",
        }),
      ).rejects.toThrow("Tanggal transaksi tidak valid.");
    });

    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("rejects categoryId whose type does not match transaction type", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: "cat-in", type: "PEMASUKAN" },
            error: null,
          }),
        };
      }
      return {};
    });

    const { Wrapper: TestWrapper } = createTestWrapper();
    const { result } = renderHook(() => useUpdateTransaction(), { wrapper: TestWrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          id: "tx-1",
          type: "pengeluaran",
          amount: 25000,
          categoryId: "cat-in",
          note: "Salah kategori",
          date: "2026-05-10",
        }),
      ).rejects.toThrow("Kategori tidak sesuai dengan jenis transaksi.");
    });
  });

  it("useDeleteTransaction calls delete_transaction RPC and invalidates relevant caches", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "credit_installments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      return {};
    });
    (supabase as any).rpc.mockResolvedValue({ data: "tx-99", error: null });

    const { queryClient, Wrapper: TestWrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useDeleteTransaction(), { wrapper: TestWrapper });

    await act(async () => {
      await result.current.mutateAsync("tx-99");
    });

    expect(supabase.rpc).toHaveBeenCalledWith("delete_transaction", {
      p_transaction_id: "tx-99",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["transactions"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_installments"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_simulations"] });
  });

  it("blocks deleting or updating a transaction linked to credit_installments", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "credit_installments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [{ id: "inst-1" }], error: null }),
        };
      }
      return {};
    });

    const { Wrapper: TestWrapper } = createTestWrapper();
    const deleteHook = renderHook(() => useDeleteTransaction(), { wrapper: TestWrapper });
    const updateHook = renderHook(() => useUpdateTransaction(), { wrapper: TestWrapper });

    await act(async () => {
      await expect(deleteHook.result.current.mutateAsync("tx-credit")).rejects.toThrow(
        "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat dihapus langsung.",
      );
    });

    await act(async () => {
      await expect(
        updateHook.result.current.mutateAsync({
          id: "tx-credit",
          type: "pengeluaran",
          amount: 500000,
          categoryId: "",
          note: "Cicilan",
          date: "2026-05-10",
        }),
      ).rejects.toThrow(
        "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat diubah.",
      );
    });

    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("prevents double submit on Transaksi form while mutation is pending", async () => {
    let resolveRpc!: (value: { data: string; error: null }) => void;
    (supabase as any).rpc.mockImplementation(
      () =>
        new Promise<{ data: string; error: null }>((resolve) => {
          resolveRpc = resolve;
        }),
    );

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      return {};
    });

    const { Wrapper: TestWrapper } = createTestWrapper();
    const { container } = render(
      <TestWrapper>
        <Transaksi />
      </TestWrapper>,
    );

    const amountInput = screen.getByPlaceholderText("0");
    fireEvent.change(amountInput, { target: { value: "50000" } });

    const form = container.querySelector("form")!;
    const submitBtn = screen.getByRole("button", { name: /simpan transaksi/i });

    // Trigger rapid double submit synchronously before the first request resolves
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });

    await awaitUntil(() => (supabase.rpc as ReturnType<typeof vi.fn>).mock.calls.length === 1);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(submitBtn).toBeDisabled();

    await act(async () => {
      resolveRpc({ data: "tx-new", error: null });
      await Promise.resolve();
    });

    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(mockToastSuccess).toHaveBeenCalledWith("Transaksi tersimpan");
  });
});

describe("Category CRUD hooks & credit installment RPC regression", () => {
  it("useCategories maps is_system and user_id cleanly", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({
            data: [
              {
                id: "sys-1",
                name: "Cicilan Kredit",
                type: "PENGELUARAN",
                is_system: true,
                user_id: null,
              },
              {
                id: "usr-1",
                name: "Kopi",
                type: "PENGELUARAN",
                is_system: false,
                user_id: "test-user",
              },
            ],
            error: null,
          }),
        };
      }
      return {};
    });

    const { Wrapper: TestWrapper } = createTestWrapper();
    const { result } = renderHook(() => useCategories(), { wrapper: TestWrapper });
    await awaitUntil(() => result.current.data !== undefined);

    expect(result.current.data).toEqual([
      { id: "sys-1", name: "Cicilan Kredit", type: "pengeluaran", isSystem: true, userId: null },
      { id: "usr-1", name: "Kopi", type: "pengeluaran", isSystem: false, userId: "test-user" },
    ]);
  });

  it("useCategories gracefully falls back to legacy schema (42703) as read-only system categories", async () => {
    const selectedColumns: string[] = [];

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn((cols: string) => {
            selectedColumns.push(cols);
            if (cols.includes("is_system")) {
              return {
                order: vi.fn().mockResolvedValue({
                  data: null,
                  error: { code: "42703", message: "column categories.is_system does not exist" },
                }),
              };
            }
            return {
              order: vi.fn().mockResolvedValue({
                data: [
                  { id: "sys-1", name: "Cicilan Kredit", type: "PENGELUARAN" },
                  { id: "sys-2", name: "Gaji", type: "PEMASUKAN" },
                ],
                error: null,
              }),
            };
          }),
        };
      }
      return {};
    });

    const { Wrapper: TestWrapper } = createTestWrapper();
    const { result } = renderHook(() => useCategories(), { wrapper: TestWrapper });
    await awaitUntil(() => result.current.data !== undefined);

    expect(selectedColumns).toEqual(["id,name,type,is_system,user_id", "id,name,type"]);
    expect(result.current.data).toEqual([
      { id: "sys-1", name: "Cicilan Kredit", type: "pengeluaran", isSystem: true, userId: null },
      { id: "sys-2", name: "Gaji", type: "pemasukan", isSystem: true, userId: null },
    ]);
  });

  it("useAddCategory creates trimmed personal income and expense categories and invalidates cache", async () => {
    const insertedPayloads: unknown[] = [];

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          insert: vi.fn((payload: unknown) => {
            insertedPayloads.push(payload);
            return Promise.resolve({ error: null });
          }),
        };
      }
      return {};
    });

    const { queryClient, Wrapper: TestWrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useAddCategory(), { wrapper: TestWrapper });

    await act(async () => {
      await result.current.mutateAsync({ name: "  Freelance  ", type: "pemasukan" });
      await result.current.mutateAsync({ name: "  Kopi Harian ", type: "pengeluaran" });
    });

    expect(insertedPayloads).toEqual([
      { name: "Freelance", type: "PEMASUKAN", user_id: "test-user", is_system: false },
      { name: "Kopi Harian", type: "PENGELUARAN", user_id: "test-user", is_system: false },
    ]);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["categories"] });
  });

  it("useAddCategory rejects empty name and name longer than 60 characters", async () => {
    const { Wrapper: TestWrapper } = createTestWrapper();
    const { result } = renderHook(() => useAddCategory(), { wrapper: TestWrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({ name: "   ", type: "pengeluaran" }),
      ).rejects.toThrow("Nama kategori wajib diisi.");
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({ name: "a".repeat(61), type: "pemasukan" }),
      ).rejects.toThrow("Nama kategori maksimal 60 karakter.");
    });

    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("useAddCategory rejects case-insensitive duplicates with own or system categories, but allows same name across different users", async () => {
    const insertSpy = vi.fn().mockResolvedValue({ error: null });

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({
            data: [
              {
                id: "sys-credit",
                name: "Cicilan Kredit",
                type: "PENGELUARAN",
                is_system: true,
                user_id: null,
              },
              {
                id: "cat-a",
                name: "Kopi",
                type: "PENGELUARAN",
                is_system: false,
                user_id: "user-a",
              },
            ],
            error: null,
          }),
          insert: insertSpy,
        };
      }
      return {};
    });

    const { Wrapper: TestWrapper } = createTestWrapper();
    const { result } = renderHook(() => useAddCategory(), { wrapper: TestWrapper });

    // User A cannot duplicate own personal category (case-insensitive)
    (supabase.auth.getUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { user: { id: "user-a" } },
      error: null,
    });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ name: "  kOpI ", type: "pengeluaran" }),
      ).rejects.toThrow("Nama kategori sudah digunakan pada jenis yang sama.");
    });

    // User A cannot duplicate system category 'Cicilan Kredit'
    await act(async () => {
      await expect(
        result.current.mutateAsync({ name: "cicilan kredit", type: "pengeluaran" }),
      ).rejects.toThrow("Nama kategori sudah digunakan oleh kategori bawaan sistem.");
    });

    expect(insertSpy).not.toHaveBeenCalled();

    // User B CAN create personal category 'Kopi' even though User A has 'Kopi'
    (supabase.auth.getUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { user: { id: "user-b" } },
      error: null,
    });
    await act(async () => {
      await result.current.mutateAsync({ name: "Kopi", type: "pengeluaran" });
    });

    expect(insertSpy).toHaveBeenCalledWith({
      name: "Kopi",
      type: "PENGELUARAN",
      user_id: "user-b",
      is_system: false,
    });
  });

  it("useUpdateCategory allows renaming a used personal category but rejects changing its type", async () => {
    const updatePayloadSpy = vi.fn();
    const updateEqCalls: Array<[string, unknown]> = [];

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn((col: string, val: string) => {
              if (col === "id") {
                return {
                  single: vi.fn().mockResolvedValue({
                    data: {
                      id: val,
                      name: "Kopi",
                      type: "PENGELUARAN",
                      is_system: false,
                      user_id: "test-user",
                    },
                    error: null,
                  }),
                };
              }
              return Promise.resolve({
                data: [
                  {
                    id: "cat-1",
                    name: "Kopi",
                    type: "PENGELUARAN",
                    is_system: false,
                    user_id: "test-user",
                  },
                ],
                error: null,
              });
            }),
          })),
          update: vi.fn((payload: unknown) => {
            updatePayloadSpy(payload);
            const chain: any = {
              eq: vi.fn((col: string, val: unknown) => {
                updateEqCalls.push([col, val]);
                if (updateEqCalls.length === 3) {
                  return Promise.resolve({ error: null });
                }
                return chain;
              }),
            };
            return chain;
          }),
        };
      }
      if (table === "transactions") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [{ id: "tx-1" }], error: null }),
        };
      }
      return {};
    });

    const { queryClient, Wrapper: TestWrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useUpdateCategory(), { wrapper: TestWrapper });

    // Reject changing type when used in transactions
    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: "cat-1", name: "Kopi", type: "pemasukan" }),
      ).rejects.toThrow("Jenis kategori tidak dapat diubah karena sudah digunakan pada transaksi.");
    });
    expect(updatePayloadSpy).not.toHaveBeenCalled();

    // Allow renaming while keeping type unchanged
    await act(async () => {
      await result.current.mutateAsync({
        id: "cat-1",
        name: "  Kopi & Teh  ",
        type: "pengeluaran",
      });
    });

    expect(updatePayloadSpy).toHaveBeenCalledWith({
      name: "Kopi & Teh",
      type: "PENGELUARAN",
    });
    expect(updateEqCalls).toEqual([
      ["id", "cat-1"],
      ["user_id", "test-user"],
      ["is_system", false],
    ]);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["categories"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["transactions"] });
  });

  it("useUpdateCategory and useDeleteCategory reject system categories and other users categories", async () => {
    const updateSpy = vi.fn();
    const deleteSpy = vi.fn();

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn((_col: string, val: string) => ({
              single: vi.fn().mockResolvedValue({
                data:
                  val === "sys-credit"
                    ? {
                        id: "sys-credit",
                        name: "Cicilan Kredit",
                        type: "PENGELUARAN",
                        is_system: true,
                        user_id: null,
                      }
                    : {
                        id: "cat-other-user",
                        name: "Rahasia User B",
                        type: "PENGELUARAN",
                        is_system: false,
                        user_id: "user-b",
                      },
                error: null,
              }),
            })),
          })),
          update: updateSpy,
          delete: deleteSpy,
        };
      }
      return {};
    });

    (supabase.auth.getUser as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { user: { id: "user-a" } },
      error: null,
    });

    const { Wrapper: TestWrapper } = createTestWrapper();
    const updateHook = renderHook(() => useUpdateCategory(), { wrapper: TestWrapper });
    const deleteHook = renderHook(() => useDeleteCategory(), { wrapper: TestWrapper });

    await act(async () => {
      await expect(
        updateHook.result.current.mutateAsync({
          id: "sys-credit",
          name: "Ubah Cicilan",
          type: "pengeluaran",
        }),
      ).rejects.toThrow("Kategori bawaan sistem tidak dapat diubah atau dihapus.");

      await expect(deleteHook.result.current.mutateAsync("sys-credit")).rejects.toThrow(
        "Kategori bawaan sistem tidak dapat diubah atau dihapus.",
      );

      await expect(
        updateHook.result.current.mutateAsync({
          id: "cat-other-user",
          name: "Curi Kategori",
          type: "pengeluaran",
        }),
      ).rejects.toThrow("Anda tidak memiliki izin untuk mengelola kategori ini.");

      await expect(deleteHook.result.current.mutateAsync("cat-other-user")).rejects.toThrow(
        "Anda tidak memiliki izin untuk mengelola kategori ini.",
      );
    });

    expect(updateSpy).not.toHaveBeenCalled();
    expect(deleteSpy).not.toHaveBeenCalled();
  });

  it("useDeleteCategory blocks deleting used personal category and deletes unused personal category", async () => {
    const deleteEqCalls: Array<[string, unknown]> = [];
    let isUsed = true;

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: "cat-1",
              name: "Hobi",
              type: "PENGELUARAN",
              is_system: false,
              user_id: "test-user",
            },
            error: null,
          }),
          delete: vi.fn(() => {
            const chain: any = {
              eq: vi.fn((col: string, val: unknown) => {
                deleteEqCalls.push([col, val]);
                if (deleteEqCalls.length === 3) {
                  return Promise.resolve({ error: null });
                }
                return chain;
              }),
            };
            return chain;
          }),
        };
      }
      if (table === "transactions") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: isUsed ? [{ id: "tx-1" }] : [],
            error: null,
          }),
        };
      }
      return {};
    });

    const { queryClient, Wrapper: TestWrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useDeleteCategory(), { wrapper: TestWrapper });

    // Blocked when used
    await act(async () => {
      await expect(result.current.mutateAsync("cat-1")).rejects.toThrow(
        "Kategori ini sudah digunakan pada transaksi dan tidak dapat dihapus.",
      );
    });
    expect(deleteEqCalls).toEqual([]);

    // Allowed when unused
    isUsed = false;
    await act(async () => {
      await result.current.mutateAsync("cat-1");
    });

    expect(deleteEqCalls).toEqual([
      ["id", "cat-1"],
      ["user_id", "test-user"],
      ["is_system", false],
    ]);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["categories"] });
  });

  it("maps database constraint/privilege errors cleanly to user-friendly Indonesian messages", async () => {
    let mockError: { code: string; message: string } = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "categories_user_type_name_uidx"',
    };

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockResolvedValue({ data: [], error: null }),
          insert: vi.fn().mockResolvedValue({ error: mockError }),
        };
      }
      return {};
    });

    const { Wrapper: TestWrapper } = createTestWrapper();
    const { result } = renderHook(() => useAddCategory(), { wrapper: TestWrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({ name: "Kopi", type: "pengeluaran" }),
      ).rejects.toThrow("Nama kategori sudah digunakan pada jenis yang sama.");
    });

    mockError = { code: "42501", message: "permission denied for table categories" };
    await act(async () => {
      await expect(
        result.current.mutateAsync({ name: "Kopi", type: "pengeluaran" }),
      ).rejects.toThrow(
        "Akses tulis kategori belum aktif di database. Pastikan migrasi kategori hybrid sudah dijalankan.",
      );
    });
  });

  it("usePayCreditInstallment RPC continues to call pay_credit_installment and invalidate relevant caches", async () => {
    (supabase as any).rpc.mockResolvedValue({ data: "tx-credit-1", error: null });

    const { queryClient, Wrapper: TestWrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => usePayCreditInstallment(), { wrapper: TestWrapper });

    await act(async () => {
      const txId = await result.current.mutateAsync({
        installmentId: "inst-1",
        paymentDate: "2026-11-22",
        paymentMethod: "TRANSFER",
      });
      expect(txId).toBe("tx-credit-1");
    });

    expect((supabase as any).rpc).toHaveBeenCalledWith("pay_credit_installment", {
      p_installment_id: "inst-1",
      p_payment_date: "2026-11-22",
      p_payment_method: "TRANSFER",
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_installments"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["credit_simulations"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["transactions"] });
  });
});
