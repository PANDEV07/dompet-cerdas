export type ThemeMode = "light" | "dark";

const STORAGE_KEY = "myfinance-theme";

export function getSavedTheme(): ThemeMode {
  try {
    if (typeof window === "undefined" || typeof window.localStorage?.getItem !== "function") {
      return "light";
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(mode: ThemeMode): void {
  try {
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", mode === "dark");
    }
    if (typeof window !== "undefined" && typeof window.localStorage?.setItem === "function") {
      window.localStorage.setItem(STORAGE_KEY, mode);
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
}
