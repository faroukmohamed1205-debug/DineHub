/**
 * Restaurant switching: which restaurant is active, and which answers may
 * still touch the screen.
 *
 * The screen that shows a menu, a cart and a payment destination belongs to one
 * restaurant at a time. Two things used to go wrong when the customer moved
 * between restaurants: a slow answer for the restaurant they left could arrive
 * after the new one was active and replace its menu or its branding, and the
 * cart of the first restaurant could travel into the second. The rules are pure
 * here so both can be tested without a renderer:
 *
 *  - `restaurantKey` names an active restaurant (tenant slug plus branch);
 *  - `isStaleResponse` / `acceptResponse` drop an answer read for another key;
 *  - `switchTo` says whether the active restaurant really changed, which is what
 *    clears the restaurant-specific cart;
 *  - `matchByKey` only returns the listing that belongs to the active key, so a
 *    stale listing can never brand the screen;
 *  - `paymentFor` only shows a payment destination that was read under the
 *    active restaurant, so a deposit can never be sent to another restaurant.
 */

export type RestaurantIdentity = { slug?: string | null; branchId: string; name: string };

/**
 * The identity of an active restaurant.
 *
 * A branch on its own is enough when the screen was opened from the
 * single-restaurant flow (there is no tenant slug there); the slug is included
 * whenever it is known so two tenants that share a branch id can never collide.
 */
export function restaurantKey(identity: { slug?: string | null; branchId: string }): string {
  const slug = identity.slug ? identity.slug : '';
  return slug + '|' + identity.branchId;
}

/**
 * True when an answer read for `responseKey` must not be applied: it belongs to
 * a restaurant that is no longer active (or to no restaurant yet).
 */
export function isStaleResponse(activeKey: string | null, responseKey: string): boolean {
  if (activeKey === null) return true;
  return activeKey !== responseKey;
}

/** The value when it still belongs to the active restaurant, otherwise nothing. */
export function acceptResponse<T>(
  activeKey: string | null,
  responseKey: string,
  value: T,
): T | undefined {
  return isStaleResponse(activeKey, responseKey) ? undefined : value;
}

export type RestaurantSwitch = {
  changed: boolean;
  /** The cart is restaurant-specific, so a real switch empties it. */
  clearCart: boolean;
  key: string;
};

/**
 * Whether moving to `next` is a real switch.
 *
 * The first restaurant (no previous key) is not a switch — there is nothing to
 * clear — but any move between two different keys is, and it clears the cart.
 */
export function switchTo(previousKey: string | null, next: RestaurantIdentity): RestaurantSwitch {
  const key = restaurantKey(next);
  if (previousKey === null) return { changed: false, clearCart: false, key };
  const changed = previousKey !== key;
  return { changed, clearCart: changed, key };
}

/**
 * The item that belongs to the active restaurant.
 *
 * Used for branding and for the listing the screen shows: a stale listing is
 * dropped rather than shown under the new restaurant's name.
 */
export function matchByKey<T>(
  items: T[],
  keyOf: (item: T) => string,
  activeKey: string | null,
): T | undefined {
  if (activeKey === null) return undefined;
  return items.find(item => keyOf(item) === activeKey);
}

/** A read that belongs to the restaurant it was read under. */
export type PaymentRead<T> = { slug: string; value: T };

/**
 * The payment destination of the active restaurant, or nothing.
 *
 * The deposit route answers under a tenant, so the read remembers the slug it
 * was made for. When the active restaurant is not that slug the destination is
 * withheld: a customer booking elsewhere never sees another restaurant's
 * account, and never sends money to it.
 */
export function paymentFor<T>(activeSlug: string | null, read: PaymentRead<T> | null): T | null {
  if (!read) return null;
  if (activeSlug === null) return null;
  return read.slug === activeSlug ? read.value : null;
}
