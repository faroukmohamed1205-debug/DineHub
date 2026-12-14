/**
 * One order belongs to exactly one restaurant.
 *
 * The marketplace can switch between restaurants while a cart exists, so the
 * cart remembers the branch it was started for. Adding an item from a different
 * restaurant is refused rather than merged, and switching restaurant clears the
 * lines. Both rules are pure so they can be tested without a renderer.
 */

export type CartLine = { menuItemId: string; quantity: number };
export type Cart = { branchId: string | null; lines: Record<string, number> };
export type AddResult = { cart: Cart; rejected: boolean };

export const emptyCart: Cart = { branchId: null, lines: {} };

export const sameRestaurant = (cart: Cart, branchId: string) =>
  cart.branchId === null || cart.branchId === branchId;

/** Add (or remove, with a negative delta) one line, refusing a foreign branch. */
export function addToCart(cart: Cart, branchId: string, menuItemId: string, delta: number): AddResult {
  if (!sameRestaurant(cart, branchId)) return { cart, rejected: true };
  const quantity = Math.min(99, Math.max(0, (cart.lines[menuItemId] ?? 0) + delta));
  const lines: Record<string, number> = { ...cart.lines };
  if (quantity === 0) delete lines[menuItemId];
  else lines[menuItemId] = quantity;
  return { cart: { branchId, lines }, rejected: false };
}

/** The lines in a stable order, which is what an idempotent order body needs. */
export function cartLines(cart: Cart): CartLine[] {
  return Object.keys(cart.lines)
    .filter(menuItemId => cart.lines[menuItemId] > 0)
    .sort((left, right) => left.localeCompare(right))
    .map(menuItemId => ({ menuItemId, quantity: cart.lines[menuItemId] }));
}

/** Switching restaurant drops the previous restaurant's lines. */
export function switchRestaurant(cart: Cart, branchId: string): Cart {
  if (cart.branchId === branchId) return cart;
  return { branchId, lines: {} };
}

/**
 * Guards a screen against a slow response for the restaurant it just left: each
 * load takes a generation, and only the newest generation may replace the view.
 */
export function createGuard() {
  let generation = 0;
  return {
    begin: () => { generation += 1; return generation; },
    current: () => generation,
    isCurrent: (value: number) => value === generation,
  };
}
