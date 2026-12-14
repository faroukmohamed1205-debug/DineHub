import {
  ApiError,
  request,
  tenantPath,
  type BookingStatus,
  type MarketplaceBooking,
  type OrderStatus,
} from '../api';
import { orderRequest, type OrderLineRequest } from './menu';
import type { OrderLine } from './order-lines';

/**
 * The order route for menu customization v1 (docs/api/menu-customization-v1.md).
 *
 * Orders live under the restaurant that issued the session, so every call is
 * tenant-scoped: POST /r/{slug}/v1/reservations/{id}/orders, and the tracking
 * read GET /r/{slug}/v1/orders/{id}. The request carries the documented items
 * only — a client price is refused by the service, and the server locks the
 * authoritative menu rows, so the app never sends one.
 *
 * The Idempotency-Key is a UUID and it is kept until the service answers, which
 * is what makes an offline retry safe: the same key replays the same order
 * instead of placing a second one. Everything here is pure data handling so the
 * rules can be tested without a renderer or a socket.
 */

/** The order the route answers with, including each line's own snapshot. */
export type ServedOrder = {
  id: string;
  reservationId: string;
  status: OrderStatus;
  totalPiastres: number;
  createdAt: string;
  releaseAt?: string | null;
  preparationEtaAt?: string | null;
  /** Pre-migration rows keep their stored name and price and carry no lineId. */
  items: OrderLine[];
};

/** POST /r/{slug}/v1/reservations/{id}/orders */
export const ordersPath = (slug: string, reservationId: string): string =>
  tenantPath(slug, '/v1/reservations/' + encodeURIComponent(reservationId) + '/orders');

/** GET /r/{slug}/v1/orders/{id} */
export const orderPath = (slug: string, orderId: string): string =>
  tenantPath(slug, '/v1/orders/' + encodeURIComponent(orderId));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The contract requires a UUID Idempotency-Key; anything else is refused locally. */
export const isOrderKey = (value: string): boolean => UUID.test(value);

/**
 * Bookings that may still receive an order.
 *
 * A held or awaiting-deposit booking is not one of them: the kitchen is not
 * holding the table yet. A seated party can still order, and so can a confirmed
 * booking whose slot has started.
 */
export const ORDERABLE_STATUSES: BookingStatus[] = ['confirmed', 'seated'];

const startOf = (booking: MarketplaceBooking): number => {
  const at = Date.parse(booking.startsAt);
  return Number.isFinite(at) ? at : Number.MAX_SAFE_INTEGER;
};

/**
 * The booking an order belongs to: the customer's own confirmed or seated
 * booking at this restaurant, closest to now. Undefined means there is no table
 * to order against, and the screen says to book first instead of inventing one.
 */
export function pickOrderableBooking(
  bookings: MarketplaceBooking[],
  slug: string,
  now: number = Date.now(),
): MarketplaceBooking | undefined {
  const candidates = bookings.filter(
    booking => booking.slug === slug && ORDERABLE_STATUSES.includes(booking.status),
  );
  return candidates.sort(
    (left, right) => Math.abs(startOf(left) - now) - Math.abs(startOf(right) - now),
  )[0];
}

/**
 * Keys held for a body that has not been accepted yet.
 *
 * The store is deliberately dumb: one key per fingerprint, released only after
 * the service answers. A failed attempt therefore leaves its key in place and
 * the retry replays it, which is exactly the documented duplicate guard.
 */
export type OrderKeyStore = {
  keyFor: (fingerprint: string, generate: () => string) => string;
  release: (fingerprint: string) => void;
  pending: () => string[];
};

export function createOrderKeys(): OrderKeyStore {
  const keys: Record<string, string> = {};
  return {
    keyFor(fingerprint, generate) {
      const existing = keys[fingerprint];
      if (existing !== undefined) return existing;
      const created = generate();
      keys[fingerprint] = created;
      return created;
    },
    release(fingerprint) {
      delete keys[fingerprint];
    },
    pending() {
      return Object.keys(keys).sort();
    },
  };
}

/** What identifies one attempt: the tenant, the reservation and the exact body. */
export const orderFingerprint = (
  slug: string,
  reservationId: string,
  items: OrderLineRequest[],
): string => slug + '|' + reservationId + '|' + JSON.stringify(items);

export type SubmitOrderInput = {
  slug: string;
  reservationId: string;
  token: string;
  items: OrderLineRequest[];
  key: string;
  signal?: AbortSignal;
};

/** One documented POST. The caller owns the key so a retry can replay it. */
export function submitOrder(input: SubmitOrderInput): Promise<ServedOrder> {
  return request<ServedOrder>(ordersPath(input.slug, input.reservationId), {
    method: 'POST',
    token: input.token,
    key: input.key,
    body: orderRequest(input.items),
    signal: input.signal,
  });
}

/**
 * Placing an order: the caller supplies the key store and a UUID generator, not
 * a key — `placeOrder` derives and owns the key so a retry replays it.
 */
export type PlaceOrderInput = Omit<SubmitOrderInput, 'key'> & {
  keys: OrderKeyStore;
  /** The UUID source; the screen passes expo-crypto's randomUUID. */
  generate: () => string;
};

export type PlacedOrder = { order: ServedOrder; key: string; fingerprint: string };

/**
 * Refusals that leave the attempt ambiguous.
 *
 * A network failure never reached the service, and a 5xx or a 429 may have been
 * produced after the order was written, so in all three cases the key has to be
 * kept: the retry replays it and the service either returns the order it already
 * placed or places exactly one.
 */
const AMBIGUOUS_CODES = ['NETWORK', 'SERVICE_UNAVAILABLE', 'INTERNAL_ERROR', 'RATE_LIMITED'];

/**
 * True when the service answered and placed nothing.
 *
 * Every other documented code is its own answer — MENU_ITEM_UNAVAILABLE,
 * IDEMPOTENCY_CONFLICT, AMBIGUOUS_LINE, INVALID_STATE, UNAUTHENTICATED, a bad
 * request or a bad configuration — so nothing was placed and replaying the same
 * key can only fail again: a conflict in particular would conflict forever.
 * Anything that is not an ApiError is not evidence either way, so it keeps its
 * key and the retry replays it.
 */
const placedNothing = (error: unknown): boolean =>
  error instanceof ApiError && !AMBIGUOUS_CODES.includes(error.code);

/**
 * Place an order, reusing the key of an attempt that has not been answered yet.
 *
 * A rejected attempt keeps its key while the outcome is unknown, so pressing the
 * button again replays the same Idempotency-Key and the service either returns the
 * original order or places exactly one. Once the service has answered with a
 * refusal, the key is released: the retry is then a new attempt against the cart
 * the customer fixed, instead of a loop on a key that can never succeed.
 */
export async function placeOrder(input: PlaceOrderInput): Promise<PlacedOrder> {
  const fingerprint = orderFingerprint(input.slug, input.reservationId, input.items);
  const key = input.keys.keyFor(fingerprint, input.generate);
  if (!isOrderKey(key)) {
    // Never spend a request on a key the contract does not accept.
    input.keys.release(fingerprint);
    throw new ApiError('CONFIG', 'مفتاح الطلب مش صالح. جرّب تاني.');
  }
  try {
    const order = await submitOrder({
      slug: input.slug,
      reservationId: input.reservationId,
      token: input.token,
      items: input.items,
      key,
      signal: input.signal,
    });
    input.keys.release(fingerprint);
    return { order, key, fingerprint };
  } catch (error) {
    if (placedNothing(error)) input.keys.release(fingerprint);
    throw error;
  }
}

/** The tracking read: the order with its per-line snapshot and preparation status. */
export const readOrder = (slug: string, orderId: string, token: string, signal: AbortSignal) =>
  request<ServedOrder>(orderPath(slug, orderId), { token, signal });

/**
 * What a refused order means for the screen, from the documented codes only.
 *
 * The service answers 409 MENU_ITEM_UNAVAILABLE for a dish that sold out between
 * the menu read and the submit, and 409 IDEMPOTENCY_CONFLICT when a key was
 * reused for a different body; both need the customer to look at the cart again.
 */
export type OrderProblem = 'unavailable' | 'conflict' | 'unauthenticated' | 'network' | 'other';

export function orderProblem(error: unknown): OrderProblem {
  if (!(error instanceof ApiError)) return 'other';
  switch (error.code) {
    case 'MENU_ITEM_UNAVAILABLE':
      return 'unavailable';
    case 'IDEMPOTENCY_CONFLICT':
    case 'AMBIGUOUS_LINE':
    case 'INVALID_STATE':
      return 'conflict';
    case 'UNAUTHENTICATED':
      return 'unauthenticated';
    case 'NETWORK':
      return 'network';
    default:
      return 'other';
  }
}
