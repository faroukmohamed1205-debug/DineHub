"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Theme = {
  logoUrl: string | null;
  primary: string;
  secondary: string;
  accent: string;
  bg: string;
  surface: string;
  text: string;
  fontAr: string;
  fontEn: string;
  radius: number;
};

// Fallback only: a tenant without a theme row gets this neutral palette.
export const DEFAULT_THEME: Theme = {
  logoUrl: null,
  primary: "#245344",
  secondary: "#0b6754",
  accent: "#c9a227",
  bg: "#f8f3ea",
  surface: "#fffcf6",
  text: "#212a24",
  fontAr: "Noto Sans Arabic",
  fontEn: "Noto Sans",
  radius: 18,
};

type Payload = { slug: string; name: string; theme: Theme; default: boolean };

/** The tenant palette as CSS custom properties on the document root. */
export function cssVariables(theme: Theme): Record<string, string> {
  return {
    "--dh-primary": theme.primary,
    "--dh-secondary": theme.secondary,
    "--dh-accent": theme.accent,
    "--dh-bg": theme.bg,
    "--dh-surface": theme.surface,
    "--dh-text": theme.text,
    "--dh-radius": `${theme.radius}px`,
    "--dh-font-ar": theme.fontAr,
    "--dh-font-en": theme.fontEn,
  };
}

type Value = {
  tenant: { slug: string; name: string };
  theme: Theme;
  isDefault: boolean;
  error: string;
};

const FALLBACK_TENANT = { slug: "", name: "داين هب" };
const ThemeContext = createContext<Value>({
  tenant: FALLBACK_TENANT, theme: DEFAULT_THEME, isDefault: true, error: "",
});

export function TenantThemeProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<Payload>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/dinehub/theme", { signal: controller.signal, cache: "no-store", headers: { Accept: "application/json" } })
      .then(async response => {
        if (!response.ok) throw new Error("theme");
        return (await response.json()) as Payload;
      })
      .then(value => {
        if (controller.signal.aborted) return;
        setPayload(value);
        setError("");
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("تعذّر تحميل هوية المطعم، ويُستخدم الثيم الافتراضي.");
      });
    return () => controller.abort();
  }, []);

  const theme = payload?.theme ?? DEFAULT_THEME;

  useEffect(() => {
    const root = document.documentElement;
    for (const [name, value] of Object.entries(cssVariables(theme))) root.style.setProperty(name, value);
  }, [theme]);

  const value = useMemo<Value>(() => ({
    tenant: payload ? { slug: payload.slug, name: payload.name } : FALLBACK_TENANT,
    theme,
    isDefault: payload?.default ?? true,
    error,
  }), [payload, theme, error]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTenantTheme = () => useContext(ThemeContext);
