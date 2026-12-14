import { deepEqual, equal, test } from './harness';
import { cartReducer, initialCartState } from '../cart-state';
import { addVariant, emptyVariantCart } from '../menu-cart';
import {
  acceptResponse,
  isStaleResponse,
  matchByKey,
  paymentFor,
  restaurantKey,
  switchTo,
} from '../restaurant-switch';

const BRANCH = '10000000-0000-4000-8000-000000000015';
const OTHER_BRANCH = '10000000-0000-4000-8000-000000000016';
const COFFEE_ID = '42000000-0000-4000-8000-000000000094';

const GOLDEN = { slug: 'golden-jewel', branchId: BRANCH, name: 'Golden Jewel' };
const GOLDEN_OTHER_BRANCH = { slug: 'golden-jewel', branchId: OTHER_BRANCH, name: 'Golden Jewel' };
const OTHER_TENANT = { slug: 'other-tenant', branchId: BRANCH, name: 'Other' };

const ACTIVE = restaurantKey(GOLDEN);

test('switch: the active key names the tenant and the branch', () => {
  equal(restaurantKey(GOLDEN) !== restaurantKey(GOLDEN_OTHER_BRANCH), true, 'another branch is another key');
  equal(restaurantKey(GOLDEN) !== restaurantKey(OTHER_TENANT), true, 'another tenant is another key');
  equal(restaurantKey({ branchId: BRANCH }), '|' + BRANCH, 'a branch on its own still names one restaurant');
  equal(restaurantKey({ slug: null, branchId: BRANCH }), '|' + BRANCH, 'a null slug is no slug');
  equal(restaurantKey({ slug: '', branchId: BRANCH }), '|' + BRANCH, 'an empty slug is no slug');
});

test('switch: an answer for the restaurant the customer left is dropped', () => {
  equal(isStaleResponse(ACTIVE, ACTIVE), false, 'its own answer is accepted');
  equal(isStaleResponse(ACTIVE, restaurantKey(OTHER_TENANT)), true, 'the previous restaurant answer is stale');
  equal(isStaleResponse(null, ACTIVE), true, 'nothing is accepted before a restaurant is active');
  equal(acceptResponse(ACTIVE, ACTIVE, 'menu'), 'menu', 'the value is kept');
  equal(acceptResponse(ACTIVE, restaurantKey(OTHER_TENANT), 'menu'), undefined, 'the stale value is dropped');
});

test('switch: a real switch clears the cart, the first restaurant and the same one do not', () => {
  const first = switchTo(null, GOLDEN);
  equal(first.changed, false, 'the first restaurant is not a switch');
  equal(first.clearCart, false, 'there is nothing to clear yet');
  equal(first.key, ACTIVE, 'the first key is the active one');
  const moved = switchTo(ACTIVE, OTHER_TENANT);
  equal(moved.changed, true, 'another tenant is a real switch');
  equal(moved.clearCart, true, 'the previous restaurant cart is cleared');
  equal(switchTo(ACTIVE, GOLDEN).clearCart, false, 'the same restaurant keeps its cart');
  equal(switchTo(ACTIVE, GOLDEN_OTHER_BRANCH).clearCart, true, 'another branch of the same tenant is a switch too');
});

test('switch: another restaurant payment destination is never shown', () => {
  const read = { slug: 'golden-jewel', value: { account: 'instapay@golden-jewel' } };
  equal(paymentFor('golden-jewel', read), read.value, 'its own destination is shown');
  equal(paymentFor('other-tenant', read), null, 'another restaurant destination is withheld');
  equal(paymentFor(null, read), null, 'no active restaurant, no destination');
  equal(paymentFor('golden-jewel', null), null, 'no read, no destination');
});

test('switch: a listing for another restaurant cannot brand the screen', () => {
  const listings = [
    { key: ACTIVE, name: 'Golden Jewel' },
    { key: restaurantKey(OTHER_TENANT), name: 'Other' },
  ];
  const active = matchByKey(listings, item => item.key, ACTIVE);
  equal(active === undefined ? undefined : active.name, 'Golden Jewel', 'the active listing is used');
  equal(matchByKey(listings, item => item.key, restaurantKey(GOLDEN_OTHER_BRANCH)), undefined, 'a stale listing is dropped');
  equal(matchByKey(listings, item => item.key, null), undefined, 'nothing before a restaurant is active');
});

test('switch: the cart state empties the previous restaurant lines', () => {
  const filled = addVariant(emptyVariantCart, BRANCH, COFFEE_ID, { size: ['single'] }, '', 2).cart;
  equal(filled.lines.length, 1, 'one line to carry over');
  const switched = cartReducer({ cart: filled, rejected: false }, { type: 'switchRestaurant', branchId: OTHER_BRANCH });
  equal(switched.cart.lines.length, 0, 'the previous restaurant lines are gone');
  equal(switched.cart.branchId, OTHER_BRANCH, 'the new branch is active');
  const kept = cartReducer({ cart: filled, rejected: false }, { type: 'switchRestaurant', branchId: BRANCH });
  equal(kept.cart.lines.length, 1, 'the same branch keeps the cart');
  deepEqual(initialCartState.cart.lines, [], 'an untouched cart starts empty');
});
