import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

// -------------------------------------------------------------------
// Hook for Opening Balance (per‑user persistent initial cash).
// -------------------------------------------------------------------
export type OpeningBalance = {
  amount: number; // Rupiah
  effectiveDate: string; // ISO YYYY‑MM‑DD
};

/**
 * Fetches the logged‑in user's opening balance (if any).
 * Returns `null` when no row exists – the GPS engine will treat the
 * initial balance as unknown.
 */
export function useOpeningBalance() {
  // 1️⃣ Query – read row (might not exist).
  const query = useQuery({
    queryKey: ["opening_balance"],
    queryFn: async (): Promise<OpeningBalance | null> => {
      const { data, error } = await supabase
        .from("opening_balances")
        .select("amount, effective_date")
        .eq("user_id", await uid())
        .single();

      // Supabase returns error code PGRST116 when row not found.
      const pgErr = error as { code?: string; message?: string } | null;
      if (pgErr && pgErr.code === "PGRST116") {
        // If the error indicates missing table, propagate it.
        if (pgErr.message && pgErr.message.includes("does not exist")) {
          throw error;
        }
        return null;
      }
      if (error) throw error;

      return data ? { amount: Number(data.amount), effectiveDate: data.effective_date } : null;
    },
  });

  // 2️⃣ Mutation – atomic RPC upsert_opening_balance (Stage B Alternatif C+).
  const invalidate = useInvalidate("opening_balance");
  const mutation = useMutation({
    mutationFn: async (payload: { amount: number; effectiveDate: string }) => {
      await uid();
      const { error } = await supabase.rpc("upsert_opening_balance", {
        p_amount: payload.amount,
        p_effective_date: payload.effectiveDate,
      });
      if (error) throw formatReceiptError(error, "Gagal menyimpan saldo awal.");
    },
    onSuccess: invalidate,
  });

  const setOpeningBalance = async (payload: { amount: number; effectiveDate: string }) => {
    return mutation.mutateAsync(payload);
  };

  return {
    openingBalance: query.data,
    isLoading: query.isLoading,
    error: query.error || undefined,
    setOpeningBalance,
    isSaving: mutation.isPending,
    saveError: mutation.error ?? undefined,
  };
}

import { supabase } from "@/integrations/supabase/client";
import {
  isValidDateISO,
  normalizeCategoryName,
  validateCategoryName,
  type Category,
  type Goal,
  type Transaction,
  type TxType,
} from "./finance";
import {
  RECEIPT_BUCKET,
  RECEIPT_SIGNED_URL_TTL_SECONDS,
  assertReceiptPathOwnedByUser,
  buildReceiptStoragePath,
  validateReceiptFile,
} from "./receipts";
import {
  validateCreditSimulationInput,
  type CreditInstallmentInput,
  type CreditMethod,
  type CreditRatePeriodInput,
  type CreditRateType,
  type CreditSimulationInput,
  type CreditType,
} from "./credit";
import type { DebtKind, DebtRecord, DebtStatus } from "./debts";

// Values stored in the `type` columns. Change here if the database uses different ones.
export const DB_TYPE: Record<TxType, string> = {
  pemasukan: "PEMASUKAN",
  pengeluaran: "PENGELUARAN",
};
const toTxType = (v: string): TxType =>
  ["pemasukan", "income", "masuk"].includes(v.toLowerCase()) ? "pemasukan" : "pengeluaran";

async function uid() {
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new Error("Sesi berakhir, silakan masuk kembali.");
  return data.user.id;
}

export type TransactionsResult = {
  transactions: Transaction[];
  isReceiptSchemaReady: boolean;
};

function isMissingReceiptSchemaError(err: unknown): boolean {
  const pgErr = err as { code?: string; message?: string } | null;
  const code = pgErr?.code;
  const message = (pgErr?.message ?? "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    (message.includes("receipt_") && message.includes("does not exist"))
  );
}

function formatReceiptError(err: unknown, fallback: string): Error {
  const pgErr = err as { code?: string; message?: string } | null;
  const code = pgErr?.code;
  const message = pgErr?.message ?? (err instanceof Error ? err.message : "");
  const lower = message.toLowerCase();

  if (isMissingReceiptSchemaError(err)) {
    return new Error(
      "Skema metadata nota pada database belum tersedia. Jalankan migrasi nota transaksi terlebih dahulu.",
    );
  }
  if (lower.includes("transactions_receipt_expense_only_check")) {
    return new Error("Upload nota hanya tersedia untuk transaksi pengeluaran.");
  }
  if (lower.includes("transactions_receipt_path_owner_check")) {
    return new Error("Path nota tidak valid atau bukan milik pengguna.");
  }
  if (lower.includes("transactions_receipt_mime_check")) {
    return new Error("Format file nota tidak didukung. Gunakan JPG, JPEG, PNG, atau PDF.");
  }
  if (lower.includes("transactions_receipt_size_check")) {
    return new Error("Ukuran file nota maksimal 5 MB.");
  }
  if (lower.includes("bucket not found")) {
    return new Error(
      "Bucket penyimpanan nota (transaction-receipts) belum tersedia di Supabase Storage.",
    );
  }
  if (
    code === "42501" ||
    lower.includes("row-level security") ||
    lower.includes("permission denied")
  ) {
    return new Error("Anda tidak memiliki izin untuk mengakses atau mengelola nota ini.");
  }
  if (err instanceof Error) return err;
  return new Error(message || fallback);
}

async function fetchTransactionsWithMeta(): Promise<TransactionsResult> {
  const userId = await uid();
  const { data, error } = await supabase
    .from("transactions")
    .select(
      "id,type,amount,category_id,description,transaction_date,receipt_path,receipt_mime_type,receipt_size,receipt_uploaded_at",
    )
    .eq("user_id", userId)
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (error) {
    if (isMissingReceiptSchemaError(error)) {
      const legacy = await supabase
        .from("transactions")
        .select("id,type,amount,category_id,description,transaction_date")
        .eq("user_id", userId)
        .order("transaction_date", { ascending: false })
        .order("created_at", { ascending: false });
      if (legacy.error) throw legacy.error;
      return {
        isReceiptSchemaReady: false,
        transactions: legacy.data.map((r) => ({
          id: r.id,
          type: toTxType(r.type),
          amount: Number(r.amount),
          categoryId: r.category_id ?? "",
          note: r.description ?? "",
          date: r.transaction_date,
          receiptPath: null,
          receiptMimeType: null,
          receiptSize: null,
          receiptUploadedAt: null,
        })),
      };
    }
    throw error;
  }

  return {
    isReceiptSchemaReady: true,
    transactions: data.map((r) => ({
      id: r.id,
      type: toTxType(r.type),
      amount: Number(r.amount),
      categoryId: r.category_id ?? "",
      note: r.description ?? "",
      date: r.transaction_date,
      receiptPath: r.receipt_path ?? null,
      receiptMimeType: r.receipt_mime_type ?? null,
      receiptSize: r.receipt_size ?? null,
      receiptUploadedAt: r.receipt_uploaded_at ?? null,
    })),
  };
}

export function useTransactionsWithMeta() {
  return useQuery({
    queryKey: ["transactions"],
    queryFn: fetchTransactionsWithMeta,
  });
}

export function useTransactions() {
  return useQuery({
    queryKey: ["transactions"],
    queryFn: fetchTransactionsWithMeta,
    select: (res) => res.transactions,
  });
}

export type CategoriesResult = {
  categories: Category[];
  isHybridSchemaReady: boolean;
};

function isMissingHybridCategorySchemaError(err: unknown): boolean {
  const pgErr = err as { code?: string; message?: string } | null;
  const code = pgErr?.code;
  const message = (pgErr?.message ?? "").toLowerCase();
  return (
    code === "42703" ||
    code === "PGRST204" ||
    ((message.includes("is_system") || message.includes("user_id")) &&
      message.includes("does not exist"))
  );
}

async function fetchCategoriesWithMeta(): Promise<CategoriesResult> {
  const { data, error } = await supabase
    .from("categories")
    .select("id,name,type,is_system,user_id")
    .order("name");

  if (error) {
    if (isMissingHybridCategorySchemaError(error)) {
      const legacy = await supabase.from("categories").select("id,name,type").order("name");
      if (legacy.error) {
        throw formatCategoryMutationError(legacy.error, "Gagal memuat daftar kategori.");
      }
      return {
        isHybridSchemaReady: false,
        categories: legacy.data.map((c) => ({
          id: c.id,
          name: c.name,
          type: toTxType(c.type),
          isSystem: true,
          userId: null,
        })),
      };
    }
    throw formatCategoryMutationError(error, "Gagal memuat daftar kategori.");
  }

  return {
    isHybridSchemaReady: true,
    categories: data.map((c) => ({
      id: c.id,
      name: c.name,
      type: toTxType(c.type),
      isSystem: Boolean(c.is_system),
      userId: c.user_id ?? null,
    })),
  };
}

export function useCategoriesWithMeta() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: fetchCategoriesWithMeta,
  });
}

export function useCategories() {
  return useQuery({
    queryKey: ["categories"],
    queryFn: fetchCategoriesWithMeta,
    select: (res) => res.categories,
  });
}

function formatCategoryMutationError(err: unknown, fallback: string): Error {
  const pgErr = err as { code?: string; message?: string } | null;
  const code = pgErr?.code;
  const message = pgErr?.message ?? (err instanceof Error ? err.message : "");

  if (code === "23505" || message.includes("categories_user_type_name_uidx")) {
    if (message.toLowerCase().includes("kategori bawaan sistem")) {
      return new Error("Nama kategori sudah digunakan oleh kategori bawaan sistem.");
    }
    return new Error("Nama kategori sudah digunakan pada jenis yang sama.");
  }

  if (
    code === "23503" ||
    message.includes("transactions_category_id_fkey") ||
    message.toLowerCase().includes("sudah digunakan pada transaksi dan tidak dapat dihapus")
  ) {
    return new Error("Kategori ini sudah digunakan pada transaksi dan tidak dapat dihapus.");
  }

  if (code === "23514") {
    if (message.toLowerCase().includes("jenis kategori tidak dapat diubah")) {
      return new Error("Jenis kategori tidak dapat diubah karena sudah digunakan pada transaksi.");
    }
    if (
      message.includes("categories_name_length_check") ||
      message.toLowerCase().includes("nama kategori tidak boleh kosong")
    ) {
      return new Error("Nama kategori wajib diisi dan maksimal 60 karakter.");
    }
  }

  if (code === "42501") {
    if (message.toLowerCase().includes("permission denied")) {
      return new Error(
        "Akses tulis kategori belum aktif di database. Pastikan migrasi kategori hybrid sudah dijalankan.",
      );
    }
    if (message.toLowerCase().includes("kategori bawaan sistem")) {
      return new Error("Kategori bawaan sistem tidak dapat diubah atau dihapus.");
    }
    return new Error("Anda tidak memiliki izin untuk mengelola kategori ini.");
  }

  if (code === "42703") {
    return new Error(
      "Skema database kategori hybrid belum tersedia. Jalankan migrasi database terlebih dahulu.",
    );
  }

  if (err instanceof Error) return err;
  return new Error(message || fallback);
}

async function assertCategoryOwnershipAndEditable(categoryId: string, userId: string) {
  const { data: existing, error } = await supabase
    .from("categories")
    .select("id,name,type,is_system,user_id")
    .eq("id", categoryId)
    .single();
  if (error || !existing) {
    throw new Error("Kategori tidak ditemukan.");
  }
  if (existing.is_system) {
    throw new Error("Kategori bawaan sistem tidak dapat diubah atau dihapus.");
  }
  if (existing.user_id !== userId) {
    throw new Error("Anda tidak memiliki izin untuk mengelola kategori ini.");
  }
  return existing;
}

async function assertCategoryNotUsedInTransactions(
  categoryId: string,
  userId: string,
  action: "changeType" | "delete",
) {
  const { data: used, error } = await supabase
    .from("transactions")
    .select("id")
    .eq("category_id", categoryId)
    .eq("user_id", userId)
    .limit(1);
  if (error) throw formatCategoryMutationError(error, "Gagal memeriksa pemakaian kategori.");
  if (used && used.length > 0) {
    throw new Error(
      action === "delete"
        ? "Kategori ini sudah digunakan pada transaksi dan tidak dapat dihapus."
        : "Jenis kategori tidak dapat diubah karena sudah digunakan pada transaksi.",
    );
  }
}

async function assertNoDuplicateCategoryName(
  name: string,
  type: TxType,
  userId: string,
  excludeCategoryId?: string,
) {
  const { data: rows, error } = await supabase
    .from("categories")
    .select("id,name,type,is_system,user_id")
    .eq("type", DB_TYPE[type]);
  if (error) throw formatCategoryMutationError(error, "Gagal memeriksa duplikasi nama kategori.");

  const target = normalizeCategoryName(name);
  const conflict = (rows ?? []).find(
    (row) =>
      row.id !== excludeCategoryId &&
      (row.is_system || row.user_id === userId) &&
      normalizeCategoryName(row.name) === target,
  );
  if (conflict) {
    throw new Error(
      conflict.is_system
        ? "Nama kategori sudah digunakan oleh kategori bawaan sistem."
        : "Nama kategori sudah digunakan pada jenis yang sama.",
    );
  }
}

export function useAddCategory() {
  const done = useInvalidate("categories");
  return useMutation({
    mutationFn: async (input: { name: string; type: TxType }) => {
      const checked = validateCategoryName(input.name);
      if (!checked.valid) {
        throw new Error(checked.error);
      }
      const userId = await uid();
      await assertNoDuplicateCategoryName(checked.name, input.type, userId);

      const { error } = await supabase.from("categories").insert({
        name: checked.name,
        type: DB_TYPE[input.type],
        user_id: userId,
        is_system: false,
      });
      if (error) throw formatCategoryMutationError(error, "Gagal menambah kategori.");
    },
    onSuccess: done,
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; name: string; type: TxType }) => {
      const checked = validateCategoryName(input.name);
      if (!checked.valid) {
        throw new Error(checked.error);
      }
      const userId = await uid();
      const existing = await assertCategoryOwnershipAndEditable(input.id, userId);

      if (toTxType(existing.type) !== input.type) {
        await assertCategoryNotUsedInTransactions(input.id, userId, "changeType");
      }

      await assertNoDuplicateCategoryName(checked.name, input.type, userId, input.id);

      const { error } = await supabase
        .from("categories")
        .update({
          name: checked.name,
          type: DB_TYPE[input.type],
        })
        .eq("id", input.id)
        .eq("user_id", userId)
        .eq("is_system", false);
      if (error) throw formatCategoryMutationError(error, "Gagal memperbarui kategori.");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["categories"] });
      qc.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useDeleteCategory() {
  const done = useInvalidate("categories");
  return useMutation({
    mutationFn: async (id: string) => {
      const userId = await uid();
      await assertCategoryOwnershipAndEditable(id, userId);
      await assertCategoryNotUsedInTransactions(id, userId, "delete");

      const { error } = await supabase
        .from("categories")
        .delete()
        .eq("id", id)
        .eq("user_id", userId)
        .eq("is_system", false);
      if (error) throw formatCategoryMutationError(error, "Gagal menghapus kategori.");
    },
    onSuccess: done,
  });
}

export function useGoals() {
  return useQuery({
    queryKey: ["savings_goals"],
    queryFn: async (): Promise<Goal[]> => {
      const { data, error } = await supabase
        .from("savings_goals")
        .select("id,name,target_amount,target_date,status")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data.map((g) => ({
        id: g.id,
        name: g.name,
        target: Number(g.target_amount),
        saved: 0,
        deadline: g.target_date ?? undefined,
        status: g.status,
      }));
    },
  });
}

function useInvalidate(key: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: [key] });
}

async function validateTransactionInput(t: {
  type: TxType;
  amount: number;
  categoryId: string;
  date: string;
}) {
  if (!Number.isFinite(t.amount) || t.amount <= 0) {
    throw new Error("Nominal transaksi harus lebih dari 0.");
  }
  if (!isValidDateISO(t.date)) {
    throw new Error("Tanggal transaksi tidak valid.");
  }
  if (t.categoryId) {
    const { data: cat, error: catError } = await supabase
      .from("categories")
      .select("id,type")
      .eq("id", t.categoryId)
      .single();
    if (catError || !cat) {
      throw new Error("Kategori tidak ditemukan.");
    }
    if (toTxType(cat.type) !== t.type) {
      throw new Error("Kategori tidak sesuai dengan jenis transaksi.");
    }
  }
}

async function assertNotCreditInstallmentTransaction(
  transactionId: string,
  userId: string,
  action: "update" | "delete",
) {
  const { data: linked, error } = await supabase
    .from("credit_installments")
    .select("id")
    .eq("transaction_id", transactionId)
    .eq("user_id", userId)
    .limit(1);
  if (error) throw error;
  if (linked && linked.length > 0) {
    throw new Error(
      action === "delete"
        ? "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat dihapus langsung."
        : "Transaksi ini berasal dari pembayaran cicilan kredit dan tidak dapat diubah.",
    );
  }
}

export type AddTransactionInput = Omit<Transaction, "id"> & {
  receiptFile?: File | null;
};

export function useAddTransaction() {
  const done = useInvalidate("transactions");
  return useMutation({
    mutationFn: async (t: AddTransactionInput) => {
      await validateTransactionInput(t);

      let validatedReceipt: Awaited<ReturnType<typeof validateReceiptFile>> | null = null;
      if (t.receiptFile) {
        if (t.type !== "pengeluaran") {
          throw new Error("Upload nota hanya tersedia untuk transaksi pengeluaran.");
        }
        validatedReceipt = await validateReceiptFile(t.receiptFile);
      }

      const userId = await uid();
      let uploadedPath: string | null = null;

      if (t.receiptFile && validatedReceipt) {
        uploadedPath = buildReceiptStoragePath(userId, validatedReceipt.extension);
        const { error: uploadError } = await supabase.storage
          .from(RECEIPT_BUCKET)
          .upload(uploadedPath, t.receiptFile, {
            contentType: validatedReceipt.mimeType,
            upsert: false,
          });
        if (uploadError) {
          throw formatReceiptError(uploadError, "Gagal mengunggah nota. Transaksi tidak disimpan.");
        }
      }

      const uploadedAt = uploadedPath && validatedReceipt ? new Date().toISOString() : null;
      const { error } = await supabase.rpc("create_transaction", {
        p_type: DB_TYPE[t.type],
        p_amount: t.amount,
        p_transaction_date: t.date,
        p_category_id: t.categoryId || null,
        p_description: t.note.trim() || null,
        p_payment_method: null,
        p_receipt_path: uploadedPath ?? null,
        p_receipt_mime_type: uploadedPath && validatedReceipt ? validatedReceipt.mimeType : null,
        p_receipt_size: uploadedPath && validatedReceipt ? validatedReceipt.size : null,
        p_receipt_uploaded_at: uploadedAt,
      });
      if (error) {
        if (uploadedPath) {
          const { error: cleanupError } = await supabase.storage
            .from(RECEIPT_BUCKET)
            .remove([uploadedPath]);
          if (cleanupError) {
            console.error("[Receipt] Gagal membersihkan file setelah insert transaksi gagal:", {
              path: uploadedPath,
              cleanupError,
            });
            const baseErr = formatReceiptError(error, "Gagal menyimpan transaksi.");
            throw new Error(
              `${baseErr.message} (Peringatan: pembersihan file nota gagal untuk ${uploadedPath}).`,
            );
          }
        }
        throw formatReceiptError(error, "Gagal menyimpan transaksi.");
      }
    },
    onSuccess: done,
  });
}

export function useUpdateTransaction() {
  const done = useInvalidate("transactions");
  return useMutation({
    mutationFn: async (t: Transaction) => {
      await validateTransactionInput(t);
      const userId = await uid();
      await assertNotCreditInstallmentTransaction(t.id, userId, "update");
      if (t.type === "pemasukan" && t.receiptPath) {
        throw new Error("Hapus nota terlebih dahulu sebelum mengubah transaksi menjadi pemasukan.");
      }
      const { error } = await supabase.rpc("update_transaction", {
        p_transaction_id: t.id,
        p_type: DB_TYPE[t.type],
        p_amount: t.amount,
        p_transaction_date: t.date,
        p_category_id: t.categoryId || null,
        p_description: t.note.trim() || null,
      });
      if (error) throw formatReceiptError(error, "Gagal memperbarui transaksi.");
    },
    onSuccess: done,
  });
}

export type DeleteTransactionInput = string | { id: string; receiptPath?: string | null };

export function useDeleteTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: DeleteTransactionInput,
    ): Promise<{ cleanupWarning?: string } | void> => {
      const id = typeof input === "string" ? input : input.id;
      const receiptPath = typeof input === "string" ? null : (input.receiptPath ?? null);

      const userId = await uid();
      await assertNotCreditInstallmentTransaction(id, userId, "delete");
      const { error } = await supabase.rpc("delete_transaction", {
        p_transaction_id: id,
      });
      if (error) throw formatReceiptError(error, "Gagal menghapus transaksi.");

      if (receiptPath) {
        try {
          assertReceiptPathOwnedByUser(receiptPath, userId);
          const { error: cleanupError } = await supabase.storage
            .from(RECEIPT_BUCKET)
            .remove([receiptPath]);
          if (cleanupError) {
            console.warn("[Receipt] Gagal membersihkan file nota setelah transaksi dihapus:", {
              path: receiptPath,
              cleanupError,
            });
            return {
              cleanupWarning:
                "Transaksi terhapus, namun pembersihan file nota di penyimpanan gagal.",
            };
          }
        } catch (cleanupErr) {
          console.warn("[Receipt] Pembersihan file nota dilewati/gagal:", cleanupErr);
          return {
            cleanupWarning: "Transaksi terhapus, namun pembersihan file nota di penyimpanan gagal.",
          };
        }
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["credit_installments"] });
      qc.invalidateQueries({ queryKey: ["credit_simulations"] });
    },
  });
}

export async function createReceiptSignedUrl(receiptPath: string): Promise<{
  signedUrl: string;
  expiresAt: number;
}> {
  const userId = await uid();
  assertReceiptPathOwnedByUser(receiptPath, userId);

  const { data, error } = await supabase.storage
    .from(RECEIPT_BUCKET)
    .createSignedUrl(receiptPath, RECEIPT_SIGNED_URL_TTL_SECONDS);

  if (error || !data?.signedUrl) {
    throw formatReceiptError(error, "Gagal membuat tautan sementara untuk membuka nota.");
  }

  return {
    signedUrl: data.signedUrl,
    expiresAt: Date.now() + RECEIPT_SIGNED_URL_TTL_SECONDS * 1000,
  };
}

export function useCreateReceiptSignedUrl() {
  return useMutation({
    mutationFn: (receiptPath: string) => createReceiptSignedUrl(receiptPath),
  });
}

/**
 * Upload or replace a receipt on an expense transaction (including credit installment expenses).
 * Strictly updates ONLY the four `receipt_*` columns and never modifies core fields or credit_installments.
 */
export function useReplaceTransactionReceipt() {
  const done = useInvalidate("transactions");
  return useMutation({
    mutationFn: async (input: {
      transactionId: string;
      file: File;
    }): Promise<{
      receiptPath: string;
      receiptMimeType: string;
      receiptSize: number;
      receiptUploadedAt: string;
      cleanupWarning?: string;
    }> => {
      const validated = await validateReceiptFile(input.file);
      const userId = await uid();

      const { data: existing, error: fetchError } = await supabase
        .from("transactions")
        .select("id,type,user_id,receipt_path")
        .eq("id", input.transactionId)
        .eq("user_id", userId)
        .single();

      if (fetchError || !existing) {
        throw formatReceiptError(fetchError, "Transaksi tidak ditemukan.");
      }
      if (toTxType(existing.type) !== "pengeluaran") {
        throw new Error("Upload nota hanya tersedia untuk transaksi pengeluaran.");
      }

      const newPath = buildReceiptStoragePath(userId, validated.extension);
      const { error: uploadError } = await supabase.storage
        .from(RECEIPT_BUCKET)
        .upload(newPath, input.file, {
          contentType: validated.mimeType,
          upsert: false,
        });

      if (uploadError) {
        throw formatReceiptError(uploadError, "Gagal mengunggah file nota baru.");
      }

      const uploadedAt = new Date().toISOString();
      const { error: updateError } = await supabase.rpc("update_transaction_receipt", {
        p_transaction_id: input.transactionId,
        p_receipt_path: newPath,
        p_receipt_mime_type: validated.mimeType,
        p_receipt_size: validated.size,
        p_receipt_uploaded_at: uploadedAt,
      });

      if (updateError) {
        const { error: rollbackError } = await supabase.storage
          .from(RECEIPT_BUCKET)
          .remove([newPath]);
        if (rollbackError) {
          console.error("[Receipt] Gagal menghapus file baru setelah update metadata DB gagal:", {
            path: newPath,
            rollbackError,
          });
          const baseErr = formatReceiptError(updateError, "Gagal memperbarui metadata nota.");
          throw new Error(
            `${baseErr.message} (Peringatan: pembersihan file baru gagal untuk ${newPath}).`,
          );
        }
        throw formatReceiptError(updateError, "Gagal memperbarui metadata nota.");
      }

      let cleanupWarning: string | undefined;
      const oldPath = existing.receipt_path;
      if (oldPath && oldPath !== newPath) {
        try {
          assertReceiptPathOwnedByUser(oldPath, userId);
          const { error: removeOldError } = await supabase.storage
            .from(RECEIPT_BUCKET)
            .remove([oldPath]);
          if (removeOldError) {
            console.warn("[Receipt] Nota diganti, namun gagal menghapus file lama:", {
              oldPath,
              removeOldError,
            });
            cleanupWarning =
              "Nota baru tersimpan, namun file nota lama gagal dihapus dari penyimpanan.";
          }
        } catch (err) {
          console.warn("[Receipt] Pembersihan file nota lama gagal:", err);
          cleanupWarning =
            "Nota baru tersimpan, namun file nota lama gagal dihapus dari penyimpanan.";
        }
      }

      return {
        receiptPath: newPath,
        receiptMimeType: validated.mimeType,
        receiptSize: validated.size,
        receiptUploadedAt: uploadedAt,
        ...(cleanupWarning ? { cleanupWarning } : {}),
      };
    },
    onSuccess: done,
  });
}

/**
 * Delete a receipt from Storage first, then clear ONLY the four `receipt_*` columns.
 * Never deletes the transaction row and never alters core fields or credit_installments.
 */
export function useDeleteTransactionReceipt() {
  const done = useInvalidate("transactions");
  return useMutation({
    mutationFn: async (input: { transactionId: string }) => {
      const userId = await uid();

      const { data: existing, error: fetchError } = await supabase
        .from("transactions")
        .select("id,type,user_id,receipt_path")
        .eq("id", input.transactionId)
        .eq("user_id", userId)
        .single();

      if (fetchError || !existing) {
        throw formatReceiptError(fetchError, "Transaksi tidak ditemukan.");
      }
      if (!existing.receipt_path) {
        throw new Error("Transaksi ini tidak memiliki nota.");
      }

      assertReceiptPathOwnedByUser(existing.receipt_path, userId);

      // 1. Delete Storage file FIRST; if it fails, keep DB metadata intact.
      const { error: removeError } = await supabase.storage
        .from(RECEIPT_BUCKET)
        .remove([existing.receipt_path]);

      if (removeError) {
        throw formatReceiptError(
          removeError,
          "Gagal menghapus file nota dari penyimpanan. Metadata nota dan transaksi tetap dipertahankan.",
        );
      }

      // 2. Clear ONLY the four receipt_* columns via RPC without deleting the transaction.
      const { error: updateError } = await supabase.rpc("update_transaction_receipt", {
        p_transaction_id: input.transactionId,
        p_receipt_path: null,
        p_receipt_mime_type: null,
        p_receipt_size: null,
        p_receipt_uploaded_at: null,
      });

      if (updateError) {
        throw formatReceiptError(
          updateError,
          "File nota sudah terhapus di penyimpanan, namun pembaruan metadata transaksi gagal.",
        );
      }
    },
    onSuccess: done,
  });
}

export function useAddGoal() {
  const done = useInvalidate("savings_goals");
  return useMutation({
    mutationFn: async (g: { name: string; target: number; deadline?: string | undefined }) => {
      const { error } = await supabase.from("savings_goals").insert({
        user_id: await uid(),
        name: g.name,
        target_amount: g.target,
        target_date: g.deadline ?? null,
      });
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useDeleteGoal() {
  const done = useInvalidate("savings_goals");
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("savings_goals").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useUpdateGoal() {
  const done = useInvalidate("savings_goals");
  return useMutation({
    mutationFn: async (g: {
      id: string;
      name?: string;
      target?: number;
      deadline?: string | null;
    }) => {
      const { error } = await supabase
        .from("savings_goals")
        .update({
          ...(g.name !== undefined ? { name: g.name } : {}),
          ...(g.target !== undefined ? { target_amount: g.target } : {}),
          ...(g.deadline !== undefined ? { target_date: g.deadline } : {}),
        })
        .eq("id", g.id)
        .eq("user_id", await uid());
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export type {
  CreditType,
  CreditMethod,
  CreditRateType,
  CreditRatePeriodInput,
  CreditInstallmentInput,
  CreditSimulationInput,
};

function formatCreditRpcError(err: unknown, fallback: string): Error {
  const pgErr = err as { code?: string; message?: string } | null;
  const code = pgErr?.code;
  const message = pgErr?.message ?? (err instanceof Error ? err.message : "");
  const lower = message.toLowerCase();

  if (
    code === "PGRST202" ||
    code === "42883" ||
    (lower.includes("could not find the function") && lower.includes("credit_simulation"))
  ) {
    return new Error(
      "Fungsi database CRUD simulasi kredit belum tersedia. Jalankan migrasi SQL simulasi kredit terlebih dahulu.",
    );
  }

  if (code === "42501" && lower.includes("permission denied")) {
    return new Error("Anda tidak memiliki izin untuk menjalankan operasi simulasi kredit ini.");
  }

  if (err instanceof Error) return err;
  return new Error(message || fallback);
}

export function useCreditSimulations() {
  return useQuery({
    queryKey: ["credit_simulations"],
    queryFn: async () => {
      const userId = await uid();
      const { data, error } = await supabase
        .from("credit_simulations")
        .select(
          `
  *,
  credit_rate_periods (*),
  credit_installments (*)
`,
        )
        .eq("user_id", userId)
        .order("created_at", { ascending: false });

      if (error) throw error;
      return data.map((sim) => ({
        ...sim,
        credit_rate_periods: [...(sim.credit_rate_periods ?? [])].sort(
          (a, b) => a.period_order - b.period_order,
        ),
        credit_installments: [...(sim.credit_installments ?? [])].sort(
          (a, b) => a.installment_number - b.installment_number,
        ),
      }));
    },
  });
}

export function useAddCreditSimulation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreditSimulationInput): Promise<{ id: string }> => {
      validateCreditSimulationInput(input);
      await uid();

      const { data, error } = await supabase.rpc("create_credit_simulation", {
        p_name: input.name.trim(),
        p_credit_type: input.credit_type,
        p_asset_price: input.asset_price,
        p_down_payment: input.down_payment,
        p_principal_amount: input.principal_amount,
        p_tenor_months: input.tenor_months,
        p_calculation_method: input.calculation_method,
        p_start_date: input.start_date,
        p_periods: input.periods,
        p_installments: input.installments,
      });

      if (error || !data) {
        throw formatCreditRpcError(error, "Gagal menyimpan simulasi kredit.");
      }

      return { id: data };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["credit_simulations"] });
      qc.invalidateQueries({ queryKey: ["credit_installments"] });
    },
  });
}

export type UpdateCreditSimulationInput = {
  id: string;
  metadataOnly: boolean;
  input: CreditSimulationInput;
};

export function useUpdateCreditSimulation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      metadataOnly,
      input,
    }: UpdateCreditSimulationInput): Promise<{ id: string }> => {
      if (!id) {
        throw new Error("ID simulasi kredit tidak valid.");
      }
      validateCreditSimulationInput(input, { metadataOnly });
      await uid();

      const rpcArgs = metadataOnly
        ? {
            p_simulation_id: id,
            p_name: input.name.trim(),
            p_credit_type: input.credit_type,
          }
        : {
            p_simulation_id: id,
            p_name: input.name.trim(),
            p_credit_type: input.credit_type,
            p_asset_price: input.asset_price,
            p_down_payment: input.down_payment,
            p_principal_amount: input.principal_amount,
            p_tenor_months: input.tenor_months,
            p_calculation_method: input.calculation_method,
            p_start_date: input.start_date,
            p_periods: input.periods,
            p_installments: input.installments,
          };

      const { data, error } = await supabase.rpc("update_credit_simulation", rpcArgs);
      if (error) {
        throw formatCreditRpcError(error, "Gagal memperbarui simulasi kredit.");
      }

      return { id: data ?? id };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["credit_simulations"] });
      qc.invalidateQueries({ queryKey: ["credit_installments"] });
    },
  });
}

export type DeleteCreditSimulationInput = string | { id: string; hasPaid?: boolean };

export function useDeleteCreditSimulation() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (input: DeleteCreditSimulationInput) => {
      const id = typeof input === "string" ? input : input.id;
      const hasPaid = typeof input === "string" ? false : Boolean(input.hasPaid);

      if (!id) {
        throw new Error("ID simulasi kredit tidak valid.");
      }
      if (hasPaid) {
        throw new Error(
          "Simulasi kredit tidak dapat dihapus karena sudah memiliki cicilan yang dibayar (PAID).",
        );
      }

      await uid();

      const { error } = await supabase.rpc("delete_credit_simulation", {
        p_simulation_id: id,
      });

      if (error) {
        throw formatCreditRpcError(error, "Gagal menghapus simulasi kredit.");
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["credit_simulations"] });
      qc.invalidateQueries({ queryKey: ["credit_installments"] });
    },
  });
}

export function usePayCreditInstallment() {
  const done = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      installmentId: string;
      paymentDate?: string;
      paymentMethod?: string;
    }) => {
      const { data, error } = await supabase.rpc("pay_credit_installment", {
        p_installment_id: input.installmentId,
        p_payment_date: input.paymentDate ?? new Date().toISOString().slice(0, 10),
        p_payment_method: input.paymentMethod ?? "TRANSFER",
      });

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      done.invalidateQueries({ queryKey: ["credit_installments"] });
      done.invalidateQueries({ queryKey: ["credit_simulations"] });
      done.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useCreditInstallments() {
  return useQuery({
    queryKey: ["credit_installments"],
    queryFn: async () => {
      const userId = await uid();
      const { data, error } = await supabase
        .from("credit_installments")
        .select("*")
        .eq("user_id", userId)
        .order("due_date", { ascending: true });

      if (error) throw error;
      return data;
    },
  });
}

export type UserProfile = {
  id: string;
  email: string;
  fullName: string;
  role: string;
  isActive: boolean;
  createdAt: string;
};

export function useProfile() {
  return useQuery({
    queryKey: ["profile"],
    queryFn: async (): Promise<UserProfile> => {
      const { data: authData, error: authError } = await supabase.auth.getUser();
      if (authError || !authData.user) {
        throw new Error("Sesi berakhir, silakan masuk kembali.");
      }
      const user = authData.user;
      const { data, error } = await supabase
        .from("profiles")
        .select("id,full_name,role,is_active,created_at")
        .eq("id", user.id)
        .single();
      if (error) throw error;
      return {
        id: data.id,
        email: user.email ?? "",
        fullName: data.full_name ?? "",
        role: data.role,
        isActive: data.is_active,
        createdAt: data.created_at,
      };
    },
  });
}

export function useUpdateProfileName() {
  const done = useInvalidate("profile");
  return useMutation({
    mutationFn: async (fullName: string) => {
      const clean = fullName.trim();
      if (!clean) {
        throw new Error("Nama lengkap wajib diisi.");
      }
      if (clean.length > 80) {
        throw new Error("Nama lengkap maksimal 80 karakter.");
      }
      const userId = await uid();
      const { error } = await supabase
        .from("profiles")
        .update({ full_name: clean })
        .eq("id", userId);
      if (error) throw error;
    },
    onSuccess: done,
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: async (newPassword: string) => {
      if (newPassword.length < 8) {
        throw new Error("Kata sandi baru minimal 8 karakter.");
      }
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
    },
  });
}

export function useDebts() {
  return useQuery({
    queryKey: ["debts"],
    queryFn: async (): Promise<DebtRecord[]> => {
      const userId = await uid();
      const { data, error } = await supabase
        .from("debts")
        .select(
          `
          id,kind,counterparty_name,counterparty_phone,description,
          total_amount,paid_amount,due_date,status,created_at,
          debt_payments (id,debt_id,amount,payment_date,note,transaction_id,created_at)
        `,
        )
        .eq("user_id", userId)
        .order("created_at", { ascending: false });

      if (error) throw error;

      return (data ?? []).map((row) => {
        const total = Number(row.total_amount);
        const paid = Number(row.paid_amount);
        return {
          id: row.id,
          kind: (row.kind === "PIUTANG" ? "PIUTANG" : "UTANG") as DebtKind,
          counterpartyName: row.counterparty_name,
          counterpartyPhone: row.counterparty_phone ?? "",
          description: row.description ?? "",
          totalAmount: total,
          paidAmount: paid,
          remainingAmount: Math.max(0, total - paid),
          dueDate: row.due_date ?? null,
          status: row.status as DebtStatus,
          createdAt: row.created_at,
          payments: [...(row.debt_payments ?? [])]
            .sort((a, b) => b.payment_date.localeCompare(a.payment_date))
            .map((p) => ({
              id: p.id,
              debtId: p.debt_id,
              amount: Number(p.amount),
              paymentDate: p.payment_date,
              note: p.note ?? "",
              transactionId: p.transaction_id ?? null,
              createdAt: p.created_at,
            })),
        };
      });
    },
  });
}

export function useAddDebt() {
  const done = useInvalidate("debts");
  return useMutation({
    mutationFn: async (input: {
      kind: DebtKind;
      counterpartyName: string;
      counterpartyPhone?: string;
      description?: string;
      totalAmount: number;
      dueDate?: string;
    }) => {
      const cleanName = input.counterpartyName.trim();
      if (!cleanName) throw new Error("Nama pihak wajib diisi.");
      if (!Number.isFinite(input.totalAmount) || input.totalAmount <= 0) {
        throw new Error("Nominal utang/piutang harus lebih dari 0.");
      }
      if (input.dueDate && !isValidDateISO(input.dueDate)) {
        throw new Error("Tanggal jatuh tempo tidak valid.");
      }
      const userId = await uid();
      const { error } = await supabase.from("debts").insert({
        user_id: userId,
        kind: input.kind,
        counterparty_name: cleanName,
        counterparty_phone: input.counterpartyPhone?.trim() || null,
        description: input.description?.trim() || null,
        total_amount: input.totalAmount,
        due_date: input.dueDate || null,
      });
      if (error) throw formatReceiptError(error, "Gagal mencatat utang/piutang.");
    },
    onSuccess: done,
  });
}

export function useDeleteDebt() {
  const done = useInvalidate("debts");
  return useMutation({
    mutationFn: async (id: string) => {
      const userId = await uid();
      const { error } = await supabase.from("debts").delete().eq("id", id).eq("user_id", userId);
      if (error) throw formatReceiptError(error, "Gagal menghapus catatan utang/piutang.");
    },
    onSuccess: done,
  });
}

export function useRecordDebtPayment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      debtId: string;
      amount: number;
      paymentDate: string;
      note?: string;
      syncTransaction: boolean;
    }) => {
      if (!Number.isFinite(input.amount) || input.amount <= 0) {
        throw new Error("Nominal pembayaran harus lebih dari 0.");
      }
      if (!isValidDateISO(input.paymentDate)) {
        throw new Error("Tanggal pembayaran tidak valid.");
      }
      await uid();
      const { error } = await supabase.rpc("record_debt_payment", {
        p_debt_id: input.debtId,
        p_amount: input.amount,
        p_payment_date: input.paymentDate,
        p_note: input.note?.trim() || null,
        p_sync_transaction: input.syncTransaction,
      });
      if (error) throw formatReceiptError(error, "Gagal mencatat pembayaran utang/piutang.");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["debts"] });
      qc.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}
