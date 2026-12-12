import {
  ACCOUNT_PREFIX,
  LEGACY_KEY,
  favoritesKey,
  isAccountId,
  keyContainsPhone,
  legacyCandidates,
  mergeFavorites,
  parseLegacyFavorites,
  parseStoredFavorites,
  serializeFavorites,
  type StoredFavorite,
} from '../favorites-store';
import { assert, deepEqual, equal, test } from './harness';

const ACCOUNT_A = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const ACCOUNT_B = '9a8b7c6d-5e4f-4321-8765-4f3e2d1c0b9a';
const GOLDEN = '1f0f8c1e-2b3a-4c5d-8e9f-0a1b2c3d4e5f';
const NILE = '2a1b9d2f-3c4b-5d6e-9f0a-1b2c3d4e5f60';
const PHONE = '+201001234567';

const keyOf = (accountId: string): string => favoritesKey(accountId) ?? '';

test('a favorites cache belongs to one account, never to the device', () => {
  equal(keyOf(ACCOUNT_A), ACCOUNT_PREFIX + ACCOUNT_A, 'the key is the account UUID under the account prefix');
  equal(keyOf(ACCOUNT_B), ACCOUNT_PREFIX + ACCOUNT_B, 'and the second customer gets a different key');
  assert(keyOf(ACCOUNT_A) !== keyOf(ACCOUNT_B), 'two customers never share a favorites slot');
  equal(keyOf(ACCOUNT_A.toUpperCase()), ACCOUNT_PREFIX + ACCOUNT_A, 'the UUID is lowercased so one account has one key');
  equal(isAccountId(ACCOUNT_A), true, 'the service UUID is an account id');
  equal(isAccountId('legacy-device-name'), false, 'a device-local name is not an account id');
});

test('no slot exists without an account UUID', () => {
  equal(favoritesKey(null), null, 'signed out has nowhere to write');
  equal(favoritesKey(undefined), null, 'not known yet has nowhere to write');
  equal(favoritesKey(''), null, 'an empty id has nowhere to write');
  equal(favoritesKey('not-a-uuid'), null, 'a malformed id is not trusted');
  equal(favoritesKey(PHONE), null, 'a phone number is never a storage slot');
});

test('no storage key carries a raw phone number', () => {
  equal(keyContainsPhone(keyOf(ACCOUNT_A), PHONE), false, 'the account key holds a UUID, not the phone');
  equal(keyContainsPhone(LEGACY_KEY, PHONE), false, 'the old device key never held the phone either');
  equal(keyContainsPhone('dh-favorites/' + PHONE, PHONE), true, 'the guard does catch a key that holds a phone');
  equal(keyContainsPhone(keyOf(ACCOUNT_A), null), false, 'without a phone there is nothing to compare');
});

test('switching account never shows the other customer favourites', () => {
  const stored: Record<string, string> = {};
  const write = (accountId: string, items: StoredFavorite[]) => {
    stored[keyOf(accountId)] = serializeFavorites(items);
  };
  write(ACCOUNT_A, [{ restaurantId: GOLDEN, slug: 'golden-jewel' }]);

  deepEqual(parseStoredFavorites(stored[keyOf(ACCOUNT_A)]), [{ restaurantId: GOLDEN, slug: 'golden-jewel' }], 'A sees their own list');
  equal(stored[keyOf(ACCOUNT_B)], undefined, 'nothing was ever written for B');
  deepEqual(parseStoredFavorites(stored[keyOf(ACCOUNT_B)]), [], 'so B starts empty instead of inheriting A');
});

test('a stored row has to be a real favourite row', () => {
  const raw = JSON.stringify([
    { restaurantId: GOLDEN, slug: 'golden-jewel' },
    { restaurantId: GOLDEN, slug: 'golden-jewel' },
    { restaurantId: 'golden-jewel', slug: 'golden-jewel' },
    { restaurantId: NILE },
    null,
  ]);
  deepEqual(parseStoredFavorites(raw), [{ restaurantId: GOLDEN, slug: 'golden-jewel' }], 'kept once, and only the well formed row');
  deepEqual(parseStoredFavorites('not json'), [], 'a corrupt value reads as empty, not as a crash');
  deepEqual(parseStoredFavorites(null), [], 'nothing stored reads as empty');
  deepEqual(parseStoredFavorites(undefined), [], 'nothing stored reads as empty');
});

test('the old device list is offered, never adopted', () => {
  const legacy = parseLegacyFavorites(JSON.stringify([
    { id: GOLDEN, name: 'Golden Jewel', savedAt: '2026-01-01T00:00:00Z' },
    { id: NILE, name: 'A restaurant that closed', savedAt: '2026-01-02T00:00:00Z' },
    { name: 'no id at all' },
  ]));
  equal(legacy.length, 2, 'only entries with an id are kept');
  equal(LEGACY_KEY, 'dh-favorites', 'the old key is named so it can be read once');
  equal(keyOf(ACCOUNT_A).startsWith(LEGACY_KEY + '/'), true, 'the account key is a different slot from the old device key');

  const candidates = legacyCandidates(legacy, [{ restaurantId: GOLDEN, slug: 'golden-jewel' }]);
  deepEqual(candidates, [{ restaurantId: GOLDEN, slug: 'golden-jewel' }], 'only a listing that still exists can be imported');
  deepEqual(legacyCandidates(legacy, []), [], 'with nothing published there is nothing to offer');
});

test('the merged list keeps the ascending order the server uses', () => {
  const merged = mergeFavorites(
    [{ restaurantId: NILE, slug: 'nile' }],
    [{ restaurantId: GOLDEN, slug: 'golden-jewel' }, { restaurantId: NILE, slug: 'nile' }],
  );
  deepEqual(merged, [{ restaurantId: GOLDEN, slug: 'golden-jewel' }, { restaurantId: NILE, slug: 'nile' }], 'deduplicated and sorted by restaurantId');
});
