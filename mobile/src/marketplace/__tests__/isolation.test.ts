import { deepEqual, equal, test } from './harness';
import {
  GUEST_KEY,
  adoptableLegacy,
  guestFavorite,
  isSafeStorageKey,
  keysToClearOnLogout,
  storageKeyFor,
} from '../favorites-ownership';
import { parseStoredFavorites, type LegacyFavorite } from '../favorites-store';

const ACCOUNT = '30000000-0000-4000-8000-000000000001';
const OTHER_ACCOUNT = '30000000-0000-4000-8000-000000000002';
const RESTAURANT = '20000000-0000-4000-8000-000000000001';
const PHONE = '+201000000000';

test('isolation: each account has its own key and never the guest one', () => {
  const key = storageKeyFor(ACCOUNT);
  equal(key !== storageKeyFor(OTHER_ACCOUNT), true, 'a second account reads a different list');
  equal(key === GUEST_KEY, false, 'an account never reads the guest list');
  equal(storageKeyFor(undefined), GUEST_KEY, 'a signed-out customer reads the guest list');
  equal(storageKeyFor(null), GUEST_KEY, 'a null account is a guest');
  equal(storageKeyFor(PHONE), GUEST_KEY, 'a phone number is never an account key');
  equal(key.indexOf(PHONE.slice(1)), -1, 'the account key carries no phone number');
});

test('isolation: signing out clears that account cache and nothing else', () => {
  deepEqual(keysToClearOnLogout(ACCOUNT), [storageKeyFor(ACCOUNT)], 'only the account cache is cleared');
  deepEqual(keysToClearOnLogout(OTHER_ACCOUNT), [storageKeyFor(OTHER_ACCOUNT)], 'each account clears only its own');
  deepEqual(keysToClearOnLogout(undefined), [], 'signing out of no account clears nothing');
  deepEqual(keysToClearOnLogout(PHONE), [], 'a phone number is not an account');
});

test('isolation: a guest favourite needs the slug the directory serves', () => {
  equal(guestFavorite(RESTAURANT, ''), null, 'no slug, nothing to store');
  equal(guestFavorite(RESTAURANT, undefined), null, 'no slug, nothing to store');
  equal(guestFavorite(RESTAURANT, '   '), null, 'a blank slug is no slug');
  deepEqual(
    guestFavorite(RESTAURANT, ' golden-jewel '),
    { restaurantId: RESTAURANT, slug: 'golden-jewel' },
    'the slug is trimmed',
  );
});

test('isolation: historical device favourites are never adopted silently', () => {
  const legacy: LegacyFavorite[] = [{ id: RESTAURANT, name: 'Golden Jewel', savedAt: '2026-01-01T00:00:00Z' }];
  const listings = [{ restaurantId: RESTAURANT, slug: 'golden-jewel' }];
  deepEqual(adoptableLegacy(legacy, listings, undefined), [], 'a guest adopts nothing');
  deepEqual(adoptableLegacy(legacy, listings, null), [], 'a null account adopts nothing');
  deepEqual(adoptableLegacy(legacy, listings, PHONE), [], 'a phone number is not an account');
  deepEqual(adoptableLegacy(legacy, [], ACCOUNT), [], 'nothing the directory no longer serves is adopted');
  deepEqual(
    adoptableLegacy(legacy, listings, ACCOUNT),
    [{ restaurantId: RESTAURANT, slug: 'golden-jewel' }],
    'an account is only offered what it can import',
  );
});

test('isolation: a storage key is safe only when it is a real list without a phone', () => {
  equal(isSafeStorageKey(GUEST_KEY), true, 'the guest key is a real list');
  equal(isSafeStorageKey(storageKeyFor(ACCOUNT)), true, 'the account key is a real list');
  equal(isSafeStorageKey('dh-favorites/account/' + PHONE, PHONE), false, 'a key carrying a phone is not safe');
  equal(isSafeStorageKey('customer-session'), false, 'a key that is not a favourites list is not safe');
  equal(isSafeStorageKey('dh-favorites'), false, 'the legacy device key is never written to');
});

test('isolation: a stored row with a phone as its id is dropped', () => {
  const raw = JSON.stringify([
    { restaurantId: PHONE, slug: 'someone-else' },
    { restaurantId: RESTAURANT, slug: 'golden-jewel' },
  ]);
  deepEqual(
    parseStoredFavorites(raw),
    [{ restaurantId: RESTAURANT, slug: 'golden-jewel' }],
    'only a real account id is a favourites row',
  );
  deepEqual(parseStoredFavorites('not json'), [], 'a corrupt list reads empty, never another account');
});
