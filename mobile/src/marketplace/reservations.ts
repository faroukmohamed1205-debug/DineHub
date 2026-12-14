import { list, request, type Branch, type BookingStatus, type MarketplaceBooking, type MarketplaceOrder, type OrderStatus, type Reservation, type ReservationStatus, type Restaurant } from '../api';
import { readAvailability } from './catalog';
import { readBookings, readOrders } from './accounts';

export type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger';

export const ACTIVE_STATUSES: ReservationStatus[] = [
  'held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated',
];

export const isActive = (status: ReservationStatus) => ACTIVE_STATUSES.includes(status);

/**
 * The API's `held` status is the pending-deposit hold. Its label is the deposit
 * one on purpose: the shared 'status.held' string states a ten minute hold while
 * the server decides the real hold length, so using it would print a number the
 * server never promised.
 */
export const statusKey: Record<ReservationStatus, string> = {
  held: 'status.pendingDeposit',
  awaiting_transfer: 'status.awaitingTransfer',
  awaiting_review: 'status.underReview',
  confirmed: 'status.confirmed',
  seated: 'bookings.seated',
  completed: 'bookings.completed',
  cancelled: 'bookings.cancelledStatus',
  expired: 'status.expired',
  rejected: 'status.rejected',
};

export const statusTone: Record<ReservationStatus, BadgeTone> = {
  held: 'warning',
  awaiting_transfer: 'warning',
  awaiting_review: 'warning',
  confirmed: 'success',
  seated: 'success',
  completed: 'neutral',
  cancelled: 'neutral',
  expired: 'neutral',
  rejected: 'danger',
};

export type Bucket = 'upcoming' | 'previous' | 'cancelled';

export function bucketOf(reservation: Reservation, now: number = Date.now()): Bucket {
  const { status } = reservation;
  if (status === 'cancelled' || status === 'expired' || status === 'rejected') return 'cancelled';
  if (status === 'completed') return 'previous';
  if (isActive(status) && Date.parse(reservation.slot.endAt) < now) return 'previous';
  return 'upcoming';
}

/** The next booking that is still worth showing on Home. */
export function pickUpcoming(reservations: Reservation[], now: number = Date.now()): Reservation | undefined {
  return reservations
    .filter(reservation => isActive(reservation.status) && Date.parse(reservation.slot.endAt) >= now)
    .sort((left, right) => Date.parse(left.slot.startAt) - Date.parse(right.slot.startAt))[0];
}

export type ReservationFacts = {
  restaurantName?: string;
  branchName?: string;
  timeZone?: string;
  tableLabel?: string;
};

/**
 * Restaurant, branch and table names for a booking row.
 *
 * A Reservation carries branchId and tableId only, so the identity comes from the
 * public branch route and the table label from the existing availability route
 * for that booking's own window. Both are best effort: a read that fails leaves
 * the field undefined and the row says so instead of inventing a name.
 */
export async function readReservationFacts(
  reservations: Reservation[],
  signal: AbortSignal,
): Promise<Record<string, ReservationFacts>> {
  const facts: Record<string, ReservationFacts> = {};
  if (reservations.length === 0) return facts;

  let restaurants: Restaurant[] = [];
  try {
    restaurants = await list<Restaurant>('/v1/restaurants', { signal });
  } catch {
    if (signal.aborted) return facts;
  }
  const restaurantNames = new Map(restaurants.map(restaurant => [restaurant.id, restaurant.name] as const));

  const branches = new Map<string, Branch>();
  const branchIds = Array.from(new Set(reservations.map(reservation => reservation.branchId))).slice(0, 24);
  for (const branchId of branchIds) {
    if (signal.aborted) return facts;
    try {
      branches.set(branchId, await request<Branch>('/v1/branches/' + branchId, { signal }));
    } catch {
      // Leave the branch unknown for every booking on it.
    }
  }

  // One availability read per distinct branch/window/party, capped so a long
  // history cannot turn into a burst of requests.
  const groups = new Map<string, Reservation>();
  for (const reservation of reservations) {
    const key = groupKey(reservation);
    if (!groups.has(key)) groups.set(key, reservation);
  }
  const labels = new Map<string, Map<string, string>>();
  let reads = 0;
  for (const [key, reservation] of groups) {
    if (reads >= 8 || signal.aborted) break;
    const branch = branches.get(reservation.branchId);
    if (!branch) continue;
    reads += 1;
    try {
      const tables = await readAvailability(branch, reservation.slot, reservation.partySize, undefined, signal);
      labels.set(key, new Map(tables.map(table => [table.id, table.label] as const)));
    } catch {
      // The row simply will not claim a table it could not confirm.
    }
  }

  for (const reservation of reservations) {
    const branch = branches.get(reservation.branchId);
    facts[reservation.id] = {
      restaurantName: branch ? restaurantNames.get(branch.restaurantId) : undefined,
      branchName: branch ? branch.name : undefined,
      timeZone: branch ? branch.timeZone : undefined,
      tableLabel: labels.get(groupKey(reservation))?.get(reservation.tableId),
    };
  }
  return facts;
}

const groupKey = (reservation: Reservation) =>
  reservation.branchId + '|' + reservation.slot.startAt + '|' + reservation.partySize;

// ---------------------------------------------------------------------------
// Unified customer history (GET /v1/me/bookings and GET /v1/me/orders).
//
// These rows are the caller's linked records across every restaurant, so they
// carry a slug instead of branchId/tableId. The legacy reservation flow above is
// untouched: a single-restaurant build keeps using the tenant routes.
// ---------------------------------------------------------------------------

/** All nine booking statuses the contract defines. */
export const BOOKING_STATUSES: BookingStatus[] = [
  'held', 'awaiting_transfer', 'awaiting_review', 'confirmed',
  'seated', 'completed', 'cancelled', 'expired', 'rejected',
];
/** All five order statuses the contract defines. */
export const ORDER_STATUSES: OrderStatus[] = ['placed', 'preparing', 'ready', 'served', 'cancelled'];

/** The same nine labels the legacy rows use, keyed by the contract's statuses. */
export const bookingStatusKey: Record<BookingStatus, string> = statusKey;
export const bookingStatusTone: Record<BookingStatus, BadgeTone> = statusTone;

export const orderStatusKey: Record<OrderStatus, string> = {
  placed: 'order.placed',
  preparing: 'order.preparing',
  ready: 'order.ready',
  served: 'order.served',
  cancelled: 'order.cancelled',
};

export const orderStatusTone: Record<OrderStatus, BadgeTone> = {
  placed: 'warning',
  preparing: 'warning',
  ready: 'success',
  served: 'success',
  cancelled: 'neutral',
};

const TERMINAL: BookingStatus[] = ['cancelled', 'expired', 'rejected'];
const DONE: BookingStatus[] = ['completed'];

export function bookingBucket(booking: MarketplaceBooking, now: number = Date.now()): Bucket {
  if (TERMINAL.includes(booking.status)) return 'cancelled';
  if (DONE.includes(booking.status)) return 'previous';
  const starts = Date.parse(booking.startsAt);
  if (Number.isFinite(starts) && starts < now && booking.status !== 'seated') return 'previous';
  return 'upcoming';
}

/** The next booking worth showing on Home, or undefined when there is none. */
export function pickUpcomingBooking(
  bookings: MarketplaceBooking[],
  now: number = Date.now(),
): MarketplaceBooking | undefined {
  return bookings
    .filter(booking => bookingBucket(booking, now) === 'upcoming')
    .sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt))[0];
}

/** The documented order: newest createdAt first, then id ascending. */
export function sortHistory<T extends { id: string; createdAt: string }>(items: T[]): T[] {
  return [...items].sort((left, right) => {
    const leftAt = Date.parse(left.createdAt);
    const rightAt = Date.parse(right.createdAt);
    const leftTime = Number.isFinite(leftAt) ? leftAt : 0;
    const rightTime = Number.isFinite(rightAt) ? rightAt : 0;
    if (leftTime !== rightTime) return rightTime - leftTime;
    return left.id.localeCompare(right.id);
  });
}

export type History = { bookings: MarketplaceBooking[]; orders: MarketplaceOrder[] };

/**
 * Both unified lists. They are read together because a screen that shows a
 * customer's history needs both, and each is already paginated by the server.
 */
export async function readHistory(token: string, signal: AbortSignal): Promise<History> {
  const [bookings, orders] = await Promise.all([
    readBookings(token, signal),
    readOrders(token, signal),
  ]);
  return { bookings: sortHistory(bookings), orders: sortHistory(orders) };
}
