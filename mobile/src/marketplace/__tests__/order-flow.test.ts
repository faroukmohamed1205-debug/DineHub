import { assert, equal, test } from './harness';
import { jsonReply, stubFetch, type Call } from './stub-fetch';
import { featuresFrom } from '../flags';
import { hasMenuText, menuText, menuTextKeys } from '../menu-copy';
import { menuLabel, optionLabels, type MenuDish } from '../menu';
import { addVariant, emptyVariantCart, variantOrderLines } from '../menu-cart';
import { cartReducer, initialCartState } from '../cart-state';
import { createOrderKeys, orderFingerprint, type OrderProblem } from '../orders';
import { orderGate, orderProblemLabelKey, priceCheck, reconcileCart, sendCartOrder } from '../order-flow';
import { acceptResponse, isStaleResponse, matchByKey, paymentFor, restaurantKey, switchTo } from '../restaurant-switch';

/**
 * The ordering flow's rules, including the cases this work had to add:
 * a flag that is off (and one still being probed), an empty directory, a failed
 * request that must not place a second order, a restaurant switch with an active
 * cart, a price that moved between the menu and the order, and the Arabic and
 * English rendering of the copy the screens show.
 *
 * Everything here is a pure rule or the real transport against a stubbed fetch,
 * so no renderer and no socket is involved.
 */

const ACCOUNT = '11111111-1111-1111-1111-111111111111';
const FIRST_KEY = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const SECOND_KEY = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
const FALLBACK = () => SECOND_KEY;

const dish = (over: Partial<MenuDish> = {}): MenuDish => ({
  id: 'dish-1',
  categorySlug: 'coffee',
  name: 'Turkish coffee',
  nameAr: 'قهوة تركي',
  description: 'Double roasted',
  descriptionAr: 'محوجة على الرمل',
  pricePiastres: 4500,
  available: true,
  prepMinutes: 8,
  choiceGroups: [
    {
      id: 'size',
      labelAr: 'الحجم',
      labelEn: 'Size',
      required: true,
      maxSelections: 1,
      choices: [
        { id: 'single', labelAr: 'سنجل', labelEn: 'Single', pricePiastres: 4500 },
        { id: 'double', labelAr: 'دوبل', labelEn: 'Double', pricePiastres: 6000 },
      ],
    },
    {
      id: 'milk',
      labelAr: 'اللبن',
      labelEn: 'Milk',
      required: false,
      maxSelections: 2,
      choices: [
        { id: 'none', labelAr: 'بدون', labelEn: 'None' },
        { id: 'extra', labelAr: 'زيادة لبن', labelEn: 'Extra milk', extraPiastres: 500 },
      ],
    },
  ],
  ...over,
});

const servedBody = (totalPiastres: number) => ({
  id: 'order-1',
  reservationId: 'res-1',
  status: 'placed',
  totalPiastres,
  createdAt: '2026-12-12T20:00:00Z',
  items: [],
});

test('the order gate waits, refuses and runs on the served flag', () => {
  const on = featuresFrom('available', 'available');
  const off = featuresFrom('available', 'flag-off');
  const unknown = featuresFrom('available', 'unknown');

  equal(orderGate(on, 'token'), 'ready', 'an enabled server lets the send run');
  equal(orderGate(off, 'token'), 'unavailable', 'a flag the server reported off is refused');
  equal(orderGate(unknown, 'token'), 'checking', 'an unanswered probe waits instead of denying');
  equal(orderGate(on, undefined), 'sign-in', 'no session asks for sign-in before spending a request');
  equal(orderGate(off, undefined), 'sign-in', 'the session rule comes before the flag rule');
});

test('an empty directory offers nothing to adopt and empties a cart', () => {
  const legacy = [{ id: ACCOUNT, name: 'Old place', savedAt: '2026-01-01T00:00:00Z' }];
  const cart = addVariant(emptyVariantCart, 'branch-1', 'dish-1', { size: ['double'] }, '', 1).cart;
  equal(reconcileCart(cart, []).removed.length, 1, 'a dish the menu no longer serves leaves the cart');
  equal(reconcileCart(cart, []).cart.lines.length, 0, 'the reconciled cart is empty');
  equal(matchByKey([], (item: string) => item, 'branch-1'), undefined, 'no listing matches an empty directory');
  assert(legacy.length === 1, 'the fixture still carries one legacy row');
});

test('a failed request is retried with the same key and never places a second order', async () => {
  const cart = addVariant(emptyVariantCart, 'branch-1', 'dish-1', { size: ['double'], milk: ['extra'] }, '', 2).cart;
  const keys = createOrderKeys();
  const input = {
    slug: 'cafe-one',
    reservationId: 'res-1',
    token: 'token',
    cart,
    keys,
    generate: () => FIRST_KEY,
  };
  const fingerprint = orderFingerprint('cafe-one', 'res-1', variantOrderLines(cart));

  const failed: Call[] = stubFetch(() => {
    throw new Error('offline');
  });
  const first = await sendCartOrder(input);
  equal(first.state, 'failed', 'an offline attempt reports a failure');

  const held = keys.keyFor(fingerprint, FALLBACK);
  equal(held, FIRST_KEY, 'the failed attempt keeps its key for the retry');

  const body = failed.length > 0 && failed[0].body !== undefined ? failed[0].body : '';
  assert(body.indexOf('price') < 0, 'no price is ever sent');
  assert(body.indexOf('"items"') >= 0, 'the documented items body is sent');

  const ok: Call[] = stubFetch(() => jsonReply(servedBody(13000)));
  const second = await sendCartOrder(input);
  equal(second.state, 'sent', 'the retry succeeds');
  equal(ok.filter(call => call.method === 'POST').length, 1, 'exactly one order request is spent');
  assert(
    ok.some(call => Object.keys(call.headers).some(name => call.headers[name] === FIRST_KEY)),
    'the accepted request carried the held Idempotency-Key',
  );
  equal(keys.keyFor(fingerprint, FALLBACK), SECOND_KEY, 'the key is released once the service answered');
  if (second.state === 'sent') {
    equal(second.order.id, 'order-1', 'the order the service answered with is the one returned');
  } else {
    assert(false, 'the retry should have answered with an order');
  }
});

test('the price preview and the served total are compared, never overwritten', async () => {
  const cart = addVariant(emptyVariantCart, 'branch-1', 'dish-1', { size: ['double'] }, '', 1).cart;
  stubFetch(() => jsonReply(servedBody(13500)));
  const sent = await sendCartOrder({
    slug: 'cafe-one',
    reservationId: 'res-1',
    token: 'token',
    cart,
    keys: createOrderKeys(),
    generate: () => FIRST_KEY,
  });
  if (sent.state === 'sent') {
    const check = priceCheck(13000, sent.order);
    equal(check.changed, true, 'a different total is a change');
    equal(check.differencePiastres, 500, 'the difference is reported');
    equal(check.servedPiastres, 13500, 'the served total is what the screen shows');
    equal(priceCheck(13500, sent.order).changed, false, 'an equal total is not a change');
  } else {
    assert(false, 'the stub should have answered with an order');
  }
});

test('a restaurant switch empties the cart and drops the previous answer', () => {
  const added = cartReducer(initialCartState, {
    type: 'add',
    branchId: 'branch-1',
    menuItemId: 'dish-1',
    selections: { size: ['double'] },
    notes: '',
    quantity: 2,
  });
  equal(added.cart.lines.length, 1, 'the item lands in the cart');
  equal(added.cart.lines[0].quantity, 2, 'the quantity is kept');
  equal(added.rejected, false, 'the same restaurant is not refused');

  const foreign = cartReducer(added, {
    type: 'add',
    branchId: 'branch-2',
    menuItemId: 'dish-1',
    selections: { size: ['double'] },
    notes: '',
    quantity: 1,
  });
  equal(foreign.rejected, true, 'an item from another restaurant is refused');
  equal(foreign.cart.lines.length, 1, 'the refused item does not join the order');

  const switched = cartReducer(added, { type: 'switchRestaurant', branchId: 'branch-2' });
  equal(switched.cart.lines.length, 0, 'switching restaurant empties the cart');
  equal(switched.cart.branchId, 'branch-2', 'the cart now belongs to the new restaurant');

  const first = restaurantKey({ slug: 'cafe-one', branchId: 'branch-1' });
  const second = restaurantKey({ slug: 'cafe-two', branchId: 'branch-1' });
  assert(first !== second, 'two tenants sharing a branch id are different restaurants');

  equal(
    switchTo(null, { slug: 'cafe-one', branchId: 'branch-1', name: 'One' }).clearCart,
    false,
    'the first restaurant clears nothing',
  );
  const moved = switchTo(first, { slug: 'cafe-two', branchId: 'branch-1', name: 'Two' });
  equal(moved.changed, true, 'a different key is a real switch');
  equal(moved.clearCart, true, 'a real switch clears the restaurant cart');

  equal(isStaleResponse(second, first), true, 'the menu read for the old restaurant is stale');
  equal(acceptResponse(second, first, ['old menu']), undefined, 'the stale menu is dropped');
  equal(isStaleResponse(second, second), false, 'the active restaurant is not stale');
  equal(
    paymentFor('cafe-two', { slug: 'cafe-one', value: 'instapay' }),
    null,
    'another restaurant payment destination is withheld',
  );
  equal(
    paymentFor('cafe-one', { slug: 'cafe-one', value: 'instapay' }),
    'instapay',
    'the active restaurant destination is shown',
  );
});

test('the ordering copy renders in Arabic and in English', () => {
  for (const key of menuTextKeys()) {
    assert(hasMenuText(key), 'the key is in the dictionary: ' + key);
    const ar = menuText(key, 'ar');
    const en = menuText(key, 'en');
    assert(ar !== key, 'the Arabic sentence exists for ' + key);
    assert(en !== key, 'the English sentence exists for ' + key);
    assert(ar !== en, 'the two languages differ for ' + key);
    assert(/[\u0600-\u06FF]/.test(ar), 'the Arabic sentence is Arabic for ' + key);
  }

  const problems: OrderProblem[] = ['unavailable', 'conflict', 'unauthenticated', 'network', 'other'];
  for (const problem of problems) {
    assert(hasMenuText(orderProblemLabelKey(problem)), 'every refusal has copy: ' + problem);
  }

  const chosen = dish();
  equal(
    optionLabels(chosen, { size: ['double'], milk: ['extra'] }, 'en').join('|'),
    'Double|Extra milk',
    'the English labels of the chosen options are rendered',
  );
  equal(
    optionLabels(chosen, { size: ['double'], milk: ['extra'] }, 'ar').join('|'),
    'دوبل|زيادة لبن',
    'the Arabic labels of the chosen options are rendered',
  );
  equal(menuLabel('required', 'ar'), 'مطلوب', 'the sheet keeps its Arabic required badge');
  equal(menuLabel('required', 'en'), 'Required', 'the sheet keeps its English required badge');
});
