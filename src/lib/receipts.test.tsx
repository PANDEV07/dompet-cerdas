import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, renderHook, act, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import {
  RECEIPT_BUCKET,
  RECEIPT_MAX_SIZE_BYTES,
  RECEIPT_SIGNED_URL_TTL_SECONDS,
  assertReceiptPathOwnedByUser,
  buildReceiptStoragePath,
  validateReceiptFile,
} from "./receipts";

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

const mockStorageUpload = vi.fn();
const mockStorageRemove = vi.fn();
const mockStorageCreateSignedUrl = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    storage: {
      from: vi.fn(() => ({
        upload: (...args: unknown[]) => mockStorageUpload(...args),
        remove: (...args: unknown[]) => mockStorageRemove(...args),
        createSignedUrl: (...args: unknown[]) => mockStorageCreateSignedUrl(...args),
      })),
    },
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-a" } }, error: null }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
  },
}));

import { supabase } from "@/integrations/supabase/client";
import {
  createReceiptSignedUrl,
  useAddTransaction,
  useDeleteTransaction,
  useDeleteTransactionReceipt,
  useReplaceTransactionReceipt,
  useUpdateTransaction,
} from "./db";
import { Transaksi } from "@/routes/_authenticated/transaksi";
import { Riwayat } from "@/routes/_authenticated/riwayat";

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]); // %PDF-1.7

function makeFile(name: string, type: string, bytes: Uint8Array, fakeSize?: number): File {
  const file = new File([bytes as BlobPart], name, { type });
  if (fakeSize !== undefined) {
    Object.defineProperty(file, "size", { value: fakeSize });
  }
  return file;
}

function createTestWrapper() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0 } },
  });
  return {
    queryClient: qc,
    Wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    ),
  };
}

const awaitUntil = async (condition: () => boolean) => {
  await act(async () => {
    const start = Date.now();
    while (!condition()) {
      if (Date.now() - start > 3000) throw new Error("Timed out waiting for condition");
      await new Promise((r) => setTimeout(r, 10));
    }
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  (supabase.auth.getUser as ReturnType<typeof vi.fn>).mockResolvedValue({
    data: { user: { id: "user-a" } },
    error: null,
  });
  mockStorageUpload.mockResolvedValue({ data: { path: "ok" }, error: null });
  mockStorageRemove.mockResolvedValue({ data: [], error: null });
  mockStorageCreateSignedUrl.mockResolvedValue({
    data: { signedUrl: "https://storage.test/signed-url-120s" },
    error: null,
  });
});

describe("Receipt file validation (extension, MIME, size, magic bytes)", () => {
  it("accepts valid JPG, JPEG, PNG, and PDF files", async () => {
    const jpg = await validateReceiptFile(makeFile("nota.jpg", "image/jpeg", JPEG_BYTES));
    expect(jpg).toEqual({ extension: "jpg", mimeType: "image/jpeg", size: JPEG_BYTES.length });

    const jpeg = await validateReceiptFile(makeFile("nota.JPEG", "image/jpeg", JPEG_BYTES));
    expect(jpeg).toEqual({ extension: "jpeg", mimeType: "image/jpeg", size: JPEG_BYTES.length });

    const png = await validateReceiptFile(makeFile("struk.png", "image/png", PNG_BYTES));
    expect(png).toEqual({ extension: "png", mimeType: "image/png", size: PNG_BYTES.length });

    const pdf = await validateReceiptFile(makeFile("invoice.pdf", "application/pdf", PDF_BYTES));
    expect(pdf).toEqual({ extension: "pdf", mimeType: "application/pdf", size: PDF_BYTES.length });
  });

  it("rejects empty files and files larger than 5 MB", async () => {
    const empty = makeFile("kosong.jpg", "image/jpeg", new Uint8Array([]));
    await expect(validateReceiptFile(empty)).rejects.toThrow("File nota tidak boleh kosong.");

    const oversize = makeFile(
      "besar.pdf",
      "application/pdf",
      PDF_BYTES,
      RECEIPT_MAX_SIZE_BYTES + 1,
    );
    await expect(validateReceiptFile(oversize)).rejects.toThrow("Ukuran file nota maksimal 5 MB.");
  });

  it("rejects disallowed extensions and MIME spoofing (mismatched magic bytes)", async () => {
    const svg = makeFile("xss.svg", "image/svg+xml", new TextEncoder().encode("<svg></svg>"));
    await expect(validateReceiptFile(svg)).rejects.toThrow(
      "Format file tidak didukung. Gunakan JPG, JPEG, PNG, atau PDF.",
    );

    const html = makeFile("fake.html", "text/html", new TextEncoder().encode("<html></html>"));
    await expect(validateReceiptFile(html)).rejects.toThrow(
      "Format file tidak didukung. Gunakan JPG, JPEG, PNG, atau PDF.",
    );

    // Extension .jpg + declared image/jpeg, but actual bytes are HTML/text (MIME spoofing)
    const spoofedJpg = makeFile(
      "spoof.jpg",
      "image/jpeg",
      new TextEncoder().encode("<script>alert(1)</script>"),
    );
    await expect(validateReceiptFile(spoofedJpg)).rejects.toThrow(
      "Isi file tidak cocok dengan format JPG, PNG, atau PDF yang valid.",
    );

    // Extension .png + declared image/png, but actual bytes are PDF
    const pngWithPdfBytes = makeFile("spoof.png", "image/png", PDF_BYTES);
    await expect(validateReceiptFile(pngWithPdfBytes)).rejects.toThrow(
      "Isi file tidak cocok dengan format JPG, PNG, atau PDF yang valid.",
    );

    // Extension .pdf with spoofed MIME image/jpeg
    const wrongDeclaredMime = makeFile("nota.pdf", "image/jpeg", PDF_BYTES);
    await expect(validateReceiptFile(wrongDeclaredMime)).rejects.toThrow(
      "Tipe MIME file tidak sesuai. Gunakan file JPG, JPEG, PNG, atau PDF yang valid.",
    );
  });

  it("validates ownership prefix and builds {user_id}/{uuid}.{ext} paths", () => {
    const path = buildReceiptStoragePath("user-a", "jpg");
    expect(path).toMatch(
      /^user-a\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$/i,
    );
    expect(() => assertReceiptPathOwnedByUser(path, "user-a")).not.toThrow();
    expect(() => assertReceiptPathOwnedByUser(path, "user-b")).toThrow(
      "Anda tidak memiliki izin untuk mengakses nota ini.",
    );
    expect(() => assertReceiptPathOwnedByUser("user-a/../user-b/x.jpg", "user-a")).toThrow(
      "Anda tidak memiliki izin untuk mengakses nota ini.",
    );
  });
});

describe("Receipt Storage + DB hooks (atomicity, cleanup, ownership, credit installments)", () => {
  it("does not create transaction when receipt upload fails", async () => {
    mockStorageUpload.mockResolvedValue({ data: null, error: new Error("Storage network error") });

    const { Wrapper } = createTestWrapper();
    const { result } = renderHook(() => useAddTransaction(), { wrapper: Wrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          type: "pengeluaran",
          amount: 45000,
          categoryId: "",
          note: "Makan siang",
          date: "2026-11-22",
          receiptFile: makeFile("nota.jpg", "image/jpeg", JPEG_BYTES),
        }),
      ).rejects.toThrow("Storage network error");
    });

    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it("cleans up newly uploaded file when create_transaction RPC fails", async () => {
    (supabase as any).rpc.mockResolvedValue({ data: null, error: new Error("DB insert error") });

    const { Wrapper } = createTestWrapper();
    const { result } = renderHook(() => useAddTransaction(), { wrapper: Wrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          type: "pengeluaran",
          amount: 50000,
          categoryId: "",
          note: "Belanja",
          date: "2026-11-22",
          receiptFile: makeFile("struk.png", "image/png", PNG_BYTES),
        }),
      ).rejects.toThrow("DB insert error");
    });

    expect(mockStorageUpload).toHaveBeenCalledTimes(1);
    const uploadedPath = mockStorageUpload.mock.calls[0]![0] as string;
    expect(uploadedPath.startsWith("user-a/")).toBe(true);
    expect(mockStorageRemove).toHaveBeenCalledWith([uploadedPath]);
  });

  it("rejects attaching a receipt to income transactions (add, replace, and switching expense->income)", async () => {
    const { Wrapper } = createTestWrapper();
    const addHook = renderHook(() => useAddTransaction(), { wrapper: Wrapper });

    await act(async () => {
      await expect(
        addHook.result.current.mutateAsync({
          type: "pemasukan",
          amount: 100000,
          categoryId: "",
          note: "Gaji",
          date: "2026-11-22",
          receiptFile: makeFile("nota.jpg", "image/jpeg", JPEG_BYTES),
        }),
      ).rejects.toThrow("Upload nota hanya tersedia untuk transaksi pengeluaran.");
    });
    expect(mockStorageUpload).not.toHaveBeenCalled();

    // Switching expense with receipt to income is rejected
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
    const updateHook = renderHook(() => useUpdateTransaction(), { wrapper: Wrapper });
    await act(async () => {
      await expect(
        updateHook.result.current.mutateAsync({
          id: "tx-1",
          type: "pemasukan",
          amount: 50000,
          categoryId: "",
          note: "Ubah",
          date: "2026-11-22",
          receiptPath: "user-a/11111111-1111-4111-8111-111111111111.jpg",
        }),
      ).rejects.toThrow("Hapus nota terlebih dahulu sebelum mengubah transaksi menjadi pemasukan.");
    });
  });

  it("replaces receipt on credit installment transaction cleanly: calls update_transaction_receipt RPC with ONLY 4 receipt_* args, deletes old file, and never touches credit_installments", async () => {
    const oldPath = "user-a/11111111-1111-4111-8111-111111111111.jpg";
    const creditInstallmentsTouchSpy = vi.fn();

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "credit_installments") {
        creditInstallmentsTouchSpy();
        return {};
      }
      if (table === "transactions") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: {
              id: "tx-credit-1",
              type: "PENGELUARAN",
              user_id: "user-a",
              receipt_path: oldPath,
            },
            error: null,
          }),
        };
      }
      return {};
    });
    (supabase as any).rpc.mockResolvedValue({ data: "tx-credit-1", error: null });

    const { queryClient, Wrapper } = createTestWrapper();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useReplaceTransactionReceipt(), { wrapper: Wrapper });

    await act(async () => {
      await result.current.mutateAsync({
        transactionId: "tx-credit-1",
        file: makeFile("bukti-cicilan.pdf", "application/pdf", PDF_BYTES),
      });
    });

    // Strictly calls update_transaction_receipt RPC with ONLY id + 4 receipt_* columns
    const [rpcName, rpcArgs] = (supabase.rpc as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(rpcName).toBe("update_transaction_receipt");
    expect(Object.keys(rpcArgs).sort()).toEqual([
      "p_receipt_mime_type",
      "p_receipt_path",
      "p_receipt_size",
      "p_receipt_uploaded_at",
      "p_transaction_id",
    ]);
    expect(rpcArgs["p_transaction_id"]).toBe("tx-credit-1");
    expect(rpcArgs["p_receipt_mime_type"]).toBe("application/pdf");
    expect(rpcArgs["p_receipt_size"]).toBe(PDF_BYTES.length);
    expect(rpcArgs["p_receipt_path"]).not.toBe(oldPath);

    // credit_installments table was NEVER touched
    expect(creditInstallmentsTouchSpy).not.toHaveBeenCalled();

    // Old file removed AFTER DB update succeeded
    expect(mockStorageRemove).toHaveBeenCalledWith([oldPath]);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["transactions"] });
  });

  it("cleans up new uploaded file and preserves old receipt when replace RPC fails", async () => {
    const oldPath = "user-a/11111111-1111-4111-8111-111111111111.jpg";

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "transactions") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: "tx-1", type: "PENGELUARAN", user_id: "user-a", receipt_path: oldPath },
            error: null,
          }),
        };
      }
      return {};
    });
    (supabase as any).rpc.mockResolvedValue({ data: null, error: new Error("DB update failed") });

    const { Wrapper } = createTestWrapper();
    const { result } = renderHook(() => useReplaceTransactionReceipt(), { wrapper: Wrapper });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          transactionId: "tx-1",
          file: makeFile("baru.png", "image/png", PNG_BYTES),
        }),
      ).rejects.toThrow("DB update failed");
    });

    const newPath = mockStorageUpload.mock.calls[0]![0] as string;
    expect(mockStorageRemove).toHaveBeenCalledTimes(1);
    expect(mockStorageRemove).toHaveBeenCalledWith([newPath]);
    expect(mockStorageRemove).not.toHaveBeenCalledWith([oldPath]);
  });

  it("deletes receipt from Storage first, clears 4 metadata columns via RPC without deleting transaction, and preserves metadata if Storage delete fails", async () => {
    const oldPath = "user-a/22222222-2222-4222-8222-222222222222.png";

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "transactions") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { id: "tx-1", type: "PENGELUARAN", user_id: "user-a", receipt_path: oldPath },
            error: null,
          }),
        };
      }
      return {};
    });
    (supabase as any).rpc.mockResolvedValue({ data: "tx-1", error: null });

    const { Wrapper } = createTestWrapper();
    const { result } = renderHook(() => useDeleteTransactionReceipt(), { wrapper: Wrapper });

    // Case 1: Storage delete fails -> DB metadata MUST NOT be cleared
    mockStorageRemove.mockResolvedValueOnce({
      data: null,
      error: new Error("Storage delete error"),
    });
    await act(async () => {
      await expect(result.current.mutateAsync({ transactionId: "tx-1" })).rejects.toThrow(
        "Storage delete error",
      );
    });
    expect(supabase.rpc).not.toHaveBeenCalled();

    // Case 2: Storage delete succeeds -> 4 receipt_* columns cleared via RPC, transaction row NOT deleted
    mockStorageRemove.mockResolvedValueOnce({ data: [], error: null });
    await act(async () => {
      await result.current.mutateAsync({ transactionId: "tx-1" });
    });

    expect(mockStorageRemove).toHaveBeenLastCalledWith([oldPath]);
    expect(supabase.rpc).toHaveBeenCalledWith("update_transaction_receipt", {
      p_transaction_id: "tx-1",
      p_receipt_path: null,
      p_receipt_mime_type: null,
      p_receipt_size: null,
      p_receipt_uploaded_at: null,
    });
  });

  it("creates signed URL with 120s TTL only for active user's own path and rejects another user's path", async () => {
    const ownPath = "user-a/33333333-3333-4333-8333-333333333333.pdf";
    const otherUserPath = "user-b/44444444-4444-4444-8444-444444444444.pdf";

    await expect(createReceiptSignedUrl(otherUserPath)).rejects.toThrow(
      "Anda tidak memiliki izin untuk mengakses nota ini.",
    );
    expect(mockStorageCreateSignedUrl).not.toHaveBeenCalled();

    const res = await createReceiptSignedUrl(ownPath);
    expect(supabase.storage.from).toHaveBeenCalledWith(RECEIPT_BUCKET);
    expect(mockStorageCreateSignedUrl).toHaveBeenCalledWith(
      ownPath,
      RECEIPT_SIGNED_URL_TTL_SECONDS,
    );
    expect(res.signedUrl).toBe("https://storage.test/signed-url-120s");
  });

  it("blocks deleting credit installment transaction and cleans up receipt best-effort when deleting regular transaction", async () => {
    const regularPath = "user-a/55555555-5555-4555-8555-555555555555.jpg";
    let isCredit = true;

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "credit_installments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({
            data: isCredit ? [{ id: "inst-1" }] : [],
            error: null,
          }),
        };
      }
      return {};
    });
    (supabase as any).rpc.mockResolvedValue({ data: "tx-reg", error: null });

    const { Wrapper } = createTestWrapper();
    const { result } = renderHook(() => useDeleteTransaction(), { wrapper: Wrapper });

    // Credit installment transaction deletion stays strictly rejected
    await act(async () => {
      await expect(
        result.current.mutateAsync({ id: "tx-credit", receiptPath: regularPath }),
      ).rejects.toThrow(
        "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat dihapus langsung.",
      );
    });
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(mockStorageRemove).not.toHaveBeenCalled();

    // Regular transaction deletion deletes DB row via RPC first, then removes receipt file
    isCredit = false;
    await act(async () => {
      await result.current.mutateAsync({ id: "tx-reg", receiptPath: regularPath });
    });
    expect(supabase.rpc).toHaveBeenCalledWith("delete_transaction", { p_transaction_id: "tx-reg" });
    expect(mockStorageRemove).toHaveBeenCalledWith([regularPath]);
  });
});

describe("Receipt UI in Transaksi and Riwayat", () => {
  it("Transaksi shows receipt input only for pengeluaran, resets on switching to pemasukan, and prevents double-submit", async () => {
    let resolveUpload!: (v: { data: { path: string }; error: null }) => void;
    mockStorageUpload.mockImplementation(
      () =>
        new Promise<{ data: { path: string }; error: null }>((resolve) => {
          resolveUpload = resolve;
        }),
    );

    (supabase as any).rpc.mockResolvedValue({ data: "tx-new", error: null });
    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
      }
      return {};
    });

    const { Wrapper } = createTestWrapper();
    const { container } = render(
      <Wrapper>
        <Transaksi />
      </Wrapper>,
    );

    // File input visible for pengeluaran
    const fileInput = screen.getByLabelText("Upload nota pengeluaran");
    const validFile = makeFile("struk-kopi.jpg", "image/jpeg", JPEG_BYTES);
    fireEvent.change(fileInput, { target: { files: [validFile] } });

    await waitFor(() => {
      expect(screen.getByText("struk-kopi.jpg")).toBeTruthy();
    });

    // Switching to pemasukan hides input and resets file selection
    fireEvent.click(screen.getByRole("button", { name: "pemasukan" }));
    expect(screen.queryByLabelText("Upload nota pengeluaran")).toBeNull();
    expect(screen.queryByText("struk-kopi.jpg")).toBeNull();

    // Switch back to pengeluaran -> selection remains cleared
    fireEvent.click(screen.getByRole("button", { name: "pengeluaran" }));
    expect(screen.queryByText("struk-kopi.jpg")).toBeNull();

    // Select file again and test double-submit guard
    const fileInputAgain = screen.getByLabelText("Upload nota pengeluaran");
    fireEvent.change(fileInputAgain, { target: { files: [validFile] } });
    await waitFor(() => {
      expect(screen.getByText("struk-kopi.jpg")).toBeTruthy();
    });

    fireEvent.change(screen.getByPlaceholderText("0"), { target: { value: "30000" } });
    const form = container.querySelector("form")!;

    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });

    await waitFor(() => {
      expect(mockStorageUpload).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      resolveUpload({ data: { path: "ok" }, error: null });
    });
    await waitFor(() => {
      expect(supabase.rpc).toHaveBeenCalledTimes(1);
    });
  });

  it("Riwayat allows viewing & managing receipt on credit installment while locking core edit/delete, and hides receipt controls for income", async () => {
    const creditReceiptPath = "user-a/66666666-6666-4666-8666-666666666666.pdf";

    (supabase as any).from.mockImplementation((table: string) => {
      if (table === "transactions") {
        const chain: any = {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          order: vi.fn(() => {
            chain._orders = (chain._orders ?? 0) + 1;
            if (chain._orders >= 2) {
              return Promise.resolve({
                data: [
                  {
                    id: "tx-credit-1",
                    type: "PENGELUARAN",
                    amount: 500000,
                    category_id: "cat-credit",
                    description: "Cicilan bulan 1",
                    transaction_date: "2026-11-20",
                    receipt_path: creditReceiptPath,
                    receipt_mime_type: "application/pdf",
                    receipt_size: 2048,
                    receipt_uploaded_at: "2026-11-20T10:00:00Z",
                  },
                  {
                    id: "tx-income-1",
                    type: "PEMASUKAN",
                    amount: 5000000,
                    category_id: "cat-gaji",
                    description: "Gaji bulanan",
                    transaction_date: "2026-11-19",
                    receipt_path: null,
                    receipt_mime_type: null,
                    receipt_size: null,
                    receipt_uploaded_at: null,
                  },
                ],
                error: null,
              });
            }
            return chain;
          }),
        };
        return chain;
      }
      if (table === "categories") {
        return {
          select: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({
            data: [
              {
                id: "cat-credit",
                name: "Cicilan Kredit",
                type: "PENGELUARAN",
                is_system: true,
                user_id: null,
              },
              { id: "cat-gaji", name: "Gaji", type: "PEMASUKAN", is_system: true, user_id: null },
            ],
            error: null,
          }),
        };
      }
      if (table === "credit_installments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockResolvedValue({
            data: [{ id: "inst-1", transaction_id: "tx-credit-1" }],
            error: null,
          }),
        };
      }
      return {};
    });

    const { Wrapper } = createTestWrapper();
    render(
      <Wrapper>
        <Riwayat />
      </Wrapper>,
    );

    await awaitUntil(() => screen.queryByText("Cicilan bulan 1") !== null);

    // Only 1 receipt button exists (for pengeluaran credit tx, NONE for pemasukan)
    expect(screen.getAllByLabelText("Lihat nota")).toHaveLength(1);
    expect(screen.queryByLabelText("Upload nota")).toBeNull();

    // Credit installment core edit & delete stay locked
    const editButtons = screen.getAllByLabelText("Edit");
    fireEvent.click(editButtons[0]!);
    expect(mockToastError).toHaveBeenCalledWith(
      "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat diubah.",
    );

    const deleteButtons = screen.getAllByLabelText("Hapus");
    fireEvent.click(deleteButtons[0]!);
    expect(mockToastError).toHaveBeenCalledWith(
      "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat dihapus langsung.",
    );

    // Opening receipt dialog for credit installment creates signed URL and shows safe PDF link
    fireEvent.click(screen.getByLabelText("Lihat nota"));
    await awaitUntil(() => screen.queryByText("Buka PDF di tab baru") !== null);

    const pdfLink = screen.getByRole("link", { name: /buka pdf di tab baru/i });
    expect(pdfLink.getAttribute("href")).toBe("https://storage.test/signed-url-120s");
    expect(pdfLink.getAttribute("target")).toBe("_blank");
    expect(pdfLink.getAttribute("rel")).toBe("noopener noreferrer");
  });
});
