import { brand, fontFamily, radius, spacing, touchTarget, type } from './tokens';

/** What the customer chose in Profile: auto follows the phone. */
export type ThemePreference = 'auto' | 'light' | 'dark';
export type ColorScheme = 'light' | 'dark';

/**
 * The server tenant theme contract, unchanged:
 * GET /v1/theme and /api/dinehub/theme return
 * { slug, name, default, theme: { logoUrl, primary, secondary, accent, bg,
 *   surface, text, bgDark, surfaceDark, textDark, fontAr, fontEn, radius } }.
 */
export type TenantThemePayload = {
  slug: string;
  name: string;
  default?: boolean;
  theme: {
    logoUrl?: string | null;
    primary: string;
    secondary: string;
    accent: string;
    bg: string;
    surface: string;
    text: string;
    bgDark: string;
    surfaceDark: string;
    textDark: string;
    fontAr?: string;
    fontEn?: string;
    radius?: number;
  };
};

export type AppTheme = {
  scheme: ColorScheme;
  isBranded: boolean;
  restaurantName: string | null;
  logoUrl: string | null;
  colors: {
    primary: string;
    secondary: string;
    accent: string;
    bg: string;
    surface: string;
    surfaceAlt: string;
    text: string;
    textMuted: string;
    border: string;
    onPrimary: string;
    success: string;
    successBg: string;
    warning: string;
    warningBg: string;
    danger: string;
    dangerBg: string;
    overlay: string;
  };
  fonts: { ar: string; en: string };
  radius: typeof radius;
  spacing: typeof spacing;
  type: typeof type;
  touchTarget: number;
};

/** auto (the default) follows the phone; light and dark are explicit. */
export function resolveScheme(
  preference: ThemePreference,
  system: ColorScheme | null | undefined,
): ColorScheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return system === 'dark' ? 'dark' : 'light';
}

/**
 * Layer a restaurant's server-supplied branding over the marketplace
 * defaults. With no payload the DineHub brand is used as is.
 */
export function buildTheme(
  payload: TenantThemePayload | null | undefined,
  scheme: ColorScheme,
): AppTheme {
  const dark = scheme === 'dark';
  const t = payload?.theme;

  const primary = (t && t.primary) || brand.emerald[700];
  const secondary = (t && t.secondary) || brand.emerald[500];
  const accent = (t && t.accent) || brand.gold[500];

  const colors = dark
    ? {
        primary,
        secondary,
        accent,
        bg: (t && t.bgDark) || brand.ink[900],
        surface: (t && t.surfaceDark) || brand.ink[800],
        surfaceAlt: brand.ink[700],
        text: (t && t.textDark) || '#F2F5F3',
        textMuted: brand.ink[300],
        border: 'rgba(255,255,255,0.12)',
        onPrimary: '#FFFFFF',
        success: '#6FD39A',
        successBg: 'rgba(31,107,59,0.28)',
        warning: '#F0C46B',
        warningBg: 'rgba(138,90,0,0.28)',
        danger: '#F4A6A0',
        dangerBg: 'rgba(179,38,30,0.28)',
        overlay: 'rgba(0,0,0,0.55)',
      }
    : {
        primary,
        secondary,
        accent,
        bg: (t && t.bg) || brand.ivory[100],
        surface: (t && t.surface) || brand.ivory[50],
        surfaceAlt: brand.ivory[200],
        text: (t && t.text) || brand.ink[900],
        textMuted: brand.ink[500],
        border: 'rgba(14,20,17,0.10)',
        onPrimary: '#FFFFFF',
        success: brand.emerald[600],
        successBg: brand.emerald[100],
        warning: '#8A5A00',
        warningBg: brand.gold[100],
        danger: '#B3261E',
        dangerBg: '#F9DEDC',
        overlay: 'rgba(14,20,17,0.45)',
      };

  return {
    scheme,
    isBranded: Boolean(t),
    restaurantName: payload ? payload.name : null,
    logoUrl: (t && t.logoUrl) || null,
    colors,
    fonts: { ar: (t && t.fontAr) || fontFamily.ar, en: (t && t.fontEn) || fontFamily.en },
    radius: t && t.radius ? { ...radius, md: t.radius, lg: t.radius + 4 } : radius,
    spacing,
    type,
    touchTarget,
  };
}
