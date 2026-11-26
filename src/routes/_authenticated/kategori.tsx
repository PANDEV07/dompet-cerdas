import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Lock, Pencil, Plus, Tags, Trash2 } from "lucide-react";
import { AppShell, Card, Empty, btnCls, inputCls, secondaryBtnCls } from "@/components/AppShell";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CATEGORY_NAME_MAX_LENGTH,
  normalizeCategoryName,
  validateCategoryName,
  type Category,
  type TxType,
} from "@/lib/finance";
import {
  useAddCategory,
  useCategoriesWithMeta,
  useDeleteCategory,
  useTransactions,
  useUpdateCategory,
} from "@/lib/db";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/kategori")({
  head: () => ({
    meta: [
      { title: "Kategori — MyFinance" },
      { name: "description", content: "Kelola kategori pemasukan dan pengeluaran Anda." },
      { property: "og:title", content: "Kategori — MyFinance" },
      { property: "og:description", content: "Kelola kategori pemasukan dan pengeluaran Anda." },
    ],
  }),
  component: Kategori,
});

export function Kategori() {
  const { data: categoriesMeta, isLoading, error } = useCategoriesWithMeta();
  const categories = categoriesMeta?.categories ?? [];
  const isHybridSchemaReady = categoriesMeta?.isHybridSchemaReady ?? true;
  const { data: transactions = [] } = useTransactions();
  const addCategory = useAddCategory();

  const isAddingRef = useRef(false);
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<TxType>("pengeluaran");
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<Category | null>(null);

  const usageCountByCategoryId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.categoryId) {
        counts.set(tx.categoryId, (counts.get(tx.categoryId) ?? 0) + 1);
      }
    }
    return counts;
  }, [transactions]);

  const systemCount = categories.filter((c) => c.isSystem).length;
  const personalCount = categories.length - systemCount;

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isHybridSchemaReady) {
      toast.error(
        "Fitur kelola kategori pribadi belum aktif karena migrasi database kategori hybrid belum dijalankan.",
      );
      return;
    }
    if (isAddingRef.current || addCategory.isPending) return;

    const checked = validateCategoryName(newName);
    if (!checked.valid) {
      toast.error(checked.error);
      return;
    }

    const normalized = normalizeCategoryName(checked.name);
    const duplicate = categories.find(
      (c) => c.type === newType && normalizeCategoryName(c.name) === normalized,
    );
    if (duplicate) {
      toast.error(
        duplicate.isSystem
          ? "Nama kategori sudah digunakan oleh kategori bawaan sistem."
          : "Nama kategori sudah digunakan pada jenis yang sama.",
      );
      return;
    }

    isAddingRef.current = true;
    try {
      await addCategory.mutateAsync({ name: checked.name, type: newType });
      setNewName("");
      toast.success("Kategori berhasil ditambahkan");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menambah kategori.");
    } finally {
      isAddingRef.current = false;
    }
  };

  if (isLoading)
    return (
      <AppShell
        title="Kategori"
        subtitle="Atur pos pemasukan dan pengeluaran bawaan maupun pribadi Anda."
      >
        <p className="text-sm text-muted-foreground">Memuat data…</p>
      </AppShell>
    );

  return (
    <AppShell
      title="Kategori"
      subtitle="Atur pos pemasukan dan pengeluaran bawaan maupun pribadi Anda."
    >
      {error ? (
        <p className="rounded-2xl border border-rose-200 bg-expense-soft p-4 text-sm text-expense">
          Gagal memuat kategori: {error.message}
        </p>
      ) : (
        <div className="space-y-6">
          {/* Summary KPI Strip */}
          <div className="grid gap-3 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">Total Kategori</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-foreground">
                {categories.length} pos
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">Kategori Bawaan Sistem</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-foreground">
                {systemCount} pos
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-muted-foreground">Kategori Pribadi Anda</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums text-primary">
                {personalCount} pos
              </p>
            </Card>
          </div>

          <Card>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-foreground">Tambah Kategori Pribadi</h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Kategori pribadi hanya terlihat oleh Anda. Kategori bawaan sistem tidak dapat
                  diubah atau dihapus.
                </p>
              </div>
              <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground">
                {newName.trim().length}/{CATEGORY_NAME_MAX_LENGTH} karakter
              </span>
            </div>

            {!isHybridSchemaReady && (
              <p
                role="status"
                className="mb-4 rounded-xl border border-amber-300/60 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
              >
                Mode baca saja: database belum menjalankan migrasi kategori hybrid (kolom{" "}
                <code className="font-mono">is_system</code> &amp;{" "}
                <code className="font-mono">user_id</code>). Daftar kategori bawaan tetap
                ditampilkan, sedangkan fitur tambah/edit/hapus kategori pribadi akan aktif otomatis
                setelah migrasi database dijalankan.
              </p>
            )}

            <form
              onSubmit={handleAddSubmit}
              className="grid gap-3 md:grid-cols-[1fr_200px_auto] md:items-end"
            >
              <label className="block space-y-1.5">
                <span className="text-sm font-semibold">Nama kategori</span>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  disabled={!isHybridSchemaReady}
                  placeholder="Contoh: Kopi, Freelance, Zakat"
                  aria-label="Nama kategori baru"
                  className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-60`}
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-sm font-semibold">Jenis</span>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as TxType)}
                  disabled={!isHybridSchemaReady}
                  aria-label="Jenis kategori baru"
                  className={`${inputCls} disabled:cursor-not-allowed disabled:opacity-60`}
                >
                  <option value="pengeluaran">Pengeluaran</option>
                  <option value="pemasukan">Pemasukan</option>
                </select>
              </label>

              <button
                type="submit"
                disabled={!isHybridSchemaReady || addCategory.isPending}
                className={`${btnCls} w-full md:w-auto`}
              >
                <Plus className="h-4 w-4" />
                {addCategory.isPending ? "Menyimpan…" : "Tambah kategori"}
              </button>
            </form>
          </Card>

          {categories.length === 0 ? (
            <Empty
              icon={Tags}
              title="Belum ada kategori"
              text="Tambahkan kategori pribadi pertama Anda melalui formulir di atas."
            />
          ) : (
            <div className="grid gap-5 md:grid-cols-2">
              {(["pengeluaran", "pemasukan"] as const).map((t) => {
                const isIncome = t === "pemasukan";
                const items = categories
                  .filter((c) => c.type === t)
                  .sort((a, b) => {
                    if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
                    return a.name.localeCompare(b.name, "id");
                  });

                return (
                  <Card key={t} className="overflow-hidden p-0">
                    <div className="flex items-center justify-between border-b border-border/70 bg-muted/35 px-5 py-4">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`grid h-8 w-8 place-items-center rounded-xl ${
                            isIncome
                              ? "bg-income-soft text-income"
                              : "bg-expense-soft text-expense"
                          }`}
                        >
                          {isIncome ? (
                            <ArrowDownLeft className="h-4 w-4" />
                          ) : (
                            <ArrowUpRight className="h-4 w-4" />
                          )}
                        </span>
                        <h3 className="text-base font-bold capitalize text-foreground">{t}</h3>
                      </div>
                      <span className="rounded-full bg-card px-2.5 py-0.5 text-xs font-semibold text-muted-foreground">
                        {items.length} kategori
                      </span>
                    </div>

                    <ul className="divide-y divide-border/60 px-5 py-2">
                      {items.map((c) => {
                        const usageCount = usageCountByCategoryId.get(c.id) ?? 0;
                        const isUsed = usageCount > 0;

                        return (
                          <li
                            key={c.id}
                            className="flex items-center justify-between gap-2 py-3 text-sm"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <span
                                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                                  isIncome ? "bg-income" : "bg-expense"
                                }`}
                              />
                              <span className="truncate font-semibold text-foreground">
                                {c.name}
                              </span>
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                  c.isSystem
                                    ? "bg-muted text-muted-foreground"
                                    : "bg-primary-soft text-primary"
                                }`}
                              >
                                {c.isSystem ? "Bawaan" : "Pribadi"}
                              </span>
                              {!c.isSystem && isUsed && (
                                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                                  Dipakai ({usageCount})
                                </span>
                              )}
                            </div>

                            {c.isSystem ? (
                              <span
                                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground/70"
                                title="Kategori bawaan sistem tidak dapat diubah atau dihapus"
                                aria-label="Kategori bawaan terkunci"
                              >
                                <Lock className="h-3.5 w-3.5" />
                              </span>
                            ) : (
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setEditingCategory(c)}
                                  aria-label={`Edit kategori ${c.name}`}
                                  className="grid h-8 w-8 place-items-center rounded-xl text-muted-foreground transition hover:bg-primary-soft hover:text-primary"
                                >
                                  <Pencil className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isUsed) {
                                      toast.error(
                                        "Kategori ini sudah digunakan pada transaksi dan tidak dapat dihapus.",
                                      );
                                      return;
                                    }
                                    setDeletingCategory(c);
                                  }}
                                  aria-label={`Hapus kategori ${c.name}`}
                                  className={`grid h-8 w-8 place-items-center rounded-xl transition ${
                                    isUsed
                                      ? "text-muted-foreground/45 hover:bg-muted hover:text-muted-foreground"
                                      : "text-muted-foreground hover:bg-expense-soft hover:text-destructive"
                                  }`}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            )}
                          </li>
                        );
                      })}
                      {items.length === 0 && (
                        <li className="py-4 text-sm text-muted-foreground">Belum ada.</li>
                      )}
                    </ul>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}

      {editingCategory && (
        <EditCategoryDialog
          key={editingCategory.id}
          category={editingCategory}
          categories={categories}
          isUsed={(usageCountByCategoryId.get(editingCategory.id) ?? 0) > 0}
          onClose={() => setEditingCategory(null)}
        />
      )}

      {deletingCategory && (
        <DeleteCategoryDialog
          key={deletingCategory.id}
          category={deletingCategory}
          onClose={() => setDeletingCategory(null)}
        />
      )}
    </AppShell>
  );
}

function EditCategoryDialog({
  category,
  categories,
  isUsed,
  onClose,
}: {
  category: Category;
  categories: Category[];
  isUsed: boolean;
  onClose: () => void;
}) {
  const updateCategory = useUpdateCategory();
  const isSubmittingRef = useRef(false);
  const [name, setName] = useState(category.name);
  const [type, setType] = useState<TxType>(category.type);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingRef.current || updateCategory.isPending) return;

    const checked = validateCategoryName(name);
    if (!checked.valid) {
      toast.error(checked.error);
      return;
    }

    if (isUsed && type !== category.type) {
      toast.error("Jenis kategori tidak dapat diubah karena sudah digunakan pada transaksi.");
      return;
    }

    const normalized = normalizeCategoryName(checked.name);
    const duplicate = categories.find(
      (c) =>
        c.id !== category.id &&
        c.type === type &&
        normalizeCategoryName(c.name) === normalized,
    );
    if (duplicate) {
      toast.error(
        duplicate.isSystem
          ? "Nama kategori sudah digunakan oleh kategori bawaan sistem."
          : "Nama kategori sudah digunakan pada jenis yang sama.",
      );
      return;
    }

    isSubmittingRef.current = true;
    try {
      await updateCategory.mutateAsync({
        id: category.id,
        name: checked.name,
        type: isUsed ? category.type : type,
      });
      toast.success("Kategori diperbarui");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal memperbarui kategori.");
    } finally {
      isSubmittingRef.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !updateCategory.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit Kategori</DialogTitle>
          <DialogDescription>
            Perbarui nama atau jenis kategori pribadi Anda.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Nama kategori</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="Edit nama kategori"
              className={inputCls}
            />
            <span className="block text-xs text-muted-foreground">
              {name.trim().length}/{CATEGORY_NAME_MAX_LENGTH} karakter
            </span>
          </label>

          <div className="space-y-1.5">
            <span className="block text-sm font-semibold">Jenis kategori</span>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
              {(["pengeluaran", "pemasukan"] as const).map((t) => (
                <button
                  type="button"
                  key={t}
                  disabled={isUsed}
                  onClick={() => {
                    if (isUsed) return;
                    setType(t);
                  }}
                  className={`rounded-lg py-2 text-sm font-semibold capitalize transition disabled:cursor-not-allowed disabled:opacity-60 ${
                    type === t
                      ? t === "pemasukan"
                        ? "bg-income text-white"
                        : "bg-expense text-white"
                      : "text-muted-foreground"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            {isUsed && (
              <p className="text-xs text-muted-foreground">
                Jenis kategori tidak dapat diubah karena sudah digunakan pada transaksi. Anda tetap
                dapat mengubah namanya.
              </p>
            )}
          </div>

          <div className="flex gap-2">
            <button type="submit" disabled={updateCategory.isPending} className={`${btnCls} flex-1`}>
              {updateCategory.isPending ? "Menyimpan…" : "Simpan perubahan"}
            </button>
            <DialogClose asChild>
              <button type="button" disabled={updateCategory.isPending} className={secondaryBtnCls}>
                Batal
              </button>
            </DialogClose>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteCategoryDialog({
  category,
  onClose,
}: {
  category: Category;
  onClose: () => void;
}) {
  const deleteCategory = useDeleteCategory();
  const isDeletingRef = useRef(false);

  const handleConfirmDelete = async () => {
    if (isDeletingRef.current || deleteCategory.isPending) return;

    isDeletingRef.current = true;
    try {
      await deleteCategory.mutateAsync(category.id);
      toast.success("Kategori dihapus");
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus kategori.");
    } finally {
      isDeletingRef.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !deleteCategory.isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Hapus Kategori</DialogTitle>
          <DialogDescription>
            Anda yakin ingin menghapus kategori pribadi{" "}
            <span className="font-semibold text-foreground">{category.name}</span>? Tindakan ini
            tidak dapat dibatalkan.
          </DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={deleteCategory.isPending}
            onClick={handleConfirmDelete}
            className="inline-flex flex-1 items-center justify-center rounded-xl bg-destructive px-5 py-2.5 text-sm font-semibold text-destructive-foreground transition hover:bg-destructive/90 disabled:opacity-50"
          >
            {deleteCategory.isPending ? "Menghapus…" : "Hapus kategori"}
          </button>
          <DialogClose asChild>
            <button type="button" disabled={deleteCategory.isPending} className={secondaryBtnCls}>
              Batal
            </button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
