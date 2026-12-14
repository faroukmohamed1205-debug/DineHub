import type { ColorScheme, TenantThemePayload } from '../../design/theme';
import { buildTheme, resolveScheme } from '../../design/theme';
import type { Language } from '../../theme';
import { directionOf, marketplaceCopy } from '../copy';
import { deepEqual, equal, test } from './harness';

/**
 * Appearance: dark mode, the tenant palette and the writing direction.
 *
 * The theme has two jobs and they must not interfere: it decides light or dark
 * (from the customer's choice, or from the phone when the choice is auto) and it
 * layers a restaurant's own palette over the marketplace defaults. The writing
 * direction is decided by the language alone, so switching to dark must never flip
 * the layout, and the script the copy renders must agree with the direction the
 * layout is given.
 */

const PAYLOAD: TenantThemePayload = {
  slug: 'golden-jewel',
  name: 'Golden Jewel',
  default: true,
  theme: {
    logoUrl: null,
    primary: '#0B3D2E',
    secondary: '#14543F',
    accent: '#C9A227',
    bg: '#FFFDF7',
    surface: '#FFFFFF',
    text: '#0E1411',
    bgDark: '#06120D',
    surfaceDark: '#0C1B14',
    textDark: '#F2F5F3',
    fontAr: 'Cairo',
    fontEn: 'Inter',
    radius: 18,
  },
};

test('appearance: auto follows the phone, an explicit choice never does', () => {
  equal(resolveScheme('auto', 'dark'), 'dark', 'a dark phone gets the dark theme');
  equal(resolveScheme('auto', 'light'), 'light', 'a light phone gets the light theme');
  equal(resolveScheme('auto', null), 'light', 'an unreported scheme falls back to light, never to dark');
  equal(resolveScheme('auto', undefined), 'light', 'and so does a missing one');
  equal(resolveScheme('light', 'dark'), 'light', 'choosing light wins over a dark phone');
  equal(resolveScheme('dark', 'light'), 'dark', 'choosing dark wins over a light phone');
});

test('appearance: dark mode layers the restaurant dark palette, light mode the light one', () => {
  const dark = buildTheme(PAYLOAD, 'dark');
  const light = buildTheme(PAYLOAD, 'light');
  equal(dark.scheme, 'dark', 'the scheme asked for is the scheme returned');
  equal(dark.colors.bg, '#06120D', 'the dark background the payload serves');
  equal(dark.colors.surface, '#0C1B14', 'the dark surface');
  equal(dark.colors.text, '#F2F5F3', 'the dark text');
  equal(light.colors.bg, '#FFFDF7', 'the light background');
  equal(light.colors.surface, '#FFFFFF', 'the light surface');
  equal(light.colors.text, '#0E1411', 'the light text');
  equal(dark.colors.primary, light.colors.primary, 'the brand primary is the same in both modes');
  equal(dark.colors.accent, '#C9A227', 'the accent is the restaurant gold, not the app brand');
  deepEqual(dark.fonts, { ar: 'Cairo', en: 'Inter' }, 'the payload fonts are used in both modes');
  equal(dark.radius.md, 18, 'the payload radius replaces the default md');
  equal(dark.radius.lg, 22, 'and the large radius follows it');
  equal(light.radius.md, 18, 'in light mode too');
});

test('appearance: without a payload the theme is the DineHub brand, not a restaurant', () => {
  const brandLight = buildTheme(null, 'light');
  const brandDark = buildTheme(undefined, 'dark');
  equal(brandLight.isBranded, false, 'nothing is branded');
  equal(brandLight.restaurantName, null, 'no restaurant name is invented');
  equal(brandLight.logoUrl, null, 'no logo is invented');
  equal(brandDark.isBranded, false, 'a dark unbranded theme is still unbranded');
  equal(brandDark.scheme, 'dark', 'and still dark');
  equal(brandLight.colors.bg !== brandDark.colors.bg, true, 'the two modes are different surfaces');
  equal(brandLight.colors.text !== brandDark.colors.text, true, 'and different text colours');
});

test('appearance: the writing direction and the copy script agree, in both schemes', () => {
  const languages: Language[] = ['ar', 'en'];
  const schemes: ColorScheme[] = ['light', 'dark'];
  for (const scheme of schemes) {
    equal(buildTheme(PAYLOAD, scheme).scheme, scheme, 'the chosen scheme is applied');
    for (const language of languages) {
      const direction = directionOf(language);
      equal(direction, language === 'ar' ? 'rtl' : 'ltr', 'the direction of ' + language);
      const sample = marketplaceCopy[language]['profile.appearance'];
      equal(sample.length > 0, true, 'the sample copy exists for ' + language);
      equal(
        /[\u0600-\u06FF]/.test(sample),
        direction === 'rtl',
        language + ' renders in the script its direction says, in ' + scheme + ' mode',
      );
    }
  }
});
