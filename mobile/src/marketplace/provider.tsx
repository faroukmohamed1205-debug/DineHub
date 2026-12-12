import { createContext, useContext, useMemo, type ReactNode } from 'react';
import {
  buildTheme,
  type AppTheme,
  type ColorScheme,
  type TenantThemePayload,
  type ThemePreference,
} from '../design';
import { I18nProvider, useI18n } from '../i18n';
import { useTheme, type Language } from '../theme';

type Value = {
  /** The design-system theme: marketplace defaults with the tenant payload layered on. */
  app: AppTheme;
  appName: string;
  restaurantName: string | null;
  ready: boolean;
  error: boolean;
  refresh: () => void;
  scheme: ColorScheme;
  modePreference: ThemePreference;
  setModePreference: (next: ThemePreference) => void;
  language: Language;
  setLanguage: (next: Language) => void;
};

const MarketplaceContext = createContext<Value | null>(null);

/**
 * One provider for the marketplace screens.
 *
 * The tenant payload, the language and the light/dark/auto preference stay owned
 * by the existing ThemeProvider; this only translates them into the design
 * system's AppTheme and hands the screens the setters Profile needs.
 *
 * Favorites are deliberately not mounted here: they belong to the signed-in
 * customer, and this provider has no session. App.tsx mounts FavoritesProvider
 * inside CapabilitiesProvider, where the token and the account UUID are known.
 */
export function MarketplaceProvider({ children }: { children: ReactNode }) {
  const { language, setLanguage } = useTheme();
  return (
    <I18nProvider key={language} initialLanguage={language} onLanguageChange={setLanguage}>
      <Bridge>{children}</Bridge>
    </I18nProvider>
  );
}

function Bridge({ children }: { children: ReactNode }) {
  const { theme, tenant, dark, ready, error, refresh, isDefault, modePreference, setModePreference, language, setLanguage } = useTheme();
  const { t } = useI18n();

  const app = useMemo(() => {
    // No tenant row means the marketplace brand, never a restaurant's palette.
    const payload: TenantThemePayload | null = tenant.slug
      ? { slug: tenant.slug, name: tenant.name, default: isDefault, theme }
      : null;
    return buildTheme(payload, dark ? 'dark' : 'light');
  }, [theme, tenant.slug, tenant.name, isDefault, dark]);

  const value = useMemo<Value>(() => ({
    app,
    appName: t('app.name'),
    restaurantName: app.restaurantName,
    ready,
    error,
    refresh,
    scheme: dark ? 'dark' : 'light',
    modePreference,
    setModePreference,
    language,
    setLanguage,
  }), [app, ready, error, refresh, dark, modePreference, setModePreference, language, setLanguage, t]);

  return <MarketplaceContext.Provider value={value}>{children}</MarketplaceContext.Provider>;
}

export function useMarketplace(): Value {
  const value = useContext(MarketplaceContext);
  if (!value) throw new Error('useMarketplace must be used inside MarketplaceProvider');
  return value;
}
