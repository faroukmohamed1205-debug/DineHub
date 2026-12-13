import {
  LEGACY_KEY,
  favoritesKey,
  isAccountId,
  keyContainsPhone,
  legacyCandidates,
  type LegacyFavorite,
  type StoredFavorite,
} from './favorites-store';

/**
 * Who a saved restaurant belongs to.
 *
 * The old build kept one device-global list, so a second customer saw the
 * first one's restaurants. `favorites-store` already derives an account key from
 * the account UUID the service returns; this module adds the rest of the rule:
 *
 *  - a signed-out customer saves into their own guest key, never into an
 *    account key, and never sees an account list;
 *  - an account list is never shown to a guest, and a guest list is never
 *    silently adopted by an account — the legacy/guest entries are only ever
 *    offered for an explicit decision, and only to a signed-in account;
 *  - signing out clears the account's cached list, so the next customer on the
 *    device starts empty;
 *  - no storage key carries a phone number, which is what makes a key safe to
 *    leave on the device.
 */

/** Where a signed-out customer's favourites live: this device, not an account. */
export const GUEST_KEY = 'dh-favorites/guest';

/** The guest key. A function so callers never build it by hand. */
export const guestFavoritesKey = (): string => GUEST_KEY;

export const isGuestKey = (key: string): boolean => key === GUEST_KEY;

/** Which list a key addresses. A key that is neither is not a list at all. */
export type FavoritesScope = 'guest' | 'account';

export function scopeForKey(key: string): FavoritesScope | null {
  if (isGuestKey(key)) return 'guest';
  return key.indexOf('dh-favorites/account/') === 0 ? 'account' : null;
}

/**
 * The key to read and write for the current customer.
 *
 * A verified account UUID gets its own key; anyone else — signed out, or a
 * session the service has not confirmed — gets the guest key, so an account
 * list can never be written under a guest's name or the other way round.
 */
export function storageKeyFor(accountId: string | null | undefined): string {
  return favoritesKey(accountId) ?? GUEST_KEY;
}

/**
 * What signing out must clear.
 *
 * Only the account's cached list: the guest list belongs to the device and to
 * nobody's account, so it survives, and the legacy device list is left for the
 * explicit import/delete decision instead of being wiped behind the customer.
 */
export function keysToClearOnLogout(accountId: string | null | undefined): string[] {
  const key = favoritesKey(accountId);
  return key === null ? [] : [key];
}

/**
 * The row a signed-out customer's tap would save, or null when there is nothing
 * to store.
 *
 * A guest list is keyed by the restaurant the directory serves, so a target that
 * carries no slug cannot be saved at all. Saying that here — instead of letting
 * the caller drop the tap on the floor — is what lets the screen tell the
 * customer to open the restaurant from the directory, and is what keeps a
 * half-written row out of the device list.
 */
export function guestFavorite(restaurantId: string, slug?: string | null): StoredFavorite | null {
  const clean = (slug ?? '').trim();
  if (clean.length === 0) return null;
  return { restaurantId, slug: clean };
}

/**
 * The legacy device entries that may be offered to this customer.
 *
 * Nothing is adopted without a signed-in account, and nothing is adopted that
 * the directory no longer serves: an empty directory (or a signed-out session)
 * yields an empty list, so historical device favourites can never land in an
 * unrelated account.
 */
export function adoptableLegacy(
  legacy: LegacyFavorite[],
  listings: { restaurantId: string; slug: string }[],
  accountId: string | null | undefined,
): StoredFavorite[] {
  if (!isAccountId(accountId)) return [];
  if (listings.length === 0) return [];
  return legacyCandidates(legacy, listings);
}

/**
 * Whether a key is safe to leave on the device.
 *
 * It must address a real list (guest or account) and carry no phone number.
 */
export function isSafeStorageKey(key: string, phone?: string | null): boolean {
  if (scopeForKey(key) === null) return false;
  if (key === LEGACY_KEY) return false;
  return !keyContainsPhone(key, phone);
}
