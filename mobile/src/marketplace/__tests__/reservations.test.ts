import type { MarketplaceBooking, MarketplaceOrder, Reservation } from '../../api';
import {
  BOOKING_STATUSES,
  ORDER_STATUSES,
  bookingBucket,
  bookingStatusKey,
  bookingStatusTone,
  isActive,
  orderStatusKey,
  pickUpcoming,
  pickUpcomingBooking,
  sortHistory,
  statusKey,
} from '../reservations';
import { strings } from '../strings';
import { assert, deepEqual, equal, test } from './harness';

const NOW = Date.parse('2026-12-20T12:00:00+02:00');

const booking = (overrides: Partial<MarketplaceBooking>): MarketplaceBooking => ({
  id: 'booking-1',
  slug: 'golden-jewel',
  status: 'confirmed',
  startsAt: '2026-12-21T20:00:00+02:00',
  partySize: 2,
  createdAt: '2026-12-19T10:00:00+02:00',
  ...overrides,
});

const order = (overrides: Partial<MarketplaceOrder>): MarketplaceOrder => ({
  id: 'order-1',
  slug: 'golden-jewel',
  reservationId: 'booking-1',
  status: 'placed',
  totalPiastres: 24000,
  createdAt: '2026-12-19T10:05:00+02:00',
  ...overrides,
});

const reservation = (overrides: Partial<Reservation>): Reservation => ({
  id: 'reservation-1',
  branchId: 'branch-1',
  tableId: 'table-1',
  customerPhone: '+201000000000',
  partySize: 2,
  slot: { startAt: '2026-12-21T20:00:00+02:00', endAt: '2026-12-21T21:30:00+02:00' },
  status: 'held',
  durationMinutes: 90,
  depositPiastres: 0,
  expiresAt: '2026-12-20T12:15:00+02:00',
  transferExpiresAt: null,
  createdAt: '2026-12-20T11:55:00+02:00',
  ...overrides,
});

test('the contract nine booking statuses and five order statuses are all labelled', () => {
  deepEqual(BOOKING_STATUSES, ['held', 'awaiting_transfer', 'awaiting_review', 'confirmed', 'seated', 'completed', 'cancelled', 'expired', 'rejected'], 'all nine booking statuses');
  deepEqual(ORDER_STATUSES, ['placed', 'preparing', 'ready', 'served', 'cancelled'], 'all five order statuses');

  for (const status of BOOKING_STATUSES) {
    const key = bookingStatusKey[status] ?? '';
    assert(key.length > 0, 'a label key for ' + status);
    assert((strings.ar[key] ?? '').length > 0, 'Arabic copy for ' + status);
    assert((strings.en[key] ?? '').length > 0, 'English copy for ' + status);
    assert(bookingStatusTone[status] !== undefined, 'a badge tone for ' + status);
  }
  for (const status of ORDER_STATUSES) {
    const key = orderStatusKey[status] ?? '';
    assert((strings.ar[key] ?? '').length > 0, 'Arabic copy for order ' + status);
    assert((strings.en[key] ?? '').length > 0, 'English copy for order ' + status);
  }
});

test('the unified history is newest created first, then id ascending', () => {
  const sorted = sortHistory([
    booking({ id: 'b', createdAt: '2026-12-18T10:00:00+02:00' }),
    booking({ id: 'c', createdAt: '2026-12-19T10:00:00+02:00' }),
    booking({ id: 'a', createdAt: '2026-12-19T10:00:00+02:00' }),
  ]);
  deepEqual(sorted.map(item => item.id), ['a', 'c', 'b'], 'same instant breaks the tie by id');

  const orders = sortHistory([order({ id: 'o1', createdAt: '2026-12-19T10:05:00+02:00' }), order({ id: 'o2', createdAt: '2026-12-20T09:00:00+02:00' })]);
  deepEqual(orders.map(item => item.id), ['o2', 'o1'], 'orders follow the same order');
});

test('a booking bucket follows the nine statuses', () => {
  equal(bookingBucket(booking({ status: 'cancelled' }), NOW), 'cancelled', 'cancelled');
  equal(bookingBucket(booking({ status: 'expired' }), NOW), 'cancelled', 'expired');
  equal(bookingBucket(booking({ status: 'rejected' }), NOW), 'cancelled', 'rejected');
  equal(bookingBucket(booking({ status: 'completed' }), NOW), 'previous', 'completed');
  equal(bookingBucket(booking({ status: 'confirmed', startsAt: '2026-12-21T20:00:00+02:00' }), NOW), 'upcoming', 'still ahead');
  equal(bookingBucket(booking({ status: 'confirmed', startsAt: '2026-12-19T20:00:00+02:00' }), NOW), 'previous', 'already started');
  equal(bookingBucket(booking({ status: 'seated', startsAt: '2026-12-20T11:00:00+02:00' }), NOW), 'upcoming', 'a seated table is still the current one');
});

test('home shows the next booking that is still ahead', () => {
  const next = pickUpcomingBooking([
    booking({ id: 'later', startsAt: '2026-12-23T20:00:00+02:00' }),
    booking({ id: 'sooner', startsAt: '2026-12-21T20:00:00+02:00' }),
    booking({ id: 'gone', status: 'cancelled', startsAt: '2026-12-20T20:00:00+02:00' }),
    booking({ id: 'done', status: 'completed', startsAt: '2026-12-20T20:00:00+02:00' }),
  ], NOW);
  equal(next?.id, 'sooner', 'the soonest upcoming booking');
  equal(pickUpcomingBooking([booking({ status: 'cancelled' })], NOW), undefined, 'nothing upcoming means no card');
});

test('the single-restaurant booking statuses the existing flow uses are unchanged', () => {
  equal(statusKey.held, 'status.pendingDeposit', 'held keeps its deposit label');
  equal(statusKey.confirmed, 'status.confirmed', 'confirmed');
  equal(isActive('held'), true, 'a hold is active');
  equal(isActive('cancelled'), false, 'a cancelled booking is not');

  const picked = pickUpcoming([
    reservation({ id: 'soon', slot: { startAt: '2026-12-21T20:00:00+02:00', endAt: '2026-12-21T21:30:00+02:00' } }),
    reservation({ id: 'past', slot: { startAt: '2026-12-19T20:00:00+02:00', endAt: '2026-12-19T21:30:00+02:00' } }),
  ], NOW);
  equal(picked?.id, 'soon', 'the existing flow still picks the soonest active booking');
});
