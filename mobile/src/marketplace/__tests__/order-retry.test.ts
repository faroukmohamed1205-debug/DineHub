import { ApiError } from '../../api';
import { orderLine } from '../menu';
import { addVariant, emptyVariantCart } from '../menu-cart';
import { sendCartOrder } from '../order-flow';
import { createOrderKeys, placeOrder } from '../orders';
import { equal, failure, test } from './harness';
import { jsonReply, stubFetch } from './stub-fetch';

/**
 * Sending an order: one order, never two.
 *
 * The duplicate guard is the Idempotency-Key, and these cases pin the three ways it
 * can go wrong: two presses before the first answer (both must spend the same key),
 * a refusal the service actually sent (the key must be released, or the retry
 * conflicts forever), and an attempt whose outcome is unknown (the key must be kept,
 * or the retry could place a second order). The cart itself is never touched by a
 * failed submit, so pressing send again sends what the customer built.
 */

const FIRST_KEY = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const SECOND_KEY = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
const ITEMS = [orderLine('dish-1', 2, { size: ['double'] })];
const SERVED = {
  id: 'order-1',
  reservationId: 'res-1',
  status: 'placed',
  totalPiastres: 13000,
  createdAt: '2026-12-13T12:00:00Z',
  items: [],
};

const refusal = (code: string) => ({ error: { code, message: code, requestId: 'request-1' } });

const cart = () => addVariant(emptyVariantCart, 'branch-1', 'dish-1', { size: ['double'] }, '', 2).cart;

test('orders: two presses before the first answer spend one key, so one order is placed', async () => {
  const calls = stubFetch(jsonReply(SERVED, 201));
  const keys = createOrderKeys();
  const input = {
    slug: 'cafe-one',
    reservationId: 'res-1',
    token: 'session-token',
    items: ITEMS,
    keys,
    generate: () => FIRST_KEY,
  };
  const [first, second] = await Promise.all([placeOrder(input), placeOrder(input)]);
  equal(calls.length, 2, 'both presses reach the route');
  equal(calls[0].headers['Idempotency-Key'], FIRST_KEY, 'the first press spends the generated key');
  equal(
    calls[1].headers['Idempotency-Key'],
    FIRST_KEY,
    'the second press replays the same key instead of generating another one',
  );
  equal(first.order.id, second.order.id, 'the service answers with one order');
  equal(keys.pending().length, 0, 'and the key is released once it answered');
});

test('orders: a definitive refusal releases its key, an unanswered attempt keeps it', async () => {
  const conflictKeys = createOrderKeys();
  stubFetch(jsonReply(refusal('IDEMPOTENCY_CONFLICT'), 409));
  const conflict = await failure(
    () => placeOrder({
      slug: 'cafe-one', reservationId: 'res-1', token: 'session-token', items: ITEMS,
      keys: conflictKeys, generate: () => FIRST_KEY,
    }),
    'a conflicting key has to be refused',
  );
  equal(conflict instanceof ApiError ? conflict.code : '', 'IDEMPOTENCY_CONFLICT', 'the documented conflict code');
  equal(
    conflictKeys.pending().length,
    0,
    'the service answered and placed nothing, so the key is not kept for a replay that would conflict again',
  );

  const ambiguousKeys = createOrderKeys();
  stubFetch(jsonReply(refusal('SERVICE_UNAVAILABLE'), 503));
  const ambiguous = await failure(
    () => placeOrder({
      slug: 'cafe-one', reservationId: 'res-1', token: 'session-token', items: ITEMS,
      keys: ambiguousKeys, generate: () => FIRST_KEY,
    }),
    'a 503 has to be reported',
  );
  equal(ambiguous instanceof ApiError ? ambiguous.code : '', 'SERVICE_UNAVAILABLE', 'the documented unavailable code');
  equal(
    ambiguousKeys.pending().length,
    1,
    'a 503 may have been produced after the order was written, so the key is kept and replayed',
  );
});

test('orders: after a conflict the retry is a new attempt, not a loop on the same key', async () => {
  let attempt = 0;
  const calls = stubFetch(() => {
    attempt += 1;
    return attempt === 1 ? jsonReply(refusal('IDEMPOTENCY_CONFLICT'), 409) : jsonReply(SERVED, 201);
  });
  const keys = createOrderKeys();
  let generated = 0;
  const generate = () => {
    generated += 1;
    return generated === 1 ? FIRST_KEY : SECOND_KEY;
  };
  const input = { slug: 'cafe-one', reservationId: 'res-1', token: 'session-token', items: ITEMS, keys, generate };
  await failure(() => placeOrder(input), 'the first attempt conflicts');
  const placed = await placeOrder(input);
  equal(calls.length, 2, 'two attempts are spent');
  equal(calls[0].headers['Idempotency-Key'], FIRST_KEY, 'the first attempt used the first key');
  equal(calls[1].headers['Idempotency-Key'], SECOND_KEY, 'the retry uses a fresh key');
  equal(placed.order.id, 'order-1', 'and the order is placed');
  equal(keys.pending().length, 0, 'the answered key is released');
});

test('orders: a failed submit leaves the cart exactly as the customer built it', async () => {
  const built = cart();
  const before = JSON.stringify(built);
  const keys = createOrderKeys();
  stubFetch(() => { throw new Error('offline'); });
  const outcome = await sendCartOrder({
    slug: 'cafe-one', reservationId: 'res-1', token: 'session-token', cart: built,
    keys, generate: () => FIRST_KEY,
  });
  equal(outcome.state, 'failed', 'an unreachable service reports a failure');
  if (outcome.state === 'failed') equal(outcome.problem, 'network', 'and it is reported as a network failure');
  equal(JSON.stringify(built), before, 'the cart is untouched, so the customer can press send again');
  equal(keys.pending().length, 1, 'the key is held, so pressing send again replays it instead of placing a second order');
});

test('orders: a dish that sold out is a refusal with copy, and its key is not kept', async () => {
  const keys = createOrderKeys();
  stubFetch(jsonReply(refusal('MENU_ITEM_UNAVAILABLE'), 409));
  const outcome = await sendCartOrder({
    slug: 'cafe-one', reservationId: 'res-1', token: 'session-token', cart: cart(),
    keys, generate: () => FIRST_KEY,
  });
  equal(outcome.state, 'failed', 'the order is refused');
  if (outcome.state === 'failed') {
    equal(outcome.problem, 'unavailable', 'the documented sold-out refusal');
    equal(outcome.labelKey, 'problem.unavailable', 'and the screen has copy for it');
  }
  equal(keys.pending().length, 0, 'a refusal that placed nothing releases the key');
});
