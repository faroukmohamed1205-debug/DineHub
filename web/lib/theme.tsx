"use client";

import { api } from "./api";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Theme = {
  logoUrl: string | null;
  primary: string;
  secondary: string;
  accent: string;
  bg: string;
  surface: string;
  text: string;
  bgDark: string;
  surfaceDark: string;
  textDark: string;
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
  bgDark: "#171917",
  surfaceDark: "#222522",
  textDark: "#f3efe7",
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

export type Language = "ar" | "en";
type Mode = "light" | "dark";

type Value = {
  ready: boolean;
  language: Language;
  dark: boolean;
  preferencesReady: boolean;
  toggleLanguage: () => void;
  toggleMode: () => void;
  tenant: { slug: string; name: string };
  theme: Theme;
  isDefault: boolean;
  error: string;
};

const FALLBACK_TENANT = { slug: "", name: "داين هب" };
const ThemeContext = createContext<Value>({
  ready: false, language: "ar", dark: false, preferencesReady: false,
  toggleLanguage: () => undefined, toggleMode: () => undefined,
  tenant: FALLBACK_TENANT, theme: DEFAULT_THEME, isDefault: true, error: "",
});

function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Keep the current choice in memory.
  }
}

export function TenantThemeProvider({ children }: { children: ReactNode }) {
  const [deviceDark, setDeviceDark] = useState(false);
  const [mode, setMode] = useState<Mode>();
  const [language, setLanguage] = useState<Language>("ar");
  const [preferencesReady, setPreferencesReady] = useState(false);
  const dark = mode === undefined ? deviceDark : mode === "dark";

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setDeviceDark(media.matches);
    update();
    try {
      const savedMode = localStorage.getItem("dh-mode");
      if (savedMode === "light" || savedMode === "dark") setMode(savedMode);
      if (localStorage.getItem("dh-language") === "en") setLanguage("en");
    } catch {
      // Browsing still works when local storage is unavailable.
    }
    setPreferencesReady(true);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const [payload, setPayload] = useState<Payload>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<Payload>("theme", { signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        setPayload(value);
        setError("");
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("theme");
      });
    return () => controller.abort();
  }, []);

  const source = payload?.theme ?? DEFAULT_THEME;
  const theme = useMemo(() => dark ? {
    ...source,
    bg: source.bgDark ?? DEFAULT_THEME.bgDark,
    surface: source.surfaceDark ?? DEFAULT_THEME.surfaceDark,
    text: source.textDark ?? DEFAULT_THEME.textDark,
  } : source, [source, dark]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = language;
    root.dir = language === "ar" ? "rtl" : "ltr";
    root.dataset.dhMode = dark ? "dark" : "light";
    root.style.colorScheme = dark ? "dark" : "light";
    for (const [name, value] of Object.entries(cssVariables(theme))) root.style.setProperty(name, value);
  }, [theme, language, dark]);

  const value = useMemo<Value>(() => ({
    language, dark, preferencesReady,
    toggleLanguage: () => {
      const next = language === "ar" ? "en" : "ar";
      setLanguage(next);
      writePreference("dh-language", next);
    },
    toggleMode: () => {
      const next = dark ? "light" : "dark";
      setMode(next);
      writePreference("dh-mode", next);
    },
    tenant: payload ? { slug: payload.slug, name: payload.name } : FALLBACK_TENANT,
    theme,
    ready: payload !== undefined,
    isDefault: payload?.default ?? true,
    error,
  }), [payload, theme, error, language, dark, preferencesReady]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTenantTheme = () => useContext(ThemeContext);
