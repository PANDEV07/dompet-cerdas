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
  ShieldCheck,
  Sparkles,
  Plus,
  Settings,
  Moon,
  Sun,
  FileSpreadsheet,
  FileText,
  BookUser,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { applyTheme, getSavedTheme, type ThemeMode } from "@/lib/theme";

type NavRoute =
  | "/dasbor"
  | "/transaksi"
  | "/riwayat"
  | "/kategori"
  | "/laporan"
  | "/utang-piutang"
  | "/invoice"
  | "/tabungan"
  | "/kredit"
  | "/pengaturan";

type NavItem = {
  to: NavRoute;
  label: string;
  shortLabel: string;
  icon: typeof Wallet;
};

type NavGroup = {
  group: string;
  items: readonly NavItem[];
};

const navGroups: readonly NavGroup[] = [
  {
    group: "Ringkasan",
    items: [{ to: "/dasbor", label: "Dasbor", shortLabel: "Dasbor", icon: LayoutDashboard }],
  },
  {
    group: "Dompet & Kas",
    items: [
      { to: "/transaksi", label: "Catat Transaksi", shortLabel: "Catat", icon: PlusCircle },
      { to: "/riwayat", label: "Riwayat Mutasi", shortLabel: "Riwayat", icon: History },
      { to: "/kategori", label: "Kategori", shortLabel: "Kategori", icon: Tags },
    ],
  },
  {
    group: "Laporan & Bisnis",
    items: [
      { to: "/laporan", label: "Laporan Keuangan", shortLabel: "Laporan", icon: FileSpreadsheet },
      { to: "/utang-piutang", label: "Utang & Piutang", shortLabel: "Utang", icon: BookUser },
      { to: "/invoice", label: "Buat Invoice", shortLabel: "Invoice", icon: FileText },
    ],
  },
  {
    group: "Perencanaan",
    items: [
      { to: "/tabungan", label: "Target Tabungan", shortLabel: "Tabungan", icon: PiggyBank },
      { to: "/kredit", label: "Simulasi Kredit", shortLabel: "Kredit", icon: Calculator },
    ],
  },
  {
    group: "Akun",
    items: [{ to: "/pengaturan", label: "Pengaturan", shortLabel: "Akun", icon: Settings }],
  },
];

const mobileNav: NavItem[] = [
  { to: "/dasbor", label: "Dasbor", shortLabel: "Dasbor", icon: LayoutDashboard },
  { to: "/transaksi", label: "Catat Transaksi", shortLabel: "Catat", icon: PlusCircle },
  { to: "/riwayat", label: "Riwayat Mutasi", shortLabel: "Riwayat", icon: History },
  { to: "/laporan", label: "Laporan Keuangan", shortLabel: "Laporan", icon: FileSpreadsheet },
  { to: "/tabungan", label: "Target Tabungan", shortLabel: "Tabungan", icon: PiggyBank },
  { to: "/kredit", label: "Simulasi Kredit", shortLabel: "Kredit", icon: Calculator },
];

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl shadow-sm ${
          light
            ? "bg-gradient-to-br from-sky-400 to-blue-600 text-white"
            : "bg-gradient-to-br from-blue-600 to-sky-500 text-white"
        }`}
      >
        <Wallet className="h-5 w-5" />
      </span>
      <div className="leading-tight">
        <span
          className={`block font-display text-lg font-bold tracking-tight ${
            light ? "text-white" : "text-foreground"
          }`}
        >
          MyFinance
        </span>
        <span
          className={`block text-[11px] font-medium ${
            light ? "text-sky-200/80" : "text-muted-foreground"
          }`}
        >
          Dompet Digital
        </span>
      </div>
    </div>
  );
}

export function AppShell({
  title,
  subtitle,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [theme, setTheme] = useState<ThemeMode>("light");
  useEffect(() => {
    setTheme(getSavedTheme());
  }, []);
  const handleToggleTheme = () => {
    const next: ThemeMode = theme === "dark" ? "light" : "dark";
    setTheme(next);
    applyTheme(next);
  };
  const signOut = async () => {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/masuk", replace: true });
  };

  return (
    <div className="min-h-screen bg-background md:flex">
      {/* Desktop Sidebar — Kledo Fintech Navy Style */}
      <aside className="hidden w-68 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:sticky md:top-0 md:flex md:h-screen">
        <div className="flex items-center justify-between border-b border-sidebar-border/80 px-5 py-5">
          <Logo light />
        </div>

        {/* Quick Primary CTA */}
        <div className="px-4 pt-4">
          <Link
            to="/transaksi"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-500 to-sky-500 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-blue-950/30 transition hover:brightness-110"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            Catat Transaksi
          </Link>
        </div>

        {/* Grouped Navigation */}
        <nav className="mt-5 flex flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4">
          {navGroups.map(({ group, items }) => (
            <div key={group}>
              <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-sidebar-foreground/45">
                {group}
              </p>
              <div className="flex flex-col gap-1">
                {items.map(({ to, label, icon: Icon }) => (
                  <Link
                    key={to}
                    to={to}
                    className="group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-sidebar-foreground/75 transition hover:bg-sidebar-accent/80 hover:text-white"
                    activeProps={{
                      className:
                        "bg-gradient-to-r from-blue-600/90 to-blue-500/80 text-white shadow-sm shadow-blue-950/30",
                    }}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0 opacity-90 transition group-hover:opacity-100" />
                    <span className="truncate">{label}</span>
                  </Link>
                ))}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Status Badge + Logout */}
        <div className="space-y-2 border-t border-sidebar-border/80 p-3">
          <div className="flex items-center gap-2.5 rounded-xl bg-white/5 px-3 py-2.5 text-xs text-sidebar-foreground/80">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-emerald-500/15 text-emerald-300">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold text-white/95">Dompet Tersinkron</p>
              <p className="truncate text-[11px] text-sidebar-foreground/60">Data aman & privat</p>
            </div>
          </div>

          <button
            type="button"
            onClick={signOut}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-sidebar-foreground/75 transition hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-[18px] w-[18px]" />
            Keluar
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col pb-24 md:pb-0">
        {/* Top Bar — Clean Kledo Header */}
        <header className="sticky top-0 z-10 border-b border-border/80 bg-card/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 md:px-8 md:py-4">
            <div className="md:hidden">
              <Logo />
            </div>

            <div className="hidden min-w-0 md:block">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-xl font-bold text-foreground lg:text-2xl">{title}</h1>
                <span className="hidden items-center gap-1 rounded-full bg-primary-soft px-2.5 py-0.5 text-[11px] font-semibold text-primary lg:inline-flex">
                  <Sparkles className="h-3 w-3" />
                  Personal Finance
                </span>
              </div>
              {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
            </div>

            <div className="flex items-center gap-2">
              {action}
              <button
                type="button"
                onClick={handleToggleTheme}
                aria-label={theme === "dark" ? "Aktifkan mode terang" : "Aktifkan mode gelap"}
                title={theme === "dark" ? "Mode terang" : "Mode gelap"}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border bg-background text-muted-foreground transition hover:bg-muted hover:text-foreground"
              >
                {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>
              <Link
                to="/pengaturan"
                aria-label="Pengaturan"
                title="Pengaturan"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border bg-background text-muted-foreground transition hover:bg-muted hover:text-foreground md:hidden"
              >
                <Settings className="h-4 w-4" />
              </Link>
              <Link
                to="/transaksi"
                className="hidden items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-sm transition hover:bg-primary-deep md:inline-flex"
              >
                <Plus className="h-4 w-4" />
                Transaksi Baru
              </Link>
              <button
                type="button"
                onClick={signOut}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border bg-background text-muted-foreground transition hover:bg-muted hover:text-foreground md:hidden"
                aria-label="Keluar"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Main Workspace Canvas */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 md:px-8 md:py-7">
          <div className="mb-4 md:hidden">
            <h1 className="text-xl font-bold text-foreground">{title}</h1>
            {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          {children}
        </main>
      </div>

      {/* Mobile Digital Wallet Bottom Bar */}
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-border/80 bg-card/95 px-1 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_24px_-10px_rgba(15,36,94,0.14)] backdrop-blur-md md:hidden">
        <div className="grid grid-cols-6">
          {mobileNav.map(({ to, shortLabel, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="flex flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-medium text-muted-foreground transition hover:text-foreground"
              activeProps={{ className: "text-primary font-semibold" }}
            >
              <Icon className="h-[19px] w-[19px]" />
              <span className="truncate">{shortLabel}</span>
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl border border-border/80 bg-card p-5 shadow-soft transition-shadow ${className}`}
    >
      {children}
    </div>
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
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-primary/25 bg-card px-6 py-12 text-center shadow-soft">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary-soft text-primary">
        <Icon className="h-7 w-7" />
      </span>
      <h3 className="mt-4 text-base font-bold text-foreground">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{text}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export const inputCls =
  "w-full rounded-xl border border-input bg-background/60 px-3.5 py-2.5 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/75 focus:border-primary focus:bg-card focus:ring-3 focus:ring-ring/15";

export const btnCls =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground shadow-sm shadow-primary/20 transition hover:bg-primary-deep active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50";

export const secondaryBtnCls =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm font-semibold text-foreground transition hover:bg-muted active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50";
