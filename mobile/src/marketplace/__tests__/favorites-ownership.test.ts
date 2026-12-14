import { assert, equal, test } from './harness';
import { LEGACY_KEY, favoritesKey, keyContainsPhone } from '../favorites-store';
import {
  GUEST_KEY,
  adoptableLegacy,
  guestFavoritesKey,
  isGuestKey,
  isSafeStorageKey,
  keysToClearOnLogout,
  scopeForKey,
  storageKeyFor,
} from '../favorites-ownership';

/**
 * Who a saved restaurant belongs to.
 *
 * The cases this work had to add: a guest's list is separate from any account's,
 * signing out clears the account's cached list, a legacy device list is never
 * adopted into an account (and never when the directory is empty), and no
 * storage key carries a phone number.
 */

const ACCOUNT = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const PHONE = '01012345678';

test('a guest list and an account list never share a key', () => {
  equal(storageKeyFor(undefined), GUEST_KEY, 'signed out reads the guest key');
  equal(storageKeyFor(null), GUEST_KEY, 'no account reads the guest key');
  equal(storageKeyFor(ACCOUNT), favoritesKey(ACCOUNT), 'a verified account reads its own key');
  assert(storageKeyFor(ACCOUNT) !== GUEST_KEY, 'an account key is not the guest key');
  assert(storageKeyFor(ACCOUNT) !== storageKeyFor(OTHER), 'two accounts do not share a key');
  equal(guestFavoritesKey(), GUEST_KEY, 'the guest key is fixed');
  equal(isGuestKey(GUEST_KEY), true, 'the guest key is recognised');
  equal(isGuestKey(storageKeyFor(ACCOUNT)), false, 'an account key is not the guest key');
  equal(scopeForKey(GUEST_KEY), 'guest', 'the guest key is a guest scope');
  equal(scopeForKey(storageKeyFor(ACCOUNT)), 'account', 'an account key is an account scope');
  equal(scopeForKey(LEGACY_KEY), null, 'the legacy device key is not a list scope');
});

test('signing out clears the account list and leaves the guest list alone', () => {
  const cleared = keysToClearOnLogout(ACCOUNT);
  equal(cleared.length, 1, 'one key is cleared');
  equal(cleared[0], favoritesKey(ACCOUNT), 'the account cache is the key that is cleared');
  equal(cleared.indexOf(GUEST_KEY), -1, 'the guest list is not cleared');
  equal(cleared.indexOf(LEGACY_KEY), -1, 'the legacy device list is not cleared behind the customer');
  equal(keysToClearOnLogout(undefined).length, 0, 'a signed-out session clears nothing');
  equal(keysToClearOnLogout(null).length, 0, 'no account clears nothing');
});

test('a legacy device list is never adopted into an unrelated account', () => {
  const legacy = [
    { id: 'restaurant-1', name: 'Old place', savedAt: '2026-01-01T00:00:00Z' },
    { id: 'restaurant-2', name: 'Gone place', savedAt: '2026-01-02T00:00:00Z' },
  ];
  const listings = [{ restaurantId: 'restaurant-1', slug: 'old-place' }];

  equal(adoptableLegacy(legacy, listings, undefined).length, 0, 'a guest adopts nothing');
  equal(adoptableLegacy(legacy, listings, null).length, 0, 'no account adopts nothing');
  equal(adoptableLegacy(legacy, listings, PHONE).length, 0, 'a phone number is not an account id');
  equal(adoptableLegacy(legacy, [], ACCOUNT).length, 0, 'an empty directory offers nothing');

  const offered = adoptableLegacy(legacy, listings, ACCOUNT);
  equal(offered.length, 1, 'only the entry the directory still serves is offered');
  equal(offered[0].restaurantId, 'restaurant-1', 'the served entry is the one offered');
  equal(offered[0].slug, 'old-place', 'the offered entry carries the served slug');
});

test('no storage key carries a phone number', () => {
  equal(isSafeStorageKey(GUEST_KEY), true, 'the guest key is safe');
  equal(isSafeStorageKey(storageKeyFor(ACCOUNT)), true, 'an account key is safe');
  equal(isSafeStorageKey(LEGACY_KEY), false, 'the legacy device key is not a scoped list');
  equal(isSafeStorageKey(GUEST_KEY + '/' + PHONE, PHONE), false, 'a key with a phone number is refused');
  equal(isSafeStorageKey(GUEST_KEY, PHONE), true, 'a phone number in the session does not spoil a safe key');
  equal(keyContainsPhone(storageKeyFor(ACCOUNT), PHONE), false, 'the real account key carries no phone number');
  equal(favoritesKey(PHONE), null, 'a phone number never becomes an account key');
});
