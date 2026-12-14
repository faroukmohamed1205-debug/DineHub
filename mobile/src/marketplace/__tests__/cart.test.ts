import { addToCart, cartLines, createGuard, emptyCart, sameRestaurant, switchRestaurant } from '../cart';
import { deepEqual, equal, test } from './harness';

const BRANCH_A = 'branch-golden-jewel';
const BRANCH_B = 'branch-nile';

test('an order never mixes two restaurants', () => {
  const started = addToCart(emptyCart, BRANCH_A, 'item-1', 1);
  equal(started.rejected, false, 'the first line sets the restaurant');
  equal(started.cart.branchId, BRANCH_A, 'the cart remembers its restaurant');

  const foreign = addToCart(started.cart, BRANCH_B, 'item-9', 1);
  equal(foreign.rejected, true, 'a line from another restaurant is refused, not merged');
  deepEqual(foreign.cart.lines, { 'item-1': 1 }, 'and the cart is left exactly as it was');
  equal(sameRestaurant(foreign.cart, BRANCH_B), false, 'the cart still belongs to the first restaurant');
});

test('switching restaurant clears the previous restaurant cart', () => {
  const first = addToCart(emptyCart, BRANCH_A, 'item-1', 2).cart;
  const started = addToCart(first, BRANCH_A, 'item-2', 1).cart;

  const switched = switchRestaurant(started, BRANCH_B);
  equal(switched.branchId, BRANCH_B, 'the new restaurant');
  deepEqual(switched.lines, {}, 'nothing from the old restaurant survives');

  const same = switchRestaurant(started, BRANCH_A);
  equal(same, started, 'switching to the restaurant already open keeps the cart');
});

test('quantities clamp and a zero line disappears', () => {
  const one = addToCart(emptyCart, BRANCH_A, 'item-1', 1).cart;
  const none = addToCart(one, BRANCH_A, 'item-1', -1).cart;
  deepEqual(none.lines, {}, 'removing the last one drops the line');

  const many = addToCart(emptyCart, BRANCH_A, 'item-1', 500).cart;
  equal(many.lines['item-1'] ?? 0, 99, 'the quantity is capped at 99');
  const below = addToCart(many, BRANCH_A, 'item-1', -500).cart;
  deepEqual(below.lines, {}, 'and never goes below zero');
});

test('the order body is a stable list', () => {
  const withB = addToCart(emptyCart, BRANCH_A, 'b', 1).cart;
  const cart = addToCart(withB, BRANCH_A, 'a', 2).cart;
  deepEqual(
    cartLines(cart),
    [{ menuItemId: 'a', quantity: 2 }, { menuItemId: 'b', quantity: 1 }],
    'sorted, so the idempotent order body is identical on a retry',
  );
});

test('a slow response for a restaurant the customer left cannot replace the view', () => {
  const guard = createGuard();
  const first = guard.begin();
  const second = guard.begin();
  equal(guard.isCurrent(first), false, 'the response for the restaurant that was left is stale');
  equal(guard.isCurrent(second), true, 'only the newest load may render');
  equal(guard.current(), second, 'the generation is the newest load');
});
