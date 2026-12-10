import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, useColorScheme } from 'react-native';
import { readPreference, writePreference } from './preferences';
import { request } from './api';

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
  bgDark: '#171917',
  surfaceDark: '#222522',
  textDark: '#f3efe7',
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
  document?: { documentElement: { lang: string; dir: string; style: { setProperty(name: string, value: string): void } } };
};

export type Language = 'ar' | 'en';
type Mode = 'light' | 'dark';

type Value = {
  language: Language;
  dark: boolean;
  preferencesReady: boolean;
  toggleLanguage: () => void;
  toggleMode: () => void;
  tenant: Tenant;
  theme: Theme;
  isDefault: boolean;
  ready: boolean;
  error: boolean;
  refresh: () => void;
};
const ThemeContext = createContext<Value>({
  language: 'ar', dark: false, preferencesReady: false,
  toggleLanguage: () => undefined, toggleMode: () => undefined,
  tenant: FALLBACK_TENANT, theme: DEFAULT_THEME, isDefault: true, ready: false, error: false, refresh: () => undefined,
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const deviceMode = useColorScheme();
  const [mode, setMode] = useState<Mode>();
  const [language, setLanguage] = useState<Language>('ar');
  const [preferencesReady, setPreferencesReady] = useState(false);
  const dark = (mode ?? deviceMode) === 'dark';

  useEffect(() => {
    let active = true;
    void Promise.all([readPreference('dh-mode'), readPreference('dh-language')]).then(([savedMode, savedLanguage]) => {
      if (!active) return;
      if (savedMode === 'light' || savedMode === 'dark') setMode(savedMode);
      if (savedLanguage === 'en') setLanguage(savedLanguage);
      setPreferencesReady(true);
    });
    return () => { active = false; };
  }, []);

  const [payload, setPayload] = useState<Payload>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request<Payload>('/v1/theme', { signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      setPayload(value);
      setError(false);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [revision]);
  const source = payload?.theme ?? DEFAULT_THEME;
  const theme = useMemo(() => dark ? {
    ...source,
    bg: source.bgDark ?? DEFAULT_THEME.bgDark,
    surface: source.surfaceDark ?? DEFAULT_THEME.surfaceDark,
    text: source.textDark ?? DEFAULT_THEME.textDark,
  } : source, [source, dark]);
  useEffect(() => {
    if (Platform.OS !== 'web' || !browser.document) return;
    const root = browser.document.documentElement;
    root.lang = language;
    root.dir = language === 'ar' ? 'rtl' : 'ltr';
    root.style.setProperty('color-scheme', dark ? 'dark' : 'light');
    const { style } = root;
    for (const [name, value] of Object.entries(cssVariables(theme))) style.setProperty(name, value);
  }, [theme, language, dark]);
  const value = useMemo<Value>(() => ({
    language, dark, preferencesReady,
    toggleLanguage: () => {
      const next = language === 'ar' ? 'en' : 'ar';
      setLanguage(next);
      void writePreference('dh-language', next);
    },
    toggleMode: () => {
      const next = dark ? 'light' : 'dark';
      setMode(next);
      void writePreference('dh-mode', next);
    },
    tenant: payload ? { slug: payload.slug, name: payload.name } : FALLBACK_TENANT,
    theme,
    isDefault: payload?.default ?? true,
    ready: payload !== undefined,
    error,
    refresh: () => setRevision(current => current + 1),
  }), [payload, theme, error, language, dark, preferencesReady]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
