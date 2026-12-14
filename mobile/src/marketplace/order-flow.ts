import { enabled, pending, type Features } from './flags';
import type { CartVariant, VariantCart } from './menu-cart';
import { variantOrderLines } from './menu-cart';
import type { MenuDish } from './menu';
import { isSoldOut } from './menu-route';
import { orderProblem, placeOrder, type OrderKeyStore, type OrderProblem, type ServedOrder } from './orders';

/**
 * The rules the ordering flow runs on, kept out of the screens so they can be
 * tested without a renderer.
 *
 * Three questions live here:
 *  - may this customer send an order at all (flag, session, and the honest
 *    "still checking" answer while a probe has not replied);
 *  - what does a refusal mean for the customer (the documented codes only);
 *  - what changed between the menu that was read and the order that came back
 *    (a price change, a dish that sold out while the sheet was open).
 *
 * Nothing here computes a price the service has not served: `priceCheck` only
 * compares the preview the cart derived with the total the order answered with.
 */

/** May the send action run, and if not, what should the screen say instead. */
export type OrderGate = 'ready' | 'sign-in' | 'checking' | 'unavailable';

/**
 * The gate for the send action.
 *
 * A session is required before anything else: without a token the route would
 * answer 401, so the screen asks for sign-in instead of spending the request.
 * Then the orders capability decides — available runs, unknown waits, and a
 * flag the server reported off is refused rather than retried.
 */
export function orderGate(features: Features, token: string | undefined): OrderGate {
  if (!token) return 'sign-in';
  if (enabled(features, 'orders')) return 'ready';
  if (pending(features, 'orders')) return 'checking';
  return 'unavailable';
}

/** The copy key for a refused order, from the documented codes only. */
export function orderProblemLabelKey(problem: OrderProblem): string {
  switch (problem) {
    case 'unavailable':
      return 'problem.unavailable';
    case 'conflict':
      return 'problem.conflict';
    case 'unauthenticated':
      return 'problem.unauthenticated';
    case 'network':
      return 'problem.network';
    default:
      return 'problem.other';
  }
}

export type PriceCheck = {
  changed: boolean;
  previewPiastres: number;
  servedPiastres: number;
  /** Positive when the service charged more than the preview showed. */
  differencePiastres: number;
};

/**
 * Compare the preview the cart derived with the total the order answered with.
 *
 * The service locks the authoritative menu rows and computes the total itself,
 * so a difference means the menu moved between the read and the submit. The
 * screen shows the served total and says the price changed; it never rewrites
 * the served number with the preview.
 */
export function priceCheck(previewPiastres: number, order: ServedOrder): PriceCheck {
  const servedPiastres = order.totalPiastres;
  return {
    changed: servedPiastres !== previewPiastres,
    previewPiastres,
    servedPiastres,
    differencePiastres: servedPiastres - previewPiastres,
  };
}

export type MenuReconcile = {
  cart: VariantCart;
  /** Line keys dropped because the menu no longer serves the dish. */
  removed: string[];
  /** Line keys dropped because the dish is sold out right now. */
  soldOut: string[];
};

/**
 * Drop the cart lines the freshly read menu no longer allows.
 *
 * A dish can sell out between two menu reads, or leave the menu entirely. Both
 * cases are handled the same honest way: the line leaves the cart and the screen
 * names how many left, instead of sending an order the service will refuse.
 */
export function reconcileCart(
  cart: VariantCart,
  dishes: MenuDish[],
  now: number = Date.now(),
): MenuReconcile {
  const byId: Record<string, MenuDish> = {};
  for (const dish of dishes) byId[dish.id] = dish;
  const kept: CartVariant[] = [];
  const removed: string[] = [];
  const soldOut: string[] = [];
  for (const line of cart.lines) {
    const dish = byId[line.menuItemId];
    if (!dish) {
      removed.push(line.key);
      continue;
    }
    if (isSoldOut(dish, now)) {
      soldOut.push(line.key);
      continue;
    }
    kept.push(line);
  }
  if (removed.length === 0 && soldOut.length === 0) return { cart, removed, soldOut };
  return { cart: { branchId: cart.branchId, lines: kept }, removed, soldOut };
}

export type SendCartInput = {
  slug: string;
  reservationId: string;
  token: string;
  cart: VariantCart;
  keys: OrderKeyStore;
  generate: () => string;
  signal?: AbortSignal;
};

export type SendOutcome =
  | { state: 'sent'; order: ServedOrder; key: string }
  | { state: 'empty' }
  | { state: 'failed'; problem: OrderProblem; labelKey: string };

/**
 * Send the cart as one order.
 *
 * The key store is owned by the caller and lives as long as the screen does, so
 * a failed attempt keeps its key and the next press replays it: the service
 * either returns the order it already placed or places exactly one. That is why
 * a network failure here returns `failed` with the key still held instead of
 * starting a fresh attempt with a new key.
 */
export async function sendCartOrder(input: SendCartInput): Promise<SendOutcome> {
  const items = variantOrderLines(input.cart);
  if (items.length === 0) return { state: 'empty' };
  try {
    const placed = await placeOrder({
      slug: input.slug,
      reservationId: input.reservationId,
      token: input.token,
      items,
      keys: input.keys,
      generate: input.generate,
      signal: input.signal,
    });
    return { state: 'sent', order: placed.order, key: placed.key };
  } catch (error) {
    const problem = orderProblem(error);
    return { state: 'failed', problem, labelKey: orderProblemLabelKey(problem) };
  }
}
