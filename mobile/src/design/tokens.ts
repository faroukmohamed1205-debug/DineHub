/**
 * DineHub design tokens.
 *
 * One source of truth for colour, spacing, radius and type. This is the
 * marketplace brand; a restaurant's own branding always arrives from the
 * server theme payload and is layered on top of these defaults, so Golden
 * Jewel's palette is never hardcoded as the brand for every restaurant.
 */

export const brand = {
  emerald: {
    900: '#062018',
    800: '#0B2E22',
    700: '#0B3D2E',
    600: '#13543F',
    500: '#1C7A5B',
    300: '#7FBFAA',
    100: '#DCEFE7',
  },
  gold: {
    700: '#8A6B12',
    600: '#A8841B',
    500: '#C9A227',
    300: '#E4CE84',
    100: '#F6EFD8',
  },
  ivory: {
    50: '#FDFBF6',
    100: '#F5F1E8',
    200: '#EBE4D6',
    300: '#D8CFBC',
  },
  ink: {
    900: '#0E1411',
    800: '#161E1A',
    700: '#1F2A25',
    500: '#42544C',
    300: '#8C9C94',
  },
} as const;

export const spacing = {
  none: 0,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  xxxl: 48,
} as const;

/**
 * Corner radii.
 *
 * Deliberately `number` and not a literal type: a restaurant's server theme
 * payload can override `md`/`lg` (see `buildTheme`), and a literal such as
 * `md: 12` would reject every value the server sends.
 */
export type RadiusScale = {
  sm: number;
  md: number;
  lg: number;
  xl: number;
  pill: number;
};

export const radius: RadiusScale = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  pill: 999,
};

export const type = {
  display: { fontSize: 28, lineHeight: 36, fontWeight: '700' },
  title: { fontSize: 22, lineHeight: 30, fontWeight: '700' },
  heading: { fontSize: 18, lineHeight: 26, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
} as const;

/** Minimum accessible touch target, in density independent pixels. */
export const touchTarget = 44;

export const fontFamily = {
  ar: 'Cairo',
  en: 'Inter',
} as const;
