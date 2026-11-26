import type { ReactNode } from "react";
import { CheckCircle2, ShieldCheck, TrendingUp } from "lucide-react";
import { Logo } from "./AppShell";

const highlights = [
  { icon: TrendingUp, text: "Pantau arus kas harian hingga bulanan dalam satu layar." },
  {
    icon: CheckCircle2,
    text: "Simpan bukti nota pengeluaran & kelola cicilan kredit dengan rapi.",
  },
  { icon: ShieldCheck, text: "Data keuangan terisolasi aman per akun pengguna." },
];

export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <div className="grid min-h-screen bg-background md:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-hero p-12 text-white md:flex">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 -left-20 h-80 w-80 rounded-full bg-sky-300/20 blur-3xl" />

        <div className="relative">
          <Logo light />
        </div>

        <div className="relative space-y-6">
          <div>
            <span className="inline-flex items-center rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tracking-wide text-sky-100 backdrop-blur">
              Dompet Digital & Keuangan Pribadi
            </span>
            <h2 className="mt-4 text-4xl font-bold leading-tight text-white">
              Kelola arus kas pribadi serapi software keuangan modern.
            </h2>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-blue-100/90">
              Catat pemasukan dan pengeluaran, arsipkan nota digital, pantau target tabungan, dan
              simulasikan cicilan kredit dengan praktis.
            </p>
          </div>

          <ul className="space-y-3">
            {highlights.map(({ icon: Icon, text }) => (
              <li key={text} className="flex items-start gap-3 text-sm text-blue-50/95">
                <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-white/15 text-sky-200">
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-blue-100/70">
          © {new Date().getFullYear()} MyFinance · Pengelola Keuangan Pribadi
        </p>
      </div>

      <div className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm rounded-2xl border border-border/80 bg-card p-7 shadow-soft">
          <div className="mb-6 md:hidden">
            <Logo />
          </div>
          <h1 className="text-2xl font-bold text-foreground">{title}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </div>
  );
}
