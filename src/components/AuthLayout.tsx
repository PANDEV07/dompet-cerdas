import type { ReactNode } from "react";
import { Logo } from "./AppShell";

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
    <div className="grid min-h-screen md:grid-cols-2">
      <div className="hidden flex-col justify-between bg-hero p-12 text-primary-foreground md:flex">
        <div className="[&_span]:text-primary-foreground">
          <Logo light />
        </div>
        <div>
          <h2 className="text-4xl font-bold leading-tight">
            Atur keuangan pribadi Anda dengan lebih tenang.
          </h2>
          <p className="mt-4 max-w-md text-primary-foreground/80">
            Catat pemasukan dan pengeluaran, pantau laporan harian hingga bulanan, dan capai target
            tabungan Anda.
          </p>
        </div>
        <p className="text-sm text-primary-foreground/60">© {new Date().getFullYear()} MyFinance</p>
      </div>
      <div className="flex items-center justify-center px-5 py-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 md:hidden">
            <Logo />
          </div>
          <h1 className="text-3xl font-bold">{title}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{subtitle}</p>
          <div className="mt-8">{children}</div>
        </div>
      </div>
    </div>
  );
}
