import { Link, useNavigate } from "@tanstack/react-router";
import {
  LayoutDashboard,
  PlusCircle,
  History,
  Tags,
  PiggyBank,
  LogOut,
  Wallet,
  Calculator,
} from "lucide-react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

const nav = [
  { to: "/dasbor", label: "Dasbor", icon: LayoutDashboard },
  { to: "/transaksi", label: "Catat", icon: PlusCircle },
  { to: "/riwayat", label: "Riwayat", icon: History },
  { to: "/kategori", label: "Kategori", icon: Tags },
  { to: "/tabungan", label: "Tabungan", icon: PiggyBank },
  { to: "/kredit", label: "Simulasi Kredit", icon: Calculator },
] as const;

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary text-primary-foreground">
        <Wallet className="h-5 w-5" />
      </span>
      <span
        className={`font-display text-xl font-bold ${light ? "text-sidebar-foreground" : "text-primary-deep"}`}
      >
        MyFinance
      </span>
    </div>
  );
}

export function AppShell({ title, children }: { title: string; children: ReactNode }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const signOut = async () => {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/masuk", replace: true });
  };
  return (
    <div className="min-h-screen md:flex">
      <aside className="hidden w-64 shrink-0 flex-col bg-sidebar p-5 md:flex md:sticky md:top-0 md:h-screen">
        <Logo light />
        <nav className="mt-10 flex flex-1 flex-col gap-1">
          {nav.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-sidebar-foreground/80 transition hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              activeProps={{ className: "bg-sidebar-accent text-sidebar-accent-foreground" }}
            >
              <Icon className="h-5 w-5" /> {label}
            </Link>
          ))}
        </nav>
        <button
          onClick={signOut}
          className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-sidebar-foreground/80 hover:bg-sidebar-accent"
        >
          <LogOut className="h-5 w-5" /> Keluar
        </button>
      </aside>

      <div className="flex-1 pb-24 md:pb-0">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b bg-background/90 px-4 py-3 backdrop-blur md:px-8 md:py-5">
          <div className="md:hidden">
            <Logo />
          </div>
          <h1 className="hidden text-2xl font-bold md:block">{title}</h1>
          <button onClick={signOut} className="text-muted-foreground md:hidden" aria-label="Keluar">
            <LogOut className="h-5 w-5" />
          </button>
        </header>
        <main className="mx-auto max-w-6xl px-4 py-5 md:px-8 md:py-8">
          <h1 className="mb-4 text-xl font-bold md:hidden">{title}</h1>
          {children}
        </main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-6 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden">
        {nav.map(({ to, label, icon: Icon }) => (
          <Link
            key={to}
            to={to}
            className="flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium text-muted-foreground"
            activeProps={{ className: "text-primary" }}
          >
            <Icon className="h-5 w-5" /> {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border bg-card p-5 shadow-soft ${className}`}>{children}</div>
  );
}

export function Empty({
  icon: Icon,
  title,
  text,
  action,
}: {
  icon: typeof Wallet;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed bg-card px-6 py-12 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-full bg-primary-soft text-primary">
        <Icon className="h-7 w-7" />
      </span>
      <h3 className="mt-4 font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export const inputCls =
  "w-full rounded-xl border border-input bg-card px-4 py-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-ring/25";
export const btnCls =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary-deep disabled:opacity-50";
