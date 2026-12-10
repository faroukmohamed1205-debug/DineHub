import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { request } from './api';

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
export type Tenant = { slug: string; name: string };
type Payload = { slug: string; name: string; theme: Theme; default: boolean };

// Fallback only: a tenant that has no theme row of its own gets this palette.
export const DEFAULT_THEME: Theme = {
  logoUrl: null,
  primary: '#245344',
  secondary: '#0b6754',
  accent: '#c9a227',
  bg: '#f8f3ea',
  surface: '#fffcf6',
  text: '#212a24',
  fontAr: 'Noto Sans Arabic',
  fontEn: 'Noto Sans',
  radius: 18,
};
const FALLBACK_TENANT: Tenant = { slug: '', name: 'داين هب' };

/** The palette as CSS custom properties, published on the document root. */
export function cssVariables(theme: Theme): Record<string, string> {
  return {
    '--dh-primary': theme.primary,
    '--dh-secondary': theme.secondary,
    '--dh-accent': theme.accent,
    '--dh-bg': theme.bg,
    '--dh-surface': theme.surface,
    '--dh-text': theme.text,
    '--dh-radius': theme.radius + 'px',
    '--dh-font-ar': theme.fontAr,
    '--dh-font-en': theme.fontEn,
  };
}

// Typed without the DOM lib so the native bundle never depends on a browser.
const browser = globalThis as unknown as {
  document?: { documentElement: { style: { setProperty(name: string, value: string): void } } };
};

type Value = {
  tenant: Tenant;
  theme: Theme;
  isDefault: boolean;
  ready: boolean;
  error?: string;
  refresh: () => void;
};
const ThemeContext = createContext<Value>({
  tenant: FALLBACK_TENANT, theme: DEFAULT_THEME, isDefault: true, ready: false, refresh: () => undefined,
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [payload, setPayload] = useState<Payload>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<Payload>('/v1/theme', { signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      setPayload(value);
      setError(undefined);
    }).catch(() => {
      if (!controller.signal.aborted) setError('تعذّر تحميل هوية المطعم. بنعرض الثيم الافتراضي.');
    });
    return () => controller.abort();
  }, [revision]);
  const theme = payload?.theme ?? DEFAULT_THEME;
  useEffect(() => {
    if (Platform.OS !== 'web' || !browser.document) return;
    const style = browser.document.documentElement.style;
    for (const [name, value] of Object.entries(cssVariables(theme))) style.setProperty(name, value);
  }, [theme]);
  const value = useMemo<Value>(() => ({
    tenant: payload ? { slug: payload.slug, name: payload.name } : FALLBACK_TENANT,
    theme,
    isDefault: payload?.default ?? true,
    ready: payload !== undefined,
    error,
    refresh: () => setRevision(current => current + 1),
  }), [payload, theme, error]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
