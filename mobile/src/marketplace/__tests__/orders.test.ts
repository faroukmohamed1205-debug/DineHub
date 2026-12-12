import { ApiError, type MarketplaceBooking } from '../../api';
import { cartReducer, initialCartState } from '../cart-state';
import { orderLine } from '../menu';
import { isSoldOut } from '../menu-route';
import {
  createOrderKeys,
  isOrderKey,
  orderFingerprint,
  orderPath,
  orderProblem,
  ordersPath,
  pickOrderableBooking,
  placeOrder,
  readOrder,
  type ServedOrder,
} from '../orders';
import { deepEqual, equal, failure, test } from './harness';
import { jsonReply, stubFetch } from './stub-fetch';

const KEY = '10000000-0000-4000-8000-0000000000aa';
const OTHER_KEY = '10000000-0000-4000-8000-0000000000bb';
const COFFEE = '42000000-0000-4000-8000-000000000094';
const BRANCH = '10000000-0000-4000-8000-000000000015';
const OTHER_BRANCH = '10000000-0000-4000-8000-000000000016';
const RESERVATION = '10000000-0000-4000-8000-000000000013';
const ORDER_ID = '10000000-0000-4000-8000-000000000014';

const ITEMS = [
  orderLine(COFFEE, 1, { size: ['single'] }),
  orderLine(COFFEE, 1, { size: ['double'] }, 'بدون سكر'),
];

const ORDER: ServedOrder = {
  id: ORDER_ID,
  reservationId: RESERVATION,
  status: 'placed',
  totalPiastres: 9000,
  createdAt: '2026-12-15T12:05:00Z',
  items: [
    {
      lineId: 'line-1',
      menuItemId: COFFEE,
      name: 'Turkish coffee',
      nameAr: 'قهوة تركي',
      quantity: 1,
      unitPricePiastres: 3500,
      lineTotalPiastres: 3500,
      status: 'placed',
      prepMinutes: 5,
      notes: null,
      additionalPiastres: 0,
      selectedOptions: [
        { groupId: 'size', groupAr: 'الحجم', groupEn: 'Size', id: 'single', labelAr: 'سنجل', labelEn: 'Single', pricePiastres: 3500 },
      ],
    },
    {
      lineId: 'line-2',
      menuItemId: COFFEE,
      name: 'Turkish coffee',
      nameAr: 'قهوة تركي',
      quantity: 1,
      unitPricePiastres: 5500,
      lineTotalPiastres: 5500,
      status: 'placed',
      prepMinutes: 5,
      notes: 'بدون سكر',
      additionalPiastres: 0,
      selectedOptions: [
        { groupId: 'size', groupAr: 'الحجم', groupEn: 'Size', id: 'double', labelAr: 'دبل', labelEn: 'Double', pricePiastres: 5500 },
      ],
    },
  ],
};

const booking = (overrides: Partial<MarketplaceBooking>): MarketplaceBooking => ({
  id: RESERVATION,
  slug: 'sample',
  status: 'confirmed',
  startsAt: '2026-12-15T12:00:00Z',
  partySize: 2,
  createdAt: '2026-12-10T12:00:00Z',
  ...overrides,
});

test('orders: the route is the documented tenant path', () => {
  equal(ordersPath('sample', RESERVATION), '/r/sample/v1/reservations/' + RESERVATION + '/orders', 'POST route');
  equal(orderPath('sample', ORDER_ID), '/r/sample/v1/orders/' + ORDER_ID, 'tracking route');
  equal(ordersPath('a b', 'x/y'), '/r/a%20b/v1/reservations/x%2Fy/orders', 'the slug and id are encoded');
});

test('orders: a UUID key travels as the header and no price is sent', async () => {
  const calls = stubFetch(jsonReply(ORDER, 201));
  const keys = createOrderKeys();
  const placed = await placeOrder({
    slug: 'sample', reservationId: RESERVATION, token: 'tok', items: ITEMS, keys, generate: () => KEY,
  });
  equal(calls.length, 1, 'one request');
  equal(calls[0].method, 'POST', 'POST');
  equal(calls[0].url, 'https://api.dinehub.test/r/sample/v1/reservations/' + RESERVATION + '/orders', 'the tenant order route');
  equal(calls[0].headers['Idempotency-Key'], KEY, 'the key is the header');
  equal(calls[0].headers.Authorization, 'Bearer tok', 'with the session bearer');
  const body = calls[0].body ?? '';
  equal(body.includes('Piastres'), false, 'no price is sent');
  equal(body.includes('lineTotal'), false, 'no line total is sent');
  equal(body.includes('"selections":{"size":["single"]}'), true, 'the selections travel as the contract wants');
  equal(body.includes('"notes":"بدون سكر"'), true, 'the notes travel too');
  equal(placed.order.id, ORDER_ID, 'the served order comes back');
  equal(keys.pending().length, 0, 'the key is released once the order is accepted');
});

test('orders: an offline attempt is retried with the same key, so no duplicate is placed', async () => {
  let attempt = 0;
  const calls = stubFetch(() => {
    attempt += 1;
    if (attempt === 1) throw new Error('offline');
    return jsonReply(ORDER, 201);
  });
  const keys = createOrderKeys();
  const input = {
    slug: 'sample', reservationId: RESERVATION, token: 'tok', items: ITEMS, keys, generate: () => KEY,
  };
  const first = await failure(() => placeOrder(input), 'the offline attempt has to fail');
  equal(first instanceof ApiError ? first.code : '', 'NETWORK', 'an unreachable service is a network failure');
  equal(keys.pending().length, 1, 'the key is kept for the retry');

  const second = await placeOrder(input);
  equal(calls.length, 2, 'two attempts');
  equal(
    calls[1].headers['Idempotency-Key'],
    calls[0].headers['Idempotency-Key'],
    'the retry replays the same key, so the service cannot place a second order',
  );
  equal(second.key, KEY, 'the same key');
  equal(keys.pending().length, 0, 'released after the answer');
});

test('orders: a key that is not a UUID is never spent on a request', async () => {
  const calls = stubFetch(jsonReply(ORDER, 201));
  const keys = createOrderKeys();
  const error = await failure(
    () => placeOrder({ slug: 'sample', reservationId: RESERVATION, token: 'tok', items: ITEMS, keys, generate: () => 'not-a-uuid' }),
    'a malformed key has to be refused',
  );
  equal(calls.length, 0, 'nothing is sent');
  equal(error instanceof ApiError, true, 'the refusal is a typed failure');
  equal(keys.pending().length, 0, 'and it leaves no key behind');
  equal(isOrderKey(KEY), true, 'a real UUID passes');
  equal(isOrderKey(OTHER_KEY), true, 'another UUID passes');
  equal(isOrderKey('10000000-0000-4000-8000-00000000000'), false, 'a truncated UUID does not');
});

test('orders: a different body is a different attempt', () => {
  const one = orderFingerprint('sample', RESERVATION, ITEMS);
  const two = orderFingerprint('sample', RESERVATION, [orderLine(COFFEE, 2, { size: ['single'] })]);
  equal(one === two, false, 'quantity changes the attempt');
  equal(one, orderFingerprint('sample', RESERVATION, ITEMS), 'the same body is the same attempt');
  equal(one === orderFingerprint('other', RESERVATION, ITEMS), false, 'the tenant is part of the attempt');
});

test('orders: only a confirmed or seated booking at this restaurant can order', () => {
  const now = Date.parse('2026-12-15T12:00:00Z');
  const picked = pickOrderableBooking([
    booking({ id: 'held', status: 'held' }),
    booking({ id: 'elsewhere', slug: 'other' }),
    booking({ id: 'seated', status: 'seated', startsAt: '2026-12-15T11:30:00Z' }),
    booking({ id: 'later', status: 'confirmed', startsAt: '2026-12-20T20:00:00Z' }),
  ], 'sample', now);
  equal(picked ? picked.id : '', 'seated', 'the visit in progress wins over a later booking');
  equal(pickOrderableBooking([booking({ status: 'held' })], 'sample', now), undefined, 'a hold cannot order');
  equal(pickOrderableBooking([], 'sample', now), undefined, 'no booking, no order');
});

test('orders: the documented refusals map to what the screen shows', () => {
  equal(orderProblem(new ApiError('MENU_ITEM_UNAVAILABLE')), 'unavailable', 'a dish sold out');
  equal(orderProblem(new ApiError('IDEMPOTENCY_CONFLICT')), 'conflict', 'a reused key with another body');
  equal(orderProblem(new ApiError('UNAUTHENTICATED')), 'unauthenticated', 'an expired session');
  equal(orderProblem(new ApiError('NETWORK')), 'network', 'offline');
  equal(orderProblem(new ApiError('INVALID_REQUEST')), 'other', 'a validation refusal');
  equal(orderProblem(new Error('boom')), 'other', 'anything that is not an ApiError');
});

test('orders: tracking reads the tenant order route with the bearer', async () => {
  const calls = stubFetch(jsonReply(ORDER));
  const order = await readOrder('sample', ORDER_ID, 'tok', new AbortController().signal);
  equal(calls[0].url, 'https://api.dinehub.test/r/sample/v1/orders/' + ORDER_ID, 'the documented route');
  equal(calls[0].headers.Authorization, 'Bearer tok', 'with the session bearer');
  equal(order.items.length, 2, 'both lines come back');
  equal(order.items[0].lineId, 'line-1', 'the line identity is served');
});

test('cart state: switching restaurant drops the previous cart', () => {
  const added = cartReducer(initialCartState, {
    type: 'add', branchId: BRANCH, menuItemId: COFFEE, selections: { size: ['single'] }, notes: '', quantity: 2,
  });
  equal(added.cart.lines.length, 1, 'one line');
  equal(added.rejected, false, 'accepted at its own branch');

  const foreign = cartReducer(added, {
    type: 'add', branchId: OTHER_BRANCH, menuItemId: COFFEE, selections: { size: ['double'] }, notes: '', quantity: 1,
  });
  equal(foreign.rejected, true, 'a foreign branch is refused');
  equal(foreign.cart.lines.length, 1, 'and the cart is untouched');

  const switched = cartReducer(foreign, { type: 'switchRestaurant', branchId: OTHER_BRANCH });
  equal(switched.cart.branchId, OTHER_BRANCH, 'the new branch is active');
  equal(switched.cart.lines.length, 0, 'the old restaurant cart is cleared');
  equal(switched.rejected, false, 'and the refusal is cleared with it');

  equal(cartReducer(switched, { type: 'clear' }).cart.lines.length, 0, 'clear empties it');
});

test('cart state: a line is edited and removed without losing its variant', () => {
  const added = cartReducer(initialCartState, {
    type: 'add', branchId: BRANCH, menuItemId: COFFEE, selections: { size: ['double'] }, notes: 'بدون سكر', quantity: 1,
  });
  const key = added.cart.lines[0].key;
  const edited = cartReducer(added, { type: 'setQuantity', key, quantity: 3 });
  equal(edited.cart.lines[0].quantity, 3, 'the quantity is set');
  deepEqual(edited.cart.lines[0].selections, { size: ['double'] }, 'the options are kept');
  equal(edited.cart.lines[0].notes, 'بدون سكر', 'the notes are kept');
  equal(cartReducer(edited, { type: 'remove', key }).cart.lines.length, 0, 'removing drops the line');
});

test('menu route: a dish is sold out when it is unavailable or still inside its soldOutUntil', () => {
  const dish = {
    id: COFFEE,
    categorySlug: 'hot-drinks',
    name: 'Turkish coffee',
    nameAr: 'قهوة تركي',
    description: '',
    descriptionAr: '',
    pricePiastres: 3500,
    available: true,
    prepMinutes: 5,
    choiceGroups: [],
  };
  const now = Date.parse('2026-12-15T12:00:00Z');
  equal(isSoldOut(dish, now), false, 'available and no sellout');
  equal(isSoldOut({ ...dish, available: false }, now), true, 'unavailable');
  equal(isSoldOut({ ...dish, soldOutUntil: '2026-12-15T13:00:00Z' }, now), true, 'still sold out');
  equal(isSoldOut({ ...dish, soldOutUntil: '2026-12-15T11:00:00Z' }, now), false, 'the sellout has passed');
});
