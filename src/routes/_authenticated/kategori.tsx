import { createFileRoute } from "@tanstack/react-router";
import { Tags } from "lucide-react";
import { AppShell, Card, Empty } from "@/components/AppShell";
import { useCategories } from "@/lib/db";

export const Route = createFileRoute("/_authenticated/kategori")({
  head: () => ({
    meta: [
      { title: "Kategori — MyFinance" },
      { name: "description", content: "Daftar kategori pemasukan dan pengeluaran." },
      { property: "og:title", content: "Kategori — MyFinance" },
      { property: "og:description", content: "Daftar kategori pemasukan dan pengeluaran." },
    ],
  }),
  component: Kategori,
});

function Kategori() {
  const { data: categories = [], isLoading, error } = useCategories();

  if (isLoading)
    return (
      <AppShell title="Kategori">
        <p className="text-sm text-muted-foreground">Memuat data…</p>
      </AppShell>
    );

  return (
    <AppShell title="Kategori">
      {error ? (
        <p className="rounded-xl bg-expense-soft p-4 text-sm text-expense">
          Gagal memuat kategori: {error.message}
        </p>
      ) : categories.length === 0 ? (
        <Empty
          icon={Tags}
          title="Belum ada kategori"
          text="Kategori dikelola oleh pengelola aplikasi dan akan tampil di sini."
        />
      ) : (
        <div className="grid gap-6 md:grid-cols-2">
          {(["pengeluaran", "pemasukan"] as const).map((t) => (
            <Card key={t}>
              <h3 className="font-semibold capitalize">{t}</h3>
              <ul className="mt-3 space-y-2">
                {categories
                  .filter((c) => c.type === t)
                  .map((c) => (
                    <li
                      key={c.id}
                      className="flex items-center gap-2 rounded-xl bg-muted px-4 py-2.5 text-sm"
                    >
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${t === "pemasukan" ? "bg-income" : "bg-expense"}`}
                      />
                      {c.name}
                    </li>
                  ))}
                {!categories.some((c) => c.type === t) && (
                  <li className="text-sm text-muted-foreground">Belum ada.</li>
                )}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </AppShell>
  );
}
