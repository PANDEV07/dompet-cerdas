import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Tags, Trash2 } from "lucide-react";
import { AppShell, Card, Empty, btnCls, inputCls } from "@/components/AppShell";
import { actions, useFinance, type TxType } from "@/lib/finance";

export const Route = createFileRoute("/_authenticated/kategori")({
  head: () => ({
    meta: [
      { title: "Kategori — MyFinance" },
      { name: "description", content: "Kelola kategori pemasukan dan pengeluaran." },
      { property: "og:title", content: "Kategori — MyFinance" },
      { property: "og:description", content: "Kelola kategori pemasukan dan pengeluaran." },
    ],
  }),
  component: Kategori,
});

function Kategori() {
  const { categories } = useFinance();
  const [name, setName] = useState("");
  const [type, setType] = useState<TxType>("pengeluaran");

  return (
    <AppShell title="Kategori">
      <Card>
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            actions.addCategory({ name: name.trim(), type });
            setName("");
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nama kategori, mis. Makan" className={inputCls} />
          <select value={type} onChange={(e) => setType(e.target.value as TxType)} className={`${inputCls} sm:w-48`}>
            <option value="pengeluaran">Pengeluaran</option>
            <option value="pemasukan">Pemasukan</option>
          </select>
          <button className={btnCls}>Tambah</button>
        </form>
      </Card>

      {categories.length === 0 ? (
        <div className="mt-6"><Empty icon={Tags} title="Belum ada kategori" text="Buat kategori agar transaksi Anda lebih mudah dianalisis." /></div>
      ) : (
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          {(["pengeluaran", "pemasukan"] as const).map((t) => (
            <Card key={t}>
              <h3 className="font-semibold capitalize">{t}</h3>
              <ul className="mt-3 space-y-2">
                {categories.filter((c) => c.type === t).map((c) => (
                  <li key={c.id} className="flex items-center justify-between rounded-xl bg-muted px-4 py-2.5 text-sm">
                    <span className="flex items-center gap-2">
                      <span className={`h-2.5 w-2.5 rounded-full ${t === "pemasukan" ? "bg-income" : "bg-expense"}`} />{c.name}
                    </span>
                    <button onClick={() => actions.removeCategory(c.id)} aria-label="Hapus" className="text-muted-foreground hover:text-destructive">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
                {!categories.some((c) => c.type === t) && <li className="text-sm text-muted-foreground">Belum ada.</li>}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </AppShell>
  );
}
