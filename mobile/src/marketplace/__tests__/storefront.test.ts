import { deepEqual, equal, fail, test } from './harness';
import { money, type DirectoryRestaurant } from '../../api';
import { directionOf } from '../copy';
import { featuresFrom } from '../flags';
import { hasMenuText, menuText } from '../menu-copy';
import { resolveStorefront } from '../storefront';

const BRANCH = '10000000-0000-4000-8000-000000000015';
const RESTAURANT = '20000000-0000-4000-8000-000000000001';

/** One published listing, exactly as the directory route serves it. */
const LISTING: DirectoryRestaurant = {
  restaurantId: RESTAURANT,
  branchId: BRANCH,
  slug: 'golden-jewel',
  name: { ar: 'جولدن جويل', en: 'Golden Jewel' },
  description: { ar: '', en: '' },
  logoUrl: '',
  coverUrl: '',
  area: { slug: 'maadi', ar: 'المعادي', en: 'Maadi' },
  city: { ar: 'القاهرة', en: 'Cairo' },
  cuisine: { slug: 'egyptian', ar: 'مصري', en: 'Egyptian' },
  hours: [null, null, null, null, null, null, null],
  timeZone: 'Africa/Cairo',
  openNow: true,
  available: true,
  priceRange: 2,
  depositPiastres: 5000,
  coordinates: { latitude: 30.0444, longitude: 31.2357 },
  rating: null,
};

const withListing = (listing: DirectoryRestaurant): DirectoryRestaurant[] => [listing];

const SERVED = featuresFrom('available', 'available');
const FLAG_OFF = featuresFrom('flag-off', 'available');
const UNKNOWN = featuresFrom('unknown', 'unknown');

test('storefront: one published listing is orderable with its slug and branch', () => {
  const view = resolveStorefront({ features: SERVED, checking: false, listings: withListing(LISTING) });
  if (view.state !== 'orderable') {
    fail('the storefront should be orderable, got ' + view.state);
    return;
  }
  equal(view.listing.slug, 'golden-jewel', 'the tenant slug the ordering routes need');
  equal(view.listing.branchId, BRANCH, 'the branch the menu is read for');
});

test('storefront: the flag is decided by the server, never by a literal', () => {
  equal(
    resolveStorefront({ features: FLAG_OFF, checking: false, listings: withListing(LISTING) }).state,
    'unavailable',
    'a flag the server reported off is reported as unavailable',
  );
  equal(
    resolveStorefront({ features: FLAG_OFF, checking: true, listings: withListing(LISTING) }).state,
    'checking',
    'a probe still on its way is not a denial',
  );
  equal(
    resolveStorefront({ features: UNKNOWN, checking: true }).state,
    'checking',
    'an unknown answer waits',
  );
  equal(
    resolveStorefront({ features: UNKNOWN, checking: false }).state,
    'checking',
    'unknown is still not a denial once the first answer is in',
  );
});

test('storefront: a read on its way is loading, an empty directory is its own state', () => {
  equal(resolveStorefront({ features: SERVED, checking: false }).state, 'loading', 'no answer yet');
  equal(resolveStorefront({ features: SERVED, checking: false, listings: [] }).state, 'empty', 'nothing published');
  equal(
    resolveStorefront({ features: SERVED, checking: false, listings: withListing({ ...LISTING, slug: '' }) }).state,
    'empty',
    'a listing with no slug cannot be ordered and is not guessed at',
  );
  equal(
    resolveStorefront({ features: SERVED, checking: false, listings: withListing({ ...LISTING, branchId: '' }) }).state,
    'empty',
    'a listing with no branch cannot be ordered either',
  );
});

test('storefront: a failed read keeps its network and error distinction', () => {
  deepEqual(
    resolveStorefront({ features: SERVED, checking: false, errorCode: 'NETWORK' }),
    { state: 'error', network: true },
    'a network failure shows the offline screen',
  );
  deepEqual(
    resolveStorefront({ features: SERVED, checking: false, errorCode: 'INTERNAL_ERROR' }),
    { state: 'error', network: false },
    'any other failure shows the error screen',
  );
});

test('storefront: money and direction are formatted from one place', () => {
  equal(money(3500, 'en'), 'EGP 35.00', 'the single Turkish coffee');
  equal(money(9000, 'en'), 'EGP 90.00', 'a single and a double in one order');
  equal(money(3500, 'ar'), '٣٥.٠٠ ج.م.', 'the same price in Arabic-Indic numerals');
  equal(directionOf('ar'), 'rtl', 'Arabic reads right to left');
  equal(directionOf('en'), 'ltr', 'English reads left to right');
});

test('storefront: the new copy exists in both languages and differs', () => {
  const keys = [
    'storefront.title',
    'storefront.unavailable',
    'storefront.empty',
    'mood.filter',
    'mood.all',
    'mood.none',
    'item.updated',
    'favorites.needListing',
    'favorites.savedToDevice',
    'menu.incomplete',
  ];
  for (const key of keys) {
    equal(hasMenuText(key), true, 'the dictionary carries ' + key);
    equal(menuText(key, 'ar') !== menuText(key, 'en'), true, key + ' is translated, not printed');
  }
});
