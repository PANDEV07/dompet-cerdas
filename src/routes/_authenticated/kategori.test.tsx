import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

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
  useNavigate: () => vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
  },
}));

const mockCategoriesData = [
  { id: "sys-credit", name: "Cicilan Kredit", type: "PENGELUARAN", is_system: true, user_id: null },
  { id: "sys-salary", name: "Gaji", type: "PEMASUKAN", is_system: true, user_id: null },
  { id: "cat-used", name: "Kopi", type: "PENGELUARAN", is_system: false, user_id: "user-a" },
  {
    id: "cat-unused",
    name: "Bonus Proyek",
    type: "PEMASUKAN",
    is_system: false,
    user_id: "user-a",
  },
];

const mockTransactionsData = [
  {
    id: "tx-1",
    type: "PENGELUARAN",
    amount: 35000,
    category_id: "cat-used",
    description: "Es kopi",
    transaction_date: "2026-11-20",
  },
];

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn(),
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-a" } }, error: null }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
  },
}));

import { supabase } from "@/integrations/supabase/client";
import { Kategori } from "./kategori";

const awaitUntil = async (condition: () => boolean) => {
  await act(async () => {
    const start = Date.now();
    while (!condition()) {
      if (Date.now() - start > 3000) {
        throw new Error("Timed out waiting for condition");
      }
      await new Promise((r) => setTimeout(r, 10));
    }
  });
};

function renderKategori() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <Kategori />
    </QueryClientProvider>,
  );
}

function setupDefaultMocks(overrides?: {
  onInsert?: (payload: unknown) => Promise<{ error: unknown }>;
  onUpdate?: (payload: unknown) => Promise<{ error: unknown }>;
  onDelete?: () => Promise<{ error: unknown }>;
}) {
  (supabase as any).from.mockImplementation((table: string) => {
    if (table === "categories") {
      return {
        select: vi.fn(() => ({
          order: vi.fn().mockResolvedValue({ data: mockCategoriesData, error: null }),
          eq: vi.fn((col: string, val: string) => {
            if (col === "id") {
              const found = mockCategoriesData.find((c) => c.id === val) ?? null;
              return {
                single: vi.fn().mockResolvedValue({ data: found, error: null }),
              };
            }
            if (col === "type") {
              return Promise.resolve({
                data: mockCategoriesData.filter((c) => c.type === val),
                error: null,
              });
            }
            return Promise.resolve({ data: mockCategoriesData, error: null });
          }),
        })),
        insert: vi.fn((payload: unknown) =>
          overrides?.onInsert ? overrides.onInsert(payload) : Promise.resolve({ error: null }),
        ),
        update: vi.fn((payload: unknown) => {
          let eqCount = 0;
          const chain: any = {
            eq: vi.fn(() => {
              eqCount += 1;
              if (eqCount === 3) {
                return overrides?.onUpdate
                  ? overrides.onUpdate(payload)
                  : Promise.resolve({ error: null });
              }
              return chain;
            }),
          };
          return chain;
        }),
        delete: vi.fn(() => {
          let eqCount = 0;
          const chain: any = {
            eq: vi.fn(() => {
              eqCount += 1;
              if (eqCount === 3) {
                return overrides?.onDelete
                  ? overrides.onDelete()
                  : Promise.resolve({ error: null });
              }
              return chain;
            }),
          };
          return chain;
        }),
      };
    }

    if (table === "transactions") {
      const txChain: any = {
        select: vi.fn(() => txChain),
        eq: vi.fn((col: string, val: string) => {
          if (col === "category_id") {
            txChain._catId = val;
          }
          return txChain;
        }),
        order: vi.fn(() => {
          txChain._orderCount = (txChain._orderCount ?? 0) + 1;
          if (txChain._orderCount >= 2) {
            return Promise.resolve({ data: mockTransactionsData, error: null });
          }
          return txChain;
        }),
        limit: vi.fn(() => {
          const matched = mockTransactionsData.filter((t) => t.category_id === txChain._catId);
          return Promise.resolve({ data: matched, error: null });
        }),
      };
      return txChain;
    }

    return {};
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  (supabase.auth.getUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: { user: { id: "user-a" } },
    error: null,
  });
});

describe("Kategori page CRUD UI", () => {
  it("renders system categories as read-only and personal categories with edit/delete actions", async () => {
    setupDefaultMocks();
    renderKategori();

    await awaitUntil(() => screen.queryByText("Cicilan Kredit") !== null);

    expect(screen.getByText("Cicilan Kredit")).toBeTruthy();
    expect(screen.getByText("Gaji")).toBeTruthy();
    expect(screen.getByText("Kopi")).toBeTruthy();
    expect(screen.getByText("Bonus Proyek")).toBeTruthy();
    expect(screen.getByText("Dipakai (1)")).toBeTruthy();

    // System categories have NO edit/delete buttons
    expect(screen.queryByLabelText("Edit kategori Cicilan Kredit")).toBeNull();
    expect(screen.queryByLabelText("Hapus kategori Cicilan Kredit")).toBeNull();
    expect(screen.queryByLabelText("Edit kategori Gaji")).toBeNull();
    expect(screen.queryByLabelText("Hapus kategori Gaji")).toBeNull();

    // Personal categories have edit/delete buttons
    expect(screen.getByLabelText("Edit kategori Kopi")).toBeTruthy();
    expect(screen.getByLabelText("Hapus kategori Kopi")).toBeTruthy();
    expect(screen.getByLabelText("Edit kategori Bonus Proyek")).toBeTruthy();
    expect(screen.getByLabelText("Hapus kategori Bonus Proyek")).toBeTruthy();
  });

  it("blocks duplicate category names (case-insensitive) and prevents double-submit on add", async () => {
    let resolveInsert!: (v: { error: null }) => void;
    const insertSpy = vi.fn(
      () =>
        new Promise<{ error: null }>((resolve) => {
          resolveInsert = resolve;
        }),
    );

    setupDefaultMocks({ onInsert: insertSpy });
    renderKategori();
    await awaitUntil(() => screen.queryByText("Cicilan Kredit") !== null);

    const nameInput = screen.getByLabelText("Nama kategori baru");
    const typeSelect = screen.getByLabelText("Jenis kategori baru");
    const submitBtn = screen.getByRole("button", { name: /tambah kategori/i });

    // Reject duplicate against system category
    fireEvent.change(nameInput, { target: { value: "  cicilan kredit  " } });
    fireEvent.change(typeSelect, { target: { value: "pengeluaran" } });
    fireEvent.click(submitBtn);
    expect(mockToastError).toHaveBeenCalledWith(
      "Nama kategori sudah digunakan oleh kategori bawaan sistem.",
    );
    expect(insertSpy).not.toHaveBeenCalled();

    // Add valid income category with rapid double-submit
    fireEvent.change(nameInput, { target: { value: "Dividen" } });
    fireEvent.change(typeSelect, { target: { value: "pemasukan" } });

    const form = nameInput.closest("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });

    await awaitUntil(() => insertSpy.mock.calls.length === 1);
    expect(insertSpy).toHaveBeenCalledTimes(1);
    expect(insertSpy).toHaveBeenCalledWith({
      name: "Dividen",
      type: "PEMASUKAN",
      user_id: "user-a",
      is_system: false,
    });

    await act(async () => {
      resolveInsert({ error: null });
      await Promise.resolve();
    });
    expect(mockToastSuccess).toHaveBeenCalledWith("Kategori berhasil ditambahkan");
  });

  it("locks type field when editing a used personal category, allows renaming, and blocks deleting it", async () => {
    const updateSpy = vi.fn().mockResolvedValue({ error: null });
    const deleteSpy = vi.fn().mockResolvedValue({ error: null });
    setupDefaultMocks({ onUpdate: updateSpy, onDelete: deleteSpy });

    renderKategori();
    await awaitUntil(() => screen.queryByText("Dipakai (1)") !== null);

    // Clicking delete on used category shows clear error without calling delete
    fireEvent.click(screen.getByLabelText("Hapus kategori Kopi"));
    expect(mockToastError).toHaveBeenCalledWith(
      "Kategori ini sudah digunakan pada transaksi dan tidak dapat dihapus.",
    );
    expect(deleteSpy).not.toHaveBeenCalled();

    // Open edit dialog for used category
    fireEvent.click(screen.getByLabelText("Edit kategori Kopi"));
    expect(screen.getByText("Edit Kategori")).toBeTruthy();

    // Type selector buttons are disabled for used categories
    const typePemasukanBtn = screen.getByRole("button", { name: "pemasukan" });
    const typePengeluaranBtn = screen.getByRole("button", { name: "pengeluaran" });
    expect(typePemasukanBtn).toBeDisabled();
    expect(typePengeluaranBtn).toBeDisabled();

    // Rename succeeds while keeping type unchanged
    const editInput = screen.getByLabelText("Edit nama kategori");
    fireEvent.change(editInput, { target: { value: "Kopi Spesialti" } });
    fireEvent.click(screen.getByRole("button", { name: /simpan perubahan/i }));

    await awaitUntil(() => updateSpy.mock.calls.length === 1);
    expect(updateSpy).toHaveBeenCalledWith({
      name: "Kopi Spesialti",
      type: "PENGELUARAN",
    });
    expect(mockToastSuccess).toHaveBeenCalledWith("Kategori diperbarui");
  });

  it("deletes an unused personal category via confirmation dialog and prevents double-submit", async () => {
    let resolveDelete!: (v: { error: null }) => void;
    const deleteSpy = vi.fn(
      () =>
        new Promise<{ error: null }>((resolve) => {
          resolveDelete = resolve;
        }),
    );
    setupDefaultMocks({ onDelete: deleteSpy });

    renderKategori();
    await awaitUntil(() => screen.queryByText("Bonus Proyek") !== null);

    fireEvent.click(screen.getByLabelText("Hapus kategori Bonus Proyek"));
    expect(screen.getByText("Hapus Kategori")).toBeTruthy();

    const confirmBtn = screen.getByRole("button", { name: /^hapus kategori$/i });
    act(() => {
      fireEvent.click(confirmBtn);
      fireEvent.click(confirmBtn);
    });

    await awaitUntil(() => deleteSpy.mock.calls.length === 1);
    expect(deleteSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete({ error: null });
      await Promise.resolve();
    });
    expect(mockToastSuccess).toHaveBeenCalledWith("Kategori dihapus");
  });

  it("displays legacy categories in read-only mode with status banner when hybrid migration is not yet applied (42703)", async () => {
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn((cols: string) => {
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
                  { id: "sys-credit", name: "Cicilan Kredit", type: "PENGELUARAN" },
                  { id: "sys-salary", name: "Gaji", type: "PEMASUKAN" },
                ],
                error: null,
              }),
            };
          }),
        };
      }
      if (table === "transactions") {
        const txChain: any = {
          select: vi.fn(() => txChain),
          eq: vi.fn(() => txChain),
          order: vi.fn(() => {
            txChain._orderCount = (txChain._orderCount ?? 0) + 1;
            if (txChain._orderCount >= 2) {
              return Promise.resolve({ data: [], error: null });
            }
            return txChain;
          }),
        };
        return txChain;
      }
      return {};
    });

    renderKategori();
    await awaitUntil(() => screen.queryByText("Cicilan Kredit") !== null);

    expect(screen.getByText("Cicilan Kredit")).toBeTruthy();
    expect(screen.getByText("Gaji")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Mode baca saja");
    expect(screen.getByLabelText("Nama kategori baru")).toBeDisabled();
    expect(screen.getByRole("button", { name: /tambah kategori/i })).toBeDisabled();
  });
});
