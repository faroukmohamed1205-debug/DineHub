import {
  orderLine,
  unitPrice,
  variantKey,
  type MenuDish,
  type OrderLineRequest,
  type Selections,
} from './menu';

/**
 * A variant-aware cart for menu customization v1.
 *
 * The old cart keyed a line by menuItemId alone, which cannot express "one
 * single and one double" or "the same dish without sugar". Here a line is keyed
 * by the dish plus its normalized selections plus its notes, so identical
 * variants combine by quantity while different variants stay separate lines.
 *
 * The cart is still one restaurant only: a foreign branch is refused rather
 * than merged, and switching restaurant drops the previous lines.
 */

export type CartVariant = {
  /** variantKey(menuItemId, selections, notes). */
  key: string;
  menuItemId: string;
  quantity: number;
  selections: Selections;
  notes: string;
};

export type VariantCart = { branchId: string | null; lines: CartVariant[] };

export const emptyVariantCart: VariantCart = { branchId: null, lines: [] };

export const sameRestaurant = (cart: VariantCart, branchId: string): boolean =>
  cart.branchId === null || cart.branchId === branchId;

export type VariantAddResult = { cart: VariantCart; rejected: boolean };

/** Add one variant (or remove, with a negative delta), refusing a foreign branch. */
export function addVariant(
  cart: VariantCart,
  branchId: string,
  menuItemId: string,
  selections: Selections,
  notes: string,
  delta: number,
): VariantAddResult {
  if (!sameRestaurant(cart, branchId)) return { cart, rejected: true };
  const key = variantKey(menuItemId, selections, notes);
  const existing = cart.lines.find(line => line.key === key);
  const quantity = Math.min(99, Math.max(0, (existing ? existing.quantity : 0) + delta));
  const clean = notes.trim();
  const lines: CartVariant[] = [];
  let placed = false;
  for (const line of cart.lines) {
    if (line.key !== key) {
      lines.push(line);
      continue;
    }
    placed = true;
    if (quantity > 0) lines.push({ key, menuItemId, quantity, selections, notes: clean });
  }
  if (!placed && quantity > 0) lines.push({ key, menuItemId, quantity, selections, notes: clean });
  return { cart: { branchId, lines }, rejected: false };
}

/** Set one line's quantity outright; zero removes the line. */
export function setVariantQuantity(cart: VariantCart, key: string, quantity: number): VariantCart {
  const clamped = Math.min(99, Math.max(0, Math.trunc(quantity)));
  const lines = cart.lines
    .filter(line => line.key !== key || clamped > 0)
    .map(line => (line.key === key ? { ...line, quantity: clamped } : line));
  return { branchId: cart.branchId, lines };
}

export function removeVariant(cart: VariantCart, key: string): VariantCart {
  return { branchId: cart.branchId, lines: cart.lines.filter(line => line.key !== key) };
}

/**
 * What editing a line produced.
 *
 * `merged` says the edited line joined a variant the cart already held, so two
 * lines became one: the order can never carry the same variant twice. `rejected`
 * says the line asked for is not in the cart at all — nothing is invented.
 */
export type VariantEditResult = { cart: VariantCart; merged: boolean; rejected: boolean };

/**
 * Change one line's options and notes, keeping its quantity unless another one is
 * given.
 *
 * The line is re-keyed in place, because its identity is the dish plus its
 * normalized selections plus its notes. When the new identity is a variant the
 * cart already holds, the two are merged: the quantity of the edited line is
 * added to the line that already exists and the edited line goes away, so the
 * same variant never sits in the cart twice. A key that is not in the cart is
 * refused rather than created.
 */
export function editVariant(
  cart: VariantCart,
  key: string,
  menuItemId: string,
  selections: Selections,
  notes: string,
  quantity?: number,
): VariantEditResult {
  const target = cart.lines.find(line => line.key === key);
  if (!target) return { cart, merged: false, rejected: true };
  const clean = notes.trim();
  const nextKey = variantKey(menuItemId, selections, clean);
  const kept = Math.min(99, Math.max(1, Math.trunc(quantity === undefined ? target.quantity : quantity)));
  const survivor = cart.lines.find(line => line.key === nextKey && line.key !== key);
  if (survivor) {
    const lines = cart.lines
      .filter(line => line.key !== key)
      .map(line => (line.key === nextKey
        ? { ...line, quantity: Math.min(99, line.quantity + kept) }
        : line));
    return { cart: { branchId: cart.branchId, lines }, merged: true, rejected: false };
  }
  const lines = cart.lines.map(line => (line.key === key
    ? { key: nextKey, menuItemId, quantity: kept, selections, notes: clean }
    : line));
  return { cart: { branchId: cart.branchId, lines }, merged: false, rejected: false };
}

/** Switching restaurant drops the previous restaurant's lines. */
export function switchVariantRestaurant(cart: VariantCart, branchId: string): VariantCart {
  if (cart.branchId === branchId) return cart;
  return { branchId, lines: [] };
}

/** Total units in the cart, for the badge. */
export function variantCount(cart: VariantCart): number {
  let count = 0;
  for (const line of cart.lines) count += line.quantity;
  return count;
}

/** A display-only preview from served prices; never sent to the server. */
export function previewTotal(cart: VariantCart, lookup: (menuItemId: string) => MenuDish | undefined): number {
  let total = 0;
  for (const line of cart.lines) {
    const dish = lookup(line.menuItemId);
    if (!dish) continue;
    total += unitPrice(dish, line.selections) * line.quantity;
  }
  return total;
}

/**
 * The exact documented request items: one per cart line, in a stable order,
 * with selections omitted for plain items. No prices are included anywhere.
 */
export function variantOrderLines(cart: VariantCart): OrderLineRequest[] {
  return cart.lines
    .filter(line => line.quantity > 0)
    .slice()
    .sort((left, right) => left.key.localeCompare(right.key))
    .map(line => orderLine(line.menuItemId, line.quantity, line.selections, line.notes));
}
